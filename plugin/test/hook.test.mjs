// @ts-check
// The hook script (#2, #4, #5): nothing is sent until /tap-in:collaborate;
// then one step per event, built on the laptop from an allowed list of fields
// (summaries only, no raw content, until redaction in #6); start, stop, the
// reminder, and stopping on resume or /clear. Also: fail open, and the sh
// wrapper's "Node is missing" message shows at SessionStart only.
//
// A local HTTP listener stands in for the Edge Function and records every
// request. TAP_IN_HOME points at a temp folder, so the real home folder is
// never touched. All data is fake.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// TAP_IN_HOOK_UNDER_TEST runs these tests against another copy of the script,
// e.g. the committed one, to check that new tests fail before a change. Copy
// steps.mjs next to it too: hook.mjs imports it.
const hookMjs = process.env.TAP_IN_HOOK_UNDER_TEST || fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url));
const hookSh = fileURLToPath(new URL("../scripts/hook.sh", import.meta.url));

const EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "PostToolUseFailure", "Stop"];
const SESSION = "00000000-0000-4000-8000-000000000001";
const OTHER_SESSION = "00000000-0000-4000-8000-000000000002";
const NEW_SESSION = "00000000-0000-4000-8000-000000000003";
const FAKE_URL = "http://localhost:5173/s/fake-share-token-0001";

const CWD = "/tmp/tap-in-test/fake-user/demo-app";
const PROMPT_ID = "00000000-0000-4000-8000-0000000000f1";

// Content that must never leave the laptop until redaction (#6).
const SECRET_PROMPT = "Add a sign-up form (fake prompt text)";
const SECRET_COMMAND = "echo fake-command-that-stays-local";
const SECRET_PATTERN = "fake-grep-pattern-that-stays-local";
const SECRET_FILE_BODY = "fake file body that must stay local";
const SECRET_OUTPUT = "fake tool output that must stay local";
const SECRET_REPLY = "fake reply that must stay local";

/** Fake events, shaped like Claude Code's (#5, Stage 1). */
function sampleEvent(/** @type {string} */ name, /** @type {Record<string, unknown>} */ extra = {}) {
  /** @type {Record<string, unknown>} */
  const base = {
    session_id: SESSION,
    transcript_path: `/tmp/tap-in-test/${SESSION}.jsonl`,
    cwd: CWD,
    hook_event_name: name,
    prompt_id: PROMPT_ID,
  };
  const readInput = { file_path: `${CWD}/src/fake-signup.tsx` };
  const perEvent = {
    SessionStart: { source: "startup" },
    UserPromptSubmit: { prompt: SECRET_PROMPT },
    PreToolUse: { tool_name: "Read", tool_input: readInput, tool_use_id: "toolu_test" },
    PostToolUse: {
      tool_name: "Read",
      tool_input: readInput,
      tool_response: { type: "text", file: { content: `${SECRET_OUTPUT}\nline two\nline three\n`, numLines: 4 } },
      tool_use_id: "toolu_test",
      duration_ms: 4,
    },
    PostToolUseFailure: {
      tool_name: "Bash",
      tool_input: { command: SECRET_COMMAND, description: "List a folder" },
      tool_use_id: "toolu_test",
      error: `Exit code 1\n${SECRET_OUTPUT}`,
      is_interrupt: false,
      duration_ms: 11,
    },
    Stop: { stop_hook_active: false, last_assistant_message: SECRET_REPLY },
  }[name];
  return JSON.stringify({ ...base, ...perEvent, ...extra });
}

// ---------------------------------------------------------------------------
// The fake Edge Function
// ---------------------------------------------------------------------------

/** @type {{ body: Record<string, unknown> }[]} */
let requests = [];
/** "ok" answers like the real function; "error" returns 500; "hang" never answers. */
let mode = "ok";
const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    requests.push({ body: JSON.parse(raw) });
    if (mode === "hang") return;
    if (mode === "error") {
      res.writeHead(500, { "content-type": "application/json" }).end('{"error":"server error"}');
      return;
    }
    const body = requests.at(-1)?.body ?? {};
    const reply =
      body.action === "start" ? { url: FAKE_URL, reused: false } : body.action === "stop" ? { links_revoked: 1 } : {};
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

