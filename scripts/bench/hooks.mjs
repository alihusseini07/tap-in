// @ts-check
// Times each Tap In hook the way Claude Code runs it (#107; plan:
// docs/plans/2026-12-12-107-latency-and-tokens.md). Not shipped in the plugin.
//
//   node scripts/bench/hooks.mjs [--server fake|local|hosted] [--runs 20] [--local-url URL] [--hook path/to/hook.sh]
//
// --hook runs another copy of the plugin's hook (e.g. the committed one, from
// `git archive HEAD plugin/scripts`), for before-and-after numbers.
//
// - fake: an in-process server that answers at once, so "shared" is the
//   script's own cost (as the plugin's tests do).
// - local: the local stack (`supabase start`, `supabase functions serve`);
//   --local-url for a stack on other ports.
// - hosted: the hosted function, the plugin's default. Run it in your own
//   terminal: inside a Claude Code session with Tap In, the guard (#14) stops
//   commands that reach it.
//
// Every run is fake data: a scratch TAP_IN_HOME, a scratch git project, and
// one fake session per run of this script, whose share is stopped at the end.
//
// What it prints, per label, in ms: median, p90 and max.
// - node: `node -e 0`; sh+node: `sh -c 'exec node -e 0'`;
// - start+imports: hook.sh with an empty event (Node, then every module
//   hook.mjs imports, then nothing to do);
// - unshared <event>: each event with no share file;
// - shared <event>: each event with a live share;
// - request fresh/warm <kind>: one request from this process, on a new
//   connection each time, or on one kept alive; `bad` is a body the function
//   refuses before any database call.
// The JSON with every sample goes to scripts/bench/results/ (gitignored).

import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");

// ---------------------------------------------------------------------------
// Arguments
// ---------------------------------------------------------------------------

/** @param {string} name @param {string} fallback */
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const SERVER = arg("server", "fake");
const RUNS = Number(arg("runs", "20"));
const LOCAL_URL = arg("local-url", "http://127.0.0.1:54321/functions/v1/hook");
const HOOK_SH = arg("hook", join(REPO, "plugin", "scripts", "hook.sh"));
if (!["fake", "local", "hosted"].includes(SERVER) || !Number.isInteger(RUNS) || RUNS < 1) {
  console.error("usage: node scripts/bench/hooks.mjs [--server fake|local|hosted] [--runs 20]");
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Scratch folders and the server
// ---------------------------------------------------------------------------

const root = realpathSync(mkdtempSync(join(tmpdir(), "tap-in-bench-")));
const tapInHome = join(root, "tap-in-home");
const project = join(root, "bench-project");
mkdirSync(tapInHome);
mkdirSync(join(project, "src"), { recursive: true });
spawnSync("git", ["init", "-q", "."], { cwd: project });
// A .env, so redaction reads one as it would in a real project (fake value).
writeFileSync(join(project, ".env"), `BENCH_FAKE_TOKEN=${"fake".repeat(6)}\n`);
writeFileSync(join(project, ".gitignore"), ".env\n");

/** @type {http.Server | null} */
let fakeServer = null;
/** The function's URL for this run. */
async function serverUrlFor(/** @type {string} */ which) {
  if (which === "local") return LOCAL_URL;
  if (which === "hosted") {
    // The plugin's own default, so this file never spells it out.
    delete process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL;
    const { serverUrl } = await import("../../plugin/scripts/share.mjs");
    return serverUrl();
  }
  // fake: answers every action at once.
  fakeServer = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      let action = "";
      try {
        action = JSON.parse(body).action;
      } catch {
        // a bad body
      }
      res.setHeader("content-type", "application/json");
      if (!action) {
        res.statusCode = 400;
        res.end('{"error":"bad request"}');
      } else if (action === "start") res.end('{"url":"http://localhost:5173/s/fake-bench-token","reused":false}');
      else res.end("{}");
    });
  });
  await new Promise((resolve) => fakeServer?.listen(0, "127.0.0.1", () => resolve(undefined)));
  const address = fakeServer.address();
  return `http://127.0.0.1:${typeof address === "object" && address ? address.port : 0}/hook`;
}

const URL_ = await serverUrlFor(SERVER);
process.env.TAP_IN_HOME = tapInHome;
process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL = URL_;
const { post, startShare, deleteShare } = await import("../../plugin/scripts/share.mjs");

/** What each hook process gets, as under Claude Code, plus a fixed width (no /dev/tty). */
const HOOK_ENV = {
  ...process.env,
  TAP_IN_HOME: tapInHome,
  CLAUDE_PLUGIN_OPTION_SERVER_URL: URL_,
  CLAUDE_PLUGIN_ROOT: join(REPO, "plugin"),
  TAP_IN_COLUMNS: "100",
};

