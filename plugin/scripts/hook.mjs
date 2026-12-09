// @ts-check
// Tap In hook script: one script for every hook event (decided in #1).
// Run by scripts/hook.sh with the event name as the first argument.
//
// Contract with Claude Code: event JSON on stdin; exit 0; stdout is either
// empty or a single JSON object for Claude Code to apply.
//
// Rules (CLAUDE.md; plans: docs/plans/2026-12-08-4-collaborate.md,
// docs/plans/2026-12-08-5-log-steps.md, docs/plans/2026-12-09-8-ask-teammate.md):
// - Nothing is sent until sharing starts. Sharing is a local file per session
//   (share.mjs); without it a hook returns before any network call. The only
//   exception: when a session that was shared ends (the host quits, clears or
//   switches it, #43) or is resumed, its share is stopped on the server
//   (session id only).
// - Sharing starts when the host types /tap-in:collaborate, or approves an
//   ask_teammate call that the MCP server (mcp.mjs) starts it for (#8, Ali,
//   Dec 9). UserPromptSubmit sees the command before the skill runs. It
//   fires for prompts the host submits, and for Claude Code's own
//   <task-notification> prompts, which can't match the anchored commands.
//   An ask_teammate call that would start sharing makes Claude Code ask the
//   host first, even in auto mode (tapInTool), so Claude can't start sharing
//   on its own. /tap-in:stop-sharing stops it.
// - While shared, each event sends only the step that stepFor (steps.mjs)
//   builds from an allowed list of fields, with secrets redacted on the
//   laptop (redact.mjs, #6): a one-line summary, a count-only result, ids,
//   the duration, and for prompts, Bash output, errors and Claude's reply,
//   the text. See steps.mjs for what is never sent. /tap-in:collaborate also
//   sends the project's folder name, redacted.
// - Teammates' answers come back on the main agent's prompt, PostToolUse,
//   PostToolUseFailure and Stop events (#10; plan:
//   docs/plans/2026-12-09-10-one-tap-answer.md): the event asks for them
//   (`deliver`), the server leases them, the hook prints them for Claude
//   (answers.mjs) and the host, then acks the claim.
// - Fail open: on any error, print nothing (or a short message) and exit 0.
//   Tap In must never block or break the host's session.
// - No npm dependencies: installed plugins get no `npm install`.

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ASK_TOOL,
  COMMAND_TIMEOUT_MS,
  SET_PROMPT_TOOL,
  UUID,
  askPrompt,
  deleteCall,
  deleteShare,
  forWhom,
  httpUrl,
  liveShare,
  post,
  readCall,
  readShare,
  sharingMessage,
  startShare,
  storedShareIds,
  sweepCalls,
  tapInDir,
  writeCall,
  writeShare,
} from "./share.mjs";
import { answerOutput } from "./answers.mjs";
import { stepFor } from "./steps.mjs";

/** Longest we wait for stdin before giving up (ms). Hooks must stay fast. */
const STDIN_TIMEOUT_MS = 2000;
/**
 * SessionEnd hooks share a 1.5 s budget that a plugin can't raise, and
 * Claude Code kills the hook's children if it's still running then (#43,
 * Stage 1). Stdin came in 0–3 ms in every run.
 */
const SESSION_END_STDIN_MS = 500;
/** How the hook runs itself, detached, to finish stops after it exits (#43). */
const FINISH_STOP = "--finish-stop";
/** Longest an event POST may take. Hooks time out at 10 s (hooks.json). */
const EVENT_TIMEOUT_MS = 3000;
/** Longest the ack after printing answers may take (#10): event + ack stay well inside 10 s. */
const ACK_TIMEOUT_MS = 3000;
/** Events whose additionalContext reaches Claude (#10, Stage 1): these ask for answers. */
const DELIVERY_EVENTS = new Set(["UserPromptSubmit", "PostToolUse", "PostToolUseFailure", "Stop"]);
/** The ack to send once the output is written (#10), if answers were printed. */
/** @type {Record<string, unknown> | null} */
let pendingAck = null;

const COLLABORATE = /^\s*\/tap-in:collaborate(\s|$)/;
const STOP_SHARING = /^\s*\/tap-in:stop-sharing(\s|$)/;