// A port with nothing listening, for "server down".
const DOWN_URL = "http://127.0.0.1:9/functions/v1/hook";

let home = "";
afterEach(() => {
  requests = [];
  mode = "ok";
  if (home) rmSync(home, { recursive: true, force: true });
  home = "";
});

/** A fresh TAP_IN_HOME for one test. */
function freshHome() {
  home = mkdtempSync(join(tmpdir(), "tap-in-home-"));
  return home;
}
const shareFile = (/** @type {string} */ id) => join(home, "sharing", `${id}.json`);

/** Pretend /collaborate already ran for `id` in Claude Code process `pid`. */
function seedShare(/** @type {string} */ id, pid = "4242") {
  mkdirSync(join(home, "sharing"), { recursive: true });
  writeFileSync(shareFile(id), JSON.stringify({ url: FAKE_URL, pid, started_at: "2026-12-08T00:00:00.000Z" }));
}

/**
 * Run the hook script asynchronously (the fake server runs in this process).
 * @param {string} name
 * @param {string} input
 * @param {{ url?: string, pid?: string }} [opts]
 */
function runHook(name, input, { url = serverUrl, pid = "4242" } = {}) {
  return new Promise((resolve) => {
    const started = Date.now();
    const env = {
      ...process.env,
      TAP_IN_HOME: home || freshHome(),
      CLAUDE_PLUGIN_OPTION_SERVER_URL: url,
      CLAUDE_PID: pid,
    };
    const child = spawn(process.execPath, [hookMjs, name], { env });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.stderr.on("data", (c) => (stderr += c));
    const killer = setTimeout(() => child.kill("SIGKILL"), 15000);
    child.on("close", (status) => {
      clearTimeout(killer);
      resolve({ status, stdout, stderr, ms: Date.now() - started });
    });
    child.stdin.end(input);
  }).then((r) => /** @type {{ status: number, stdout: string, stderr: string, ms: number }} */ (r));
}

const out = (/** @type {string} */ stdout) => JSON.parse(stdout);

// ---------------------------------------------------------------------------
// Sharing off: nothing is sent
// ---------------------------------------------------------------------------

for (const name of EVENTS) {
  test(`${name}, not shared: sends nothing, prints nothing, exits 0`, async () => {
    freshHome();
    const r = await runHook(name, sampleEvent(name));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "");
    assert.equal(requests.length, 0);
  });
}

test("plain /collaborate (not resolved, e.g. in -p) does not start sharing", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/collaborate" }));
  assert.equal(r.stdout, "");
  assert.equal(requests.length, 0);
  assert.equal(existsSync(shareFile(SESSION)), false);
});

test("/tap-in:collaborate in the middle of a prompt does not start sharing", async () => {
  freshHome();
  const r = await runHook(
    "UserPromptSubmit",
    sampleEvent("UserPromptSubmit", { prompt: "what does /tap-in:collaborate do?" }),
  );
  assert.equal(r.stdout, "");
  assert.equal(requests.length, 0);
});

test("a session id that isn't a UUID is ignored: no request, no file", async () => {
  freshHome();
  const r = await runHook(
    "UserPromptSubmit",
    sampleEvent("UserPromptSubmit", { session_id: "../../evil", prompt: "/tap-in:collaborate" }),
  );
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  assert.equal(requests.length, 0);
  assert.equal(existsSync(join(home, "sharing")), false);
});

// ---------------------------------------------------------------------------
// /tap-in:collaborate
// ---------------------------------------------------------------------------

