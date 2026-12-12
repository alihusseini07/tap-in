// @ts-check
// Line counts for Write and Edit steps (#57): counted on the laptop from the
// tool's response, and sent as the step's result ("+24 −6", a new file
// "+38"). Only the two numbers are sent, never the file's text. The shapes
// are those a real run recorded (docs/claude-code-integration.md). All data
// is fake. Plan: docs/plans/2026-12-09-57-line-counts.md.
import assert from "node:assert/strict";
import { test } from "node:test";
import { stepFor } from "../scripts/steps.mjs";

const SESSION = "00000000-0000-4000-8000-000000000001";
const CWD = "/tmp/tap-in-test/fake-user/demo-app";
const FILE = `${CWD}/src/fake-signup.tsx`;
/** Text that must never leave the laptop. */
const LOCAL = "fake file text that must stay local";
/** The live page's pattern for a file change (web/src/pages/session/StepItem.tsx). */
const PAGE_PATTERN = /^\+(\d+)(?: [−-](\d+))?$/;
const MINUS = "−";

/** No redaction: these tests are about which fields are sent at all. */
const asIs = (/** @type {string} */ text) => text;

/** A finished tool's step, from a PostToolUse event shaped like Claude Code's. */
function post(/** @type {string} */ tool_name, /** @type {unknown} */ tool_response, name = "PostToolUse") {
  const event = {
    session_id: SESSION,
    cwd: CWD,
    hook_event_name: name,
    tool_name,
    tool_input: { file_path: FILE, content: LOCAL, old_string: LOCAL, new_string: LOCAL },
    tool_response,
    tool_use_id: "toolu_fake_57",
    duration_ms: 12,
    error: name === "PostToolUseFailure" ? `${LOCAL} failed` : undefined,
  };
  return stepFor(SESSION, name, event, asIs);
}

/** One hunk of a structuredPatch, with the file's text on every line. */
function hunk(/** @type {string} */ marks) {
  const lines = [...marks].map((mark, i) => `${mark}${LOCAL} ${i}`);
  return { oldStart: 1, oldLines: 0, newStart: 1, newLines: 0, lines };
}

/** An Edit's response, as Claude Code sends it. */
function edited(/** @type {unknown} */ structuredPatch, extra = {}) {
  return {
    filePath: FILE,
    oldString: LOCAL,
    newString: LOCAL,
    originalFile: LOCAL,
    structuredPatch,
    userModified: false,
    replaceAll: false,
    ...extra,
  };
}

/** A Write's response. */
function written(/** @type {"create" | "update"} */ type, /** @type {unknown} */ content, structuredPatch = /** @type {unknown[]} */ ([]), extra = {}) {
  return { type, filePath: FILE, content, structuredPatch, originalFile: type === "create" ? null : LOCAL, userModified: false, ...extra };
}

test("Edit: lines added and removed, from the patch", () => {
  assert.equal(post("Edit", edited([hunk(" -++  ")])).result, `+2 ${MINUS}1`);
  assert.equal(post("Edit", edited([hunk("------++++++")])).result, `+6 ${MINUS}6`);
});

test("Edit: nothing removed or nothing added still shows the pair", () => {
  assert.equal(post("Edit", edited([hunk("   +")])).result, `+1 ${MINUS}0`);
  assert.equal(post("Edit", edited([hunk("   -- ")])).result, `+0 ${MINUS}2`);
});

test("Edit: hunks are added up; a 'No newline' marker isn't a line", () => {
  const noNewline = { ...hunk("-+"), lines: ["-a", "+b", "\\ No newline at end of file"] };
  assert.equal(post("Edit", edited([hunk(" + "), hunk("-- +"), noNewline])).result, `+3 ${MINUS}3`);
});

test("MultiEdit: the same as Edit", () => {
  assert.equal(post("MultiEdit", edited([hunk("-+"), hunk("+")])).result, `+2 ${MINUS}1`);
});

test("Write a new file: its lines, counted as Read counts them", () => {
  assert.equal(post("Write", written("create", "one\ntwo\nthree\n")).result, "+3");
  assert.equal(post("Write", written("create", "one\ntwo")).result, "+2");
  assert.equal(post("Write", written("create", "")).result, "+0");
});

test("Write over a file: lines added and removed, from the patch", () => {
  assert.equal(post("Write", written("update", "kiwi\nlime\n", [hunk("-----++")])).result, `+2 ${MINUS}5`);
});

test("no counts when they'd be wrong or missing", () => {
  const cases = [
    // Held for the host's review: the file didn't change.
    post("Edit", edited([hunk("-+")], { staged: true })),
    post("Write", written("create", "one\n", [], { staged: true })),
    // An overwrite with an empty patch: nothing changed, the diff timed out,
    // or the old file was too large. A bare "+N" would read as a new file.
    post("Write", written("update", "one\n")),
    // A Write that doesn't say which.
    post("Write", { filePath: FILE, content: "one\n", structuredPatch: [] }),
    post("Write", written("create", 42)),
    // Missing or malformed patches.
    post("Edit", edited([])),
    post("Edit", { filePath: FILE }),
    post("Edit", edited("not a patch")),
    post("Edit", edited([{ lines: "not lines" }])),
    post("Edit", edited([null])),
    post("Edit", edited([{ lines: ["+a", 7] }])),
    post("Edit", null),
  ];
  assert.deepEqual(
    cases.map((s) => s.result),
    cases.map(() => undefined),
  );
});

test("a failed Write or Edit keeps its failure, with no counts", () => {
  const step = post("Edit", edited([hunk("-+")]), "PostToolUseFailure");
  assert.equal(step.result, "Failed");
  assert.equal(step.content, undefined);
});

test("NotebookEdit has no counts", () => {
  assert.equal(post("NotebookEdit", edited([hunk("-+")])).result, undefined);
});

test("only the two numbers are sent: no file text, no path, the page's pattern", () => {
  const steps = [
    post("Edit", edited([hunk(" -++  "), hunk("--")])),
    post("MultiEdit", edited([hunk("+")])),
    post("Write", written("create", `${LOCAL}\n${LOCAL}\n`)),
    post("Write", written("update", LOCAL, [hunk("-+")])),
  ];
  for (const step of steps) {
    assert.match(String(step.result), PAGE_PATTERN);
    const sent = JSON.stringify(step);
    assert.equal(sent.includes(LOCAL), false, `step includes file text: ${sent}`);
    assert.equal(sent.includes("/tmp/"), false, `step includes an absolute path: ${sent}`);
    assert.equal(step.content, undefined);
  }
});

test("#105: a Bash step with no command words it from the description, without its why", () => {
  const event = {
    session_id: SESSION,
    cwd: CWD,
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { description: "Push main to origin. Why: the preview deploys from main." },
    tool_use_id: "toolu_fake_105",
  };
  assert.equal(stepFor(SESSION, "PreToolUse", event, asIs).summary, "Running: Push main to origin.");
});