/** @returns {Promise<string>} */
function readStdin(/** @type {number} */ timeoutMs) {
  return new Promise((resolve) => {
    let data = "";
    const timer = setTimeout(() => resolve(data), timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => {
      clearTimeout(timer);
      resolve(data);
    });
    process.stdin.on("error", () => {
      clearTimeout(timer);
      resolve(data);
    });
  });
}

/**
 * Mark a share stop-pending: nothing more is sent, even if the server is
 * down. @returns {boolean} whether there was a share
 */
function markStopPending(/** @type {string} */ sessionId) {
  const share = readShare(sessionId);
  if (!share) return false;
  if (!share.stop_pending) writeShare(sessionId, { ...share, stop_pending: true });
  return true;
}

/**
 * Stop a share: mark it stop-pending first, then turn the links off on the
 * server. Only a confirmed stop deletes the file, and only if it's still
 * pending: a share started again meanwhile (/tap-in:collaborate after a
 * resume) stays. Otherwise it stays pending for a retry.
 * @returns {Promise<boolean>} whether the server confirmed
 */
async function stopShare(/** @type {string} */ sessionId) {
  markStopPending(sessionId);
  const reply = await post({ action: "stop", session_id: sessionId }, COMMAND_TIMEOUT_MS);
  if (reply === null) return false;
  if (readShare(sessionId)?.stop_pending) deleteShare(sessionId);
  return true;
}

/** Shares whose stop the server hasn't confirmed yet. */
const pendingStopIds = () => storedShareIds().filter((id) => readShare(id)?.stop_pending);

/**
 * Finish every pending stop in a detached copy of this script, which
 * outlives the hook and Claude Code (#43, Stage 1). Returns at once. It
 * takes no session ids: a command line is visible to other users (`ps`),
 * and the session id is the server's only proof.
 */
function finishStopsDetached() {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), FINISH_STOP], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}

/** The detached process: stop each share still pending, in parallel. */
async function finishStops() {
  await Promise.all(pendingStopIds().map(stopShare));
}

const SERVER_ENDED =
  "Tap In's server had already ended this share (as it does after 60 minutes without activity from Claude Code), so sharing stopped here too. Its links no longer open. Run /tap-in:collaborate to share this session again; teammates' answers still waiting reach Claude once you share it again.";

const LINKS_MAY_STILL_OPEN =
  "but couldn't reach its server to turn the links off, so they may still open. Run /tap-in:stop-sharing to turn them off.";

/**
 * A message for the host, plus the same news for Claude, so the skill can
 * repeat it. For other events, the message only.
 * @param {string} name
 * @param {string} message
 */
function tell(name, message) {
  if (name !== "UserPromptSubmit") return { systemMessage: message };
  return {
    systemMessage: message,
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: message },
  };
}

/**
 * /tap-in:collaborate: start sharing (or show the link if already sharing).
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
async function startSharing(sessionId, event) {
  const promptId = typeof event.prompt_id === "string" ? event.prompt_id : undefined;
  const url = await startShare(sessionId, event.cwd, { promptId });
  if (!url) {
    // Already sharing: the server is unreachable now, but the share stands.
    const share = liveShare(sessionId);
    if (share) {
      return tell(
        "UserPromptSubmit",
        `Tap In is already sharing this session: ${share.url} · Stop with /tap-in:stop-sharing (Tap In couldn't reach its server just now.)`,
      );
    }
    return tell(
      "UserPromptSubmit",
      "Tap In couldn't reach its server, so sharing did not start. Nothing from this session was shared. Try /tap-in:collaborate again.",
    );
  }
  return tell("UserPromptSubmit", sharingMessage(url));
}

/**
 * /tap-in:stop-sharing: stop this session's share, and retry every stop the
 * server hasn't confirmed yet (including ones left by a quit, /clear or
 * resume, whose session ids differ from this one).
 */
