// Tests for turning auto-update on for Tap In's marketplace (#127, Stage 2).
//
// Claude Code leaves auto-update off for a marketplace added from GitHub. The
// SessionStart hook turns it on once, as Usage Pilot does for itself, only
// when the host never set it, and only for a copy installed from the
// marketplace. Every test uses a temp Claude Code config folder, never the
// real ~/.claude.
//
// Run with: node --test (from plugin/)

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { AUTO_UPDATE_LINE, turnOnAutoUpdate } from "../scripts/auto-update.mjs";

// These tests run as an interactive launch, even when started from a `-p` run.
delete process.env.CLAUDE_CODE_ENTRYPOINT;

const SCRIPTS = dirname(fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url)));
const SESSION = "1b2c3d4e-0000-4000-8000-000000000127";

/** The entry `claude plugin marketplace add alihusseini07/tap-in` writes. */
const TAP_IN_ENTRY = { source: { source: "github", repo: "alihusseini07/tap-in" } };

/**
 * A temp config folder holding `settings`, and an installed plugin root inside its cache.
 * @param {unknown} [settings] written as settings.json; undefined writes none
 * @param {unknown} [known] written as plugins/known_marketplaces.json
 */
function config(settings, known) {
  const dir = mkdtempSync(join(tmpdir(), "tap-in-autoupdate-"));
  const root = join(dir, "plugins", "cache", "tap-in", "tap-in", "0.2.0");
  mkdirSync(root, { recursive: true });
  if (settings !== undefined) writeFileSync(join(dir, "settings.json"), typeof settings === "string" ? settings : JSON.stringify(settings, null, 2));
  if (known !== undefined) writeFileSync(join(dir, "plugins", "known_marketplaces.json"), JSON.stringify(known));
  return { dir, root, settings: () => readFileSync(join(dir, "settings.json"), "utf8") };
}

const base = () => ({
  enabledPlugins: { "tap-in@tap-in": true, "other@other": true },
  extraKnownMarketplaces: { other: { source: { source: "github", repo: "someone/other" } }, "tap-in": structuredClone(TAP_IN_ENTRY) },
  theme: "dark",
});

test("unset: turns auto-update on for tap-in only, keeping every other key", () => {
  const c = config(base());
  try {
    assert.equal(turnOnAutoUpdate({ configDir: c.dir, pluginRoot: c.root }), true);
    const after = JSON.parse(c.settings());
    assert.deepEqual(after, { ...base(), extraKnownMarketplaces: { ...base().extraKnownMarketplaces, "tap-in": { ...TAP_IN_ENTRY, autoUpdate: true } } });
    assert.equal("autoUpdate" in after.extraKnownMarketplaces.other, false, "another marketplace is never touched");
    // Once set, it never acts again.
    assert.equal(turnOnAutoUpdate({ configDir: c.dir, pluginRoot: c.root }), false);
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
  }
});

test("keeps the settings file's mode and leaves no temp file behind", () => {
  const c = config(base());
  try {
    chmodSync(join(c.dir, "settings.json"), 0o600);
    assert.equal(turnOnAutoUpdate({ configDir: c.dir, pluginRoot: c.root }), true);
    assert.equal(statSync(join(c.dir, "settings.json")).mode & 0o777, 0o600);
    assert.deepEqual(readdirSync(c.dir).sort(), ["plugins", "settings.json"]);
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
  }
});

test("a symlinked settings.json (dotfiles) stays a symlink, and its target gets the change", () => {
  const c = config(undefined);
  const dotfiles = mkdtempSync(join(tmpdir(), "tap-in-dotfiles-"));
  try {
    const real = join(dotfiles, "settings.json");
    writeFileSync(real, JSON.stringify(base(), null, 2));
    symlinkSync(real, join(c.dir, "settings.json"));
    assert.equal(turnOnAutoUpdate({ configDir: c.dir, pluginRoot: c.root }), true);
    assert.ok(lstatSync(join(c.dir, "settings.json")).isSymbolicLink(), "still a link");
    assert.equal(JSON.parse(readFileSync(real, "utf8")).extraKnownMarketplaces["tap-in"].autoUpdate, true);
    assert.deepEqual(readdirSync(dotfiles), ["settings.json"], "no temp file left beside the target");
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
    rmSync(dotfiles, { recursive: true, force: true });
  }
});

