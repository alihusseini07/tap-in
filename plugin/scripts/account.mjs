// @ts-check
// /tap-in:connect (#59): link this Claude Code to the host's Tap In account.
// Plan: docs/plans/2026-12-10-59-accounts.md.
//
// From the terminal, like `gh auth login`: make a device key, send it to the
// server (`link_start`, which keeps only its hash), and show the host a link
// and a code. The host opens the link, signs in, checks the page shows the
// same code, and approves. From then on `start` sends the key (share.mjs),
// so the host's shared sessions are theirs.
//
// The link and code go only to the host's terminal (systemMessage), never
// into Claude's context: while shared, Claude's reply is sent to viewers,
// and a viewer who got the link could approve it as themselves and tie the
// host's laptop to their own account. For the same reason, a shared
// session's /tap-in:connect turn sends no reply (command_prompt_id), and its
// prompt is never sent as a step (hook.mjs handles it first).
//
// Or from the web (Stage 5): the signed-in account page gives a one-time
// code, and the host types /tap-in:connect <code>. The plugin makes its key
// and sends it with the code (`link_claim`); the server binds the key to the
// code's account. The host's line names that account (and its email), since
// a code someone else made would link this laptop to their account.
//
// Only the host's own prompt runs this (UserPromptSubmit), and the skill
// sets disable-model-invocation, so Claude can't link anything. The key is
// in ~/.claude/tap-in/, which the guard (#14) keeps Claude out of.

import { spawnSync } from "node:child_process";
import {
  COMMAND_TIMEOUT_MS,
  httpUrl,
  liveShare,
  newDeviceKey,
  oneLine,
  post,
  postStatus,
  readDeviceKey,
  saveDeviceKey,
  writeShare,
} from "./share.mjs";

/** The server's code: XXXX-XXXX from 32 unambiguous characters. */
const CODE = /^[A-Z2-9]{4}-[A-Z2-9]{4}$/;

/** What Claude is told, without the link or the code. */
const FOR_CLAUDE_SHOWN =
  "Tap In: the host's terminal now shows a link and a code for connecting this Claude Code to their Tap In account. You can't see them: never guess or write a link or code. Tell the host to open the link Tap In showed them and approve it, checking the page shows the same code; it works for 10 minutes.";
const FOR_CLAUDE_COPIED = " The link is also in the host's clipboard, so they can paste it into their browser.";

/**
 * The commands that put text on the clipboard, by platform, tried in order.
 * TAP_IN_CLIPBOARD (one command) replaces them, for tests.
 * @returns {string[][]}
 */
function clipboardCommands(/** @type {string} */ platform = process.platform) {
  if (process.env.TAP_IN_CLIPBOARD) return [[process.env.TAP_IN_CLIPBOARD]];
  if (platform === "darwin") return [["pbcopy"]];
  if (platform === "win32") return [["clip"]];
  return [["wl-copy"], ["xclip", "-selection", "clipboard"], ["xsel", "--clipboard", "--input"]];
}

/**
 * Puts `text` on the host's clipboard (Ali, Dec 10: the link should be ready
 * to paste). Best effort: false if no command worked, and never throws.
 */
export function copyToClipboard(/** @type {string} */ text) {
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

/** The platform the server accepts, for the host's list of linked laptops. */
export function platformName(/** @type {string} */ platform = process.platform) {
  return platform === "darwin" ? "macos" : platform === "linux" ? "linux" : platform === "win32" ? "windows" : "other";
}

/**
 * A line for the host only, plus what Claude may know.
 * @param {string} forHost
 * @param {string} forClaude
 */
function hostOnly(forHost, forClaude) {
  return {
    systemMessage: forHost,
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: forClaude },
  };
}

/**
 * /tap-in:connect, from the host's prompt.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 * @param {string} words what the host typed after the command
 */
export async function connectCommand(sessionId, event, words) {
  // While shared, this turn's reply isn't sent to viewers (as /collaborate's).
  const share = liveShare(sessionId);
  if (share && typeof event.prompt_id === "string") writeShare(sessionId, { ...share, command_prompt_id: event.prompt_id });

  if (words.trim()) return claimCode(words);

  const key = newDeviceKey();
  const reply = await post({ action: "link_start", device_key: key, platform: platformName() }, COMMAND_TIMEOUT_MS);
  const url = httpUrl(reply?.url);
  const code = typeof reply?.code === "string" && CODE.test(reply.code) ? reply.code : null;
  if (!url || !code) {
    const message =
      "Tap In couldn't reach its server, so this Claude Code wasn't linked to an account. Nothing changed; try /tap-in:connect again.";
    return hostOnly(message, message);
  }
  // Kept only once the server took it: a failed try leaves an earlier link working.
  const replaced = readDeviceKey() !== null;
  saveDeviceKey(key);
  const copied = copyToClipboard(url);
  // The link on its own line, so it stands out and the terminal can open it (Ali, Dec 10).
  const lines = [
    "Tap In: connect this Claude Code to your Tap In account.",
    "",
    `  ${url}`,
    copied ? "  (copied to your clipboard)" : "",
    "",
    `Open it, check the page shows the code ${code}, then approve. It works for 10 minutes; don't share it.`,
    `Until you approve, sessions you share aren't tied to your account.${replaced ? " This replaces this Claude Code's earlier link." : ""}`,
  ].filter((line, i, all) => line !== "" || all[i - 1] !== "");
  return hostOnly(lines.join("\n"), FOR_CLAUDE_SHOWN + (copied ? FOR_CLAUDE_COPIED : ""));
}

/**
 * /tap-in:connect <code>: a code from the signed-in Tap In page (Stage 5).
 * @param {string} words what the host typed after the command
 */
async function claimCode(words) {
  const code = words.replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z2-9]{4}-?[A-Z2-9]{4}$/.test(code)) {
    const message =
      "Tap In: that doesn't look like a code from your Tap In account page (it looks like ABCD-2345). Nothing changed.";
    return hostOnly(message, message);
  }
  const key = newDeviceKey();
  const sent = await postStatus(
    { action: "link_claim", code: code.includes("-") ? code : `${code.slice(0, 4)}-${code.slice(4)}`, device_key: key, platform: platformName() },
    COMMAND_TIMEOUT_MS,
  );
  if (sent?.status === 404) {
    const message =
      "Tap In: that code didn't work. It may have expired (codes last 10 minutes) or been used already. Get a new one from your Tap In account page. Nothing changed.";
    return hostOnly(message, message);
  }
  if (!sent || sent.status !== 200 || sent.reply?.linked !== true) {
    const message =
      "Tap In couldn't reach its server, so this Claude Code wasn't linked to an account. Nothing changed; try again.";
    return hostOnly(message, message);
  }
  saveDeviceKey(key);
  const name = oneLine(sent.reply.host_name, 60);
  const email = oneLine(sent.reply.email, 200);
  const who = [name, email && `(${email})`].filter(Boolean).join(" ") || "your Tap In account";
  return hostOnly(
    `Tap In: this Claude Code is now linked to ${who}. Sessions you share from it show as that account's. If that isn't your account, run /tap-in:connect again to link your own.`,
    "Tap In linked this Claude Code to the host's Tap In account; the account is named in the host's terminal. Tell the host it worked, without guessing who the account is.",
  );
}
