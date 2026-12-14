// @ts-check
// /tap-in:connect and linked sharing (#59, Stage 2): the hook makes a device
// key, sends it with `link_start`, keeps it (0600) only once the server took
// it, and shows the host a link and a code that Claude never sees. While
// shared, the command's prompt isn't sent and its turn's reply isn't either.
// `start` carries the key, and the host is told whose account they share as.
// The key is redacted wherever it shows up, and the guard keeps Claude out of
// its file.
//
// A local HTTP listener stands in for the Edge Function. TAP_IN_HOME points
// at a temp folder. All data is fake; keys are built at runtime.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { platformName } from "../scripts/account.mjs";
import { unwrap } from "./blocks.mjs";
import { sendLog, sendersDone } from "./senders.mjs";

const hookMjs = process.env.TAP_IN_HOOK_UNDER_TEST || fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url));

const SESSION = "00000000-0000-4000-8000-00000000c001";
const PROMPT_ID = "00000000-0000-4000-8000-00000000c0f1";
const CWD = "/tmp/tap-in-test/fake-user/demo-app";
const SHARE_URL = "http://localhost:5173/s/fake-share-token-c001";
const CONNECT_URL = "http://localhost:5173/connect/fake-connect-token-c001";
const CODE = "KQ7M-4TXD";
/** #59, Stage 5: the web code the fake server knows. */
const GOOD_CODE = "ABCD-2345";
/** A fake device key, built at runtime (CLAUDE.md, Rules). */
const fakeDeviceKey = (/** @type {string} */ c) => c.repeat(43);

/** @type {{ body: Record<string, unknown> }[]} */
let requests = [];
/** "ok", or "down" (500) */
let mode = "ok";
/** The start reply's account, when the key is linked. */
/** @type {Record<string, unknown> | null} */
let linkedAs = null;

const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    requests.push({ body });
    if (mode === "down") return res.writeHead(500).end('{"error":"server error"}');
    if (body.action === "link_claim" && body.code !== GOOD_CODE) {
      return res.writeHead(404, { "content-type": "application/json" }).end('{"error":"unknown code"}');
    }
    const reply =
      body.action === "link_claim"
        ? { linked: true, host_name: "Ali", email: "fake-ali@example.com" }
        : body.action === "link_start"
        ? { url: CONNECT_URL, code: CODE, expires_at: "2026-12-10T12:10:00Z" }
        : body.action === "start"
          ? { url: SHARE_URL, reused: false, ...(body.device_key && linkedAs ? linkedAs : {}) }
          : {};
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(reply));
  });
});
let serverUrl = "";
before(async () => {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(undefined)));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("no port");
  serverUrl = `http://127.0.0.1:${addr.port}/functions/v1/hook`;
});
after(() => {
  server.closeAllConnections();
  server.close();
});

let home = "";
afterEach(() => {
  requests = [];
  mode = "ok";
  linkedAs = null;
  if (home) rmSync(home, { recursive: true, force: true });
  home = "";
});
function freshHome() {
  home = mkdtempSync(join(tmpdir(), "tap-in-connect-"));
  // A fake clipboard, so no test touches the real one: it writes to a file.
  writeFileSync(join(home, "clipboard.sh"), `#!/bin/sh\ncat > "${join(home, "clipboard.txt")}"\n`);
  chmodSync(join(home, "clipboard.sh"), 0o755);
  return home;
}
const clipboard = () => (existsSync(join(home, "clipboard.txt")) ? readFileSync(join(home, "clipboard.txt"), "utf8") : null);
const devicePath = () => join(home, "device.json");
const shareFile = () => join(home, "sharing", `${SESSION}.json`);
function seedShare(/** @type {Record<string, unknown>} */ extra = {}) {
  mkdirSync(join(home, "sharing"), { recursive: true });
  writeFileSync(shareFile(), JSON.stringify({ url: SHARE_URL, started_at: "2026-12-10T00:00:00.000Z", ...extra }));
}
function seedDeviceKey(/** @type {string} */ key) {
  writeFileSync(devicePath(), JSON.stringify({ key, created_at: "2026-12-10T00:00:00.000Z" }));
}

