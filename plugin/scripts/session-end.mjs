// @ts-check
// How a share stops, and the one-time notices about it. Used by the hook
// script (hook.mjs): /tap-in:stop-sharing and a resumed session (#4), and
// the end of a session (#43; plan: docs/plans/2026-12-09-43-end-session-on-quit.md).
//
// - A stop is local first: the share is marked stop-pending, so nothing more
//   is sent even if the server is down. Only a confirmed stop deletes it.
// - SessionEnd hooks get 1.5 s in all, and Claude Code kills the hook's
//   children if it's still running then (#43, Stage 1). So at SessionEnd the
//   server call runs in a detached `hook.mjs --finish-stop`, which outlives
//   the hook and Claude Code, and the hook returns at once.
// - SessionEnd's output is discarded, so it leaves its message for the host
//   as a notice keyed by the Claude Code process (CLAUDE_PID).
// Nothing here runs on import.

import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { TONE, block, dim } from "./text.mjs";
import { COMMAND_TIMEOUT_MS, deleteShare, liveShare, post, readShare, storedShareIds, tapInDir, writeShare } from "./share.mjs";

/** The argument that makes hook.mjs finish pending stops instead of handling an event. */
export const FINISH_STOP = "--finish-stop";
/** The hook script, which the detached finisher runs. */
const HOOK_SCRIPT = fileURLToPath(new URL("./hook.mjs", import.meta.url));

/**
 * Mark a share stop-pending: nothing more is sent, even if the server is
 * down. @returns {boolean} whether there was a share
 */
function markStopPending(/** @type {string} */ sessionId) {
  const share = readShare(sessionId);
  if (!share) return false;
  if (!share.stop_pending) writeShare(sessionId, { ...share, stop_pending: true });
  return true;
}

/**
 * Stop a share: mark it stop-pending first, then turn the links off on the
 * server. Only a confirmed stop deletes the file, and only if it's still
 * pending: a share started again meanwhile (/tap-in:collaborate after a
 * resume) stays. Otherwise it stays pending for a retry.
 * @returns {Promise<boolean>} whether the server confirmed
 */
export async function stopShare(/** @type {string} */ sessionId) {
  markStopPending(sessionId);
  const reply = await post({ action: "stop", session_id: sessionId }, COMMAND_TIMEOUT_MS);
  if (reply === null) return false;
  if (readShare(sessionId)?.stop_pending) deleteShare(sessionId);
  return true;
}

/** Shares whose stop the server hasn't confirmed yet. */
const pendingStopIds = () => storedShareIds().filter((id) => readShare(id)?.stop_pending);

/**
 * Finish every pending stop in a detached run of hook.mjs, which
 * outlives the hook and Claude Code (#43, Stage 1). Returns at once, and
 * starts nothing when no stop is pending. It takes no session ids: a
 * command line is visible to other users (`ps`), and the session id is the
 * server's only proof.
 */
export function finishStopsDetached() {
  if (pendingStopIds().length === 0) return;
  const child = spawn(process.execPath, [HOOK_SCRIPT, FINISH_STOP], { detached: true, stdio: "ignore" });
  child.on("error", () => {});
  child.unref();
}

/** The detached process: stop each share still pending, in parallel. */
export async function finishStops() {
  await Promise.all(pendingStopIds().map(stopShare));
}

/**
 * SessionEnd (#43): the host quit (`/exit`, Ctrl+C, a closed terminal, a
 * signal, the end of a -p run), cleared the conversation, or switched to
 * another with /resume. The event carries the ending conversation's id.
 * Stop its share: mark it stop-pending now, then leave the server call to a
 * detached process and return at once, inside the 1.5 s budget. Its output
 * is discarded, so when the process goes on (/clear, /resume) it leaves a
 * note keyed by the Claude Code process: SessionStart clear shows it, or
 * the next prompt after a resume (whose SessionStart messages aren't shown).
 * A quit leaves none: a later process could get the same pid.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
export function sessionEnd(sessionId, event) {
  const key = processNoticeKey();
  const note = typeof event.reason === "string" && Object.hasOwn(SWITCH_NOTES, event.reason) ? SWITCH_NOTES[event.reason] : undefined;
  // The process ends: drop a note it never showed, which a later process with the same pid would.
  if (key && !note) takeNotice(key);

  const wasLive = liveShare(sessionId) !== null;
  if (!markStopPending(sessionId)) return;
  finishStopsDetached();
  if (wasLive && key && note) writeNotice(key, note());
}

/**
 * What the host is told after the conversation changes in the same process.
 * Built when needed, not when the file loads: a block reads the terminal's
 * width (#80, audit), which no other hook run needs.
 * @type {Record<string, () => string>}
 */
const SWITCH_NOTES = {
  clear: () =>
    block(TONE.off, "Tap In stopped sharing because the conversation was cleared", [
      "It's turning its links off.",
      [dim("Run /tap-in:collaborate to share the new one.")],
    ]),
  resume: () =>
    block(TONE.off, "Tap In stopped sharing the conversation you switched away from", [
      "It's turning its links off.",
      [dim("Run /tap-in:collaborate to share this one.")],
    ]),
};

/** The notice key for this Claude Code process (CLAUDE_PID), or null. */
function processNoticeKey() {
  const pid = process.env.CLAUDE_PID;
  return pid && /^\d{1,10}$/.test(pid) ? `pid-${pid}` : null;
}

/**
 * Read and delete the note SessionEnd left for this Claude Code process
 * (/clear, /resume), if any. @returns {string | null}
 */
export function takeProcessNotice() {
  const key = processNoticeKey();
  return key && takeNotice(key);
}

/**
 * A one-time message for the host: keyed by session id, shown with that
 * session's next prompt; or by Claude Code process (`pid-<pid>`), shown by
 * the next SessionStart clear.
 */
function noticePath(/** @type {string} */ key) {
  return join(tapInDir(), "notices", `${key}.txt`);
}

export function writeNotice(/** @type {string} */ key, /** @type {string} */ message) {
  try {
    mkdirSync(dirname(noticePath(key)), { recursive: true, mode: 0o700 });
    writeFileSync(noticePath(key), message, { mode: 0o600 });
  } catch {
    // Only a message: losing it must not stop the hook.
  }
}

/** Read and delete a notice. @returns {string | null} */
export function takeNotice(/** @type {string} */ key) {
  try {
    const message = readFileSync(noticePath(key), "utf8");
    rmSync(noticePath(key), { force: true });
    return message;
  } catch {
    return null;
  }
}
