// @ts-check
// The PermissionRequest hook's wait for the live page (#16, #17): poll the
// server until a viewer answers, the host answers in their terminal, sharing
// stops, or time runs out, then close what's still open; and the close when
// the host's No or Esc ends the hook. Shared by synced permission prompts
// (gate.mjs) and Claude's questions (question.mjs).

/** Each request's limit; PermissionRequest's own timeout (hooks.json) is 360 s. */
export const REQUEST_TIMEOUT_MS = 3000;
/** The close on SIGTERM must be quick: Claude Code is ending the hook. */
const STOP_TIMEOUT_MS = 1000;
/** Give up after this many failed polls in a row (the server is down). */
const MAX_FAILED_POLLS = 10;

/** How often the waiting hook asks for an answer. TAP_IN_GATE_POLL_MS is for tests. */
function pollMs() {
  const ms = Number(process.env.TAP_IN_GATE_POLL_MS);
  return Number.isInteger(ms) && ms > 0 ? ms : 1500;
}

const sleep = (/** @type {number} */ ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The host's No or Esc ends the waiting hook with SIGTERM (#16, #17, Stage 1):
 * then `close` closes what's on the page (given STOP_TIMEOUT_MS, as Claude
 * Code is ending the hook), `cleanup` removes the local file, and the hook
 * exits. Call it before the card is made, so a No while it's being made
 * still closes it (a close for a card that never came gets a 404) (#16, audit).
 * @param {(timeoutMs: number) => Promise<unknown>} close
 * @param {() => void} cleanup
 */
export function closeOnStop(close, cleanup) {
  process.once("SIGTERM", async () => {
    await close(STOP_TIMEOUT_MS);
    cleanup();
    process.exit(0);
  });
}

/**
 * Wait up to `waitMs` for the page. `settled` reads a reply: `{ value }` once
 * it's settled (a viewer's answer, or `null` when the host answered or it
 * closed), or null to keep waiting. A `live: false` reply (sharing stopped)
 * or a server that stays down ends the wait with null. Past the time, `close`
 * closes what's open, and its reply is read once more, so a viewer's answer
 * that beat the close still counts.
 * @template T
 * @param {{
 *   waitMs: number,
 *   poll: () => Promise<Record<string, unknown> | null>,
 *   close: () => Promise<Record<string, unknown> | null>,
 *   settled: (reply: Record<string, unknown>) => { value: T | null } | null,
 * }} wait
 * @returns {Promise<T | null>}
 */
export async function waitForPage({ waitMs, poll, close, settled }) {
  const until = Date.now() + waitMs;
  let failed = 0;
  while (Date.now() < until) {
    await sleep(Math.min(pollMs(), Math.max(0, until - Date.now())));
    const reply = await poll();
    if (!reply) {
      if (++failed >= MAX_FAILED_POLLS) break;
      continue;
    }
    failed = 0;
    if (reply.live === false) return null; // sharing stopped: it's the host's
    const done = settled(reply);
    if (done) return done.value;
  }
  // Time's up (or the server is down): close it, unless a viewer just answered.
  const last = await close();
  if (!last || last.live === false) return null;
  return settled(last)?.value ?? null;
}