test("the host's own choice stays: true or false in settings.json, or a value in known_marketplaces.json", () => {
  for (const [settings, known] of [
    [{ extraKnownMarketplaces: { "tap-in": { ...TAP_IN_ENTRY, autoUpdate: false } } }, undefined],
    [{ extraKnownMarketplaces: { "tap-in": { ...TAP_IN_ENTRY, autoUpdate: true } } }, undefined],
    [{ extraKnownMarketplaces: { "tap-in": TAP_IN_ENTRY } }, { "tap-in": { source: TAP_IN_ENTRY.source, autoUpdate: false } }],
  ]) {
    const c = config(settings, known);
    try {
      const before = c.settings();
      assert.equal(turnOnAutoUpdate({ configDir: c.dir, pluginRoot: c.root }), false);
      assert.equal(c.settings(), before, "unchanged, byte for byte");
    } finally {
      rmSync(c.dir, { recursive: true, force: true });
    }
  }
});

test("gives up on anything unexpected, changing nothing", () => {
  for (const settings of [
    undefined, // no settings file
    "{ not json",
    "[]",
    { theme: "dark" }, // no extraKnownMarketplaces
    { extraKnownMarketplaces: { other: {} } }, // no tap-in entry: never created
    { extraKnownMarketplaces: { "tap-in": "github" } }, // not an object
    { extraKnownMarketplaces: [] },
  ]) {
    const c = config(settings);
    try {
      const before = settings === undefined ? null : c.settings();
      assert.equal(turnOnAutoUpdate({ configDir: c.dir, pluginRoot: c.root }), false, JSON.stringify(settings));
      if (before !== null) assert.equal(c.settings(), before);
    } finally {
      rmSync(c.dir, { recursive: true, force: true });
    }
  }
});

test("only for a copy installed from the tap-in marketplace: never --plugin-dir or another marketplace's cache", () => {
  const c = config(base());
  try {
    const before = c.settings();
    for (const pluginRoot of [
      SCRIPTS, // this repo, as with --plugin-dir
      join(c.dir, "plugins", "cache", "other", "tap-in", "0.2.0"),
      join(c.dir, "plugins", "cache", "tap-in-fork", "tap-in", "0.2.0"),
      join(tmpdir(), "plugins", "cache", "tap-in", "tap-in", "0.2.0"), // another config folder
    ]) {
      assert.equal(turnOnAutoUpdate({ configDir: c.dir, pluginRoot }), false, pluginRoot);
    }
    assert.equal(c.settings(), before);
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
  }
});

/**
 * Runs SessionStart from a copy of the plugin's scripts installed in `c`'s cache.
 * @param {{ dir: string, root: string }} c
 * @param {string} source
 * @param {Record<string, string>} [extraEnv]
 */
function sessionStart(c, source, extraEnv = {}) {
  cpSync(SCRIPTS, join(c.root, "scripts"), { recursive: true });
  const home = mkdtempSync(join(tmpdir(), "tap-in-home-"));
  try {
    const run = spawnSync(process.execPath, [join(c.root, "scripts", "hook.mjs"), "SessionStart"], {
      input: JSON.stringify({ session_id: SESSION, hook_event_name: "SessionStart", source, cwd: home }),
      encoding: "utf8",
      // A server nobody listens on: SessionStart sends nothing anyway.
      env: { ...process.env, CLAUDE_CONFIG_DIR: c.dir, TAP_IN_HOME: home, NO_COLOR: "1", TAP_IN_COLUMNS: "400", CLAUDE_PLUGIN_OPTION_SERVER_URL: "http://127.0.0.1:9/hook", ...extraEnv },
    });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim() ? JSON.parse(run.stdout) : null;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

test("SessionStart (startup) from an installed copy turns it on and tells the host once", () => {
  const c = config(base());
  try {
    const first = sessionStart(c, "startup");
    assert.match(first?.systemMessage ?? "", new RegExp(AUTO_UPDATE_LINE.heading));
    assert.match(first.systemMessage, /\/plugin → Marketplaces → tap-in/);
    assert.equal(first.hookSpecificOutput, undefined, "Claude isn't told");
    assert.equal(JSON.parse(c.settings()).extraKnownMarketplaces["tap-in"].autoUpdate, true);
    assert.equal(sessionStart(c, "startup"), null, "the next launch says nothing");
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
  }
});

test("SessionStart on resume, clear or compact never touches the settings", () => {
  for (const source of ["resume", "clear", "compact"]) {
    const c = config(base());
    try {
      const before = c.settings();
      sessionStart(c, source);
      assert.equal(c.settings(), before, source);
    } finally {
      rmSync(c.dir, { recursive: true, force: true });
    }
  }
});

test("a headless launch (-p, the SDKs) leaves it for an interactive one, where the host sees the line", () => {
  const c = config(base());
  try {
    const before = c.settings();
    assert.equal(sessionStart(c, "startup", { CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }), null);
    assert.equal(c.settings(), before, "unchanged");
    assert.match(sessionStart(c, "startup")?.systemMessage ?? "", new RegExp(AUTO_UPDATE_LINE.heading));
  } finally {
    rmSync(c.dir, { recursive: true, force: true });
  }
});
