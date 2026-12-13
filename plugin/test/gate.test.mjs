// @ts-check
// Synced permission prompts (#16): while shared, the PreToolUse hook notes
// each call and forces a prompt for Tap In's hard-to-undo list; the
// PermissionRequest hook shows the prompt on the live page and waits for a
// viewer, the host or the time limit; PostToolUse closes the card. Only
// allowed fields are sent, redacted.
//
// A local HTTP listener stands in for the Edge Function. TAP_IN_HOME points
// at a temp folder. All data is fake. Kept apart from hook.test.mjs.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { unwrap } from "./blocks.mjs";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_GATED, approvalFor, gatedBy, gatedPatterns } from "../scripts/gate.mjs";
import { sendLog, sendersDone } from "./senders.mjs";

const hookMjs = process.env.TAP_IN_HOOK_UNDER_TEST || fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url));
const hooksJson = fileURLToPath(new URL("../hooks/hooks.json", import.meta.url));

const SESSION = "00000000-0000-4000-8000-000000000016";
const CWD = "/tmp/tap-in-test/fake-user/demo-app";
const PROMPT_ID = "00000000-0000-4000-8000-0000000016f1";
const FAKE_URL = "http://localhost:5173/s/fake-share-token-0016";
const PUSH = "git push origin main";
const ASK_TOOL = "mcp__plugin_tap-in_tapin__ask_teammate";

/** Fake keys, built at runtime (CLAUDE.md, Rules). */
const fakeKey = () => "sk-ant-api03-" + "q".repeat(93) + "AA";

// ---------------------------------------------------------------------------
// The fake Edge Function
// ---------------------------------------------------------------------------

/** @type {Record<string, any>[]} */
let requests = [];
/** Replies to gate_result polls, in order; the last one repeats. */
/** @type {Record<string, unknown>[]} */
let polls = [{ status: "open", answer: null, note: null, answered_by: null, closed_reason: null }];
/** Replies to closes, by kind ("timeout", "ran", "stopped"); default: cancelled. */
/** @type {Record<string, Record<string, unknown>>} */
let closeReplies = {};
/** gate_result answers 500. */
let pollsFail = false;
/** How long `gate` takes to answer (ms). */
let gateDelayMs = 0;
let pollCount = 0;

const OPEN = { status: "open", answer: null, note: null, answered_by: null, closed_reason: null };
const answered = (/** @type {string} */ answer, /** @type {string} */ by, /** @type {string | null} */ note = null) => ({
  status: "answered",
  answer,
  note,
  answered_by: by,
  closed_reason: null,
});

const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    requests.push(body);
    const send = (/** @type {number} */ status, /** @type {unknown} */ reply) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(reply));
    if (body.action === "gate") {
      setTimeout(() => send(200, { decision_id: "11111111-1111-4111-8111-111111111111", reused: false }), gateDelayMs);
      return;
    }
    if (body.action === "gate_result") {
      if (body.close) return send(200, closeReplies[body.close] ?? { ...OPEN, status: "cancelled" });
      if (pollsFail) return send(500, { error: "server error" });
      const reply = polls[Math.min(pollCount, polls.length - 1)];
      pollCount++;
      return send(200, reply);
    }
    return send(200, {});
  });
});
let serverUrl = "";
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  serverUrl = `http://127.0.0.1:${addr.port}/functions/v1/hook`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

let home = "";
afterEach(() => {
  requests = [];
  polls = [OPEN];
  closeReplies = {};
  pollsFail = false;
  gateDelayMs = 0;
  pollCount = 0;
  if (home) rmSync(home, { recursive: true, force: true });
  home = "";
});

function freshHome() {
  home = mkdtempSync(join(tmpdir(), "tap-in-gate-"));
  return home;
}
function seedShare() {
  mkdirSync(join(home, "sharing"), { recursive: true });
  writeFileSync(join(home, "sharing", `${SESSION}.json`), JSON.stringify({ url: FAKE_URL, started_at: "2026-12-09T00:00:00.000Z" }));
}
const notes = () => (existsSync(join(home, "prompts")) ? readdirSync(join(home, "prompts")) : []);

