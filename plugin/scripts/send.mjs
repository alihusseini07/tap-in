// @ts-check
// Requests a hook doesn't wait for (#107; plan:
// docs/plans/2026-12-12-107-latency-and-tokens.md, Stage 3).
//
// Claude Code waits for every command hook, and each request to the hosted
// function is a round trip of about 170–260 ms on a new connection. So the
// requests whose reply nothing needs go to a detached `hook.mjs --send`,
// which outlives the hook (tested in Stage 1, as #43's --finish-stop does):
// - PreToolUse's "running" step: its reply was only ever read for
//   {"live": false}, which the next hook that waits still gets;
// - a Write's or Edit's file change (#100), once its step is recorded, since
//   record_file needs the step row;
// - the ack of answers and notes the hook printed (#10, #14), once its output
//   is written, so they're still printed before they're acked.
//
// The requests go to the child on its stdin, never on its command line,
// where `ps` would show the session id to other users. The hook waits only
// until the child has them (a local pipe), then exits. The child posts them in
// order, each with its own timeout, then exits. Both fail open.
// Nothing here runs on import.

import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { post } from "./share.mjs";

/** The argument that makes hook.mjs send what's on its stdin instead of handling an event. */
export const SEND = "--send";
/** The hook script, which the detached sender runs. */
const HOOK_SCRIPT = fileURLToPath(new URL("./hook.mjs", import.meta.url));
/**
 * How the sender is started: detached, so it outlives the hook; stdin only,
 * for the requests; and (#107, audit) with no console window on Windows,
 * where a detached child would otherwise get one on every shared tool call.
 */
export const SENDER_SPAWN = {
  detached: true,
  stdio: /** @type {["pipe", "ignore", "ignore"]} */ (["pipe", "ignore", "ignore"]),
  windowsHide: true,
};
/** Longest the hook waits for the child to take its requests (ms). A file change can be over 1 MB. */
const HAND_OFF_MS = 2000;
/** Longest the child waits for its stdin (ms). */
const READ_MS = 5000;

/**
 * For tests: TAP_IN_SEND_LOG names a file where each sender is noted when
 * it's started and again when it's done, so a test can wait for the
 * requests a hook left to it. Unset for hosts.
 */
function noteSender(/** @type {"started" | "done"} */ what) {
  const log = process.env.TAP_IN_SEND_LOG;
  if (!log) return;
  try {
    appendFileSync(log, `${what}\n`);
  } catch {
    // Tests only.
  }
}

/**
 * One request for the sender: the body to POST, and how long it may take.
 * @typedef {{ body: Record<string, unknown>, timeoutMs: number }} Outgoing
 */

/**
 * Hand `requests` to a detached sender and return once it has them. Never
 * throws; resolves false if the child couldn't be started or didn't take them
 * in time (the requests are then lost, like a request that timed out).
 * @param {Outgoing[]} requests in the order they must reach the server
 * @param {string} [script] the script to run (tests)
 * @returns {Promise<boolean>}
 */
export function sendDetached(requests, script = HOOK_SCRIPT) {
  if (requests.length === 0) return Promise.resolve(true);
  return new Promise((resolve) => {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const done = (/** @type {boolean} */ ok) => {
      clearTimeout(timer);
      resolve(ok);
    };
    try {
      noteSender("started");
      const child = spawn(process.execPath, [script, SEND], SENDER_SPAWN);
      child.on("error", () => done(false));
      child.stdin.on("error", () => done(false));
      child.unref();
      timer = setTimeout(() => done(false), HAND_OFF_MS);
      // 'finish': every byte is in the pipe, so the hook can exit.
      child.stdin.end(JSON.stringify(requests), () => done(true));
    } catch {
      done(false);
    }
  });
}

/**
 * The detached child: read the requests from stdin and POST them in order.
 * @returns {Promise<void>}
 */
export async function sendFromStdin() {
  const raw = await new Promise((resolve) => {
    let data = "";
    const timer = setTimeout(() => resolve(data), READ_MS);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => (data += chunk));
    process.stdin.on("end", () => {
      clearTimeout(timer);
      resolve(data);
    });
    process.stdin.on("error", () => {
      clearTimeout(timer);
      resolve(data);
    });
  });
  /** @type {unknown} */
  let requests;
  try {
    requests = JSON.parse(String(raw));
  } catch {
    requests = null;
  }
  if (Array.isArray(requests)) {
    for (const r of requests) {
      if (r === null || typeof r !== "object" || r.body === null || typeof r.body !== "object") continue;
      const timeoutMs = Number.isInteger(r.timeoutMs) && r.timeoutMs > 0 ? r.timeoutMs : 3000;
      await post(r.body, timeoutMs);
    }
  }
  noteSender("done");
}
