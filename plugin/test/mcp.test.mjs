// @ts-check
// The MCP server (#8): ask_teammate and set_ask_prompt, over stdio JSON-RPC.
// - ask_teammate finds its session from the per-call file the PreToolUse
//   hook writes (falling back to CLAUDE_CODE_SESSION_ID), starts sharing if
//   the session isn't shared (Ali, Dec 9), redacts every field on the laptop,
//   sends the brief, and says "Brief ready" only when the server confirms it.
//   It never says the brief was sent to anyone: Tap In notifies nobody (#88).
// - set_ask_prompt changes when Tap In forces the host's permission prompt.
//
// A local HTTP listener stands in for the Edge Function and records every
// request. TAP_IN_HOME points at a temp folder. All data is fake.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { HOST_NOTE_MAX, prepareAsk, prepareContext, prepareHostNote } from "../scripts/brief.mjs";
import { DESCRIBE_COMMANDS, KEEP_CONTEXT } from "../scripts/share.mjs";

const mcpMjs = fileURLToPath(new URL("../scripts/mcp.mjs", import.meta.url));

const SESSION = "00000000-0000-4000-8000-000000000001";
const STALE_SESSION = "00000000-0000-4000-8000-000000000002";
const TOOL_USE_ID = "toolu_fake_ask_0001";
const SHARE_URL = "http://localhost:5173/s/fake-share-token-0001";
const BRIEF_URL = "http://localhost:5173/d/fake-brief-token-0001";

/** What a success message must never say: nobody is notified (#88). */
const NOT_SENT_TO = /\bsent (it |the brief )?to\b|\bsent (a|the) brief\b/i;

/** Fake keys, built at runtime (CLAUDE.md, Rules). */
const fakeKey = (/** @type {string} */ c) => "sk-ant-api03-" + c.repeat(93) + "AA";

/** A full, valid brief, as Claude would send it. */
function fullArgs(/** @type {Record<string, unknown>} */ extra = {}) {
  return {
    question: "One-step or two-step sign-up?",
    role: "designer",
    assignee: "Maya",
    options: [
      { label: "One-step", tradeoff: "Faster, but a longer form" },
      { label: "Two-step", tradeoff: "Shorter screens, one more tap" },
    ],
    recommendation: "One-step",
    recommendation_reason: "Fewer drop-offs in the fake test data.",
    why_you: "You own the sign-up flow.",
    affects: ["src/signup.tsx"],
    undo: "easy",
    context: {
      goal: "Add sign-up",
      decisions_so_far: [{ what: "Email and password", by: "Ali" }],
      constraints: ["Ship by Friday"],
    },
    evidence: [{ title: "Fake mockup", body: "fake evidence body" }],
    blocking: false,
    ...extra,
  };
}

// ---------------------------------------------------------------------------
// The fake Edge Function
// ---------------------------------------------------------------------------

/** @type {Record<string, unknown>[]} */
let requests = [];
/** "ok"; "error" (500 on everything); "not-live" (409 on ask); "hang". */
let mode = "ok";
/** #84: whether the server says a named brief reached its teammate. */
let sendWorks = true;
const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    requests.push(body);
    if (mode === "hang") return;
    if (mode === "error") return res.writeHead(500).end('{"error":"server error"}');
    if (body.action === "ask" && mode === "not-live") return res.writeHead(409).end('{"error":"not live"}');
    const reply =
      body.action === "start"
        ? {
            url: SHARE_URL,
            reused: false,
            // #84, #71: a send's result, and who the link is limited to then.
            ...(body.to || body.team_id ? { sent: sendWorks, limited_to: [{ kind: "team", name: "Design" }] } : {}),
          }
        : body.action === "ask"
          ? { url: BRIEF_URL, decision_id: "00000000-0000-4000-8000-0000000000d1", reused: false, ...(body.to ? { sent: sendWorks } : {}) }
          : {};
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply));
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
const DOWN_URL = "http://127.0.0.1:9/functions/v1/hook";

let home = "";
let project = "";
afterEach(() => {
  requests = [];
  mode = "ok";
  sendWorks = true;
  for (const dir of [home, project]) if (dir) rmSync(dir, { recursive: true, force: true });
  home = "";
  project = "";
});

/** A fresh TAP_IN_HOME and project folder (demo-app) for one test. */
function fresh() {
  home = mkdtempSync(join(tmpdir(), "tap-in-home-"));
  project = join(mkdtempSync(join(tmpdir(), "tap-in-project-")), "demo-app");
  mkdirSync(project);
}
const shareFile = (/** @type {string} */ id) => join(home, "sharing", `${id}.json`);
const callFile = (/** @type {string} */ id) => join(home, "calls", `${id}.json`);

/** Pretend /collaborate already ran for `id`. */
function seedShare(/** @type {string} */ id, extra = {}) {
  mkdirSync(join(home, "sharing"), { recursive: true });
  writeFileSync(shareFile(id), JSON.stringify({ url: SHARE_URL, started_at: "2026-12-09T00:00:00.000Z", ...extra }));
}

/**
 * Pretend the PreToolUse hook ran for this call. It marks `may_start` only
 * when it made Claude Code ask the host because the call would start sharing.
 */
function seedCall(/** @type {string} */ sessionId, { toolUseId = TOOL_USE_ID, mayStart = true } = {}) {
  mkdirSync(join(home, "calls"), { recursive: true });
  writeFileSync(callFile(toolUseId), JSON.stringify(mayStart ? { session_id: sessionId, may_start: true } : { session_id: sessionId }));
}

