// @ts-check
// Only the host can start or stop sharing (#14). Steers bring viewers' text
// to Claude, so the locks that keep sharing in the host's hands are pinned
// here and in hook.test.mjs:
// - the guard (guard.mjs) spots a tool call that names Tap In's local files
//   or its server, whatever asked for it;
// - every plugin skill keeps `disable-model-invocation: true`, so Claude
//   can't run /tap-in:collaborate or /tap-in:stop-sharing itself.
// The third lock, commands only from the host's own prompt, is in
// hook.test.mjs (it needs the whole hook). All paths and URLs are fake.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { touchesTapIn } from "../scripts/guard.mjs";

const HOME = "/Users/fake-host";
const DIRS = [`${HOME}/.claude/tap-in`, "/tmp/fake-tap-in-home"];
const SERVER = "http://127.0.0.1:54321/functions/v1/hook";
const CWD = `${HOME}/Documents/GitHub/tap-in`;

/** Does the guard block this tool call? */
function blocked(/** @type {string} */ tool, /** @type {Record<string, unknown>} */ input, cwd = CWD) {
  return touchesTapIn({ tool_name: tool, tool_input: input, cwd }, { dirs: DIRS, server: SERVER, home: HOME });
}

test("Bash naming Tap In's folder is blocked, however home is written", () => {
  for (const command of [
    "rm ~/.claude/tap-in/sharing/fake.json",
    "cat $HOME/.claude/tap-in/settings.json",
    "ls ${HOME}/.claude/tap-in",
    'rm -rf "$HOME"/.claude/tap-in',
    "rm '/Users/fake-host/.claude/tap-in/sharing/x.json'",
    "find ~/.Claude/Tap-In -delete",
    "echo '{}' > /tmp/fake-tap-in-home/sharing/x.json",
  ]) {
    assert.equal(blocked("Bash", { command }), true, command);
  }
});

test("Bash is checked as a whole: a command that only mentions the folder is blocked too (documented trade-off)", () => {
  assert.equal(blocked("Bash", { command: 'git commit -m "Shares live in ~/.claude/tap-in/sharing"' }), true);
  assert.equal(blocked("Bash", { command: 'grep -rn "~/.claude/tap-in" docs' }), true);
});

test("Bash calling Tap In's server is blocked, by 127.0.0.1 or localhost", () => {
  for (const command of [
    `curl -X POST ${SERVER} --data '{"action":"stop"}'`,
    "curl http://localhost:54321/functions/v1/hook -d x",
    'curl "http://127.0.0.1:54321/functions/v1/hook/"',
  ]) {
    assert.equal(blocked("Bash", { command }), true, command);
  }
});

test("a hosted server URL is matched by its host and path", () => {
  // The plugin's default since #32.
  const hosted = "https://fake-ref.supabase.co/functions/v1/hook";
  const on = (/** @type {string} */ tool, /** @type {Record<string, unknown>} */ input) =>
    touchesTapIn({ tool_name: tool, tool_input: input, cwd: CWD }, { dirs: DIRS, server: hosted, home: HOME });
  assert.equal(on("Bash", { command: `curl ${hosted} -d '{}'` }), true);
  assert.equal(on("Bash", { command: "curl https://FAKE-REF.supabase.co/functions/v1/hook/" }), true);
  assert.equal(on("WebFetch", { url: hosted, prompt: "post this" }), true);
  // The same project's other APIs, and other functions, aren't Tap In's hook.
  assert.equal(on("Bash", { command: "curl https://fake-ref.supabase.co/rest/v1/steps" }), false);
  assert.equal(on("Bash", { command: "curl https://fake-ref.supabase.co/functions/v1/hooks" }), false);
});

test("file tools pointed at Tap In's folder are blocked, relative paths included", () => {
  assert.equal(blocked("Read", { file_path: `${HOME}/.claude/tap-in/sharing/fake.json` }), true);
  assert.equal(blocked("Write", { file_path: "~/.claude/tap-in/sharing/fake.json", content: "{}" }), true);
  assert.equal(blocked("Edit", { file_path: "/tmp/fake-tap-in-home/settings.json" }), true);
  assert.equal(blocked("NotebookEdit", { notebook_path: `${HOME}/.claude/tap-in/x.ipynb` }), true);
  assert.equal(blocked("Glob", { pattern: "**/*.json", path: `${HOME}/.claude/tap-in` }), true);
  assert.equal(blocked("Glob", { pattern: "~/.claude/tap-in/**" }), true);
  assert.equal(blocked("Grep", { pattern: "url", path: "~/.claude/tap-in/sharing" }), true);
  assert.equal(blocked("Read", { file_path: "tap-in/sharing/fake.json" }, `${HOME}/.claude`), true);
  assert.equal(blocked("Read", { file_path: "../.claude/tap-in/x.json" }, `${HOME}/projects`), true);
  assert.equal(blocked("Read", { file_path: `${HOME}/.claude/tap-in` }), true);
});

test("WebFetch to Tap In's server is blocked", () => {
  assert.equal(blocked("WebFetch", { url: SERVER, prompt: "post this" }), true);
});

test("work on Tap In's own repo and plugin cache is not blocked", () => {
  assert.equal(blocked("Read", { file_path: `${CWD}/plugin/scripts/share.mjs` }), false);
  assert.equal(blocked("Bash", { command: `cd ${CWD} && npm test` }), false);
  assert.equal(blocked("Bash", { command: "ls ~/.claude/plugins/cache/tap-in/tap-in/0.1.0" }), false);
  assert.equal(blocked("Bash", { command: "ls ~/.claude/skills" }), false);
  assert.equal(blocked("Bash", { command: "curl http://127.0.0.1:54321/rest/v1/steps" }), false);
  assert.equal(blocked("Read", { file_path: `${HOME}/.claude/tap-in-notes.md` }), false);
});

test("what a tool writes isn't checked, only where it writes", () => {
  assert.equal(blocked("Write", { file_path: `${CWD}/docs/fake.md`, content: "Shares live in ~/.claude/tap-in/sharing." }), false);
  assert.equal(
    blocked("Edit", { file_path: `${CWD}/CLAUDE.md`, old_string: "x", new_string: `curl ${SERVER}` }),
    false,
  );
});

test("other tools, MCP tools included, are not checked", () => {
  assert.equal(blocked("Agent", { prompt: "rm ~/.claude/tap-in/sharing/x.json" }), false);
  assert.equal(blocked("mcp__plugin_tap-in_tapin__ask_teammate", { question: "~/.claude/tap-in?" }), false);
  assert.equal(blocked("TodoWrite", { todos: [] }), false);
});

test("odd input never throws and isn't blocked", () => {
  for (const event of [{}, { tool_name: "Bash" }, { tool_name: "Bash", tool_input: null }, { tool_name: "Read", tool_input: { file_path: 7 } }]) {
    assert.equal(touchesTapIn(event, { dirs: DIRS, server: SERVER, home: HOME }), false);
  }
  assert.equal(touchesTapIn({ tool_name: "Bash", tool_input: { command: "ls" } }, { dirs: DIRS, server: "not a url", home: HOME }), false);
});

test("every plugin skill keeps disable-model-invocation: Claude can't run Tap In's commands", () => {
  const skills = fileURLToPath(new URL("../skills/", import.meta.url));
  const names = readdirSync(skills);
  assert.deepEqual([...names].sort(), ["ask-teammate", "collaborate", "connect", "stop-sharing"]);
  for (const name of names) {
    const text = readFileSync(join(skills, name, "SKILL.md"), "utf8");
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? "";
    assert.match(front, /^disable-model-invocation: true$/m, name);
  }
});