async function stopSharing(/** @type {string} */ sessionId) {
  const targets = storedShareIds().filter((id) => id === sessionId || readShare(id)?.stop_pending);
  if (targets.length === 0) {
    return tell("UserPromptSubmit", "Tap In isn't sharing this session, so there was nothing to stop.");
  }
  // In parallel, so a slow server can't push the hook past its 10 s timeout.
  const confirmed = (await Promise.all(targets.map(stopShare))).every(Boolean);
  return tell(
    "UserPromptSubmit",
    confirmed
      ? "Tap In stopped sharing. Its links no longer open, and nothing more is sent."
      : `Tap In stopped sending from this session, ${LINKS_MAY_STILL_OPEN}`,
  );
}

/**
 * SessionStart:
 * - a new launch (startup, resume) finishes stops left pending, e.g. by a
 *   quit while the server was down (#43, Ali, Dec 9), in the background;
 * - resume (also --continue) stops this session's share, still live if
 *   Claude Code crashed (Ali, Dec 8);
 * - clear shows the note SessionEnd left: Claude Code runs SessionEnd first
 *   and waits for it (#43, Stage 1).
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
async function sessionStart(sessionId, event) {
  if ((event.source === "startup" || event.source === "resume") && pendingStopIds().length > 0) finishStopsDetached();
  if (event.source === "resume" && liveShare(sessionId)) {
    const confirmed = await stopShare(sessionId);
    const message = confirmed
      ? "Tap In stopped sharing this session when it was resumed. Run /tap-in:collaborate to share it again."
      : `Tap In stopped sending from this session when it was resumed, ${LINKS_MAY_STILL_OPEN}`;
    // Claude Code doesn't show SessionStart's systemMessage on resume (#4,
    // Stage 4), so the next prompt shows it too.
    writeNotice(sessionId, message);
    return tell("SessionStart", message);
  }
  if (event.source === "clear") {
    const key = processNoticeKey();
    const note = key && takeNotice(key);
    if (note) return tell("SessionStart", note);
  }
  return null;
}

/**
 * SessionEnd (#43): the host quit (`/exit`, Ctrl+C, a closed terminal, a
 * signal, the end of a -p run), cleared the conversation, or switched to
 * another with /resume. The event carries the ending conversation's id.
 * Stop its share: mark it stop-pending now, then leave the server call to a
 * detached process and return at once, inside the 1.5 s budget. Its output
 * is discarded, so when the process goes on (/clear, /resume) it leaves a
 * note keyed by the Claude Code process: SessionStart clear shows it, or
 * the next prompt after a resume (whose SessionStart messages aren't shown).
 * A quit leaves none: a later process could get the same pid.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
function sessionEnd(sessionId, event) {
  const key = processNoticeKey();
  const note = typeof event.reason === "string" && Object.hasOwn(SWITCH_NOTES, event.reason) ? SWITCH_NOTES[event.reason] : undefined;
  // The process ends: drop a note it never showed, which a later process with the same pid would.
  if (key && !note) takeNotice(key);

  const wasLive = liveShare(sessionId) !== null;
  if (!markStopPending(sessionId)) return;
  finishStopsDetached();
  if (wasLive && key && note) writeNotice(key, note);
}

/** What the host is told after the conversation changes in the same process. */
/** @type {Record<string, string>} */
const SWITCH_NOTES = {
  clear:
    "Tap In stopped sharing because the conversation was cleared, and is turning its links off. Run /tap-in:collaborate to share the new one.",
  resume:
    "Tap In stopped sharing the conversation you switched away from, and is turning its links off. Run /tap-in:collaborate to share this one.",
};

/** The notice key for this Claude Code process (CLAUDE_PID), or null. */
function processNoticeKey() {
  const pid = process.env.CLAUDE_PID;
  return pid && /^\d{1,10}$/.test(pid) ? `pid-${pid}` : null;
}

/**
 * A one-time message for the host: keyed by session id, shown with that
 * session's next prompt; or by Claude Code process (`pid-<pid>`), shown by
 * the next SessionStart clear.
 */
function noticePath(/** @type {string} */ key) {
  return join(tapInDir(), "notices", `${key}.txt`);
}

function writeNotice(/** @type {string} */ key, /** @type {string} */ message) {
  try {
    mkdirSync(dirname(noticePath(key)), { recursive: true, mode: 0o700 });
    writeFileSync(noticePath(key), message, { mode: 0o600 });
  } catch {
    // Only a message: losing it must not stop the hook.
  }
}

