// @ts-check
// The detached sender (#107, Stage 3; plan:
// docs/plans/2026-12-12-107-latency-and-tokens.md): what a hook doesn't wait
// for goes to `hook.mjs --send` on its stdin, never its command line, and the
// sender posts it in order. All data is fake.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SEND, SENDER_SPAWN, sendDetached } from "../scripts/send.mjs";

const hookMjs = fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url));
const SESSION = "00000000-0000-4000-8000-000000000107";

/** @type {Record<string, unknown>[]} */
let received = [];
const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    // The first request answers last, so an out-of-order sender would show.
    setTimeout(() => {
      received.push(body);
      res.writeHead(200, { "content-type": "application/json" }).end("{}");
    }, body.n === 1 ? 150 : 0);
  });
});
let serverUrl = "";
let dir = "";
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  serverUrl = `http://127.0.0.1:${addr.port}/functions/v1/hook`;
  dir = mkdtempSync(join(tmpdir(), "tap-in-send-"));
});
after(() => {
  server.closeAllConnections();
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Wait until `check()` holds, or fail after `ms`. */
async function waitFor(/** @type {() => boolean} */ check, /** @type {string} */ what, ms = 5000) {
  const until = Date.now() + ms;
  while (!check()) {
    if (Date.now() > until) assert.fail(`timed out waiting for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

test("sendDetached: the requests go on the child's stdin, never its command line, and it returns once they're handed over", async () => {
  // A stand-in for hook.mjs that writes down what it got.
  const probe = join(dir, "probe.mjs");
  const seen = join(dir, "seen.json");
  writeFileSync(
    probe,
    `import { writeFileSync } from "node:fs";
let data = "";
process.stdin.on("data", (c) => (data += c));
process.stdin.on("end", () => writeFileSync(${JSON.stringify(seen)}, JSON.stringify({ argv: process.argv.slice(2), stdin: data })));
`,
  );
  const requests = [{ body: { action: "event", session_id: SESSION, summary: "Reading `x`" }, timeoutMs: 3000 }];
  const started = Date.now();
  assert.equal(await sendDetached(requests, probe), true);
  assert.ok(Date.now() - started < 1500, `handing over took ${Date.now() - started} ms`);
  await waitFor(() => existsSync(seen), "the child's record");
  const got = JSON.parse(readFileSync(seen, "utf8"));
  assert.deepEqual(got.argv, [SEND]);
  assert.equal(JSON.stringify(got.argv).includes(SESSION), false, "no session id on the command line");
  assert.deepEqual(JSON.parse(got.stdin), requests);
});

test("the sender is detached, gets only stdin, and never opens a console window on Windows (#107, audit)", () => {
  // A detached child on Windows gets a console of its own unless it's hidden:
  // without windowsHide, a window would flash on every shared tool call.
  assert.deepEqual(SENDER_SPAWN, { detached: true, stdio: ["pipe", "ignore", "ignore"], windowsHide: true });
});

test("sendDetached: nothing to send starts nothing", async () => {
  const marker = join(dir, "never.json");
  const probe = join(dir, "never.mjs");
  writeFileSync(probe, `import { writeFileSync } from "node:fs"; writeFileSync(${JSON.stringify(marker)}, "ran");\n`);
  assert.equal(await sendDetached([], probe), true);
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(existsSync(marker), false);
});

test("hook.mjs --send posts the requests in order, one after another, and skips malformed ones", async () => {
  received = [];
  const requests = [
    { body: { action: "event", session_id: SESSION, n: 1 }, timeoutMs: 3000 },
    "not a request",
    { body: null, timeoutMs: 3000 },
    { body: { action: "file", session_id: SESSION, n: 2 }, timeoutMs: 3000 },
    { body: { action: "ack", session_id: SESSION, n: 3 } },
  ];
  const status = await new Promise((resolve) => {
    const child = spawn(process.execPath, [hookMjs, SEND], { env: { ...process.env, CLAUDE_PLUGIN_OPTION_SERVER_URL: serverUrl }, stdio: ["pipe", "ignore", "ignore"] });
    child.on("close", resolve);
    child.stdin.end(JSON.stringify(requests));
  });
  assert.equal(status, 0);
  assert.deepEqual(
    received.map((b) => b.n),
    [1, 2, 3],
    "the slow first request still came first: each waits for the one before",
  );
});

test("hook.mjs --send with garbage on stdin exits 0 and sends nothing", async () => {
  received = [];
  const status = await new Promise((resolve) => {
    const child = spawn(process.execPath, [hookMjs, SEND], { env: { ...process.env, CLAUDE_PLUGIN_OPTION_SERVER_URL: serverUrl }, stdio: ["pipe", "ignore", "ignore"] });
    child.on("close", resolve);
    child.stdin.end("{not json");
  });
  assert.equal(status, 0);
  assert.deepEqual(received, []);
});
