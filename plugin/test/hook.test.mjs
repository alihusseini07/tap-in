// @ts-check
// The hook script's contract while sharing is off (#2): read the event,
// print nothing, exit 0. Also: fail open on bad input, and the sh wrapper's
// "Node is missing" message shows at SessionStart only.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const hookMjs = fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url));
const hookSh = fileURLToPath(new URL("../scripts/hook.sh", import.meta.url));

const EVENTS = ["SessionStart", "UserPromptSubmit", "PreToolUse", "PostToolUse", "Stop"];

/** Fake events, shaped like Claude Code's (no real data). */
function sampleEvent(/** @type {string} */ name) {
  /** @type {Record<string, unknown>} */
  const base = {
    session_id: "00000000-0000-4000-8000-000000000000",
    transcript_path: "/tmp/tap-in-test/transcript.jsonl",
    cwd: "/tmp/tap-in-test",
    hook_event_name: name,
  };
  const extra = {
    SessionStart: { source: "startup" },
    UserPromptSubmit: { prompt: "Add a sign-up form" },
    PreToolUse: { tool_name: "Read", tool_input: { file_path: "src/signup.tsx" }, tool_use_id: "toolu_test" },
    PostToolUse: {
      tool_name: "Read",
      tool_input: { file_path: "src/signup.tsx" },
      tool_response: { content: "export {}" },
      tool_use_id: "toolu_test",
    },
    Stop: { stop_hook_active: false, last_assistant_message: "Done." },
  }[name];
  return JSON.stringify({ ...base, ...extra });
}

/**
 * @param {string} cmd
 * @param {string[]} args
 * @param {string | undefined} input
 * @param {NodeJS.ProcessEnv} [env]
 */
function run(cmd, args, input, env = process.env) {
  return spawnSync(cmd, args, { input, env, encoding: "utf8", timeout: 5000 });
}

for (const name of EVENTS) {
  test(`${name}: prints nothing and exits 0 while sharing is off`, () => {
    const r = run(process.execPath, [hookMjs, name], sampleEvent(name));
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "");
  });
}

test("bad JSON on stdin: prints nothing and exits 0 (fails open)", () => {
  const r = run(process.execPath, [hookMjs, "PostToolUse"], "{not json");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
});

test("empty stdin: exits 0 quickly", () => {
  const started = Date.now();
  const r = run(process.execPath, [hookMjs, "Stop"], "");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout, "");
  assert.ok(Date.now() - started < 1000, "took over a second");
});

test("wrapper with Node available: runs the script (no output)", () => {
  const r = run("/bin/sh", [hookSh, "SessionStart"], sampleEvent("SessionStart"));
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
  const r = run("/bin/sh", [hookSh, "SessionStart"], sampleEvent("SessionStart"), noNodeEnv);
  assert.equal(r.status, 0, r.stderr);
  const out = JSON.parse(r.stdout);
  assert.match(out.systemMessage, /Tap In needs Node\.js/);
});

for (const name of EVENTS.filter((e) => e !== "SessionStart")) {
  test(`wrapper without Node, ${name}: silent, exits 0`, () => {
    const r = run("/bin/sh", [hookSh, name], sampleEvent(name), noNodeEnv);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, "");
  });
}
