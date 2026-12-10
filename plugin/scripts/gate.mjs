// @ts-check
// Synced permission prompts (#16; plan: docs/plans/2026-12-09-16-approval-gate.md).
//
// While a session is shared, every permission prompt the host gets also
// shows on the live page, where a viewer can answer it; the host can still
// answer it in their terminal, and whoever answers first decides (Ali,
// Dec 9). Imported by hook.mjs.
//
// - PreToolUse (shared only): note the call locally, because PermissionRequest
//   gets no tool_use_id (#16, Stage 1); and force a prompt (`ask`) for a Bash
//   command on Tap In's hard-to-undo list, even in auto mode. A host's deny
//   rule still wins: Claude Code then shows no prompt at all (Stage 3).
// - PermissionRequest (shared only): put the prompt on the page as an
//   approval and poll it, for up to GATE_WAIT_MS. A viewer's Approve answers
//   `allow` (the prompt exists only because the host's settings asked); Deny
//   answers `deny`, naming the viewer, labelled as not from the host. Nobody
//   in time, or the server down: no answer, so the prompt stays with the host.
//   The host's No or Esc sends this hook SIGTERM (Stage 1): it closes the card.
// - PostToolUse / PostToolUseFailure: the call ran, so if no viewer answered,
//   the host approved it in their terminal; close the card.
//
// What's sent is built from allowed fields only and redacted on the laptop:
// the step's summary (steps.mjs), and for Bash the whole command, up to
// 2,000 characters. Never file bodies. If redaction fails, nothing is posted
// and the prompt stays terminal-only.