/**
 * Run the hook script. `onSpawn` gets the child, e.g. to send it SIGTERM.
 * @param {string} name
 * @param {Record<string, unknown>} event
 * @param {{ env?: Record<string, string>, onSpawn?: (child: import("node:child_process").ChildProcess) => void }} [opts]
 * @returns {Promise<{ status: number | null, stdout: string, stderr: string, ms: number }>}
 */
function runHook(name, event, { env = {}, onSpawn } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const tapInHome = home || freshHome();
    const child = spawn(process.execPath, [hookMjs, name], {
      env: {
        ...process.env,
        TAP_IN_HOME: tapInHome,
        // #107: so the requests a hook leaves to its detached sender are in before the test looks.
        TAP_IN_SEND_LOG: sendLog(tapInHome),
        CLAUDE_PLUGIN_OPTION_SERVER_URL: serverUrl,
        CLAUDE_PLUGIN_OPTION_GATED_COMMANDS: "",
        TAP_IN_GATE_WAIT_MS: "2000",
        TAP_IN_GATE_POLL_MS: "40",
        ...env,
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    const killer = setTimeout(() => child.kill("SIGKILL"), 15000);
    child.on("close", (status) => {
      clearTimeout(killer);
      const ms = Date.now() - started;
      sendersDone(sendLog(tapInHome)).then(() => resolve({ status, stdout, stderr, ms }));
    });
    child.stdin.end(JSON.stringify(event));
    onSpawn?.(child);
  });
}

/** A Bash call's events: its PreToolUse, its prompt, and its PostToolUse. */
function bash(/** @type {string} */ command, /** @type {Record<string, unknown>} */ extra = {}, toolUseId = "toolu_gate_1") {
  const base = { session_id: SESSION, cwd: CWD, prompt_id: PROMPT_ID, permission_mode: "default", ...extra };
  const tool_input = { command, description: "Push the branch" };
  return {
    pre: { ...base, hook_event_name: "PreToolUse", tool_name: "Bash", tool_input, tool_use_id: toolUseId },
    prompt: { ...base, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input, permission_suggestions: [] },
    post: { ...base, hook_event_name: "PostToolUse", tool_name: "Bash", tool_input, tool_use_id: toolUseId, tool_response: { stdout: "" }, duration_ms: 5 },
  };
}

const gateRequests = () => requests.filter((r) => r.action === "gate");
const closes = () => requests.filter((r) => r.action === "gate_result" && r.close).map((r) => r.close);

// ---------------------------------------------------------------------------
// The list
// ---------------------------------------------------------------------------

test("gatedBy: fragments match anywhere, at word edges, any case and spacing", () => {
  assert.equal(gatedBy("git push origin main", DEFAULT_GATED), "git push");
  assert.equal(gatedBy("cd web && git   push --force", DEFAULT_GATED), "git push");
  assert.equal(gatedBy("GIT PUSH", DEFAULT_GATED), "git push");
  assert.equal(gatedBy("rm -rf build", DEFAULT_GATED), "rm -rf");
  assert.equal(gatedBy("psql -c 'DROP TABLE users'", DEFAULT_GATED), "drop table");
  assert.equal(gatedBy("npx supabase db push", DEFAULT_GATED), "supabase db push");
  assert.equal(gatedBy("npm run db:migrate", DEFAULT_GATED), "db:migrate");
  assert.equal(gatedBy("git pushx", DEFAULT_GATED), null, "not inside a longer word");
  assert.equal(gatedBy("legit push", DEFAULT_GATED), null, "not the end of a longer word");
  assert.equal(gatedBy("git status && npm test", DEFAULT_GATED), null);
  assert.equal(gatedBy("rm notes.txt", DEFAULT_GATED), null);
  assert.equal(gatedBy(undefined, DEFAULT_GATED), null);
});

test("gatedPatterns: empty means Tap In's list, `none` means none, otherwise the host's", () => {
  assert.deepEqual(gatedPatterns({}), DEFAULT_GATED);
  assert.deepEqual(gatedPatterns({ CLAUDE_PLUGIN_OPTION_GATED_COMMANDS: "  " }), DEFAULT_GATED);
  assert.deepEqual(gatedPatterns({ CLAUDE_PLUGIN_OPTION_GATED_COMMANDS: "None" }), []);
  assert.deepEqual(gatedPatterns({ CLAUDE_PLUGIN_OPTION_GATED_COMMANDS: "make deploy, ,fly deploy " }), ["make deploy", "fly deploy"]);
});

test("hooks.json: PermissionRequest outlasts the 3- and 5-minute waits; PreToolUse stays short", () => {
  const hooks = JSON.parse(readFileSync(hooksJson, "utf8")).hooks;
  const timeout = (/** @type {string} */ name) => hooks[name][0].hooks[0].timeout;
  assert.equal(timeout("PermissionRequest"), 360);
  // #17: Claude's questions wait 5 minutes, the longest.
  assert.ok(timeout("PermissionRequest") * 1000 > 300_000 + 4 * 3000 + 1000, "the wait, the last requests and a margin fit");
  assert.equal(timeout("PreToolUse"), 10);
  assert.deepEqual(hooks.PermissionRequest[0].hooks[0].args, ["PermissionRequest"]);
});

// ---------------------------------------------------------------------------
// Not shared: nothing
// ---------------------------------------------------------------------------

test("not shared: no forced prompt, no note, nothing sent, and a prompt stays terminal-only", async () => {
  freshHome();
  const e = bash(PUSH);
  const pre = await runHook("PreToolUse", e.pre);
  assert.equal(pre.status, 0, pre.stderr);
  assert.equal(pre.stdout, "");
  assert.deepEqual(notes(), []);
  const prompt = await runHook("PermissionRequest", e.prompt);
  assert.equal(prompt.stdout, "");
  assert.equal(requests.length, 0);
});

// ---------------------------------------------------------------------------
// PreToolUse
// ---------------------------------------------------------------------------

test("shared: a command on the list is asked about, even in auto mode", async () => {
  freshHome();
  seedShare();
  const r = await runHook("PreToolUse", bash(PUSH, { permission_mode: "auto" }).pre);
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.permissionDecision, "ask");
  assert.match(out.permissionDecisionReason, /`git push` is on the hard-to-undo list/);
  assert.match(out.permissionDecisionReason, /viewer on the live page/);
  assert.equal(notes().length, 1, "the call is noted for its prompt");
  assert.ok(requests.some((q) => q.action === "event" && q.hook_event_name === "PreToolUse"), "its step is still posted");
});