/** @param {string} name @param {Record<string, unknown>} extra */
function event(name, extra = {}) {
  return JSON.stringify({
    session_id: SESSION,
    transcript_path: `/tmp/tap-in-test/${SESSION}.jsonl`,
    cwd: CWD,
    hook_event_name: name,
    prompt_id: PROMPT_ID,
    ...extra,
  });
}

/** @returns {Promise<{ status: number | null, stdout: string }>} */
function runHook(/** @type {string} */ name, /** @type {string} */ input, url = serverUrl, extraEnv = {}) {
  return new Promise((resolve) => {
    const tapInHome = home || freshHome();
    const child = spawn(process.execPath, [hookMjs, name], {
      env: {
        ...process.env,
        TAP_IN_HOME: tapInHome,
        // #107: so the requests a hook leaves to its detached sender are in before the test looks.
        TAP_IN_SEND_LOG: sendLog(tapInHome),
        TAP_IN_CLIPBOARD: join(tapInHome, "clipboard.sh"),
        // Plain text by default, so the tests read the words; one test checks the colour.
        NO_COLOR: "1",
        CLAUDE_PLUGIN_OPTION_SERVER_URL: url,
        CLAUDE_PID: "4343",
        ...extraEnv,
      },
    });
    let stdout = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.on("close", (status) => sendersDone(sendLog(tapInHome)).then(() => resolve({ status, stdout })));
    child.stdin.end(input);
  });
}
const out = (/** @type {string} */ s) => JSON.parse(s);
/** #80: the heading of the host's block (NO_COLOR), its bar taken off. */
const heading = (/** @type {string} */ stdout) => String(out(stdout).systemMessage.split("\n")[1]).replace(/^▌ /, "");

// ---------------------------------------------------------------------------
// /tap-in:connect
// ---------------------------------------------------------------------------

test("/tap-in:connect: sends a new key, keeps it (0600), shows the host the link and code", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect" }));
  assert.equal(r.status, 0);
  assert.equal(requests.length, 1);
  const sent = requests[0]?.body ?? {};
  assert.equal(sent.action, "link_start");
  assert.match(String(sent.device_key), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(sent.platform, platformName());
  assert.equal(sent.session_id, undefined, "linking needs no session id");

  const stored = JSON.parse(readFileSync(devicePath(), "utf8"));
  assert.equal(stored.key, sent.device_key);
  assert.equal(statSync(devicePath()).mode & 0o777, 0o600);

  const o = out(r.stdout);
  assert.ok(o.systemMessage.includes(CONNECT_URL) && o.systemMessage.includes(CODE), "the host sees the link and the code");
  const context = o.hookSpecificOutput.additionalContext;
  assert.ok(!context.includes(CONNECT_URL) && !context.includes(CODE), "Claude never sees the link or the code");
  assert.ok(!context.includes(String(sent.device_key)));
});

test("/tap-in:connect when already linked: says the new link replaces the earlier one", async () => {
  freshHome();
  seedDeviceKey(fakeDeviceKey("o"));
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect" }));
  assert.match(unwrap(out(r.stdout).systemMessage), /This replaces this Claude Code's earlier link\./);
});

test("/tap-in:connect: the link stands on its own line and is copied to the clipboard; Claude is told it's there", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect" }));
  const o = out(r.stdout);
  const lines = o.systemMessage.split("\n");
  const at = lines.indexOf(`▌ ${CONNECT_URL}`);
  assert.ok(at > 0, "the link is a line of its own");
  assert.equal(lines[at + 1], "▌ Copied to your clipboard.", "then that it's copied (#80: its own line)");
  assert.equal(clipboard(), CONNECT_URL);
  assert.match(o.hookSpecificOutput.additionalContext, /in the host's clipboard/);
  assert.ok(!o.hookSpecificOutput.additionalContext.includes(CONNECT_URL));
});

test("/tap-in:connect in colour (Ali, Dec 10): a blue bar and heading, the link and code in bold; NO_COLOR leaves it out", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect" }), serverUrl, { NO_COLOR: "" });
  const message = out(r.stdout).systemMessage;
  assert.ok(message.includes("\u001b[1;94m▌\u001b[0m"), "a blue bar");
  assert.ok(message.includes(`\u001b[1;97m${CONNECT_URL}\u001b[0m`), "the link in bold");
  assert.ok(message.includes(`\u001b[1;97m${CODE}\u001b[0m`), "the code in bold");
  const linked = out((await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect ABCD-2345" }), serverUrl, { NO_COLOR: "" })).stdout);
  assert.ok(linked.systemMessage.includes("\u001b[1;92m▌\u001b[0m"), "a green bar once linked");
});

test("/tap-in:connect with no clipboard: still shows the link, and doesn't claim it was copied", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect" }), serverUrl, {
    TAP_IN_CLIPBOARD: join(home, "no-such-command"),
  });
  const o = out(r.stdout);
  assert.ok(o.systemMessage.includes(CONNECT_URL));
  assert.doesNotMatch(o.systemMessage, /copied/);
  assert.doesNotMatch(o.hookSpecificOutput.additionalContext, /clipboard/);
});

