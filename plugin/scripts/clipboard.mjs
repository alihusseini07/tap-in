// The host's clipboard (#59, #127): the links a host passes on are ready to
// paste. /tap-in:connect's link (#59, Ali, Dec 10), and since #127
// /tap-in:collaborate's /s/ link and a brief's /d/ link.
//
// Best effort, and never:
// - in a headless run (`-p`, the SDKs), where nobody is at the clipboard;
// - with `copy_links` set to "off" (userConfig, #127);
// - under `node --test` without TAP_IN_CLIPBOARD, so the plugin's tests can
//   never write the real clipboard of whoever runs them.

import { spawnSync } from "node:child_process";
import { optionOff } from "./share.mjs";
import { headless } from "./text.mjs";

/** What Claude is told when a link went on the clipboard. */
export const FOR_CLAUDE_COPIED = " The link is also in the host's clipboard, so they can paste it into their browser.";

/**
 * The commands that put text on the clipboard, by platform, tried in order.
 * TAP_IN_CLIPBOARD (one command) replaces them, for tests.
 * @returns {string[][]}
 */
function clipboardCommands(/** @type {string} */ platform = process.platform) {
  if (process.env.TAP_IN_CLIPBOARD) return [[process.env.TAP_IN_CLIPBOARD]];
  // Set by node --test in each test file's process, and inherited by the hooks it runs.
  if (process.env.NODE_TEST_CONTEXT) return [];
  if (platform === "darwin") return [["pbcopy"]];
  if (platform === "win32") return [["clip"]];
  return [["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "--clipboard", "--input"]];
}

/**
 * Puts `text` on the host's clipboard. Best effort: false if it's not wanted
 * here or no command worked, and never throws.
 */
export function copyToClipboard(/** @type {string} */ text) {
  if (headless() || optionOff(process.env.CLAUDE_PLUGIN_OPTION_COPY_LINKS)) return false;
  for (const [command, ...args] of clipboardCommands()) {
    try {
      const result = spawnSync(command, args, { input: text, timeout: 1000, stdio: ["pipe", "ignore", "ignore"] });
      if (result.status === 0) return true;
    } catch {
      // Try the next one.
    }
  }
  return false;
}