test("/tap-in:collaborate: asks the server, stores the share (0600), shows the link", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:collaborate" }));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(
    requests.map((q) => q.body),
    [{ action: "start", session_id: SESSION, project: "demo-app" }],
  );
  const o = out(r.stdout);
  assert.match(o.systemMessage, new RegExp(FAKE_URL));
  assert.match(o.systemMessage, /\/tap-in:stop-sharing/);
  assert.match(o.hookSpecificOutput.additionalContext, new RegExp(FAKE_URL));
  assert.equal(o.hookSpecificOutput.hookEventName, "UserPromptSubmit");
  assert.equal(statSync(shareFile(SESSION)).mode & 0o777, 0o600);
});

test("/tap-in:collaborate with arguments still starts sharing", async () => {
  freshHome();
  await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:collaborate now" }));
  assert.equal(requests[0]?.body.action, "start");
  assert.equal(existsSync(shareFile(SESSION)), true);
});

test("/tap-in:collaborate, server down: says sharing did not start, stores nothing", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:collaborate" }), {
    url: DOWN_URL,
  });
  assert.equal(r.status, 0);
  assert.match(out(r.stdout).systemMessage, /did not start/);
  assert.equal(existsSync(shareFile(SESSION)), false);
});

test("/tap-in:collaborate, server error: says sharing did not start, stores nothing", async () => {
  freshHome();
  mode = "error";
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:collaborate" }));
  assert.match(out(r.stdout).systemMessage, /did not start/);
  assert.equal(existsSync(shareFile(SESSION)), false);
});

test("/tap-in:collaborate, server never answers: gives up in time, stores nothing", async () => {
  freshHome();
  mode = "hang";
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:collaborate" }));
  assert.equal(r.status, 0);
  assert.ok(r.ms < 8000, `took ${r.ms} ms; the hook's timeout is 10 s`);
  assert.match(out(r.stdout).systemMessage, /did not start/);
  assert.equal(existsSync(shareFile(SESSION)), false);
});

// ---------------------------------------------------------------------------
// While shared: one step per event, plus the reminder
// ---------------------------------------------------------------------------

/** What every event sends while shared. */
const base = (/** @type {string} */ name) => ({
  action: "event",
  session_id: SESSION,
  hook_event_name: name,
  prompt_id: PROMPT_ID,
});

test("PreToolUse, shared: a started step with the concrete action, prints nothing", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("PreToolUse", sampleEvent("PreToolUse"));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.deepEqual(requests.map((q) => q.body), [
    { ...base("PreToolUse"), tool_use_id: "toolu_test", tool_name: "Read", summary: "Reading `src/fake-signup.tsx`" },
  ]);
});

test("PostToolUse, shared: the finished step with a short result and its duration", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("PostToolUse", sampleEvent("PostToolUse"));
  assert.equal(r.stdout, "");
  assert.deepEqual(requests[0]?.body, {
    ...base("PostToolUse"),
    tool_use_id: "toolu_test",
    tool_name: "Read",
    summary: "Reading `src/fake-signup.tsx`",
    result: "3 lines",
    duration_ms: 4,
  });
});

test("PostToolUseFailure, shared: the failed step, with the exit code but not the error text", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("PostToolUseFailure", sampleEvent("PostToolUseFailure"));
  assert.equal(r.stdout, "");
  assert.deepEqual(requests[0]?.body, {
    ...base("PostToolUseFailure"),
    tool_use_id: "toolu_test",
    tool_name: "Bash",
    summary: "Running: List a folder",
    result: "Failed (exit 1)",
    duration_ms: 11,
  });
});

test("PostToolUseFailure without an exit code: just Failed, or Interrupted", async () => {
  freshHome();
  seedShare(SESSION);
  await runHook("PostToolUseFailure", sampleEvent("PostToolUseFailure", { error: SECRET_OUTPUT }));
  await runHook("PostToolUseFailure", sampleEvent("PostToolUseFailure", { error: SECRET_OUTPUT, is_interrupt: true }));
  assert.deepEqual(requests.map((q) => q.body.result), ["Failed", "Interrupted"]);
});

