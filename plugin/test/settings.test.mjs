// @ts-check
// Claude Code settings from the Settings page (#117): the account's values
// come with `start` and are kept in the share file; the stricter of them and
// Claude Code's own setting wins, per setting. These are the pure parts;
// hook.test.mjs, listen.test.mjs and mcp.test.mjs run them through a share.
// Plan: docs/plans/2026-12-13-117-settings-page.md. All data is fake.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_GATED, gatedPatterns } from "../scripts/gate.mjs";
import { accountLine, accountSettingsFrom, askPromptFor, filesOn, sharedWhat, viewersCan, wakesOn } from "../scripts/share.mjs";

/** @returns {import("../scripts/share.mjs").AccountSettings} */
const account = (/** @type {Partial<import("../scripts/share.mjs").AccountSettings>} */ patch = {}) => ({
  files_off: false,
  wake_off: false,
  ask_every_brief: false,
  gated_default: false,
  gated_extra: [],
  ...patch,
});

// ---------------------------------------------------------------------------
// Reading the server's reply
// ---------------------------------------------------------------------------

test("accountSettingsFrom: keeps a well-formed reply", () => {
  assert.deepEqual(
    accountSettingsFrom({ files_off: true, wake_off: false, ask_every_brief: true, gated_default: true, gated_extra: ["terraform apply"] }),
    account({ files_off: true, ask_every_brief: true, gated_default: true, gated_extra: ["terraform apply"] }),
  );
});

test("accountSettingsFrom: anything malformed is left out, so only Claude Code's own settings apply", () => {
  for (const bad of [
    null,
    undefined,
    "files_off",
    [],
    { files_off: "yes", wake_off: false, ask_every_brief: false, gated_default: false, gated_extra: [] },
    { files_off: true, wake_off: false, ask_every_brief: false, gated_default: false },
    { files_off: true, wake_off: false, ask_every_brief: false, gated_default: false, gated_extra: "rm -rf" },
  ]) {
    assert.equal(accountSettingsFrom(bad), null, JSON.stringify(bad));
  }
});

test("accountSettingsFrom: extra commands are cleaned: trimmed, one line, no commas, at most 20 of 80 characters", () => {
  const got = accountSettingsFrom({
    ...account(),
    gated_extra: ["  make deploy ", "rm\u0007 -rf", 42, "", "a, b", "x".repeat(200), ...Array.from({ length: 30 }, (_, i) => `cmd ${i}`)],
  });
  assert.ok(got);
  assert.equal(got.gated_extra.length, 20);
  assert.deepEqual(got.gated_extra.slice(0, 4), ["make deploy", "rm -rf", "a b", "x".repeat(80)]);
  for (const c of got.gated_extra) assert.match(c, /^[^,\u0000-\u001f]{1,80}$/);
});

// ---------------------------------------------------------------------------
// The stricter value wins
// ---------------------------------------------------------------------------

test("share_files: off if either Claude Code or the account says so", () => {
  assert.equal(filesOn(null, {}), true);
  assert.equal(filesOn(account(), {}), true);
  assert.equal(filesOn(account({ files_off: true }), {}), false);
  assert.equal(filesOn(account(), { CLAUDE_PLUGIN_OPTION_SHARE_FILES: "off" }), false);
  assert.equal(filesOn(null, { CLAUDE_PLUGIN_OPTION_SHARE_FILES: " Off " }), false);
});

test("wake_on_notes: off if either Claude Code or the account says so", () => {
  assert.equal(wakesOn(null, {}), true);
  assert.equal(wakesOn(account(), {}), true);
  assert.equal(wakesOn(account({ wake_off: true }), {}), false);
  assert.equal(wakesOn(account(), { CLAUDE_PLUGIN_OPTION_WAKE_ON_NOTES: "off" }), false);
});

test("set_ask_prompt: always if either the laptop's choice or the account says so", () => {
  assert.equal(askPromptFor(null, "start"), "start");
  assert.equal(askPromptFor(account(), "start"), "start");
  assert.equal(askPromptFor(account({ ask_every_brief: true }), "start"), "always");
  assert.equal(askPromptFor(account(), "always"), "always");
});

test("gated_commands: the account adds to Claude Code's list, never takes from it", () => {
  const none = { CLAUDE_PLUGIN_OPTION_GATED_COMMANDS: "none" };
  const own = { CLAUDE_PLUGIN_OPTION_GATED_COMMANDS: "make deploy" };
  // No account, or one that adds nothing: as before.
  assert.deepEqual(gatedPatterns({}, null), DEFAULT_GATED);
  assert.deepEqual(gatedPatterns(none, account()), []);
  assert.deepEqual(gatedPatterns(own, account()), ["make deploy"]);
  // Tap In's list, kept on by the account, even with `none` in Claude Code.
  assert.deepEqual(gatedPatterns(none, account({ gated_default: true })), DEFAULT_GATED);
  assert.deepEqual(gatedPatterns(own, account({ gated_default: true })), ["make deploy", ...DEFAULT_GATED]);
  // Extra commands, added to whatever Claude Code has, once each.
  assert.deepEqual(gatedPatterns(none, account({ gated_extra: ["fly deploy"] })), ["fly deploy"]);
  assert.deepEqual(gatedPatterns({}, account({ gated_extra: ["Git Push", "fly deploy"] })), [...DEFAULT_GATED, "fly deploy"]);
  assert.deepEqual(gatedPatterns(own, account({ gated_default: true, gated_extra: ["make deploy", "fly deploy"] })), [
    "make deploy",
    ...DEFAULT_GATED,
    "fly deploy",
  ]);
});

// ---------------------------------------------------------------------------
// What the host is told
// ---------------------------------------------------------------------------

test("sharedWhat and viewersCan follow the account", () => {
  assert.match(sharedWhat(null), /the files Claude changes/);
  assert.equal(sharedWhat(account({ files_off: true })).includes("files Claude changes"), false);
  assert.match(viewersCan(null, null), /a note wakes Claude/);
  assert.equal(viewersCan(null, account({ wake_off: true })).includes("a note wakes Claude"), false);
});

test("accountLine: names what the account made stricter, or nothing", () => {
  assert.equal(accountLine(null), null);
  assert.equal(accountLine(account()), null);
  assert.equal(
    accountLine(account({ files_off: true, wake_off: true, ask_every_brief: true, gated_default: true, gated_extra: ["a", "b"] })),
    "From your Tap In settings: no file contents; notes wait for your next prompt; you're asked before every brief; Tap In's hard-to-undo list and 2 more commands ask first.",
  );
  assert.equal(accountLine(account({ gated_default: true })), "From your Tap In settings: Tap In's hard-to-undo list asks first.");
  assert.equal(accountLine(account({ gated_extra: ["fly deploy"] })), "From your Tap In settings: 1 more command asks first.");
});
