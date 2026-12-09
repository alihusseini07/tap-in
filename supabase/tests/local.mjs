// Helpers for the scripts in this folder that write to the local stack
// (realtime-check.mjs, seed-brief.mjs).

import { execFileSync } from "node:child_process";

/**
 * The local stack's URL and keys, from `supabase status`. These scripts write
 * and delete rows, so anything but the local stack is refused.
 */
export function localKeys() {
  const status = JSON.parse(
    execFileSync("supabase", ["status", "-o", "json"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }),
  );
  const url = status.API_URL;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):/.test(url)) {
    throw new Error(`refusing to run against ${url}: local stack only`);
  }
  return { url, publishable: status.PUBLISHABLE_KEY, secret: status.SECRET_KEY };
}

/**
 * A supabase-js result's data, or throws with `what` and the error.
 * @param {{ error: unknown, data?: any }} result
 * @param {string} what
 */
export function must(result, what) {
  if (result.error) throw new Error(`${what}: ${JSON.stringify(result.error)}`);
  return result.data;
}