test("Stop, shared: the event only, prints nothing", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("Stop", sampleEvent("Stop"));
  assert.equal(r.stdout, "");
  assert.deepEqual(requests[0]?.body, base("Stop"));
});

test("UserPromptSubmit, shared: a prompt step without the text, and the reminder for the host", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit"));
  assert.deepEqual(requests[0]?.body, { ...base("UserPromptSubmit"), kind: "prompt", summary: "Host sent a prompt" });
  const o = out(r.stdout);
  assert.match(o.systemMessage, /sharing this session/);
  assert.match(o.systemMessage, new RegExp(FAKE_URL));
  assert.equal(o.hookSpecificOutput, undefined, "the reminder is for the host, not Claude");
});

test("UserPromptSubmit from Claude Code (a background task finished): a notice, no reminder", async () => {
  freshHome();
  seedShare(SESSION);
  const prompt = `<task-notification>\n<task-id>fake</task-id>\n<summary>${SECRET_OUTPUT}</summary>`;
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt }));
  assert.deepEqual(requests[0]?.body, {
    ...base("UserPromptSubmit"),
    kind: "notice",
    summary: "A background task finished",
  });
  assert.equal(r.stdout, "");
});

test("a subagent's step carries its agent_id", async () => {
  freshHome();
  seedShare(SESSION);
  await runHook("PreToolUse", sampleEvent("PreToolUse", { agent_id: "a9f66b616f9b3e5f8", agent_type: "general-purpose" }));
  assert.equal(requests[0]?.body.agent_id, "a9f66b616f9b3e5f8");
  assert.equal(requests[0]?.body.agent_type, undefined);
});

// One line per tool (plan: docs/plans/2026-12-08-5-log-steps.md).
const SUMMARIES = [
  ["Read", { file_path: `${CWD}/src/signup.tsx` }, "Reading `src/signup.tsx`"],
  ["Write", { file_path: `${CWD}/notes.txt`, content: SECRET_FILE_BODY }, "Writing `notes.txt`"],
  ["Edit", { file_path: `${CWD}/api/users.ts`, old_string: SECRET_FILE_BODY }, "Editing `api/users.ts`"],
  ["MultiEdit", { file_path: `${CWD}/api/users.ts`, edits: [] }, "Editing `api/users.ts`"],
  ["NotebookEdit", { notebook_path: `${CWD}/analysis.ipynb`, new_source: SECRET_FILE_BODY }, "Editing `analysis.ipynb`"],
  ["Bash", { command: SECRET_COMMAND, description: "Run the tests" }, "Running: Run the tests"],
  ["Bash", { command: SECRET_COMMAND }, "Running a command"],
  ["Grep", { pattern: SECRET_PATTERN, path: `${CWD}/src` }, "Searching the code in `src`"],
  ["Grep", { pattern: SECRET_PATTERN }, "Searching the code"],
  ["Glob", { pattern: "src/**/*.ts" }, "Finding files matching `src/**/*.ts`"],
  ["WebSearch", { query: "OAuth PKCE" }, 'Searching the web for "OAuth PKCE"'],
  ["WebFetch", { url: "https://docs.example.com/guide?token=fake-token-stays-local", prompt: SECRET_PROMPT }, "Fetching docs.example.com"],
  ["WebFetch", { url: "not a url" }, "Fetching a web page"],
  ["Agent", { description: "Read src/api.ts", prompt: SECRET_PROMPT }, "Starting a subagent: Read src/api.ts"],
  ["Task", { description: "Explore the repo", prompt: SECRET_PROMPT }, "Starting a subagent: Explore the repo"],
  ["Skill", { skill: "tap-in:collaborate", args: SECRET_PROMPT }, "Using the `tap-in:collaborate` skill"],
  ["TodoWrite", { todos: [{ content: SECRET_PROMPT }] }, "Updating the to-do list"],
  ["AskUserQuestion", { questions: [{ question: SECRET_PROMPT }] }, "Asking the host a question"],
  ["ToolSearch", { query: "select:WebSearch" }, "Loading a tool"],
  ["mcp__plugin_tap-in_tapin__ask_teammate", { question: SECRET_PROMPT }, "Using `ask_teammate` (`plugin_tap-in_tapin`)"],
  ["SomeNewTool", { anything: SECRET_PROMPT }, "Using `SomeNewTool`"],
];