// ---------------------------------------------------------------------------
// A tiny MCP client
// ---------------------------------------------------------------------------

/**
 * Start the server. Returns helpers to send requests and notifications.
 * @param {{ url?: string, env?: Record<string, string | undefined> }} [opts]
 */
function startMcp({ url = serverUrl, env: extra = {} } = {}) {
  /** @type {Record<string, string | undefined>} */
  const env = {
    ...process.env,
    TAP_IN_HOME: home,
    CLAUDE_PLUGIN_OPTION_SERVER_URL: url,
    CLAUDE_PROJECT_DIR: project,
    CLAUDE_CODE_SESSION_ID: undefined,
    ...extra,
  };
  for (const key of Object.keys(env)) if (env[key] === undefined) delete env[key];
  const child = spawn(process.execPath, [mcpMjs], { env, cwd: project });
  let stdout = "";
  let stderr = "";
  /** @type {Map<unknown, (msg: any) => void>} */
  const waiting = new Map();
  /** @type {any[]} */
  const received = [];
  child.stdout.on("data", (chunk) => {
    stdout += chunk;
    let nl;
    while ((nl = stdout.indexOf("\n")) >= 0) {
      const line = stdout.slice(0, nl);
      stdout = stdout.slice(nl + 1);
      const msg = JSON.parse(line); // throws (failing the test) on anything but JSON
      received.push(msg);
      waiting.get(msg.id)?.(msg);
    }
  });
  child.stderr.on("data", (c) => (stderr += c));
  let nextId = 1;
  return {
    received,
    stderr: () => stderr,
    /** @returns {Promise<any>} */
    request(/** @type {string} */ method, /** @type {unknown} */ params = {}) {
      const id = nextId++;
      return new Promise((resolve) => {
        waiting.set(id, resolve);
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
      });
    },
    notify(/** @type {string} */ method) {
      child.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");
    },
    raw(/** @type {string} */ line) {
      child.stdin.write(line + "\n");
    },
    /** Call a tool as Claude Code does, with the call's id in _meta. */
    call(/** @type {string} */ name, /** @type {unknown} */ args, toolUseId = TOOL_USE_ID) {
      return this.request("tools/call", { name, arguments: args, _meta: { "claudecode/toolUseId": toolUseId, progressToken: 1 } });
    },
    close() {
      child.stdin.end();
      return new Promise((resolve) => child.on("close", resolve));
    },
  };
}

const text = (/** @type {any} */ res) => res.result.content.map((/** @type {any} */ c) => c.text).join("\n");

// ---------------------------------------------------------------------------
// Protocol
// ---------------------------------------------------------------------------

test("initialize: echoes a supported protocol version, offers tools, names itself", async () => {
  fresh();
  const mcp = startMcp();
  const res = await mcp.request("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test" } });
  assert.equal(res.result.protocolVersion, "2025-11-25");
  assert.deepEqual(res.result.capabilities, { tools: {} });
  assert.equal(res.result.serverInfo.name, "tap-in");
  const old = await mcp.request("initialize", { protocolVersion: "2024-11-05" });
  assert.equal(old.result.protocolVersion, "2024-11-05");
  const unknown = await mcp.request("initialize", { protocolVersion: "1999-01-01" });
  assert.equal(unknown.result.protocolVersion, "2025-11-25", "an unknown version gets our latest");
  await mcp.close();
});

test("server/discover and unknown methods: -32601; ping: {}; notifications get no reply", async () => {
  fresh();
  const mcp = startMcp();
  assert.equal((await mcp.request("server/discover")).error.code, -32601);
  assert.equal((await mcp.request("no/such/method")).error.code, -32601);
  mcp.notify("notifications/initialized");
  assert.deepEqual((await mcp.request("ping")).result, {});
  assert.equal(mcp.received.length, 3, "the notification got no reply");
  await mcp.close();
});

test("a line that isn't JSON: a parse error, and the server keeps going", async () => {
  fresh();
  const mcp = startMcp();
  mcp.raw("{not json");
  assert.deepEqual((await mcp.request("ping")).result, {});
  assert.equal(mcp.received[0].error.code, -32700);
  assert.equal(mcp.received[0].id, null);
  await mcp.close();
});

test("tools/list: ask_teammate (only question required, #88), set_ask_prompt, share_with (#71) and set_context (#100)", async () => {
  fresh();
  const mcp = startMcp();
  const { tools } = (await mcp.request("tools/list")).result;
  const names = tools.map((/** @type {any} */ t) => t.name);
  assert.deepEqual(names, ["ask_teammate", "set_ask_prompt", "share_with", "set_context"]);
  const ask = tools[0];
  assert.deepEqual(ask.inputSchema.required, ["question"]);
  for (const key of ["role", "assignee", "options", "recommendation", "recommendation_reason", "why_you", "affects", "undo", "does", "context", "evidence", "blocking"]) {
    assert.ok(ask.inputSchema.properties[key], `schema has ${key}`);
  }
  assert.match(ask.description, /For an approve-or-reject brief \(no options\), what saying yes does\./, "#100, #105");
  assert.equal(ask.inputSchema.properties.why, undefined, "#105: a why is for approval prompts only (Ali, Dec 12)");
  assert.match(ask.description, /starts sharing/i, "the description says a call shares the session");
  assert.match(ask.description, /sends it to nobody/, "the description says the host passes the link on (#88)");
  assert.doesNotMatch(ask.description, /^Send /, "the brief isn't sent to anyone (#88)");
  assert.deepEqual(tools[1].inputSchema.properties.prompt.enum, ["always", "start"]);
  await mcp.close();
});