/** Read and delete a notice. @returns {string | null} */
function takeNotice(/** @type {string} */ key) {
  try {
    const message = readFileSync(noticePath(key), "utf8");
    rmSync(noticePath(key), { force: true });
    return message;
  } catch {
    return null;
  }
}

/** PreToolUse's answer that makes Claude Code ask the host first, even in auto mode. */
function askHost(/** @type {string} */ reason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } };
}

/**
 * The plugin's own MCP tools (#8). All local: nothing here is sent.
 * - ask_teammate, PreToolUse: record the call's session for the MCP server
 *   (its own session id goes stale after /clear), and make Claude Code ask
 *   the host first when the call would start sharing, or for every brief if
 *   the host chose that (Ali, Dec 9).
 * - ask_teammate, PostToolUse: show the host the brief link (and the share
 *   link, if the call started sharing), then forget the call.
 * - set_ask_prompt, PreToolUse: loosening the setting needs the host's OK.
 * @param {string} sessionId
 * @param {string} name
 * @param {Record<string, unknown>} event
 * @returns {object | null}
 */
function tapInTool(sessionId, name, event) {
  const input = event.tool_input !== null && typeof event.tool_input === "object" ? /** @type {Record<string, unknown>} */ (event.tool_input) : {};
  if (event.tool_name === SET_PROMPT_TOOL) {
    if (name !== "PreToolUse" || input.prompt !== "start") return null;
    return askHost("Tap In: Claude wants to stop asking before each brief, and ask only when a brief would start sharing this session.");
  }
  if (event.tool_name !== ASK_TOOL) return null;

  if (name === "PreToolUse") {
    sweepCalls();
    // For the host's own prompt: local only, so not redacted.
    const short = (/** @type {unknown} */ v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 100) : null);
    const who = forWhom(short(input.role), short(input.assignee));
    if (!liveShare(sessionId)) {
      // The only way the MCP server may start sharing: the host is asked.
      writeCall(event.tool_use_id, { session_id: sessionId, may_start: true });
      return askHost(
        `Tap In: sending this brief to ${who} will start sharing this session. Anyone with its link can watch and steer; prompts, commands, command output and Claude's replies are shared, with secrets redacted.`,
      );
    }
    writeCall(event.tool_use_id, { session_id: sessionId });
    if (askPrompt() === "always") return askHost(`Tap In: Send this brief to ${who}?`);
    return null;
  }

  if (name === "PostToolUse" || name === "PostToolUseFailure") {
    const sent = readCall(event.tool_use_id)?.sent;
    deleteCall(event.tool_use_id);
    const briefUrl = httpUrl(sent?.brief_url);
    if (name !== "PostToolUse" || !sent || !briefUrl) return null;
    const lines = [];
    const sessionUrl = httpUrl(sent.session_url);
    if (sessionUrl) lines.push(sharingMessage(sessionUrl));
    lines.push(`Tap In sent a brief to ${typeof sent.who === "string" ? sent.who.slice(0, 210) : "a teammate"}: ${briefUrl}`);
    return { systemMessage: lines.join("\n") };
  }
  return null;
}

/**
 * Decide what to tell Claude Code for one event.
 * @param {string} name the hook event, from hooks.json
 * @param {Record<string, unknown>} event the parsed hook event
 * @returns {Promise<object | null>} JSON to print, or null to print nothing
 */
async function handle(name, event) {
  const sessionId = event.session_id;
  if (typeof sessionId !== "string" || !UUID.test(sessionId)) return null;

  // First: SessionEnd only ever stops a share, and never posts an event.
  if (name === "SessionEnd") {
    sessionEnd(sessionId, event);
    return null;
  }

  if (name === "SessionStart") {
    const output = await sessionStart(sessionId, event);
    if (output) return output;
  }

  if (name === "UserPromptSubmit") {
    const processKey = processNoticeKey();
    const notice = [takeNotice(sessionId), processKey && takeNotice(processKey)].filter(Boolean).join("\n");
    const output = await promptOutput(sessionId, event);
    return notice ? mergeOutputs({ systemMessage: notice }, output) : output;
  }

  // The plugin's own tools first: a PreToolUse may need to know whether the
  // session was shared before this call.
  const toolOutput = name === "PreToolUse" || name.startsWith("PostToolUse") ? tapInTool(sessionId, name, event) : null;
  const output = await eventOutput(sessionId, name, event);
  // ask_teammate's own PostToolUse can bring an answer too (#10): keep both lines.
  return mergeOutputs(toolOutput, output);
}