test("each tool gets its one-line summary, built only from allowed fields", async () => {
  freshHome();
  seedShare(SESSION);
  for (const [tool_name, tool_input] of SUMMARIES) {
    await runHook("PreToolUse", sampleEvent("PreToolUse", { tool_name, tool_input }));
  }
  assert.deepEqual(requests.map((q) => q.body.summary), SUMMARIES.map(([, , summary]) => summary));
});

test("paths: relative inside the project, the file name only outside it", async () => {
  freshHome();
  seedShare(SESSION);
  for (const file_path of ["src/already-relative.ts", "/Users/fake-host/.zshrc", `${CWD}/../other-app/x.ts`, CWD]) {
    await runHook("PreToolUse", sampleEvent("PreToolUse", { tool_input: { file_path } }));
  }
  await runHook("PreToolUse", sampleEvent("PreToolUse", { tool_name: "Glob", tool_input: { pattern: "/Users/fake-host/**/*.env" } }));
  assert.deepEqual(requests.map((q) => q.body.summary), [
    "Reading `src/already-relative.ts`",
    "Reading `.zshrc`",
    "Reading `x.ts`",
    "Reading `.`",
    "Finding files matching `*.env`",
  ]);
});

test("without a usable project folder: the file name only", async () => {
  freshHome();
  seedShare(SESSION);
  // A missing or relative folder, or one so shallow that relative paths would
  // still carry the username (/, /Users, or above the home folder).
  const folders = [undefined, "relative/folder", "/", "/Users", dirname(homedir())];
  for (const cwd of folders) {
    await runHook("PreToolUse", sampleEvent("PreToolUse", { cwd, tool_input: { file_path: "/Users/fake-host/.zshrc" } }));
  }
  assert.deepEqual(requests.map((q) => q.body.summary), folders.map(() => "Reading `.zshrc`"));
});

test("a Glob pattern with absolute paths inside braces: no pattern sent", async () => {
  freshHome();
  seedShare(SESSION);
  for (const pattern of ["{/Users/fake-host/a,/Users/fake-host/b}/*.ts", "src/{a, ~/b}/*.ts"]) {
    await runHook("PreToolUse", sampleEvent("PreToolUse", { tool_name: "Glob", tool_input: { pattern } }));
  }
  assert.deepEqual(requests.map((q) => q.body.summary), ["Finding files", "Finding files"]);
});

test("long fields are cut, so a summary stays short", async () => {
  freshHome();
  seedShare(SESSION);
  await runHook("PreToolUse", sampleEvent("PreToolUse", { tool_name: "Bash", tool_input: { description: "x".repeat(1000) } }));
  const summary = String(requests[0]?.body.summary);
  assert.ok(summary.length <= 200, `summary is ${summary.length} characters`);
  assert.ok(summary.endsWith("…"));
});

test("results: counts only, and nothing for tools without one", async () => {
  freshHome();
  seedShare(SESSION);
  const post = (/** @type {string} */ tool_name, /** @type {unknown} */ tool_response) =>
    runHook("PostToolUse", sampleEvent("PostToolUse", { tool_name, tool_input: {}, tool_response }));
  await post("Read", { type: "text", file: { content: "one line, no newline" } });
  await post("Glob", { filenames: ["src/api.ts"], numFiles: 1, truncated: false });
  await post("Grep", { mode: "files_with_matches", filenames: ["a", "b"], numFiles: 2 });
  await post("Bash", { stdout: SECRET_OUTPUT, stderr: "", interrupted: false });
  await post("WebSearch", { query: "q", results: [{ content: SECRET_OUTPUT }] });
  assert.deepEqual(requests.map((q) => q.body.result), ["1 line", "1 file", "2 files", undefined, undefined]);
});