test("an unknown tool: an error, nothing sent", async () => {
  fresh();
  const mcp = startMcp();
  const res = await mcp.call("no_such_tool", {});
  assert.ok(res.error || res.result.isError);
  assert.equal(requests.length, 0);
  await mcp.close();
});

// ---------------------------------------------------------------------------
// ask_teammate: a shared session
// ---------------------------------------------------------------------------

test("shared: one ask request holding every brief field; the reply says Brief ready and not to decide", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();

  assert.equal(res.result.isError, undefined, text(res));
  assert.equal(requests.length, 1);
  const body = requests[0] ?? {};
  assert.deepEqual(body, {
    action: "ask",
    session_id: SESSION,
    tool_use_id: TOOL_USE_ID,
    source: "claude",
    question: "One-step or two-step sign-up?",
    role: "designer",
    assignee: "Maya",
    options: [
      { label: "One-step", tradeoff: "Faster, but a longer form" },
      { label: "Two-step", tradeoff: "Shorter screens, one more tap" },
    ],
    recommendation: "One-step",
    recommendation_reason: "Fewer drop-offs in the fake test data.",
    brief: {
      why_you: "You own the sign-up flow.",
      affects: ["src/signup.tsx"],
      undo: "easy",
      context: {
        goal: "Add sign-up",
        decisions_so_far: [{ what: "Email and password", by: "Ali" }],
        constraints: ["Ship by Friday"],
      },
      evidence: [{ title: "Fake mockup", body: "fake evidence body" }],
    },
    blocking: false,
  });

  const reply = text(res);
  assert.match(reply, /^Brief ready for Maya \(designer\)\. Tap In sends it to nobody: the host passes the brief link on\./);
  assert.doesNotMatch(reply, NOT_SENT_TO, "nobody was sent anything (#88)");
  assert.ok(reply.includes(BRIEF_URL), "the reply carries the brief link");
  assert.match(reply, /Don't make this decision yourself; continue with work that doesn't depend on it\./);
  assert.doesNotMatch(reply, /started sharing/);
  assert.ok(!reply.includes(DESCRIBE_COMMANDS), "already shared: the host's prompts carry it (#80)");

  // For the PostToolUse hook's line.
  const call = JSON.parse(readFileSync(callFile(TOOL_USE_ID), "utf8"));
  assert.deepEqual(call.sent, { who: "Maya (designer)", brief_url: BRIEF_URL });
});

test("#100: the project files the brief affects go with it, redacted, in `files`; with share_files off, none", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  mkdirSync(join(project, "src"));
  writeFileSync(join(project, "src", "signup.tsx"), `export const KEY = "${"sk-ant-api03-" + "m".repeat(93) + "AA"}";\n`);
  writeFileSync(join(project, ".env"), "NAME=fake-env-value\n");
  const args = { ...fullArgs(), affects: ["src/signup.tsx", ".env", "the sign-up flow"] };
  const mcp = startMcp();
  await mcp.call("ask_teammate", args);
  await mcp.close();
  assert.deepEqual(requests[0]?.files, [{ path: "src/signup.tsx", text: 'export const KEY = "[REDACTED]";\n' }]);
  assert.deepEqual(/** @type {any} */ (requests[0])?.brief?.affects, ["src/signup.tsx", ".env", "the sign-up flow"]);

  requests = [];
  seedCall(SESSION);
  const off = startMcp({ env: { CLAUDE_PLUGIN_OPTION_SHARE_FILES: "off" } });
  await off.call("ask_teammate", args);
  await off.close();
  assert.equal(requests[0]?.action, "ask");
  assert.equal("files" in (requests[0] ?? {}), false);

  // #117: the account's settings (kept with the share) turn them off too.
  requests = [];
  seedShare(SESSION, { account: { files_off: true, wake_off: false, ask_every_brief: false, gated_default: false, gated_extra: [] } });
  seedCall(SESSION);
  const account = startMcp();
  await account.call("ask_teammate", args);
  await account.close();
  assert.equal(requests[0]?.action, "ask");
  assert.equal("files" in (requests[0] ?? {}), false);
});

// ---------------------------------------------------------------------------
// #100, Stage 7: set_context, and a brief's `does`
// ---------------------------------------------------------------------------

const contextFile = (/** @type {string} */ id) => join(home, "context", `${id}.json`);

test("#100: set_context keeps the context, redacted, for the call's session; nothing is sent", async () => {
  fresh();
  seedCall(SESSION, { mayStart: false });
  const key = "sk-ant-api03-" + "c".repeat(93) + "AA";
  const mcp = startMcp();
  const res = await mcp.call("set_context", { goal: `Add sign-up (key ${key})`, decisions_so_far: [{ what: "Email and password", by: "Ali" }], constraints: ["Ship by Friday"], extra: "not kept" });
  await mcp.close();
  assert.equal(res.result.isError, undefined, text(res));
  assert.match(text(res), /^Context kept\./);
  assert.equal(requests.length, 0);
  const kept = JSON.parse(readFileSync(contextFile(SESSION), "utf8"));
  assert.deepEqual(kept.context, { goal: "Add sign-up (key [REDACTED])", decisions_so_far: [{ what: "Email and password", by: "Ali" }], constraints: ["Ship by Friday"] });
  assert.equal(statSync(contextFile(SESSION)).mode & 0o777, 0o600);
  assert.equal(existsSync(callFile(TOOL_USE_ID)), false, "its call file is gone");
});