// ---------------------------------------------------------------------------
// Timing
// ---------------------------------------------------------------------------

/** @type {Record<string, number[]>} */
const samples = {};
const record = (/** @type {string} */ label, /** @type {number} */ ms) => (samples[label] ??= []).push(ms);

/**
 * Run one process to its end, feeding `input` on stdin. Wall time in ms.
 * @param {string} command @param {string[]} args @param {string} input
 */
function timed(command, args, input) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const child = spawn(command, args, { env: HOOK_ENV, stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    child.stdout.on("data", (c) => (out += c));
    child.on("error", reject);
    child.on("close", (code) => {
      const ms = performance.now() - start;
      if (code !== 0) reject(new Error(`${command} ${args.join(" ")} exited ${code}`));
      else resolve({ ms, out });
    });
    child.stdin.end(input);
  });
}

/** One hook event, as Claude Code runs it: hook.sh <Event>, the event on stdin. */
async function hook(/** @type {string} */ label, /** @type {Record<string, unknown>} */ event) {
  const { ms } = /** @type {{ ms: number }} */ (await timed(HOOK_SH, [String(event.hook_event_name)], JSON.stringify(event)));
  record(label, ms);
}

// ---------------------------------------------------------------------------
// One turn's events: a prompt, then Read, Bash, Edit and Write, then Stop
// ---------------------------------------------------------------------------

const lines = (/** @type {number} */ n, prefix = "line") => Array.from({ length: n }, (_, i) => `${prefix} ${i + 1}`).join("\n") + "\n";

/**
 * The events of one fake turn, in order, with fresh ids.
 * @param {string} sessionId
 * @param {number} run
 * @returns {[string, Record<string, unknown>][]} label and event
 */
function turn(sessionId, run) {
  const promptId = randomUUID();
  const base = { session_id: sessionId, transcript_path: join(root, "transcript.jsonl"), cwd: project, prompt_id: promptId, permission_mode: "default" };
  const id = (/** @type {string} */ tool) => `toolu_bench_${run}_${tool}_${randomUUID().slice(0, 8)}`;
  /** @type {[string, Record<string, unknown>][]} */
  const events = [["UserPromptSubmit", { ...base, hook_event_name: "UserPromptSubmit", prompt: "Add a slugify helper to src/text.js, with tests, and run them." }]];
  const tool = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ input, /** @type {Record<string, unknown>} */ response) => {
    const tool_use_id = id(name);
    events.push([`PreToolUse ${name}`, { ...base, hook_event_name: "PreToolUse", tool_name: name, tool_input: input, tool_use_id }]);
    events.push([`PostToolUse ${name}`, { ...base, hook_event_name: "PostToolUse", tool_name: name, tool_input: input, tool_response: response, tool_use_id, duration_ms: 12 }]);
  };

  const readPath = join(project, "src", "read-me.js");
  writeFileSync(readPath, lines(40, "// read"));
  tool("Read", { file_path: readPath }, { type: "text", file: { filePath: readPath, content: lines(40, "// read"), numLines: 40, startLine: 1, totalLines: 40 } });

  tool(
    "Bash",
    { command: "node --test src/", description: "Runs the project's tests; changes nothing. Why: check the new helper." },
    { stdout: lines(30, "ok"), stderr: "", interrupted: false, isImage: false },
  );

  // An Edit replacing line 5 of a 10-line file with two lines (the shape files.test.mjs uses).
  const editRel = `src/edit-${run}.js`;
  const old = lines(10);
  const now = old.replace("line 5\n", "line 5 beta\nline 5 gamma\n");
  const editPath = join(project, editRel);
  writeFileSync(editPath, now);
  const patch = [{ oldStart: 2, oldLines: 7, newStart: 2, newLines: 8, lines: [" line 2", " line 3", " line 4", "-line 5", "+line 5 beta", "+line 5 gamma", " line 6", " line 7", " line 8"] }];
  tool(
    "Edit",
    { file_path: editPath, old_string: "line 5", new_string: "line 5 beta\nline 5 gamma" },
    { filePath: editPath, oldString: "line 5", newString: "line 5 beta\nline 5 gamma", originalFile: old, structuredPatch: patch, userModified: false, replaceAll: false },
  );

  // A new 120-line file.
  const writePath = join(project, "src", `new-${run}.js`);
  const content = lines(120, "export const x");
  writeFileSync(writePath, content);
  tool("Write", { file_path: writePath, content }, { type: "create", filePath: writePath, content, structuredPatch: [] });

  events.push(["Stop", { ...base, hook_event_name: "Stop", stop_hook_active: false, last_assistant_message: "Added `slugify` with tests; all pass." }]);
  return events;
}