test("shared: no request body ever holds prompts, commands, file bodies, output, replies or absolute paths", async () => {
  freshHome();
  seedShare(SESSION);
  for (const name of EVENTS) await runHook(name, sampleEvent(name, { source: "compact" }));
  for (const [tool_name, tool_input] of SUMMARIES) {
    await runHook("PreToolUse", sampleEvent("PreToolUse", { tool_name, tool_input }));
    await runHook("PostToolUse", sampleEvent("PostToolUse", { tool_name, tool_input, tool_response: { stdout: SECRET_OUTPUT } }));
  }
  const all = JSON.stringify(requests.map((q) => q.body));
  for (const secret of [
    SECRET_PROMPT,
    SECRET_COMMAND,
    SECRET_PATTERN,
    SECRET_FILE_BODY,
    SECRET_OUTPUT,
    SECRET_REPLY,
    "fake-token-stays-local",
    "/tmp/tap-in-test",
    "/Users/",
  ]) {
    assert.equal(all.includes(secret), false, `request bodies include ${secret}`);
  }
  assert.equal(requests.length, EVENTS.length + 2 * SUMMARIES.length);
});

test("shared, server never answers: an event gives up in about 3 s, exits 0", async () => {
  freshHome();
  seedShare(SESSION);
  mode = "hang";
  const r = await runHook("PostToolUse", sampleEvent("PostToolUse"));
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  assert.ok(r.ms < 4500, `took ${r.ms} ms`);
});

test("shared, server down: an event exits 0 quickly", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("PreToolUse", sampleEvent("PreToolUse"), { url: DOWN_URL });
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  assert.ok(r.ms < 2000, `took ${r.ms} ms`);
});

// ---------------------------------------------------------------------------
// /tap-in:stop-sharing
// ---------------------------------------------------------------------------

test("/tap-in:stop-sharing: deletes the share, turns the links off, then sends nothing more", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:stop-sharing" }));
  assert.deepEqual(
    requests.map((q) => q.body),
    [{ action: "stop", session_id: SESSION }],
  );
  const o = out(r.stdout);
  assert.match(o.systemMessage, /stopped sharing/);
  assert.match(o.hookSpecificOutput.additionalContext, /stopped sharing/);
  assert.equal(existsSync(shareFile(SESSION)), false);

  requests = [];
  await runHook("PostToolUse", sampleEvent("PostToolUse"));
  assert.equal(requests.length, 0);
});

test("/tap-in:stop-sharing, not shared: says so, sends nothing", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:stop-sharing" }));
  assert.match(out(r.stdout).systemMessage, /isn't sharing/);
  assert.equal(requests.length, 0);
});

test("/tap-in:stop-sharing, server down: stops sending, says the links may still open, and a retry turns them off", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:stop-sharing" }), {
    url: DOWN_URL,
  });
  assert.equal(r.status, 0);
  assert.match(out(r.stdout).systemMessage, /may still open/);

  // Stopped here: no events and no reminder while the stop is pending.
  const ev = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit"));
  assert.equal(ev.stdout, "");
  await runHook("PostToolUse", sampleEvent("PostToolUse"));
  assert.equal(requests.length, 0);

  // The retry reaches the server and clears the pending stop.
  const retry = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:stop-sharing" }));
  assert.deepEqual(
    requests.map((q) => q.body),
    [{ action: "stop", session_id: SESSION }],
  );
  assert.match(out(retry.stdout).systemMessage, /stopped sharing/);
  assert.equal(existsSync(shareFile(SESSION)), false);
});

