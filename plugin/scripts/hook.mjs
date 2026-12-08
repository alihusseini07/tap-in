// @ts-check
// Tap In hook script: one script for every hook event (decided in #1).
// Run by scripts/hook.sh with the event name as the first argument.
//
// Contract with Claude Code: event JSON on stdin; exit 0; stdout is either
// empty or a single JSON object for Claude Code to apply.
//
// Rules (CLAUDE.md):
// - Nothing is sent until the host runs /collaborate. Sharing doesn't exist
//   yet (#4), so for now every event is read and ignored.
// - Fail open: on any error, print nothing and exit 0. Tap In must never
//   block or break the host's session.
// - No npm dependencies: installed plugins get no `npm install`.

/** Longest we wait for stdin before giving up (ms). Hooks must stay fast. */
const STDIN_TIMEOUT_MS = 2000;

/** @returns {Promise<string>} */
function readStdin() {
  return new Promise((resolve) => {
    let data = "";
    const timer = setTimeout(() => resolve(data), STDIN_TIMEOUT_MS);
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
}

/**
 * Decide what to tell Claude Code for one event.
 * @param {Record<string, unknown>} _event the parsed hook event
 * @returns {Promise<object | null>} JSON to print, or null to print nothing
 */
async function handle(_event) {
  // Sharing is off until /collaborate (#4), so there's nothing to do yet.
  return null;
}

async function main() {
  try {
    const raw = await readStdin();
    const event = JSON.parse(raw);
    if (event === null || typeof event !== "object") return;
    const output = await handle(event);
    if (output) process.stdout.write(JSON.stringify(output));
  } catch {
    // Fail open: print nothing.
  }
}

await main();
process.exit(0);