test("shared: other commands aren't asked about, but are noted", async () => {
  freshHome();
  seedShare();
  const r = await runHook("PreToolUse", bash("npm test").pre);
  assert.equal(r.stdout, "");
  assert.equal(notes().length, 1);
});

test("the host's list replaces Tap In's; `none` turns it off", async () => {
  freshHome();
  seedShare();
  const own = { CLAUDE_PLUGIN_OPTION_GATED_COMMANDS: "make deploy" };
  assert.match((await runHook("PreToolUse", bash("make deploy").pre, { env: own })).stdout, /"ask"/);
  assert.equal((await runHook("PreToolUse", bash(PUSH, {}, "toolu_gate_2").pre, { env: own })).stdout, "");
  const off = { CLAUDE_PLUGIN_OPTION_GATED_COMMANDS: "none" };
  assert.equal((await runHook("PreToolUse", bash(PUSH, {}, "toolu_gate_3").pre, { env: off })).stdout, "");
});

// ---------------------------------------------------------------------------
// PermissionRequest: the wait
// ---------------------------------------------------------------------------

test("a viewer's Approve allows the call; PostToolUse closes the card and tells the host", async () => {
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  polls = [OPEN, OPEN, answered("approve", "Noor")];
  const r = await runHook("PermissionRequest", e.prompt);
  assert.deepEqual(JSON.parse(r.stdout), { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });

  const [gate] = gateRequests();
  assert.equal(gate.tool_use_id, "toolu_gate_1", "matched to its call through the note");
  assert.equal(gate.question, `Run \`${PUSH}\`?`);
  assert.equal(gate.brief.undo, "hard");
  // #112: the reason names Tap In's list, the match, and why it's asked even in auto mode.
  assert.equal(gate.brief.why_you, "It’s on Tap In’s list (matched `git push`), so the host is asked even in auto mode.");
  assert.deepEqual(gate.brief.evidence, [{ title: "Command", body: PUSH }]);
  assert.equal(gate.brief.does, "Push the branch", "Claude's description, as what it does (#80)");
  assert.equal(gate.wait_s, 10, "the shortest wait the server takes");

  requests = [];
  closeReplies = { ran: answered("approve", "Noor") }; // the viewer's answer came before the call started
  const post = await runHook("PostToolUse", e.post);
  assert.deepEqual(closes(), ["ran"]);
  assert.equal(requests.find((q) => q.close === "ran")?.duration_ms, 5, "sends how long the call ran");
  // #80: a cyan block, like a viewer's note.
  assert.equal(unwrap(JSON.parse(post.stdout).systemMessage), "Noor · approved this on Tap In's live page");
  assert.deepEqual(notes(), [], "the note is gone");
});