test("#127 /tap-in:connect copies nothing in a headless run or with copy_links off, and doesn't claim it did", async () => {
  for (const extra of [{ CLAUDE_CODE_ENTRYPOINT: "sdk-cli" }, { CLAUDE_PLUGIN_OPTION_COPY_LINKS: "off" }]) {
    freshHome();
    const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect" }), serverUrl, extra);
    const o = out(r.stdout);
    assert.ok(o.systemMessage.includes(CONNECT_URL), JSON.stringify(extra));
    assert.doesNotMatch(o.systemMessage, /Copied/, JSON.stringify(extra));
    assert.equal(clipboard(), null, JSON.stringify(extra));
  }
});

test("/tap-in:connect, server down: keeps the earlier key and says nothing changed", async () => {
  freshHome();
  const earlier = fakeDeviceKey("e");
  seedDeviceKey(earlier);
  mode = "down";
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect" }));
  assert.equal(JSON.parse(readFileSync(devicePath(), "utf8")).key, earlier);
  assert.match(out(r.stdout).systemMessage, /couldn't reach its server/);
});

test("/tap-in:connect <code>: claims it with a new key, keeps the key, and names the account for the host only", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect  abcd 2345 " }));
  assert.equal(requests.length, 1);
  const sent = requests[0]?.body ?? {};
  assert.equal(sent.action, "link_claim");
  assert.equal(sent.code, GOOD_CODE, "spaces and case don't matter, and the dash is put back");
  assert.match(String(sent.device_key), /^[A-Za-z0-9_-]{43}$/);
  assert.equal(JSON.parse(readFileSync(devicePath(), "utf8")).key, sent.device_key);
  const o = out(r.stdout);
  assert.match(o.systemMessage, /Linked to Ali \(fake-ali@example\.com\)/);
  assert.ok(!o.hookSpecificOutput.additionalContext.includes("fake-ali@example.com"), "Claude isn't told the email");
});

test("/tap-in:connect <code>, unknown or expired: says so, and keeps the earlier key", async () => {
  freshHome();
  const earlier = fakeDeviceKey("u");
  seedDeviceKey(earlier);
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect ZZZZ-2222" }));
  assert.equal(requests[0]?.body.action, "link_claim");
  assert.match(out(r.stdout).systemMessage, /that code didn't work/);
  assert.equal(JSON.parse(readFileSync(devicePath(), "utf8")).key, earlier);
});

test("/tap-in:connect <code>, server down: says nothing changed", async () => {
  freshHome();
  mode = "down";
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect ABCD-2345" }));
  assert.match(out(r.stdout).systemMessage, /couldn't reach its server/);
  assert.equal(existsSync(devicePath()), false);
});

test("/tap-in:connect with something that isn't a code: says so, nothing sent", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect please link me" }));
  assert.equal(requests.length, 0);
  assert.match(out(r.stdout).systemMessage, /doesn't look like a code/);
});

test("plain /connect, or the command mid-prompt, is a normal prompt", async () => {
  freshHome();
  for (const prompt of ["/connect", "please /tap-in:connect", "/tap-in:connectx"]) {
    await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt }));
  }
  assert.equal(requests.length, 0, "not shared, so nothing is sent at all");
  assert.equal(existsSync(devicePath()), false);
});

