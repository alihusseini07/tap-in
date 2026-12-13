// @ts-check
// Runs one fixed task in a fake project with Claude Code, with and without
// Tap In, and reports time, model requests, tokens and the hooks' time
// (#107; plan: docs/plans/2026-12-12-107-latency-and-tokens.md). Not shipped
// in the plugin. Uses your Claude plan: each run is one small coding task.
//
//   node scripts/bench/session.mjs [--config none,unshared,shared-local] [--runs 3] [--local-url URL]
//
// Configurations:
// - none: no Tap In;
// - unshared: this repo's plugin (--plugin-dir), not shared;
// - shared-local: shared, against the local stack (`supabase functions serve`);
// - shared-hosted: shared, against the hosted function. Run it in your own
//   terminal: inside a Claude Code session with Tap In, the guard (#14)
//   stops commands that reach it.
//
// Each run:
// - a fresh copy of fixture/ (a fake project) and a scratch TAP_IN_HOME;
// - your installed plugins switched off (--settings), so only this repo's
//   copy of Tap In loads; your own hooks and CLAUDE.md still apply, the same
//   in every configuration;
// - the pinned CLI (node_modules/.bin/claude), in -p with stream-json input:
//   a first message ("/tap-in:collaborate" when shared, else "Reply with just:
//   ready"), then the task. Only the task's turn is counted;
// - a shared run's share ends with the run (SessionEnd, #43).
// The JSON of every run goes to scripts/bench/results/ (gitignored).

import { spawn, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, "..", "..");
const CLAUDE = join(REPO, "node_modules", ".bin", "claude");
const CONFIGS = ["none", "unshared", "shared-local", "shared-hosted"];

const TASK =
  "In src/text.js, add and export `slugify(text)`: lowercase it, trim it, turn every run of characters that aren't letters or digits into one hyphen, and drop hyphens at the start and end. Add tests for it to test/text.test.js, run the tests with `node --test`, and fix anything that fails.";

/** Tools a run may use without asking (a -p run can't ask): the task's, and set_context. */
const ALLOWED = ["Bash(node:*)", "Bash(npm test:*)", "Bash(ls:*)", "Read", "Edit", "Write", "Glob", "Grep", "mcp__plugin_tap-in_tapin__set_context"];

/** @param {string} name @param {string} fallback */
function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}
const configs = arg("config", "none,unshared,shared-local").split(",");
const RUNS = Number(arg("runs", "3"));
/** shared-local's server: the local stack, or one on other ports. */
const LOCAL_URL = arg("local-url", "http://127.0.0.1:54321/functions/v1/hook");
if (!configs.every((c) => CONFIGS.includes(c)) || !Number.isInteger(RUNS) || RUNS < 1) {
  console.error(`usage: node scripts/bench/session.mjs [--config ${CONFIGS.join(",")}] [--runs 3]`);
  process.exit(1);
}

/**
 * One run of the task.
 * @param {string} config
 */