import { createHash } from "node:crypto";
import { readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { ASK_TOOL, SET_PROMPT_TOOL, post, safeReaddir, tapInDir, writePrivate } from "./share.mjs";
import { cutBlock, stepFor, str, textCleaner } from "./steps.mjs";
import { viewerName, viewerText } from "./answers.mjs";

/**
 * Tap In's hard-to-undo list (a draft Ali can trim): Bash commands that
 * always prompt the host while shared. The `gated_commands` setting replaces
 * it; `none` turns it off.
 */
export const DEFAULT_GATED = [
  "git push",
  "git reset --hard",
  "git clean -f",
  "git branch -D",
  "rm -r",
  "rm -rf",
  "rm -fr",
  "drop table",
  "drop database",
  "drop schema",
  "truncate",
  "supabase db push",
  "supabase db reset",
  "prisma migrate",
  "db:migrate",
  "npm publish",
  "terraform apply",
  "terraform destroy",
  "kubectl delete",
  "gh pr merge",
  "gh release create",
  "gh repo delete",
];

/** How long the page has to answer a prompt (Ali, Dec 9: 3 minutes). TAP_IN_GATE_WAIT_MS is for tests. */
export function gateWaitMs() {
  const ms = Number(process.env.TAP_IN_GATE_WAIT_MS);
  return Number.isInteger(ms) && ms > 0 ? ms : 180_000;
}
/** How often the waiting hook asks for an answer. TAP_IN_GATE_POLL_MS is for tests. */
function pollMs() {
  const ms = Number(process.env.TAP_IN_GATE_POLL_MS);
  return Number.isInteger(ms) && ms > 0 ? ms : 1500;
}
/** Each request's limit; the hook's own timeout (hooks.json) is 240 s. */
const REQUEST_TIMEOUT_MS = 3000;
/** The close on SIGTERM must be quick: Claude Code is ending the hook. */
const STOP_TIMEOUT_MS = 1000;
/** Give up after this many failed polls in a row (the server is down). */
const MAX_FAILED_POLLS = 10;
/** Longest command shown to the approver. */
const MAX_COMMAND = 2000;
/**
 * Prompts that stay terminal-only:
 * - Tap In's own tools: the host's choices about briefs and sharing are the
 *   host's alone (#8, #14), so a viewer never answers them;
 * - ExitPlanMode (approving the host's plan) and AskUserQuestion (#17) aren't
 *   permission prompts for an action.
 */
const NOT_SYNCED = new Set([ASK_TOOL, SET_PROMPT_TOOL, "ExitPlanMode", "AskUserQuestion"]);
/** Prompt notes older than this belong to calls that never finished. */
const NOTE_MAX_AGE_MS = 3600 * 1000;

/**
 * The host's list: `CLAUDE_PLUGIN_OPTION_GATED_COMMANDS` (a userConfig
 * default never reaches hooks, #1), comma-separated; empty means the
 * defaults, `none` means no list.
 * @returns {string[]}
 */
export function gatedPatterns(env = process.env) {
  const raw = (env.CLAUDE_PLUGIN_OPTION_GATED_COMMANDS ?? "").trim();
  if (!raw) return DEFAULT_GATED;
  if (raw.toLowerCase() === "none") return [];
  return raw
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * The first fragment of `patterns` the command contains, or null. Matched
 * anywhere, case-insensitive, at word edges, with spacing collapsed: a false
 * match only costs a prompt, a miss skips one. Best effort, like the guard.
 * @param {unknown} command
 * @param {string[]} patterns
 */
export function gatedBy(command, patterns) {
  if (typeof command !== "string") return null;
  const text = command.toLowerCase().replace(/\s+/g, " ");
  for (const pattern of patterns) {
    const p = pattern.toLowerCase().replace(/\s+/g, " ").trim();
    if (!p) continue;
    const body = p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ /g, "\\s+");
    const start = /^\w/.test(p) ? "(?<![\\w-])" : "";
    const end = /\w$/.test(p) ? "(?!\\w)" : "";
    if (new RegExp(start + body + end).test(text)) return pattern;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Prompt notes: PreToolUse's call id, for PermissionRequest (local only)
// ---------------------------------------------------------------------------

/**
 * prompts/<tool_use_id>.json: the session, the subagent, a hash of the call
 * (tool and input), when, the list fragment it matched, and once it's on the
 * page, `approval`.
 * @typedef {{ session_id: string, agent_id: string | null, hash: string, at: number,
 *   gated: string | null, approval?: boolean }} PromptNote
 */

/** Claude Code's call ids are toolu_… ; anything else never names a file. */
const CALL_ID = /^[A-Za-z0-9_-]{1,100}$/;

function notesDir() {
  return join(tapInDir(), "prompts");
}
function notePath(/** @type {unknown} */ toolUseId) {
  return typeof toolUseId === "string" && CALL_ID.test(toolUseId) ? join(notesDir(), `${toolUseId}.json`) : null;
}

/** @returns {PromptNote | null} */
function readNote(/** @type {unknown} */ toolUseId) {
  const path = notePath(toolUseId);
  if (!path) return null;
  try {
    const note = JSON.parse(readFileSync(path, "utf8"));
    return note !== null && typeof note === "object" ? note : null;
  } catch {
    return null;
  }
}
function writeNote(/** @type {unknown} */ toolUseId, /** @type {PromptNote} */ note) {
  const path = notePath(toolUseId);
  if (path) writePrivate(path, note);
}
function deleteNote(/** @type {unknown} */ toolUseId) {
  const path = notePath(toolUseId);
  if (path) rmSync(path, { force: true });
}

/** JSON with sorted keys, so the same input always hashes the same. */
function stable(/** @type {unknown} */ value) {
  return JSON.stringify(value, (_key, v) =>
    v !== null && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v,
  );
}
/** One call's fingerprint: the tool and its whole input. */
function callHash(/** @type {Record<string, unknown>} */ event) {
  return createHash("sha256")
    .update(stable([event.tool_name ?? null, event.tool_input ?? null]))
    .digest("hex");
}

/**
 * PreToolUse, shared only: note the call, and force a prompt for a Bash
 * command on the list. Returns the `ask`, or null.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
export function gatePreToolUse(sessionId, event) {
  sweepNotes();
  const input = event.tool_input !== null && typeof event.tool_input === "object" ? /** @type {Record<string, unknown>} */ (event.tool_input) : {};
  const gated = event.tool_name === "Bash" ? gatedBy(input.command, gatedPatterns()) : null;
  writeNote(event.tool_use_id, {
    session_id: sessionId,
    agent_id: typeof event.agent_id === "string" ? event.agent_id : null,
    hash: callHash(event),
    at: Date.now(),
    gated,
  });
  if (!gated) return null;
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "ask",
      permissionDecisionReason: `Tap In: \`${gated}\` is on the hard-to-undo list, so you're asked even in auto mode. You or a viewer on the live page can answer.`,
    },
  };
}

/** Delete notes left by calls that never finished (denied, interrupted). */
function sweepNotes() {
  const now = Date.now();
  for (const file of safeReaddir(notesDir())) {
    try {
      const path = join(notesDir(), file);
      if (now - statSync(path).mtimeMs > NOTE_MAX_AGE_MS) rmSync(path, { force: true });
    } catch {
      // Gone already.
    }
  }
}