test("#100: set_context refuses a context over the limits, and an empty one clears it", async () => {
  fresh();
  seedCall(SESSION, { mayStart: false });
  const mcp = startMcp();
  const bad = await mcp.call("set_context", { goal: "x".repeat(501) });
  assert.equal(bad.result.isError, true);
  assert.match(text(bad), /goal is longer than 500 characters/);
  seedCall(SESSION, { mayStart: false });
  await mcp.call("set_context", { goal: "Add sign-up" });
  seedCall(SESSION, { mayStart: false });
  const cleared = await mcp.call("set_context", {});
  await mcp.close();
  assert.match(text(cleared), /^Context cleared\./);
  assert.deepEqual(JSON.parse(readFileSync(contextFile(SESSION), "utf8")).context, {});
});

test("#100: a brief with no context of its own carries the kept one, and sends `does`", async () => {
  fresh();
  seedShare(SESSION);
  mkdirSync(join(home, "context"), { recursive: true });
  writeFileSync(contextFile(SESSION), JSON.stringify({ context: { goal: "Add sign-up" }, at: "2026-12-12T00:00:00.000Z" }));
  seedCall(SESSION);
  const mcp = startMcp();
  await mcp.call("ask_teammate", { question: "Run the migration now?", does: "Adds the profiles table; dropping it undoes it." });
  seedCall(SESSION);
  await mcp.call("ask_teammate", { question: "Which table?", context: { goal: "Its own goal" } });
  await mcp.close();
  assert.deepEqual(requests[0]?.brief, { context: { goal: "Add sign-up" }, does: "Adds the profiles table; dropping it undoes it." });
  assert.deepEqual(requests[1]?.brief, { context: { goal: "Its own goal" } });
});

test("without an assignee: Brief ready for the team lead; only set fields are sent", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", { question: "Ship it?", role: "team lead" });
  await mcp.close();
  assert.match(text(res), /^Brief ready for the team lead\./);
  assert.deepEqual(requests[0], {
    action: "ask",
    session_id: SESSION,
    tool_use_id: TOOL_USE_ID,
    source: "claude",
    question: "Ship it?",
    role: "team lead",
    options: [],
    brief: {},
    blocking: false,
  });
});

test("#88: with no role or name, the brief is for a teammate, and no role is sent", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", { question: "Ship it?" });
  await mcp.close();
  assert.equal(res.result.isError, undefined);
  assert.match(text(res), /^Brief ready for a teammate\. Tap In sends it to nobody: the host passes the brief link on\./);
  assert.equal("role" in /** @type {any} */ (requests[0]), false);
  assert.equal(JSON.parse(readFileSync(callFile(TOOL_USE_ID), "utf8")).sent.who, "a teammate");
});