async function runOnce(config) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "tap-in-session-bench-")));
  const project = join(root, "bench-project");
  const home = join(root, "tap-in-home");
  cpSync(join(HERE, "fixture"), project, { recursive: true });
  spawnSync("git", ["init", "-q", "."], { cwd: project });
  mkdirSync(home);
  const debugFile = join(root, "debug.log");

  /** @type {Record<string, unknown>} */
  const settings = { enabledPlugins: { "usage-pilot@usage-pilot": false, "tap-in@tap-in": false } };
  if (config === "shared-local") settings.pluginConfigs = { "tap-in@inline": { options: { server_url: LOCAL_URL } } };
  const args = ["-p", "--input-format", "stream-json", "--output-format", "stream-json", "--verbose", "--include-hook-events"];
  args.push("--settings", JSON.stringify(settings), "--debug-file", debugFile, "--allowedTools", ...ALLOWED);
  if (config !== "none") args.push("--plugin-dir", join(REPO, "plugin"));
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, TAP_IN_HOME: home };
  // shared-hosted: the plugin's default server. Nothing set overrides it.
  delete env.CLAUDE_PLUGIN_OPTION_SERVER_URL;

  const messages = [config.startsWith("shared") ? "/tap-in:collaborate" : "Reply with just: ready", TASK];
  /** @type {any[]} */
  const stream = [];
  /** When the task's message was sent (ms since epoch), for the debug log. */
  let taskSentAt = 0;
  const started = Date.now();
  const code = await new Promise((resolve, reject) => {
    const child = spawn(CLAUDE, args, { cwd: project, env, stdio: ["pipe", "pipe", "ignore"] });
    const send = (/** @type {string} */ text) => child.stdin.write(JSON.stringify({ type: "user", message: { role: "user", content: text } }) + "\n");
    let buf = "";
    child.stdout.on("data", (chunk) => {
      buf += chunk;
      for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const m = JSON.parse(line);
        stream.push(m);
        if (m.type !== "result") continue;
        const next = messages.shift();
        if (next === undefined) child.stdin.end();
        else {
          taskSentAt = Date.now();
          send(next);
        }
      }
    });
    child.on("error", reject);
    child.on("close", resolve);
    send(/** @type {string} */ (messages.shift()));
  });

  // The task's turn: everything after the first result.
  const firstResult = stream.findIndex((m) => m.type === "result");
  const warmup = stream[firstResult];
  const turn = stream.slice(firstResult + 1);
  const result = turn.find((m) => m.type === "result");
  const init = stream.find((m) => m.type === "system" && m.subtype === "init");

  // Model requests: assistant messages by id; and the tool calls in each.
  /** @type {Map<string, string[]>} */
  const requests = new Map();
  /** @type {number[]} */
  const bashDescriptions = [];
  for (const m of turn) {
    if (m.type !== "assistant") continue;
    const id = m.message?.id ?? `anon-${requests.size}`;
    const tools = requests.get(id) ?? [];
    for (const c of m.message?.content ?? []) {
      if (c.type !== "tool_use") continue;
      tools.push(c.name);
      if (c.name === "Bash" && typeof c.input?.description === "string") bashDescriptions.push(c.input.description.length);
    }
    requests.set(id, tools);
  }
  /** @type {Record<string, number>} */
  const tools = {};
  for (const list of requests.values()) for (const t of list) tools[t] = (tools[t] ?? 0) + 1;
  const short = (/** @type {string} */ t) => t.replace("mcp__plugin_tap-in_tapin__", "");
  /** Requests whose only tool calls are Tap In's or loading them: a request Claude made for Tap In. */
  const tapInOnly = [...requests.values()].filter((list) => list.length > 0 && list.every((t) => t.startsWith("mcp__plugin_tap-in") || t === "ToolSearch")).length;

  // Tap In's hooks in the task's turn, from Claude Code's debug log.
  /** @type {{ hook: string, ms: number }[]} */
  const hooks = [];
  let log = "";
  try {
    log = readFileSync(debugFile, "utf8");
  } catch {
    // No log.
  }
  for (const line of log.split("\n")) {
    const m = /^(\S+) \[DEBUG\] Hooks: (\S+) \[.*plugin\/scripts\/hook\.sh (\S+)\] \(plugin tap-in@inline\) finished with status \d+ \((\d+)ms\)/.exec(line);
    if (!m || Date.parse(m[1] ?? "") < taskSentAt) continue;
    hooks.push({ hook: (m[2] ?? "").replace("mcp__plugin_tap-in_tapin__", ""), ms: Number(m[4]) });
  }

  const testsPass = spawnSync("node", ["--test"], { cwd: project, encoding: "utf8" }).status === 0;
  rmSync(root, { recursive: true, force: true });
  const u = result?.usage ?? {};
  const w = warmup?.usage ?? {};
  return {
    config,
    exit: code,
    model: init?.model ?? null,
    claudeVersion: init?.claude_code_version ?? null,
    wallMs: Date.now() - started,
    durationMs: result?.duration_ms ?? null,
    apiMs: result?.duration_api_ms ?? null,
    numTurns: result?.num_turns ?? null,
    modelRequests: requests.size,
    tapInOnlyRequests: tapInOnly,
    tokens: { input: u.input_tokens, output: u.output_tokens, cacheRead: u.cache_read_input_tokens, cacheCreation: u.cache_creation_input_tokens },
    // The warm-up turn's input, for tool definitions and the system prompt.
    warmupInput: (w.input_tokens ?? 0) + (w.cache_read_input_tokens ?? 0) + (w.cache_creation_input_tokens ?? 0),
    costUsd: result?.total_cost_usd ?? null,
    tools: Object.fromEntries(Object.entries(tools).map(([k, v]) => [short(k), v])),
    bashDescriptionChars: bashDescriptions,
    hooks,
    hookMs: hooks.reduce((s, h) => s + h.ms, 0),
    hooksOver1s: hooks.filter((h) => h.ms > 1000).length,
    denials: result?.permission_denials ?? [],
    testsPass,
    result: String(result?.result ?? "").slice(0, 200),
  };
}

