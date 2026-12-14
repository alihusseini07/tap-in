// Turning auto-update on for Tap In's marketplace (#127, Ali, Dec 13).
//
// Claude Code updates an installed plugin only when its version changes, and
// only checks on its own for marketplaces with auto-update on: Anthropic's,
// not one added from GitHub (`claude plugin marketplace add
// alihusseini07/tap-in`). Hosts then kept the copy they installed. The
// switch is `autoUpdate` on the marketplace's `extraKnownMarketplaces`
// entry in the user's settings.json, which Claude Code copies into
// plugins/known_marketplaces.json at the next launch (#127, Stage 1). Usage
// Pilot sets it for itself the same way.
//
// SessionStart (startup) sets it once, from an installed copy only, and only
// when the host never set it, so their own on or off stays. Never in a
// headless run (`-p`, the SDKs), where nobody sees the line saying so: the
// next interactive launch does it (#127, audit). Local only: no
// network call, so "nothing is sent until sharing starts" holds. Fails open.

import { readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { headless } from "./text.mjs";

/** The marketplace's name, from .claude-plugin/marketplace.json. */
const MARKETPLACE = "tap-in";

/** This plugin's folder: the one above scripts/. */
const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)));

/** What the host is told, once: a heading and its lines, for text.mjs's block. */
export const AUTO_UPDATE_LINE = {
  heading: "Tap In turned on auto-update for its plugin",
  lines: ["So you get Tap In's fixes without reinstalling. Turn it off in /plugin → Marketplaces → tap-in."],
};

/** Claude Code's config folder: CLAUDE_CONFIG_DIR, else ~/.claude. */
function claudeConfigDir() {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

const isObject = (/** @type {unknown} */ v) => typeof v === "object" && v !== null && !Array.isArray(v);

/** Whether `root` is a copy installed from this marketplace under `configDir`. */
function installedCopy(/** @type {string} */ root, /** @type {string} */ configDir) {
  try {
    const cache = realpathSync(join(configDir, "plugins", "cache", MARKETPLACE));
    return realpathSync(root).startsWith(cache + sep);
  } catch {
    return false;
  }
}

/** Whether known_marketplaces.json already has a value for us (the toggle's copy). */
function knownHasValue(/** @type {string} */ configDir) {
  try {
    const known = JSON.parse(readFileSync(join(configDir, "plugins", "known_marketplaces.json"), "utf8"));
    return isObject(known?.[MARKETPLACE]) && "autoUpdate" in known[MARKETPLACE];
  } catch {
    return false;
  }
}

/**
 * Sets `autoUpdate: true` on this marketplace's existing entry in the user's
 * settings.json, when nothing set it yet. Never creates the entry, never
 * touches another marketplace, and gives up on anything unexpected.
 * @param {{ configDir?: string, pluginRoot?: string }} [where] for tests
 * @returns {boolean} true only when it turned it on just now
 */
export function turnOnAutoUpdate({ configDir = claudeConfigDir(), pluginRoot = PLUGIN_ROOT } = {}) {
  try {
    if (headless() || !installedCopy(pluginRoot, configDir)) return false;
    // The real file, so a symlinked settings.json (dotfiles) stays a link.
    const path = realpathSync(join(configDir, "settings.json"));
    const settings = JSON.parse(readFileSync(path, "utf8"));
    const entry = isObject(settings) && isObject(settings.extraKnownMarketplaces) ? settings.extraKnownMarketplaces[MARKETPLACE] : null;
    if (!isObject(entry) || "autoUpdate" in entry || knownHasValue(configDir)) return false;
    entry.autoUpdate = true;
    // Whole file, then a rename in the real file's folder: Claude Code never reads half of it.
    const temp = `${path}.tap-in-${process.pid}.tmp`;
    try {
      writeFileSync(temp, `${JSON.stringify(settings, null, 2)}\n`, { mode: statSync(path).mode & 0o777 });
      renameSync(temp, path);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
    return true;
  } catch {
    return false;
  }
}
