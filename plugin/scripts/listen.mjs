// @ts-check
// The idle listener (#78; plan: docs/plans/2026-12-10-78-wake-claude.md).
//
// An idle session runs no hooks, so a viewer's note or a teammate's answer
// sent while Claude is idle used to wait for the host's next prompt. This is
// a second Stop hook, with `asyncRewake` (hooks.json): Claude Code runs it in
// the background, and when it exits with code 2 its stdout wakes Claude, even
// when the session is idle (#78, Stage 1). hook.mjs runs it for the `Listen`
// argument.
//
// It polls the server's `listen` action, which leases answers and steers like
// an event's `deliver` but records no step, so polling never counts as the
// host being there (#43). On a claim it prints them as today (answers.mjs:
// each labelled as not from the host), leaves the host's lines for the woken
// turn's UserPromptSubmit to show, acks the claim and exits 2.
//
// One listener per session: each one takes the session's lock with a fresh
// token, and gives up once the lock holds another token (a newer Stop) or is
// gone (the host's next prompt, or SessionEnd: /clear leaves a running
// listener alive, #78, Stage 1). It also gives up when sharing stops, when
// the host turned waking off (`wake_on_notes`), in a headless run (`-p` runs it in
// line, so Stop would wait for it), and a little before its timeout. Then the
// notes wait for the host's next prompt, as before. It fails open: any error
// means exit 0.
//
// Only receives: nothing new leaves the laptop.

import { randomUUID } from "node:crypto";
import { UUID, callFiles, liveShare, post, wakeOnNotes } from "./share.mjs";
import { deliveryOutput } from "./answers.mjs";
import { projectRoot } from "./skills.mjs";

/** hook.mjs's argument for this hook (hooks.json). */
export const LISTEN = "Listen";

/** How long each `listen` call waits on the server for something to come (s). */
const SERVER_WAIT_S = 15;
/** A call's own limit: the server's wait plus a cold start. */
const CALL_TIMEOUT_MS = (SERVER_WAIT_S + 10) * 1000;
/** Back-off after a failed call, doubling up to the longest (ms). */
const RETRY_MS = 5000;
const RETRY_MAX_MS = 60_000;
/** A call that came back sooner than this waited for nothing (a server that ignores wait_s): pause before the next. */
const MIN_CALL_MS = 1000;
const PAUSE_MS = 2000;
/**
 * How long a listener runs: under hooks.json's 3600 s timeout, so it ends
 * itself quietly instead of being killed. TAP_IN_LISTEN_MAX_MS is for tests.
 */
const MAX_RUN_MS = Number(process.env.TAP_IN_LISTEN_MAX_MS) || 55 * 60 * 1000;

/** What Claude reads before the claim's own text (Claude Code puts hooks.json's rewakeMessage first). */
const WAKE_HEAD =
  "You were idle, so the host may not be watching the terminal. Reply in your normal way: the host and the people on Tap In's live page both see your reply.";

/** @typedef {{ token: string, pid: number, started_at: string }} Lock */

/** @type {import("./share.mjs").CallFiles<Lock>} */
const locks = callFiles("listeners");
/** @type {import("./share.mjs").CallFiles<{ lines: string[] }>} */
const wakes = callFiles("wakes");

/** The host's next prompt, SessionEnd or /tap-in:stop-sharing: a running listener gives up. */
export function endListener(/** @type {string} */ sessionId) {
  locks.remove(sessionId);
}

/** SessionEnd (#78, audit): the conversation is over, so lines no woken turn showed go too (a later /resume would show them stale). */
export function endSession(/** @type {string} */ sessionId) {
  endListener(sessionId);
  wakes.remove(sessionId);
}

/** Add the host's lines for this claim to any the woken turn hasn't shown yet. */
function addWakeLines(/** @type {string} */ sessionId, /** @type {string} */ text) {
  const shown = wakes.read(sessionId)?.lines;
  wakes.write(sessionId, { lines: [...(Array.isArray(shown) ? shown : []), ...text.split("\n")] });
}