/**
 * The call a prompt is for: the newest note from this session and subagent
 * with the same tool and input. Prompts come one at a time, right after
 * their call's PreToolUse (Stage 1). @returns {{ toolUseId: string, note: PromptNote } | null}
 */
function findCall(/** @type {string} */ sessionId, /** @type {Record<string, unknown>} */ event) {
  const hash = callHash(event);
  const agent = typeof event.agent_id === "string" ? event.agent_id : null;
  /** @type {{ toolUseId: string, note: PromptNote } | null} */
  let best = null;
  for (const file of safeReaddir(notesDir())) {
    const toolUseId = file.replace(/\.json$/, "");
    const note = readNote(toolUseId);
    if (!note || note.session_id !== sessionId || note.hash !== hash || note.agent_id !== agent || note.approval) continue;
    if (!best || note.at > best.note.at) best = { toolUseId, note };
  }
  return best;
}

// ---------------------------------------------------------------------------
// What the page is shown
// ---------------------------------------------------------------------------

/** "Running `x`" -> "Run `x`?": the step's summary as a question. */
const VERBS = /** @type {Record<string, string>} */ ({
  Running: "Run",
  Writing: "Write",
  Editing: "Edit",
  Reading: "Read",
  Fetching: "Fetch",
  Searching: "Search",
  Finding: "Find",
  Starting: "Start",
  Using: "Use",
  Updating: "Update",
  Loading: "Load",
  Asking: "Ask",
});
function question(/** @type {string} */ summary) {
  const m = /^(\w+)\b(.*)$/s.exec(summary);
  const verb = m ? VERBS[m[1]] : undefined;
  const text = verb && m ? `${verb}${m[2]}` : `Allow: ${summary}`;
  return `${text.slice(0, 498)}?`;
}

/**
 * The approval for a prompt, from allowed fields only, redacted: a question
 * from the step's summary, why the host is asked, and for Bash the whole
 * command. Null if redaction fails (fail closed: nothing is posted).
 * @param {string} sessionId
 * @param {Record<string, unknown>} event the PermissionRequest event, with its call's tool_use_id
 * @param {string | null} gated the list fragment it matched
 * @param {(cwd: string | null) => (text: string) => string} [cleaner] the redactor; tests pass one that throws
 * @returns {{ question: string, brief: Record<string, unknown>, summary: string, step: Record<string, unknown> } | null}
 */