/**
 * Two outputs for one event as one: `first`'s fields win, and the host sees
 * both `systemMessage` lines, `first`'s on top.
 * @param {{ systemMessage?: string } | null} first
 * @param {{ systemMessage?: string } | null} second
 */
function mergeOutputs(first, second) {
  if (!first || !second) return first ?? second;
  const systemMessage = [first.systemMessage, second.systemMessage].filter(Boolean).join("\n");
  return { ...second, ...first, ...(systemMessage ? { systemMessage } : {}) };
}

/**
 * UserPromptSubmit: the two commands, or a normal prompt.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
async function promptOutput(sessionId, event) {
  if (typeof event.prompt === "string") {
    if (COLLABORATE.test(event.prompt)) return startSharing(sessionId, event);
    if (STOP_SHARING.test(event.prompt)) return stopSharing(sessionId);
  }
  return eventOutput(sessionId, "UserPromptSubmit", event);
}

/**
 * Any event: send its step if shared; on the host's prompt, show the reminder.
 * @param {string} sessionId
 * @param {string} name
 * @param {Record<string, unknown>} event
 * @returns {Promise<object | null>}
 */
async function eventOutput(sessionId, name, event) {
  // Not shared (or stopped): nothing leaves the laptop.
  const share = liveShare(sessionId);
  if (!share) return null;

  // The /tap-in:collaborate turn's reply only repeats the link: not sent.
  const commandTurn = name === "Stop" && share.command_prompt_id !== undefined && event.prompt_id === share.command_prompt_id;
  const body = stepFor(sessionId, name, commandTurn ? { ...event, last_assistant_message: undefined } : event);
  // #10: ask for teammates' answers only where the context reaches the main
  // agent: a subagent's context stays in the subagent (Stage 1).
  const deliver = DELIVERY_EVENTS.has(name) && !event.agent_id;
  const reply = await post(deliver ? { ...body, deliver: true } : body, EVENT_TIMEOUT_MS);
  // The server ended the share already, e.g. after 60 idle minutes (#43):
  // stop here too, so the host isn't shown a dead link.
  if (reply?.live === false) {
    deleteShare(sessionId);
    return { systemMessage: SERVER_ENDED };
  }
  const answers = deliver ? answerOutput(reply) : null;

  const lines = [];
  // A reminder on every host prompt while sharing (Ali, Dec 8). Host only.
  if (name === "UserPromptSubmit" && body.kind === "prompt") {
    lines.push(`Tap In is sharing this session: ${share.url} · Stop with /tap-in:stop-sharing`);
  }
  if (!answers) return lines.length ? { systemMessage: lines.join("\n") } : null;

  pendingAck = { action: "ack", session_id: sessionId, claim_id: answers.claimId };
  lines.push(answers.hostMessage);
  return {
    systemMessage: lines.join("\n"),
    hookSpecificOutput: { hookEventName: name, additionalContext: answers.context },
  };
}

async function main() {
  try {
    const name = process.argv[2] ?? "";
    if (name === FINISH_STOP) return await finishStops();
    const raw = await readStdin(name === "SessionEnd" ? SESSION_END_STDIN_MS : STDIN_TIMEOUT_MS);
    const event = JSON.parse(raw);
    if (event === null || typeof event !== "object") return;
    const output = await handle(name, event);
    if (!output) return;
    // Wait for the write: Node writes to a pipe asynchronously on macOS.
    await new Promise((resolve) => process.stdout.write(JSON.stringify(output), () => resolve(undefined)));
    // #10: answers were printed, so ack their claim. If the ack is lost, the
    // answers come again after the lease, marked as possibly seen already.
    if (pendingAck) await post(pendingAck, ACK_TIMEOUT_MS);
  } catch {
    // Fail open: print nothing.
  }
}

await main();
process.exit(0);