test("/tap-in:connect while shared: the prompt isn't sent, nor that turn's reply; later replies are", async () => {
  freshHome();
  seedShare();
  await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect" }));
  assert.deepEqual(requests.map((q) => q.body.action), ["link_start"], "no prompt step");
  assert.equal(JSON.parse(readFileSync(shareFile(), "utf8")).command_prompt_id, PROMPT_ID);

  await runHook("Stop", event("Stop", { stop_hook_active: false, last_assistant_message: "Open the link Tap In showed you." }));
  const stop = requests.at(-1)?.body ?? {};
  assert.equal(stop.action, "event");
  assert.equal(stop.content, undefined, "the connect turn's reply isn't sent");

  await runHook("Stop", event("Stop", { prompt_id: "00000000-0000-4000-8000-00000000c0f2", stop_hook_active: false, last_assistant_message: "Done." }));
  assert.equal(requests.at(-1)?.body.content, "Done.");
});

test("/tap-in:connect with a code while shared: never sent as a step, and the turn's reply isn't either", async () => {
  freshHome();
  seedShare();
  await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:connect ABCD-2345" }));
  assert.deepEqual(requests.map((q) => q.body.action), ["link_claim"]);
  assert.equal(JSON.parse(readFileSync(shareFile(), "utf8")).command_prompt_id, PROMPT_ID);
});

// ---------------------------------------------------------------------------
// Sharing as a linked host
// ---------------------------------------------------------------------------

test("/tap-in:collaborate with no key: start sends none, and the message names no account", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:collaborate" }));
  assert.equal(requests[0]?.body.action, "start");
  assert.equal(requests[0]?.body.device_key, undefined);
  assert.equal(heading(r.stdout), "Tap In is sharing this session");
  assert.match(out(r.stdout).hookSpecificOutput.additionalContext, /^Tap In is sharing this session\. /);
});

test("/tap-in:collaborate with a linked key: start sends it, and the host is told whose account", async () => {
  freshHome();
  const key = fakeDeviceKey("k");
  seedDeviceKey(key);
  linkedAs = { linked: true, host_name: "Ali\u0007 ‮Fake" };
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:collaborate" }));
  assert.equal(requests[0]?.body.device_key, key);
  const o = out(r.stdout);
  assert.equal(heading(r.stdout), "Tap In is sharing this session as Ali Fake", "control characters become spaces");
  assert.match(o.hookSpecificOutput.additionalContext, /^Tap In is sharing this session as Ali Fake\. /);
  const share = JSON.parse(readFileSync(shareFile(), "utf8"));
  assert.equal(share.linked, true);
  assert.equal(share.host_name, "Ali Fake");
});

test("a linked account with no name: 'as your Tap In account'", async () => {
  freshHome();
  seedDeviceKey(fakeDeviceKey("n"));
  linkedAs = { linked: true, host_name: null };
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:collaborate" }));
  assert.equal(heading(r.stdout), "Tap In is sharing this session as your Tap In account");
});

test("a key the server doesn't know (not approved yet): shares as before", async () => {
  freshHome();
  seedDeviceKey(fakeDeviceKey("p"));
  const r = await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: "/tap-in:collaborate" }));
  assert.equal(heading(r.stdout), "Tap In is sharing this session");
  assert.equal(JSON.parse(readFileSync(shareFile(), "utf8")).linked, undefined);
});

// ---------------------------------------------------------------------------
// The key stays on the laptop
// ---------------------------------------------------------------------------

test("the device key is redacted wherever it shows up in what's sent", async () => {
  freshHome();
  const key = fakeDeviceKey("r");
  seedDeviceKey(key);
  seedShare();
  await runHook("UserPromptSubmit", event("UserPromptSubmit", { prompt: `my key is ${key} ok` }));
  const sent = requests[0]?.body ?? {};
  assert.equal(sent.kind, "prompt");
  assert.ok(!JSON.stringify(sent).includes(key));
  assert.match(String(sent.content), /\[REDACTED\]/);
});

test("the guard keeps Claude out of the key's file", async () => {
  freshHome();
  const r = await runHook(
    "PreToolUse",
    event("PreToolUse", { tool_name: "Read", tool_input: { file_path: devicePath() }, tool_use_id: "toolu_fake_c1" }),
  );
  assert.equal(out(r.stdout).hookSpecificOutput.permissionDecision, "deny");
});

test("platformName maps Node's platforms to the server's", () => {
  assert.deepEqual(["darwin", "linux", "win32", "freebsd"].map(platformName), ["macos", "linux", "windows", "other"]);
});