test("/tap-in:stop-sharing with two stops to make and a server that never answers: still finishes in time", async () => {
  freshHome();
  seedShare(SESSION);
  // A stop left pending in another session: stopped while the server was down.
  seedShare(OTHER_SESSION);
  await runHook(
    "UserPromptSubmit",
    sampleEvent("UserPromptSubmit", { session_id: OTHER_SESSION, prompt: "/tap-in:stop-sharing" }),
    { url: DOWN_URL },
  );
  mode = "hang";
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:stop-sharing" }));
  assert.equal(requests.length, 2);
  assert.ok(r.ms < 8000, `took ${r.ms} ms; the hook's timeout is 10 s`);
  assert.match(out(r.stdout).systemMessage, /may still open/);
});

test("/tap-in:collaborate while shared, server down: keeps sharing and shows the stored link", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:collaborate" }), {
    url: DOWN_URL,
  });
  const o = out(r.stdout);
  assert.match(o.systemMessage, /already sharing/);
  assert.match(o.systemMessage, new RegExp(FAKE_URL));
  assert.doesNotMatch(o.systemMessage, /did not start/);
  assert.equal(existsSync(shareFile(SESSION)), true);
});

// ---------------------------------------------------------------------------
// Resume and /clear stop sharing (Ali, Dec 8)
// ---------------------------------------------------------------------------

test("SessionStart resume of a shared session: stops it and tells the host", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("SessionStart", sampleEvent("SessionStart", { source: "resume" }));
  assert.deepEqual(
    requests.map((q) => q.body),
    [{ action: "stop", session_id: SESSION }],
  );
  assert.match(out(r.stdout).systemMessage, /stopped sharing this session when it was resumed/);
  assert.equal(existsSync(shareFile(SESSION)), false);
});

test("after a resume stopped sharing, the next prompt tells the host once (resume messages aren't shown)", async () => {
  freshHome();
  seedShare(SESSION);
  await runHook("SessionStart", sampleEvent("SessionStart", { source: "resume" }));
  requests = [];

  const first = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit"));
  const o = out(first.stdout);
  assert.match(o.systemMessage, /stopped sharing this session when it was resumed/);
  assert.equal(o.hookSpecificOutput, undefined);
  assert.equal(requests.length, 0, "not shared any more, so nothing is sent");

  const second = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit"));
  assert.equal(second.stdout, "", "the notice shows only once");
});

test("the resume notice comes along with /tap-in:collaborate's own message", async () => {
  freshHome();
  seedShare(SESSION);
  await runHook("SessionStart", sampleEvent("SessionStart", { source: "resume" }));
  const r = await runHook("UserPromptSubmit", sampleEvent("UserPromptSubmit", { prompt: "/tap-in:collaborate" }));
  const o = out(r.stdout);
  assert.match(o.systemMessage, /when it was resumed[\s\S]*is sharing this session/);
  assert.match(o.hookSpecificOutput.additionalContext, new RegExp(FAKE_URL));
});

test("SessionStart resume, server down: stops sending and says the links may still open", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("SessionStart", sampleEvent("SessionStart", { source: "resume" }), { url: DOWN_URL });
  assert.match(out(r.stdout).systemMessage, /may still open/);
  await runHook("PostToolUse", sampleEvent("PostToolUse"));
  assert.equal(requests.length, 0);
});

test("SessionStart clear, server down: /tap-in:stop-sharing in the new conversation retries the old stop", async () => {
  freshHome();
  seedShare(SESSION, "1111");
  const r = await runHook("SessionStart", sampleEvent("SessionStart", { session_id: NEW_SESSION, source: "clear" }), {
    url: DOWN_URL,
    pid: "1111",
  });
  assert.match(out(r.stdout).systemMessage, /may still open/);

  await runHook(
    "UserPromptSubmit",
    sampleEvent("UserPromptSubmit", { session_id: NEW_SESSION, prompt: "/tap-in:stop-sharing" }),
    { pid: "1111" },
  );
  assert.deepEqual(
    requests.map((q) => q.body),
    [{ action: "stop", session_id: SESSION }],
  );
  assert.equal(existsSync(shareFile(SESSION)), false);
});