// ---------------------------------------------------------------------------
// Single requests: fresh connection vs kept alive
// ---------------------------------------------------------------------------

const target = new URL(URL_);
const lib = target.protocol === "https:" ? https : http;
const keepAlive = new lib.Agent({ keepAlive: true, maxSockets: 1 });

/** POST once; ms until the whole reply is read. @param {unknown} body @param {http.Agent | false} agent */
function request(body, agent) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    const data = JSON.stringify(body);
    const req = lib.request(
      target,
      { method: "POST", agent, headers: { "content-type": "application/json", "content-length": Buffer.byteLength(data) } },
      (res) => {
        res.resume();
        res.on("end", () => resolve(performance.now() - start));
      },
    );
    req.on("error", reject);
    req.setTimeout(15000, () => req.destroy(new Error("timeout")));
    req.end(data);
  });
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

const sessionId = randomUUID();
let started = false;
const firstRequestMs = await request({}, false).catch(() => null);
try {
  // Process start-up, with nothing of ours.
  for (let i = 0; i < RUNS; i++) {
    record("node -e 0", /** @type {{ ms: number }} */ (await timed(process.execPath, ["-e", "0"], "")).ms);
    record("sh+node -e 0", /** @type {{ ms: number }} */ (await timed("sh", ["-c", `exec "${process.execPath}" -e 0`], "")).ms);
    record("start+imports", /** @type {{ ms: number }} */ (await timed(HOOK_SH, ["PreToolUse"], "{}")).ms);
  }

  // Unshared: no share file, nothing sent.
  for (let run = 0; run < RUNS; run++) {
    for (const [label, event] of turn(sessionId, run)) await hook(`unshared ${label}`, event);
  }

  // Shared: a real share on the chosen server.
  const { url } = await startShare(sessionId, project);
  if (!url) throw new Error(`couldn't start a share on the ${SERVER} server`);
  started = true;
  for (let run = 0; run < RUNS; run++) {
    for (const [label, event] of turn(sessionId, RUNS + run)) await hook(`shared ${label}`, event);
  }

  // Single requests, against the live share.
  if (SERVER !== "fake") {
    const pre = (/** @type {number} */ i) => ({
      action: "event",
      session_id: sessionId,
      hook_event_name: "PreToolUse",
      tool_use_id: `toolu_bench_req_${i}`,
      tool_name: "Read",
      summary: "Reading `src/read-me.js`",
    });
    const postDeliver = (/** @type {number} */ i) => ({ ...pre(i), hook_event_name: "PostToolUse", result: "40 lines", duration_ms: 3, deliver: true });
    for (let i = 0; i < RUNS; i++) {
      record("request fresh bad", await request({}, false));
      record("request warm bad", await request({}, keepAlive));
      record("request fresh event", await request(pre(i), false));
      record("request warm event", await request(pre(RUNS + i), keepAlive));
      record("request fresh event+deliver", await request(postDeliver(i), false));
      record("request warm event+deliver", await request(postDeliver(RUNS + i), keepAlive));
    }
  }
} finally {
  if (started) {
    const stopped = await post({ action: "stop", session_id: sessionId }, 10000);
    deleteShare(sessionId);
    console.log(stopped ? "The bench's fake share was stopped." : "WARNING: couldn't confirm the stop; its links end after 60 idle minutes.");
  }
  keepAlive.destroy();
  fakeServer?.close();
  rmSync(root, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

const pct = (/** @type {number[]} */ xs, /** @type {number} */ p) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? NaN;
};
const r = (/** @type {number} */ x) => Math.round(x);
console.log(`\nTap In hook bench · server: ${SERVER} · runs: ${RUNS} · node ${process.version} · hook: ${HOOK_SH} · ${new Date().toISOString()}`);
if (firstRequestMs !== null) console.log(`First request of the run (cold?): ${r(firstRequestMs)} ms`);
console.log(`${"label".padEnd(34)} ${"median".padStart(7)} ${"p90".padStart(7)} ${"max".padStart(7)}`);
for (const [label, xs] of Object.entries(samples)) {
  console.log(`${label.padEnd(34)} ${String(r(pct(xs, 50))).padStart(7)} ${String(r(pct(xs, 90))).padStart(7)} ${String(r(Math.max(...xs))).padStart(7)}`);
}
const outDir = join(HERE, "results");
mkdirSync(outDir, { recursive: true });
const file = join(outDir, `hooks-${SERVER}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify({ server: SERVER, runs: RUNS, node: process.version, hook: HOOK_SH, firstRequestMs, samples }, null, 1));
console.log(`\nEvery sample: ${file}`);