test("#105: the /ask-teammate skill asks for what it does on an approve-or-reject brief, and no why", () => {
  const skill = readFileSync(join(dirname(mcpMjs), "..", "skills", "ask-teammate", "SKILL.md"), "utf8");
  assert.match(skill, /approve-or-reject brief \(no options\), also set does \(/);
  assert.doesNotMatch(skill, /\bwhy \(/);
});

test("#88: the /ask-teammate skill checks for the word the reply starts with, and never for \"Sent\"", () => {
  const skill = readFileSync(join(dirname(mcpMjs), "..", "skills", "ask-teammate", "SKILL.md"), "utf8");
  assert.ok(skill.includes('"Brief ready"'), "the skill checks for Brief ready");
  assert.doesNotMatch(skill, /"Sent"/);
  assert.doesNotMatch(skill, NOT_SENT_TO);
});

test("the per-call file wins over a stale env id (after /clear the server keeps the old one)", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  const mcp = startMcp({ env: { CLAUDE_CODE_SESSION_ID: STALE_SESSION } });
  await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(requests[0]?.session_id, SESSION);
});

test("no per-call file: falls back to CLAUDE_CODE_SESSION_ID", async () => {
  fresh();
  seedShare(SESSION);
  const mcp = startMcp({ env: { CLAUDE_CODE_SESSION_ID: SESSION } });
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(res.result.isError, undefined, text(res));
  assert.equal(requests[0]?.session_id, SESSION);
});

test("no call file and not shared: never starts sharing on the env id alone (the host wasn't asked)", async () => {
  fresh();
  const mcp = startMcp({ env: { CLAUDE_CODE_SESSION_ID: SESSION } });
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(res.result.isError, true);
  assert.match(text(res), /^Not sent/);
  assert.match(text(res), /\/tap-in:collaborate/);
  assert.equal(requests.length, 0);
  assert.equal(existsSync(shareFile(SESSION)), false);
});

test("a call file without may_start (the hook saw it shared) never starts sharing if the share has since stopped", async () => {
  fresh();
  seedCall(SESSION, { mayStart: false });
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(res.result.isError, true);
  assert.equal(requests.length, 0);
});

test("no session id at all: not sent, nothing requested", async () => {
  fresh();
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(res.result.isError, true);
  assert.match(text(res), /^Not sent/);
  assert.equal(requests.length, 0);
});

// ---------------------------------------------------------------------------
// ask_teammate: starting sharing (Ali, Dec 9)
// ---------------------------------------------------------------------------

test("not shared: starts sharing (start, share file as /collaborate writes it), then asks; says so", async () => {
  fresh();
  seedCall(SESSION);
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();

  assert.deepEqual(
    requests.map((r) => r.action),
    ["start", "ask"],
  );
  assert.deepEqual(requests[0], { action: "start", session_id: SESSION, project: "demo-app", skills: [] });
  const share = JSON.parse(readFileSync(shareFile(SESSION), "utf8"));
  assert.equal(share.url, SHARE_URL);
  assert.ok(!Number.isNaN(Date.parse(share.started_at)));

  const reply = text(res);
  assert.match(reply, /^Brief ready for Maya \(designer\)\. Tap In sends it to nobody: the host passes the brief link on\./);
  assert.doesNotMatch(reply, NOT_SENT_TO, "nobody was sent anything (#88)");
  assert.ok(reply.includes(SHARE_URL), "the reply carries the session link");
  assert.match(reply, /started sharing this session/);
  assert.match(reply, /your replies, the files Claude changes/, "names file changes among what's shared (#100, audit)");
  assert.match(reply, /\/tap-in:stop-sharing/);
  assert.ok(reply.includes(DESCRIBE_COMMANDS), "describe Bash calls from now on (#80)");
  assert.ok(reply.endsWith(KEEP_CONTEXT), "keep the context viewers see current (#100, Stage 7)");
  // #107, Stage 5: the reply told Claude, so the host's next prompt doesn't again.
  assert.equal(JSON.parse(readFileSync(shareFile(SESSION), "utf8")).instructed, true);
  const call = JSON.parse(readFileSync(callFile(TOOL_USE_ID), "utf8"));
  assert.deepEqual(call.sent, { who: "Maya (designer)", brief_url: BRIEF_URL, session_url: SHARE_URL });
});

test("a stopped share (stop_pending) starts again", async () => {
  fresh();
  seedShare(SESSION, { stop_pending: true });
  seedCall(SESSION);
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.deepEqual(
    requests.map((r) => r.action),
    ["start", "ask"],
  );
  assert.equal(JSON.parse(readFileSync(shareFile(SESSION), "utf8")).stop_pending, undefined);
  assert.match(text(res), /started sharing this session/);
});

test("starting fails: nothing else sent, no share file, not sent and nothing shared", async () => {
  fresh();
  seedCall(SESSION);
  mode = "error";
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(res.result.isError, true);
  assert.match(text(res), /^Not sent/);
  assert.match(text(res), /Nothing from this session was shared/);
  assert.deepEqual(
    requests.map((r) => r.action),
    ["start"],
  );
  assert.equal(existsSync(shareFile(SESSION)), false);
});

test("shared, but the server says the session isn't live: not sent", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  mode = "not-live";
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(res.result.isError, true);
  assert.match(text(res), /^Not sent/);
  assert.equal(JSON.parse(readFileSync(callFile(TOOL_USE_ID), "utf8")).sent, undefined);
});

test("server down: not sent, quickly", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  const mcp = startMcp({ url: DOWN_URL });
  const started = Date.now();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(res.result.isError, true);
  assert.match(text(res), /^Not sent/);
  assert.ok(Date.now() - started < 5000);
});

// ---------------------------------------------------------------------------
// ask_teammate: redaction and input checks
// ---------------------------------------------------------------------------

test("secrets in any field arrive as [REDACTED]; the home folder becomes ~", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  const key = fakeKey("q");
  const mcp = startMcp();
  const res = await mcp.call(
    "ask_teammate",
    fullArgs({
      question: `Rotate ${key}?`,
      assignee: `Maya ${key}`,
      options: [
        { label: "Rotate", tradeoff: `uses ${key}` },
        { label: "Keep", tradeoff: "fine" },
      ],
      recommendation: "Rotate",
      recommendation_reason: `because ${key}`,
      why_you: `token=${key}`,
      affects: [`${homedir()}/fake-project/src/a.ts`],
      context: { goal: key, decisions_so_far: [{ what: key, by: key }], constraints: [key] },
      evidence: [{ title: key, body: `export API_KEY=${key}\nsee ${homedir()}/fake-project/.env` }],
    }),
  );
  await mcp.close();
  assert.equal(res.result.isError, undefined, text(res));
  const sent = JSON.stringify(requests[0]);
  assert.ok(!sent.includes(key), "no key in the request");
  assert.ok(!sent.includes(homedir()), "no home folder in the request");
  assert.ok(sent.includes("[REDACTED]"));
  assert.ok(sent.includes("~/fake-project/.env"));
});

test("values from the project's .env are redacted wherever they appear", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  const secret = "fake-env-value-" + "z9".repeat(6);
  writeFileSync(join(project, ".env"), `DATABASE_THING=${secret}\n`);
  const mcp = startMcp();
  await mcp.call("ask_teammate", fullArgs({ evidence: [{ title: "Config", body: `uses ${secret}` }] }));
  await mcp.close();
  assert.ok(!JSON.stringify(requests[0]).includes(secret));
});

test("input outside the schema is never sent", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  const local = "fake extra input that must stay local";
  const mcp = startMcp();
  await mcp.call(
    "ask_teammate",
    fullArgs({ extra: local, why: local, context: { goal: "Add sign-up", other: local }, evidence: [{ title: "t", body: "b", path: local }] }),
  );
  await mcp.close();
  assert.ok(!JSON.stringify(requests[0]).includes(local));
});

