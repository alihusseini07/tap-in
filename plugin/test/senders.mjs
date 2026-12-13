// @ts-check
// #107: a hook hands the requests nobody waits for (PreToolUse's step, a file
// change, the ack) to a detached sender (send.mjs) and exits. Tests that read
// the fake server's requests after a hook wait for its senders first: with
// TAP_IN_SEND_LOG set, each sender is noted when it starts and when it's done.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The senders' log in a test's TAP_IN_HOME. */
export const sendLog = (/** @type {string} */ home) => join(home, "send.log");

/**
 * Resolves once every sender noted in `log` is done, or after `ms` (a sender
 * that never finishes then shows as a test failure on what it didn't send).
 */
export async function sendersDone(/** @type {string} */ log, ms = 10000) {
  const until = Date.now() + ms;
  for (;;) {
    let text = "";
    try {
      text = readFileSync(log, "utf8");
    } catch {
      return; // No sender was started.
    }
    const started = text.split("\n").filter((l) => l === "started").length;
    const done = text.split("\n").filter((l) => l === "done").length;
    if (done >= started || Date.now() > until) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
