// @ts-check
// #80: Tap In's blocks in the host's terminal: a coloured bar on every line,
// lines wrapped by the hook so a narrow terminal doesn't wrap them without
// the bar. All data is fake.
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { TONE, block, blockWidth } from "../scripts/text.mjs";

// A fixed width (80 columns, so 72 after the bar), whatever terminal runs the tests.
process.env.TAP_IN_COLUMNS = "80";

const ESC = /\u001b\[[0-9;]*m/g;
const plain = (/** @type {string} */ text) => text.replace(ESC, "");
const saved = process.env.NO_COLOR;
afterEach(() => {
  if (saved === undefined) delete process.env.NO_COLOR;
  else process.env.NO_COLOR = saved;
});

test("a block starts on a line of its own, with the bar before the heading and every line", () => {
  process.env.NO_COLOR = "1";
  assert.equal(block(TONE.on, "Tap In is sharing this session", ["Stop with /tap-in:stop-sharing"]), "\n▌ Tap In is sharing this session\n▌ Stop with /tap-in:stop-sharing");
  assert.equal(block(TONE.viewer, "Noor · approved this on Tap In's live page"), "\n▌ Noor · approved this on Tap In's live page");
});

test("long lines wrap at word edges within the width, each wrapped line behind the bar", () => {
  process.env.NO_COLOR = "1";
  const words = "Anyone with it can watch, steer (a note wakes Claude when it's idle), answer Claude's questions, and approve or deny actions Claude asks you about.";
  const lines = block(TONE.on, "Heading", [words]).split("\n").slice(2);
  assert.ok(lines.length > 1, "wrapped");
  for (const line of lines) {
    assert.ok(line.startsWith("▌ "), `bar on: ${line}`);
    assert.ok(line.length - 2 <= blockWidth(), `within the width: ${line}`);
  }
  assert.equal(lines.map((l) => l.slice(2)).join(" "), words, "no words lost or changed");
});

test("a word longer than the width keeps its own line, unbroken (a link)", () => {
  process.env.NO_COLOR = "1";
  const url = `https://tap-in-live.vercel.app/s/${"x".repeat(80)}`;
  assert.deepEqual(block(TONE.todo, "Brief ready", [`Send them this link: ${url}`]).split("\n").slice(2), ["▌ Send them this link:", `▌ ${url}`]);
});

test("styled pieces keep their colour on every line they wrap onto, and glued pieces stay glued", () => {
  delete process.env.NO_COLOR;
  const out = block(TONE.on, "Heading", [[{ text: "Shared, with secrets redacted: prompts, commands, command output, Claude's replies, and this project's skills.", code: "2" }]]);
  const lines = out.split("\n").slice(2);
  assert.ok(lines.length > 1);
  for (const line of lines) assert.match(line, /^\u001b\[1;92m▌\u001b\[0m \u001b\[2m[^\u001b]+\u001b\[0m$/, "the bar, then the dim text, reset on each line");
  const glued = block(TONE.answer, "Q", [["Note: ", '"', { text: "Fake note", code: "1;97" }, '"']]);
  assert.equal(plain(glued.split("\n")[2]), '▌ Note: "Fake note"');
});

test("the heading is bold in the bar's colour; NO_COLOR leaves the codes out", () => {
  delete process.env.NO_COLOR;
  assert.equal(block(TONE.off, "Tap In stopped sharing").trim(), "\u001b[1;91m▌\u001b[0m \u001b[1;91mTap In stopped sharing\u001b[0m");
  process.env.NO_COLOR = "1";
  assert.doesNotMatch(block(TONE.off, "Tap In stopped sharing", [[{ text: "x", code: "2" }]]), ESC);
});

test("the width follows the terminal: its columns less 8, between 40 and 160 (TAP_IN_COLUMNS here)", () => {
  assert.equal(blockWidth(), 72);
});

test("tones: one colour per meaning, stopped is light red, notes keep cyan and answers magenta", () => {
  assert.deepEqual(TONE, { on: "92", todo: "94", viewer: "96", answer: "38;5;213", warn: "93", off: "91" });
});