export function approvalFor(sessionId, event, gated, cleaner = textCleaner) {
  try {
    const step = stepFor(sessionId, "PreToolUse", event);
    const summary = typeof step.summary === "string" && step.summary ? step.summary : "Use a tool";
    /** @type {Record<string, unknown>} */
    const brief = {
      why_you: gated
        ? `It's on this session's list of hard-to-undo commands (matched \`${gated}\`).`
        : "Claude Code is asking the host before this runs.",
    };
    if (gated) brief.undo = "hard";
    const input = event.tool_input !== null && typeof event.tool_input === "object" ? /** @type {Record<string, unknown>} */ (event.tool_input) : {};
    const command = event.tool_name === "Bash" ? str(input.command) : null;
    if (command) {
      const shown = cleaner(typeof event.cwd === "string" ? event.cwd : null)(command);
      if (shown) brief.evidence = [{ title: "Command", body: cutBlock(shown, MAX_COMMAND) }];
    }
    return { question: question(summary), brief, summary, step };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// The wait
// ---------------------------------------------------------------------------

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A viewer's answer from a gate_result reply, or null. */
function viewerAnswer(/** @type {Record<string, unknown> | null} */ r) {
  if (!r || r.status !== "answered" || r.closed_reason) return null;
  if (r.answer !== "approve" && r.answer !== "reject") return null;
  return { approve: r.answer === "approve", by: viewerName(r.answered_by, 60) ?? "A viewer", note: viewerText(r.note, 1000) };
}

/**
 * PermissionRequest, shared only: show the prompt on the page and wait for a
 * viewer, the host, or the time limit. Returns Claude Code's answer, or null
 * to leave the prompt with the host.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
export async function gatePermissionRequest(sessionId, event) {
  if (typeof event.tool_name !== "string" || NOT_SYNCED.has(event.tool_name)) return null;
  const call = findCall(sessionId, event);
  if (!call) return null;
  const { toolUseId, note } = call;
  const approval = approvalFor(sessionId, { ...event, tool_use_id: toolUseId }, note.gated);
  if (!approval) return null;

  // The host's No or Esc ends this hook (Stage 1): close the card first.
  // Set before the card is made, so a No while it's being made still closes
  // it (a close for a card that never came gets a 404) (#16, audit).
  process.once("SIGTERM", async () => {
    await post({ action: "gate_result", session_id: sessionId, tool_use_id: toolUseId, close: "stopped" }, STOP_TIMEOUT_MS);
    deleteNote(toolUseId);
    process.exit(0);
  });

  const waitMs = gateWaitMs();
  const created = await post(
    {
      action: "gate",
      session_id: sessionId,
      tool_use_id: toolUseId,
      question: approval.question,
      brief: approval.brief,
      wait_s: Math.min(600, Math.max(10, Math.ceil(waitMs / 1000))),
    },
    REQUEST_TIMEOUT_MS,
  );
  if (!created || typeof created.decision_id !== "string") return null;
  writeNote(toolUseId, { ...note, approval: true });

  const until = Date.now() + waitMs;
  let failed = 0;
  while (Date.now() < until) {
    await sleep(Math.min(pollMs(), Math.max(0, until - Date.now())));
    const r = await post({ action: "gate_result", session_id: sessionId, tool_use_id: toolUseId }, REQUEST_TIMEOUT_MS);
    if (!r) {
      if (++failed >= MAX_FAILED_POLLS) break;
      continue;
    }
    failed = 0;
    if (r.live === false) return null; // sharing stopped: the prompt is the host's
    const answer = viewerAnswer(r);
    if (answer) return decide(sessionId, toolUseId, note, approval, answer);
    if (r.status !== "open") return null; // the host answered in the terminal
  }
  // Time's up (or the server is down): close the card, unless a viewer just answered.
  const last = await post({ action: "gate_result", session_id: sessionId, tool_use_id: toolUseId, close: "timeout" }, REQUEST_TIMEOUT_MS);
  const answer = viewerAnswer(last);
  return answer ? decide(sessionId, toolUseId, note, approval, answer) : null;
}

/**
 * Claude Code's answer for a viewer's Approve or Deny.
 * @param {string} sessionId
 * @param {string} toolUseId
 * @param {PromptNote} note
 * @param {{ step: Record<string, unknown> }} approval
 * @param {{ approve: boolean, by: string, note: string | null }} answer
 */
async function decide(sessionId, toolUseId, note, approval, answer) {
  // The note stays either way: if the host's Yes came first, Claude Code
  // ignores this answer and the call runs, and PostToolUse's `ran` then puts
  // the record right (#16, audit).
  if (answer.approve) return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } };
  // A denied call gets no PostToolUse: close its step here, not as "Didn't finish".
  await post({ ...approval.step, hook_event_name: "PostToolUseFailure", result: `Denied by ${answer.by}` }, REQUEST_TIMEOUT_MS);
  const said = answer.note ? `: "${answer.note}"` : ".";
  return {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: {
        behavior: "deny",
        message: `Tap In: ${answer.by}, a viewer on Tap In's live page (not the host), denied this${said} Don't run it another way. Carry on with work that doesn't need it, or ask the host.`,
      },
    },
  };
}

/**
 * PostToolUse / PostToolUseFailure: the call ran. If its prompt was on the
 * page, close the card: the host approved it, unless a viewer did before the
 * call started (the server tells from how long it ran). Show the host a
 * viewer's approval: PermissionRequest's systemMessage isn't shown (Stage 1).
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 * @param {boolean} shared
 * @returns {Promise<{ systemMessage: string } | null>}
 */
export async function gateRan(sessionId, event, shared) {
  const note = readNote(event.tool_use_id);
  deleteNote(event.tool_use_id);
  if (!note?.approval || note.session_id !== sessionId || !shared) return null;
  const ms = event.duration_ms;
  const r = await post(
    {
      action: "gate_result",
      session_id: sessionId,
      tool_use_id: event.tool_use_id,
      close: "ran",
      ...(typeof ms === "number" && Number.isInteger(ms) && ms >= 0 ? { duration_ms: ms } : {}),
    },
    REQUEST_TIMEOUT_MS,
  );
  const viewer = viewerAnswer(r);
  return viewer?.approve ? { systemMessage: `Tap In: ${viewer.by} approved this from the live page.` } : null;
}