test("a viewer's Deny denies the call with their name and note, labelled, and closes its step", async () => {
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  polls = [answered("reject", "No\u001b[31mor", "Not on a Friday.")];
  const r = await runHook("PermissionRequest", e.prompt);
  const decision = JSON.parse(r.stdout).hookSpecificOutput.decision;
  assert.equal(decision.behavior, "deny");
  assert.match(decision.message, /^Tap In: No\[31mor, a viewer on Tap In's live page \(not the host\), denied this: "Not on a Friday\."/);
  assert.doesNotMatch(decision.message, /\u001b/, "control characters are stripped");
  assert.match(decision.message, /Don't run it another way/);
  const step = requests.find((q) => q.action === "event" && q.hook_event_name === "PostToolUseFailure");
  assert.equal(step?.tool_use_id, "toolu_gate_1");
  assert.match(step?.result, /^Denied by No\[31mor$/);
});

test("the host's Yes came first, then a viewer answered: PostToolUse puts the record right", async () => {
  // Claude Code ignores the hook's late answer and runs the call (Stage 1).
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  polls = [answered("reject", "Noor", "Not now.")];
  assert.match((await runHook("PermissionRequest", e.prompt)).stdout, /"deny"/);
  requests = [];
  closeReplies = { ran: { status: "answered", answer: "approve", note: null, answered_by: null, closed_reason: "terminal" } };
  const post = await runHook("PostToolUse", e.post);
  assert.deepEqual(closes(), ["ran"], "the note survived the deny, so the card is closed");
  assert.doesNotMatch(post.stdout, /approved this on Tap In's live page/, "the host approved it, not Noor");
  assert.deepEqual(notes(), []);
});

test("approvalFor fails closed: if redaction throws, nothing is prepared to send", () => {
  const throws = () => () => {
    throw new Error("fake redaction failure");
  };
  const event = JSON.parse(JSON.stringify(bash(PUSH).prompt));
  assert.equal(approvalFor(SESSION, { ...event, tool_use_id: "toolu_gate_1" }, "git push", throws), null);
});

/** approvalFor's reason for a prompt from the host's settings, not Tap In's list (#112). */
function reasonFor(/** @type {Record<string, unknown>} */ fields) {
  const { permission_suggestions: _, ...event } = JSON.parse(JSON.stringify(bash("npm test").prompt));
  return approvalFor(SESSION, { ...event, ...fields, tool_use_id: "toolu_gate_1" }, null)?.brief.why_you;
}

test("#112: a prompt from the host's settings says which one asked: the mode, or a rule", () => {
  const suggests = [{ type: "addRules", rules: [{ toolName: "Bash", ruleContent: "npm test:*" }], behavior: "allow", destination: "localSettings" }];
  assert.equal(reasonFor({ permission_mode: "default", permission_suggestions: suggests }), "Claude Code asks the host before anything they haven’t allowed (its default mode).");
  assert.equal(reasonFor({ permission_mode: "default", permission_suggestions: [] }), "Claude Code asks the host before anything they haven’t allowed (its default mode).");
  assert.equal(reasonFor({ permission_mode: "acceptEdits", permission_suggestions: suggests }), "Claude Code makes file edits on its own here, but asks the host before anything else they haven’t allowed.");
  assert.equal(reasonFor({ permission_mode: "auto", permission_suggestions: suggests }), "Claude Code’s auto mode asked the host to check this.");
  // Stage 1's spike: an explicit ask rule's prompt has no permission_suggestions, whatever the mode.
  for (const permission_mode of ["default", "acceptEdits", "bypassPermissions", undefined]) {
    assert.equal(reasonFor({ permission_mode }), "A rule in the host’s Claude Code settings asks before this runs.", String(permission_mode));
  }
  // Any other mode, or none: the plain line.
  for (const permission_mode of ["plan", "bypassPermissions", "someNewMode", undefined, 7]) {
    assert.equal(reasonFor({ permission_mode, permission_suggestions: suggests }), "Claude Code’s permission settings ask before this runs.", String(permission_mode));
  }
});

test("#112: Tap In's list comes first, whatever the mode or suggestions", () => {
  const event = JSON.parse(JSON.stringify(bash(PUSH, { permission_mode: "auto" }).prompt));
  const brief = approvalFor(SESSION, { ...event, tool_use_id: "toolu_gate_1" }, "git push")?.brief;
  assert.match(String(brief?.why_you), /^It’s on Tap In’s list \(matched `git push`\)/);
  assert.equal(brief?.undo, "hard");
  assert.equal(reasonFor({ permission_mode: "default" }) === brief?.why_you, false);
});

/** approvalFor for a Bash prompt whose description is `description` (#80). */
function approvalWith(/** @type {unknown} */ description) {
  const event = JSON.parse(JSON.stringify(bash(PUSH).prompt));
  event.tool_input.description = description;
  return approvalFor(SESSION, { ...event, tool_use_id: "toolu_gate_1" }, "git push");
}

test("a Bash prompt sends Claude's description as what it does (#80)", () => {
  const words = "Force-push main to origin, overwriting remote history (hard to undo once others fetch)";
  assert.equal(approvalWith(words)?.brief.does, words);
});

test("what it does is redacted, put on one line and cut to 2,000 characters (#80)", () => {
  const key = fakeKey();
  const redacted = approvalWith(`Push with ANTHROPIC_API_KEY=${key} set`)?.brief.does;
  assert.equal(typeof redacted, "string");
  assert.ok(!String(redacted).includes(key), "the key never leaves");
  assert.match(String(redacted), /\[REDACTED\]/);
  assert.equal(approvalWith("Push the branch\nand   tag it")?.brief.does, "Push the branch and tag it");
  // Sent whole up to 2,000: the page shows the first 300 and the rest on a click (Ali, Dec 11).
  assert.equal(approvalWith("d".repeat(400))?.brief.does, "d".repeat(400));
  const long = String(approvalWith("d".repeat(2100))?.brief.does);
  assert.equal(long.length, 2000);
  assert.ok(long.endsWith("…"));
});

test("#105: a description ending in \"Why: …\" sends what it does and why, apart", () => {
  const brief = approvalWith("Push the 3 sign-up commits to origin (undo means a revert). Why: the preview deploys from main.")?.brief;
  assert.equal(brief?.does, "Push the 3 sign-up commits to origin (undo means a revert).");
  assert.equal(brief?.why, "the preview deploys from main.");
  // No marker: what it does only, as before.
  assert.equal(approvalWith("Push the branch")?.brief.why, undefined);
  // A marker alone: the why only.
  const only = approvalWith("Why: the preview deploys from main.")?.brief;
  assert.equal(only?.does, undefined);
  assert.equal(only?.why, "the preview deploys from main.");
});

test("#105: the why is redacted before the split, on one line, and cut to 500 characters", () => {
  const key = fakeKey();
  const brief = approvalWith(`Push the branch. Why: ANTHROPIC_API_KEY=${key} must reach CI`)?.brief;
  assert.ok(!JSON.stringify(brief).includes(key), "the key never leaves");
  assert.match(String(brief?.why), /\[REDACTED\]/);
  // A key written straight after the marker is still redacted whole.
  assert.ok(!JSON.stringify(approvalWith(`Push. Why:${key}`)?.brief).includes(key));
  assert.equal(approvalWith("Push. Why: the tests\nneed   it")?.brief.why, "the tests need it");
  const long = String(approvalWith(`Push. Why: ${"w".repeat(600)}`)?.brief.why);
  assert.equal(long.length, 500);
  assert.ok(long.endsWith("…"));
});

test("no description, or a blank one, sends no what it does (#80)", () => {
  assert.equal(approvalWith(undefined)?.brief.does, undefined);
  assert.equal(approvalWith("   ")?.brief.does, undefined);
  assert.equal(approvalWith(42)?.brief.does, undefined);
});

test("nobody answers in time: the card closes and the prompt stays with the host", async () => {
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  const r = await runHook("PermissionRequest", e.prompt, { env: { TAP_IN_GATE_WAIT_MS: "300" } });
  assert.equal(r.stdout, "");
  assert.deepEqual(closes(), ["timeout"]);
  assert.ok(r.ms < 3000, `answered before its own limit (${r.ms} ms)`);
});

test("a viewer's answer that beats the time-out close still counts", async () => {
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  closeReplies = { timeout: answered("approve", "Noor") };
  const r = await runHook("PermissionRequest", e.prompt, { env: { TAP_IN_GATE_WAIT_MS: "200" } });
  assert.equal(JSON.parse(r.stdout).hookSpecificOutput.decision.behavior, "allow");
});

test("the host answers in the terminal first: the hook steps aside", async () => {
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  polls = [OPEN, { status: "answered", answer: "approve", note: null, answered_by: null, closed_reason: "terminal" }];
  const r = await runHook("PermissionRequest", e.prompt);
  assert.equal(r.stdout, "");
  assert.deepEqual(closes(), []);
});

test("sharing stops mid-wait: the hook steps aside", async () => {
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  polls = [{ live: false }];
  const r = await runHook("PermissionRequest", e.prompt);
  assert.equal(r.stdout, "");
  assert.ok(r.ms < 1500, `at once (${r.ms} ms)`);
});

test("the server goes down mid-wait: the hook gives up early and leaves the prompt", async () => {
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  pollsFail = true;
  const r = await runHook("PermissionRequest", e.prompt, { env: { TAP_IN_GATE_WAIT_MS: "60000" } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.ok(r.ms < 5000, `gave up after repeated failures (${r.ms} ms)`);
});

test("the host's No or Esc (SIGTERM): the card closes as stopped", async () => {
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  const r = await runHook("PermissionRequest", e.prompt, {
    env: { TAP_IN_GATE_WAIT_MS: "60000" },
    onSpawn: (child) => {
      const timer = setInterval(() => {
        if (pollCount > 0) {
          clearInterval(timer);
          child.kill("SIGTERM");
        }
      }, 10);
      child.on("close", () => clearInterval(timer));
    },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.deepEqual(closes(), ["stopped"]);
  assert.deepEqual(notes(), []);
});

test("the host's No while the card is being made still closes it", async () => {
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  gateDelayMs = 2000;
  const r = await runHook("PermissionRequest", e.prompt, {
    onSpawn: (child) => {
      const timer = setInterval(() => {
        if (requests.some((q) => q.action === "gate")) {
          clearInterval(timer);
          child.kill("SIGTERM");
        }
      }, 10);
      child.on("close", () => clearInterval(timer));
    },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(closes(), ["stopped"]);
});

test("the server can't be reached to create the card: the prompt stays terminal-only", async () => {
  freshHome();
  seedShare();
  const e = bash(PUSH);
  await runHook("PreToolUse", e.pre);
  const r = await runHook("PermissionRequest", e.prompt, { env: { CLAUDE_PLUGIN_OPTION_SERVER_URL: "http://127.0.0.1:9/functions/v1/hook" } });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
});

// ---------------------------------------------------------------------------
// Which prompts sync, and what's sent
// ---------------------------------------------------------------------------

test("a prompt with no noted call (no PreToolUse while shared) isn't synced", async () => {
  freshHome();
  seedShare();
  const r = await runHook("PermissionRequest", bash(PUSH).prompt);
  assert.equal(r.stdout, "");
  assert.equal(requests.length, 0);
});

test("a subagent's prompt syncs; it never matches the main agent's note", async () => {
  freshHome();
  seedShare();
  const sub = bash(PUSH, { agent_id: "a-fake-subagent", agent_type: "general-purpose" });
  await runHook("PreToolUse", sub.pre);
  const main = bash(PUSH).prompt;
  assert.equal((await runHook("PermissionRequest", main)).stdout, "");
  assert.equal(gateRequests().length, 0);
  polls = [answered("approve", "Noor")];
  assert.match((await runHook("PermissionRequest", sub.prompt)).stdout, /"allow"/);
  assert.equal(gateRequests()[0].tool_use_id, "toolu_gate_1");
});

test("Tap In's own tools stay terminal-only", async () => {
  freshHome();
  seedShare();
  const base = { session_id: SESSION, cwd: CWD, prompt_id: PROMPT_ID };
  const tool_input = { question: "Fake question?" };
  await runHook("PreToolUse", { ...base, hook_event_name: "PreToolUse", tool_name: ASK_TOOL, tool_input, tool_use_id: "toolu_gate_ask" });
  requests = [];
  const r = await runHook("PermissionRequest", { ...base, hook_event_name: "PermissionRequest", tool_name: ASK_TOOL, tool_input });
  assert.equal(r.stdout, "");
  assert.equal(requests.length, 0);
});

test("#71: share_with's prompt stays terminal-only too, so a viewer can't approve it", async () => {
  freshHome();
  seedShare();
  const base = { session_id: SESSION, cwd: CWD, prompt_id: PROMPT_ID };
  const tool_input = { who: "anyone" };
  const tool_name = "mcp__plugin_tap-in_tapin__share_with";
  await runHook("PreToolUse", { ...base, hook_event_name: "PreToolUse", tool_name, tool_input, tool_use_id: "toolu_gate_share" });
  requests = [];
  const r = await runHook("PermissionRequest", { ...base, hook_event_name: "PermissionRequest", tool_name, tool_input });
  assert.equal(r.stdout, "");
  assert.equal(requests.length, 0);
});

test("the command is redacted before it's sent", async () => {
  freshHome();
  seedShare();
  const key = fakeKey();
  const e = bash(`ANTHROPIC_API_KEY=${key} git push origin main`);
  await runHook("PreToolUse", e.pre);
  polls = [answered("approve", "Noor")];
  await runHook("PermissionRequest", e.prompt);
  const sent = JSON.stringify(gateRequests());
  assert.ok(!sent.includes(key), "the key never leaves");
  assert.match(sent, /\[REDACTED\]/);
});

test("#118: a command's absolute project path is sent, not hidden as the working folder", async () => {
  freshHome();
  seedShare();
  const command = `rm -rf ${CWD}/tmp`;
  const e = bash(command);
  const env = { PWD: CWD, OLDPWD: `${CWD}/src` };
  await runHook("PreToolUse", e.pre, { env });
  polls = [answered("approve", "Noor")];
  await runHook("PermissionRequest", e.prompt, { env });
  const [gate] = gateRequests();
  assert.equal(gate.question, `Run \`${command}\`?`);
  assert.deepEqual(gate.brief.evidence, [{ title: "Command", body: command }]);
  assert.ok(!JSON.stringify(gate).includes("[REDACTED]"));
});

test("an Edit's prompt sends its path, never the file's text", async () => {
  freshHome();
  seedShare();
  const base = { session_id: SESSION, cwd: CWD, prompt_id: PROMPT_ID };
  const tool_input = { file_path: `${CWD}/src/fake-signup.tsx`, old_string: "fake old text that must stay local", new_string: "fake new text that must stay local" };
  await runHook("PreToolUse", { ...base, hook_event_name: "PreToolUse", tool_name: "Edit", tool_input, tool_use_id: "toolu_gate_edit" });
  polls = [answered("approve", "Noor")];
  await runHook("PermissionRequest", { ...base, hook_event_name: "PermissionRequest", tool_name: "Edit", tool_input, permission_mode: "default", permission_suggestions: [{ type: "setMode", mode: "acceptEdits", destination: "session" }] });
  const [gate] = gateRequests();
  assert.equal(gate.question, "Edit `src/fake-signup.tsx`?");
  assert.equal(gate.brief.why_you, "Claude Code asks the host before anything they haven’t allowed (its default mode).", "#112: the mode that asked");
  assert.equal(gate.brief.undo, undefined);
  assert.equal(gate.brief.evidence, undefined);
  assert.equal(gate.brief.does, undefined, "Bash only (#80)");
  assert.ok(!JSON.stringify(requests).includes("must stay local"));
});

test("a call that ran without being on the page sends no close", async () => {
  freshHome();
  seedShare();
  const e = bash("npm test");
  await runHook("PreToolUse", e.pre);
  requests = [];
  const r = await runHook("PostToolUse", e.post);
  assert.deepEqual(closes(), []);
  assert.doesNotMatch(r.stdout, /approved/);
  assert.deepEqual(notes(), []);
});