/** Locks and wake lines left by a crash or kill -9 (no SessionEnd) go after a day. */
const LEFTOVER_MAX_AGE_MS = 24 * 3600 * 1000;

/**
 * The host's lines for the notes that woke Claude, for the woken turn's
 * UserPromptSubmit (the terminal line Claude Code shows for a wake is fixed,
 * so it can't name the viewer). Read once, then gone.
 * @returns {string | null}
 */
export function takeWakeLines(/** @type {string} */ sessionId) {
  const record = wakes.read(sessionId);
  if (!record) return null;
  wakes.remove(sessionId);
  const lines = Array.isArray(record.lines) ? record.lines.filter((l) => typeof l === "string") : [];
  return lines.length ? lines.join("\n") : null;
}

/** A headless run (`-p`, the SDKs) runs asyncRewake hooks in line: Stop would wait for the listener (#78, Stage 1). */
function headless() {
  return (process.env.CLAUDE_CODE_ENTRYPOINT ?? "").startsWith("sdk-");
}

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Listen for the session's answers and steers until one comes (exit 2, with
 * the text for Claude written to stdout) or it's time to give up (exit 0).
 * @param {Record<string, unknown>} event the Stop event
 * @returns {Promise<number>} the exit code
 */
export async function listen(event) {
  const sessionId = event.session_id;
  if (typeof sessionId !== "string" || !UUID.test(sessionId)) return 0;
  // A subagent's stop isn't Claude going idle; neither is a headless run's.
  if (event.agent_id || headless() || !wakeOnNotes(sessionId)) return 0;
  if (!liveShare(sessionId)) return 0;

  locks.sweep(LEFTOVER_MAX_AGE_MS);
  wakes.sweep(LEFTOVER_MAX_AGE_MS);
  // /exit sends SIGTERM (#78, Stage 1): leave quietly. Set before the lock is
  // written, so a SIGTERM that comes once the lock shows always exits 0 (a
  // race that failed CI on Node 20 in #117's PR).
  process.once("SIGTERM", () => process.exit(0));
  const token = randomUUID();
  locks.write(sessionId, { token, pid: process.pid, started_at: new Date().toISOString() });

  const ours = () => locks.read(sessionId)?.token === token;
  const deadline = Date.now() + MAX_RUN_MS;
  let retryMs = RETRY_MS;
  while (Date.now() < deadline) {
    if (!ours() || !liveShare(sessionId)) return 0;
    const started = Date.now();
    const reply = await post({ action: "listen", session_id: sessionId, wait_s: SERVER_WAIT_S }, CALL_TIMEOUT_MS);
    // The server ended the share (#43): the next real event tells the host.
    if (reply?.live === false) break;
    if (!reply) {
      await sleep(Math.min(retryMs, Math.max(0, deadline - Date.now())));
      retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
      continue;
    }
    retryMs = RETRY_MS;
    const delivered = deliveryOutput(reply, { cwd: projectRoot(event) });
    if (delivered) {
      addWakeLines(sessionId, delivered.hostMessage);
      // Only refused skill requests (#78): nothing for Claude, so no wake; the host hears at their next prompt.
      const text = delivered.context;
      if (text !== null) await new Promise((resolve) => process.stdout.write(`${WAKE_HEAD}\n\n${text}\n`, () => resolve(undefined)));
      // Printed (or only for the host), so ack it; a lost ack brings it again after the lease, marked as possibly seen.
      await post({ action: "ack", session_id: sessionId, claim_id: delivered.claimId }, CALL_TIMEOUT_MS);
      if (text === null) continue;
      if (ours()) endListener(sessionId);
      return 2;
    }
    if (Date.now() - started < MIN_CALL_MS) await sleep(PAUSE_MS);
  }
  if (ours()) endListener(sessionId);
  return 0;
}