// ---------------------------------------------------------------------------
// The host's /tap-in:ask-teammate: source host and the host's note (#11)
// ---------------------------------------------------------------------------

/** Pretend the PreToolUse hook ran for a call in the host's /tap-in:ask-teammate turn. */
function seedHostCall(/** @type {Record<string, unknown>} */ extra = {}) {
  mkdirSync(join(home, "calls"), { recursive: true });
  writeFileSync(callFile(TOOL_USE_ID), JSON.stringify({ session_id: SESSION, source: "host", ...extra }));
}

test("the host's turn: source host, and the host's note as brief.host_note, exactly as typed", async () => {
  fresh();
  seedShare(SESSION);
  const note = 'designer:  one-page or a "wizard"?  Kerry, mobile drop-off was bad';
  seedHostCall({ host_note: note });
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(res.result.isError, undefined, text(res));
  assert.equal(requests[0]?.source, "host");
  assert.equal(/** @type {any} */ (requests[0]?.brief).host_note, note);
  assert.equal(/** @type {any} */ (requests[0]?.brief).why_you, "You own the sign-up flow.", "Claude's brief is kept");
});

test("the host's turn without a note: source host, no host_note", async () => {
  fresh();
  seedShare(SESSION);
  seedHostCall();
  const mcp = startMcp();
  await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(requests[0]?.source, "host");
  assert.equal("host_note" in /** @type {any} */ (requests[0]?.brief), false);
});

// #84: a teammate the host named in their /tap-in:ask-teammate prompt.
const KAI = { user_id: "00000000-0000-4000-8000-0000000084b4", team_id: "00000000-0000-4000-8000-0000000084d1", name: "Kai", team: "Design" };
/** A fake device key, built at runtime (CLAUDE.md, Rules). */
const fakeDeviceKey = (/** @type {string} */ c) => c.repeat(43);
const seedDeviceKey = () => writeFileSync(join(home, "device.json"), JSON.stringify({ key: fakeDeviceKey("k"), created_at: "2026-12-11T00:00:00.000Z" }));

test("#84: the host named a teammate: sends to, team_id and the device key; says it was sent, without the name", async () => {
  fresh();
  seedShare(SESSION);
  seedDeviceKey();
  seedHostCall({ to: KAI });
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(res.result.isError, undefined, text(res));
  assert.equal(requests[0]?.to, KAI.user_id);
  assert.equal(requests[0]?.team_id, KAI.team_id);
  assert.equal(requests[0]?.device_key, fakeDeviceKey("k"));
  assert.match(text(res), /Tap In sent it to the teammate the host named/);
  assert.doesNotMatch(text(res), /\bKai\b|Design/, "the teammate's name stays out of Claude's context");
  const sent = JSON.parse(readFileSync(callFile(TOOL_USE_ID), "utf8")).sent;
  assert.equal(sent.to_name, "Kai (Design)");
  assert.equal(sent.delivered, true);
});