/** @type {Awaited<ReturnType<typeof runOnce>>[]} */
const runs = [];
for (const config of configs) {
  for (let i = 0; i < RUNS; i++) {
    process.stdout.write(`${config} run ${i + 1}/${RUNS}… `);
    const r = await runOnce(config);
    runs.push(r);
    console.log(`${Math.round((r.durationMs ?? 0) / 1000)} s, ${r.modelRequests} requests, hooks ${r.hookMs} ms, tests ${r.testsPass ? "pass" : "FAIL"}`);
  }
}

// ---------------------------------------------------------------------------
// Report: median [min–max] per configuration
// ---------------------------------------------------------------------------

const median = (/** @type {number[]} */ xs) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? (s[Math.floor((s.length - 1) / 2)] ?? 0) : NaN;
};
const span = (/** @type {number[]} */ xs) => `${Math.round(median(xs))} [${Math.round(Math.min(...xs))}–${Math.round(Math.max(...xs))}]`;
/** @type {[string, (r: Awaited<ReturnType<typeof runOnce>>) => number][]} */
const ROWS = [
  ["task time (s)", (r) => (r.durationMs ?? 0) / 1000],
  ["API time (s)", (r) => (r.apiMs ?? 0) / 1000],
  ["Tap In hooks' time (s)", (r) => r.hookMs / 1000],
  ["hooks over 1 s", (r) => r.hooksOver1s],
  ["model requests", (r) => r.modelRequests],
  ["requests only for Tap In", (r) => r.tapInOnlyRequests],
  ["set_context calls", (r) => r.tools.set_context ?? 0],
  ["ToolSearch calls", (r) => r.tools.ToolSearch ?? 0],
  ["output tokens", (r) => r.tokens.output ?? 0],
  ["input tokens (all)", (r) => (r.tokens.input ?? 0) + (r.tokens.cacheRead ?? 0) + (r.tokens.cacheCreation ?? 0)],
  ["  cache read", (r) => r.tokens.cacheRead ?? 0],
  ["  cache creation", (r) => r.tokens.cacheCreation ?? 0],
  ["Bash description (chars)", (r) => median(r.bashDescriptionChars)],
  ["warm-up turn input tokens", (r) => r.warmupInput],
  ["cost (US cents)", (r) => (r.costUsd ?? 0) * 100],
];
const first = runs[0];
console.log(`\nTap In session bench · ${RUNS} runs each · ${first?.model} · Claude Code ${first?.claudeVersion} · ${new Date().toISOString()}`);
console.log(`${"median [min–max]".padEnd(28)}${configs.map((c) => c.padStart(22)).join("")}`);
for (const [label, get] of ROWS) {
  const cells = configs.map((c) => {
    const xs = runs.filter((r) => r.config === c).map(get).filter((x) => Number.isFinite(x));
    return (xs.length ? span(xs) : "–").padStart(22);
  });
  console.log(`${label.padEnd(28)}${cells.join("")}`);
}
const failed = runs.filter((r) => !r.testsPass || r.exit !== 0 || r.denials.length);
if (failed.length) console.log(`\nWARNING: ${failed.length} run(s) failed the tests, exited non-zero or had a tool denied; see the JSON.`);
const outDir = join(HERE, "results");
mkdirSync(outDir, { recursive: true });
const file = join(outDir, `session-${configs.join("+")}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
writeFileSync(file, JSON.stringify({ task: TASK, runs }, null, 1));
console.log(`\nEvery run: ${file}`);