test("SessionStart resume of a session that wasn't shared: sends nothing", async () => {
  freshHome();
  const r = await runHook("SessionStart", sampleEvent("SessionStart", { source: "resume" }));
  assert.equal(r.stdout, "");
  assert.equal(requests.length, 0);
});

test("SessionStart compact keeps sharing (same conversation)", async () => {
  freshHome();
  seedShare(SESSION);
  const r = await runHook("SessionStart", sampleEvent("SessionStart", { source: "compact" }));
  assert.equal(r.stdout, "");
  assert.deepEqual(requests[0]?.body, base("SessionStart"));
  assert.equal(existsSync(shareFile(SESSION)), true);
});

test("SessionStart clear: stops shares from the same Claude Code process only", async () => {
  freshHome();
  seedShare(SESSION, "1111"); // this process, before /clear
  seedShare(OTHER_SESSION, "2222"); // another Claude Code window
  const r = await runHook("SessionStart", sampleEvent("SessionStart", { session_id: NEW_SESSION, source: "clear" }), {
    pid: "1111",
  });
  assert.deepEqual(
    requests.map((q) => q.body),
    [{ action: "stop", session_id: SESSION }],
  );
  assert.match(out(r.stdout).systemMessage, /conversation was cleared/);
  assert.deepEqual(readdirSync(join(home, "sharing")), [`${OTHER_SESSION}.json`]);
});

test("SessionStart clear with nothing shared: sends nothing", async () => {
  freshHome();
  const r = await runHook("SessionStart", sampleEvent("SessionStart", { session_id: NEW_SESSION, source: "clear" }));
  assert.equal(r.stdout, "");
  assert.equal(requests.length, 0);
});

// ---------------------------------------------------------------------------
// Fail open, and the sh wrapper
// ---------------------------------------------------------------------------

test("bad JSON on stdin: prints nothing and exits 0 (fails open)", async () => {
  freshHome();
  const r = await runHook("PostToolUse", "{not json");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
});

test("empty stdin: exits 0 quickly", async () => {
  freshHome();
  const r = await runHook("Stop", "");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.ok(r.ms < 1000, `took ${r.ms} ms`);
});

/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {string | undefined} input
 * @param {NodeJS.ProcessEnv} env
 */
function runSync(cmd, args, input, env) {
  return spawnSync(cmd, args, { input, env, encoding: "utf8", timeout: 5000 });
}

test("wrapper with Node available: runs the script (no output)", () => {
  const h = freshHome();
  const r = runSync("/bin/sh", [hookSh, "SessionStart"], sampleEvent("SessionStart"), {
    ...process.env,
    TAP_IN_HOME: h,
    CLAUDE_PLUGIN_OPTION_SERVER_URL: DOWN_URL,
  });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
});

// PATH without node: a temp folder holding only `cat` (which the wrapper
// uses to drain stdin). Works even where node is in /usr/bin.
const noNodeDir = mkdtempSync(join(tmpdir(), "tap-in-no-node-"));
const catPath = ["/bin/cat", "/usr/bin/cat"].find((p) => existsSync(p));
if (!catPath) throw new Error("no cat binary found");
symlinkSync(catPath, join(noNodeDir, "cat"));
after(() => rmSync(noNodeDir, { recursive: true, force: true }));
const noNodeEnv = { PATH: noNodeDir };

test("wrapper without Node, SessionStart: shows one systemMessage, exits 0", () => {
  const r = runSync("/bin/sh", [hookSh, "SessionStart"], sampleEvent("SessionStart"), noNodeEnv);
  assert.equal(r.status, 0, r.stderr);
  const o = JSON.parse(r.stdout);
  assert.match(o.systemMessage, /Tap In needs Node\.js/);
});

for (const name of EVENTS.filter((e) => e !== "SessionStart")) {
  test(`wrapper without Node, ${name}: silent, exits 0`, () => {
    const r = runSync("/bin/sh", [hookSh, name], sampleEvent(name), noNodeEnv);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "");
  });
}