test("#84: the server couldn't send the named brief: ready, with the link to pass on", async () => {
  fresh();
  seedShare(SESSION);
  seedDeviceKey();
  seedHostCall({ to: KAI });
  sendWorks = false;
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.match(text(res), /couldn't send it to the teammate the host named/);
  assert.equal(JSON.parse(readFileSync(callFile(TOOL_USE_ID), "utf8")).sent.delivered, false);
});

test("#84: Claude's arguments can't name a recipient, nor can a call outside the host's turn", async () => {
  fresh();
  seedShare(SESSION);
  seedDeviceKey();
  // Claude's own call, with recipient-shaped arguments.
  seedCall(SESSION, { mayStart: false });
  const mcp = startMcp();
  await mcp.call("ask_teammate", fullArgs({ to: KAI.user_id, team_id: KAI.team_id, device_key: fakeDeviceKey("x") }));
  await mcp.close();
  assert.equal(requests[0]?.to, undefined);
  assert.equal(requests[0]?.team_id, undefined);
  assert.equal(requests[0]?.device_key, undefined);
  // A call file with `to` but not marked as the host's turn.
  requests = [];
  mkdirSync(join(home, "calls"), { recursive: true });
  writeFileSync(callFile(TOOL_USE_ID), JSON.stringify({ session_id: SESSION, to: KAI }));
  const again = startMcp();
  await again.call("ask_teammate", fullArgs());
  await again.close();
  assert.equal(requests[0]?.to, undefined);
});

test("#84 (Stage 9b): a brief to a whole team sends team_id with no person", async () => {
  fresh();
  seedShare(SESSION);
  seedDeviceKey();
  seedHostCall({ to: { team_id: KAI.team_id, name: "Design", team: "Design", whole: true } });
  const mcp = startMcp();
  await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(requests[0]?.team_id, KAI.team_id);
  assert.equal("to" in (requests[0] ?? {}), false);
  assert.equal(JSON.parse(readFileSync(callFile(TOOL_USE_ID), "utf8")).sent.to_name, "Everyone on Design");
});

test("#84: a named brief with no device key on the laptop names no one", async () => {
  fresh();
  seedShare(SESSION);
  seedHostCall({ to: KAI });
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(requests[0]?.to, undefined);
  assert.match(text(res), /couldn't send it to the teammate the host named/);
});

test("the host's note is redacted (keys, .env values, the home folder) before it's sent", async () => {
  fresh();
  seedShare(SESSION);
  const key = fakeKey("h");
  const secret = "fake-env-value-" + "h7".repeat(6);
  writeFileSync(join(project, ".env"), `NOTE_THING=${secret}\n`);
  seedHostCall({ host_note: `use ${key} and ${secret}, see ${homedir()}/fake-project/notes.md` });
  const mcp = startMcp();
  await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  const sent = /** @type {any} */ (requests[0]?.brief).host_note;
  assert.ok(!sent.includes(key) && !sent.includes(secret) && !sent.includes(homedir()), sent);
  assert.match(sent, /\[REDACTED\]/);
  assert.match(sent, /~\/fake-project\/notes\.md/);
});

test("a note over 280 characters is cut to 280 with an ellipsis, after redaction", async () => {
  fresh();
  seedShare(SESSION);
  const key = fakeKey("c");
  // The key sits across the 280 mark: redacted first, so no piece of it is sent.
  seedHostCall({ host_note: "n".repeat(250) + ` ${key} ` + "m".repeat(200) });
  const mcp = startMcp();
  await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  const sent = /** @type {any} */ (requests[0]?.brief).host_note;
  assert.equal(sent.length, 280);
  assert.ok(sent.endsWith("…"));
  assert.ok(!sent.includes("sk-ant"), sent);
});

test("Claude can't set the host's note or the source: tool arguments for them are never sent", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  const fake = "fake note Claude made up";
  const mcp = startMcp();
  await mcp.call("ask_teammate", fullArgs({ host_note: fake, source: "host", context: { goal: "Add sign-up", host_note: fake } }));
  await mcp.close();
  assert.equal(requests[0]?.source, "claude");
  assert.ok(!JSON.stringify(requests[0]).includes(fake));
});

test("prepareHostNote: trimmed, cut after redaction, nothing for blank or not text, fail closed", () => {
  const same = (/** @type {string} */ t) => t;
  assert.deepEqual(prepareHostNote("  a  b  ", same), { note: "a  b" });
  assert.deepEqual(prepareHostNote("   ", same), { note: undefined });
  assert.deepEqual(prepareHostNote(42, same), { note: undefined });
  assert.deepEqual(prepareHostNote(undefined, same), { note: undefined });
  assert.equal(/** @type {any} */ (prepareHostNote("x".repeat(500), same)).note.length, HOST_NOTE_MAX);
  assert.deepEqual(prepareHostNote("abc", (t) => t.replace("b", "[REDACTED]")), { note: "a[REDACTED]c" });
  // An emoji across the cut is dropped whole, never split into a lone surrogate (#11, audit).
  const emoji = /** @type {any} */ (prepareHostNote("x".repeat(278) + "\u{1F600}" + "more", same)).note;
  assert.equal(emoji, "x".repeat(278) + "…");
  assert.doesNotMatch(emoji, /[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  const broken = prepareHostNote("abc", () => {
    throw new Error("redactor broke");
  });
  assert.ok(!("note" in broken), "nothing to send");
});

test("a call file whose note isn't text: the brief goes without a note", async () => {
  fresh();
  seedShare(SESSION);
  seedHostCall({ host_note: { not: "text" } });
  const mcp = startMcp();
  const res = await mcp.call("ask_teammate", fullArgs());
  await mcp.close();
  assert.equal(res.result.isError, undefined, "a note that isn't text is just left out");
  assert.equal("host_note" in /** @type {any} */ (requests[0]?.brief), false);
});

const BAD_INPUT = [
  ["no question", { question: undefined }, /question/],
  ["a blank question", { question: "   " }, /question/],
  ["a question over 500 characters", { question: "q".repeat(501) }, /question/],
  ["six options", { options: Array.from({ length: 6 }, (_, i) => ({ label: `O${i}` })), recommendation: undefined }, /options/],
  ["a blank label", { options: [{ label: " " }], recommendation: undefined }, /label/],
  ["two options with one label", { options: [{ label: "A" }, { label: "A" }], recommendation: undefined }, /label/],
  ["a recommendation that isn't a label", { recommendation: "Three-step" }, /recommendation/],
  ["undo that isn't easy or hard", { undo: "maybe" }, /undo/],
  ["blocking that isn't true or false", { blocking: "yes" }, /blocking/],
  ["an evidence body over 2,000 characters", { evidence: [{ title: "t", body: "b".repeat(2001) }] }, /evidence/],
  ["options that aren't a list", { options: "One-step", recommendation: undefined }, /options/],
];
for (const [name, extra, field] of BAD_INPUT) {
  test(`bad input (${name}): an error naming it, nothing sent`, async () => {
    fresh();
    seedShare(SESSION);
    seedCall(SESSION);
    const mcp = startMcp();
    const res = await mcp.call("ask_teammate", fullArgs(/** @type {Record<string, unknown>} */ (extra)));
    await mcp.close();
    assert.equal(res.result.isError, true);
    assert.match(text(res), /^Not sent/);
    assert.match(text(res), /** @type {RegExp} */ (field));
    assert.equal(requests.length, 0);
  });
}

test("#100: prepareContext checks and redacts like a brief's context, and fails closed", () => {
  const upper = (/** @type {string} */ t) => t.toUpperCase();
  assert.deepEqual(prepareContext({ goal: "add sign-up", constraints: ["by friday"], other: "dropped" }, upper), {
    context: { goal: "ADD SIGN-UP", constraints: ["BY FRIDAY"] },
  });
  assert.deepEqual(prepareContext("not an object", upper), { context: {} });
  assert.deepEqual(prepareContext({ goal: "x" }, () => { throw new Error("boom"); }), { problems: ["Tap In couldn't check the brief for secrets"] });
});

test("fail closed: if redaction throws, nothing is prepared to send", () => {
  const prepared = prepareAsk(fullArgs(), () => {
    throw new Error("redactor broke");
  });
  assert.ok(!("fields" in prepared), "nothing to send");
  assert.match("problems" in prepared ? prepared.problems.join(" ") : "", /secrets/);
});

// ---------------------------------------------------------------------------
// set_ask_prompt
// ---------------------------------------------------------------------------

test("set_ask_prompt: writes the setting locally, sends nothing", async () => {
  fresh();
  const settings = join(home, "settings.json");
  writeFileSync(settings, JSON.stringify({ other_setting: "kept" }));
  const mcp = startMcp();
  const always = await mcp.call("set_ask_prompt", { prompt: "always" });
  assert.equal(always.result.isError, undefined);
  assert.equal(JSON.parse(readFileSync(settings, "utf8")).ask_prompt, "always");
  assert.match(text(always), /before every brief\./);
  const start = await mcp.call("set_ask_prompt", { prompt: "start" });
  assert.equal(JSON.parse(readFileSync(settings, "utf8")).ask_prompt, "start");
  assert.match(text(start), /start sharing/);
  const bad = await mcp.call("set_ask_prompt", { prompt: "never" });
  assert.equal(bad.result.isError, true);
  assert.equal(JSON.parse(readFileSync(settings, "utf8")).ask_prompt, "start");
  assert.equal(JSON.parse(readFileSync(settings, "utf8")).other_setting, "kept", "other settings are kept");
  await mcp.close();
  assert.equal(requests.length, 0);
});

test("stdout holds only JSON-RPC messages", async () => {
  fresh();
  seedShare(SESSION);
  seedCall(SESSION);
  const mcp = startMcp();
  await mcp.request("initialize", { protocolVersion: "2025-11-25" });
  await mcp.request("tools/list");
  await mcp.call("ask_teammate", fullArgs());
  await mcp.call("ask_teammate", { question: "" });
  await mcp.close();
  // Every line parsed as JSON (the client throws otherwise); each is JSON-RPC.
  for (const msg of mcp.received) assert.equal(msg.jsonrpc, "2.0");
  assert.equal(mcp.received.length, 4);
});

// ---------------------------------------------------------------------------
// share_with (#71)
// ---------------------------------------------------------------------------

/** Pretend share_with's PreToolUse matched someone (or anyone) and asked the host. */
function seedShareWith(/** @type {object} */ plan) {
  mkdirSync(join(home, "calls"), { recursive: true });
  writeFileSync(callFile(TOOL_USE_ID), JSON.stringify({ session_id: SESSION, share_with: plan }));
}

test("#71: share_with sends the session to whom the hook matched, never Claude's words, and keeps the names from Claude", async () => {
  fresh();
  seedShare(SESSION);
  seedDeviceKey();
  seedShareWith({ to: KAI });
  const mcp = startMcp();
  const res = await mcp.call("share_with", { who: "Someone else entirely" });
  await mcp.close();
  assert.equal(res.result.isError, undefined, text(res));
  assert.equal(requests.length, 1);
  assert.equal(requests[0]?.action, "start");
  assert.equal(requests[0]?.to, KAI.user_id);
  assert.equal(requests[0]?.team_id, KAI.team_id);
  assert.match(text(res), /^Done: Tap In sent the session/);
  assert.doesNotMatch(text(res), /\bKai\b|Design|Someone/, "names stay out of Claude's context");
  const shared = JSON.parse(readFileSync(callFile(TOOL_USE_ID), "utf8")).shared;
  assert.deepEqual(shared, { to_name: "Kai (Design)", sent: true, limited_to: [{ kind: "team", name: "Design" }] });
});

test("#71: share_with anyone opens the link", async () => {
  fresh();
  seedShare(SESSION);
  seedShareWith({ open: true });
  const mcp = startMcp();
  const res = await mcp.call("share_with", { who: "anyone" });
  await mcp.close();
  assert.equal(requests[0]?.open, true);
  assert.equal("to" in (requests[0] ?? {}), false);
  assert.match(text(res), /anyone with this session's link can open it now/);
});

test("#71: share_with with no call file (the hook didn't ask the host) sends nothing", async () => {
  fresh();
  seedShare(SESSION);
  const mcp = startMcp({ env: { CLAUDE_CODE_SESSION_ID: SESSION } });
  const res = await mcp.call("share_with", { who: "anyone" });
  await mcp.close();
  assert.equal(res.result.isError, true);
  assert.equal(requests.length, 0);
  assert.match(text(res), /couldn't confirm this with the host/);
});

test("#71: share_with on a session that stopped sharing sends nothing", async () => {
  fresh();
  seedShareWith({ open: true });
  const mcp = startMcp();
  const res = await mcp.call("share_with", { who: "anyone" });
  await mcp.close();
  assert.equal(res.result.isError, true);
  assert.equal(requests.length, 0);
});

test("#71: share_with that the server couldn't send says so, as an error", async () => {
  fresh();
  seedShare(SESSION);
  seedDeviceKey();
  seedShareWith({ to: KAI });
  sendWorks = false;
  const mcp = startMcp();
  const res = await mcp.call("share_with", { who: "Kai" });
  await mcp.close();
  assert.equal(res.result.isError, true);
  assert.match(text(res), /Not sent/);
});
