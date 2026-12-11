// @ts-check
// Sending a session or decision to a teammate by name (#84, Stage 2).
//
// A linked host types `/tap-in:collaborate <name>` or `/tap-in:ask-teammate
// <name> <note>`. The hook asks the server for the account's teammates,
// sending only the device key, and matches the name on the laptop. The
// recipient comes only from the host's prompt (the command file), never
// from Claude's arguments. Teammates' names are untrusted: the host's line
// and consent prompt only, never Claude's context. Anything unclear keeps
// today's behaviour, and the lookup fails open.
//
// A local HTTP listener stands in for the Edge Function. TAP_IN_HOME points
// at a temp folder. All data is fake; keys are built at runtime.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { cleanTeammates, matchTeammate, teammateList } from "../scripts/teammates.mjs";

const hookMjs = process.env.TAP_IN_HOOK_UNDER_TEST || fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url));

const SESSION = "00000000-0000-4000-8000-0000000084a1";
const PROMPT_ID = "00000000-0000-4000-8000-0000000084f1";
const CWD = "/tmp/tap-in-test/fake-user/demo-app";
const SHARE_URL = "http://localhost:5173/s/fake-share-token-84a1";
const BRIEF_URL = "http://localhost:5173/d/fake-brief-token-84a1";
const ASK_TOOL = "mcp__plugin_tap-in_tapin__ask_teammate";
const ASK_ID = "toolu_fake_ask_84a1";
/** A fake device key, built at runtime (CLAUDE.md, Rules). */
const fakeDeviceKey = (/** @type {string} */ c) => c.repeat(43);

const DESIGN = "00000000-0000-4000-8000-0000000084d1";
const ENG = "00000000-0000-4000-8000-0000000084e1";
const NOOR_K = "00000000-0000-4000-8000-0000000084b1";
const NOOR_A = "00000000-0000-4000-8000-0000000084b2";
const SAM = "00000000-0000-4000-8000-0000000084b3";
const KAI = "00000000-0000-4000-8000-0000000084b4";
/** The account's teammates, as the server lists them. Sam is on both teams. */
const TEAMMATES = [
  { user_id: NOOR_K, name: "Noor Khan", team_id: DESIGN, team: "Design" },
  { user_id: SAM, name: "Sam Lee", team_id: DESIGN, team: "Design" },
  { user_id: KAI, name: "Kai", team_id: DESIGN, team: "Design" },
  { user_id: NOOR_A, name: "Noor Ali", team_id: ENG, team: "Eng" },
  { user_id: SAM, name: "Sam Lee", team_id: ENG, team: "Eng" },
];

// ---------------------------------------------------------------------------
// Matching (pure)
// ---------------------------------------------------------------------------

test("matchTeammate: a whole name, then the rest is the note", () => {
  const m = matchTeammate("noor khan  one page or a wizard?", TEAMMATES);
  assert.ok("match" in m);
  assert.equal(m.match.user_id, NOOR_K);
  assert.equal(m.rest, "one page or a wizard?");
});

test("matchTeammate: a first name that only one person has", () => {
  const m = matchTeammate("Kai, can you pick?", TEAMMATES);
  assert.ok("match" in m);
  assert.equal(m.match.user_id, KAI);
  assert.equal(m.rest, "can you pick?");
});

test("matchTeammate: a leading @ is allowed", () => {
  const m = matchTeammate("@kai pick one", TEAMMATES);
  assert.ok("match" in m);
  assert.equal(m.match.user_id, KAI);
});

test("matchTeammate: a first name two people share is ambiguous", () => {
  const m = matchTeammate("Noor one page?", TEAMMATES);
  assert.ok("ambiguous" in m);
  assert.deepEqual(m.ambiguous.map((t) => t.user_id).sort(), [NOOR_A, NOOR_K].sort());
});

test("matchTeammate: one person on two teams is one match, not two", () => {
  const m = matchTeammate("Sam", TEAMMATES);
  assert.ok("match" in m);
  assert.equal(m.match.user_id, SAM);
  assert.equal(m.rest, "");
});

test("matchTeammate: no one by that name, no words, or no teammates", () => {
  assert.deepEqual(matchTeammate("should we use tabs?", TEAMMATES), { none: true });
  assert.deepEqual(matchTeammate("   ", TEAMMATES), { none: true });
  assert.deepEqual(matchTeammate("Kai pick", []), { none: true });
  assert.deepEqual(matchTeammate("Kaitlyn pick", TEAMMATES), { none: true }, "a longer word isn't a prefix match");
});

test("cleanTeammates: drops rows without UUIDs or names, and makes names one clean line", () => {
  const cleaned = cleanTeammates([
    { user_id: KAI, name: "Kai\u001b[31m\nevil", team_id: DESIGN, team: "Design" },
    { user_id: "not-a-uuid", name: "X", team_id: DESIGN, team: "Design" },
    { user_id: SAM, name: "", team_id: DESIGN, team: "Design" },
    "junk",
  ]);
  assert.equal(cleaned.length, 1);
  assert.doesNotMatch(cleaned[0]?.name ?? "", /[\u001b\n]/);
  assert.deepEqual(cleanTeammates(null), []);
});

test("teammateList: one person once, with their team", () => {
  assert.equal(teammateList(TEAMMATES), "Noor Khan (Design), Sam Lee (Design), Kai (Design), Noor Ali (Eng)");
});

// ---------------------------------------------------------------------------
// The fake Edge Function
// ---------------------------------------------------------------------------

/** @type {Record<string, unknown>[]} */
let requests = [];
/** "ok"; "down" (500 on everything); "start-down" (500 on start only); "old" (400 on teammates, as before #84); "unlinked". */
let mode = "ok";
/** Whether the server says the send worked. */
let sendWorks = true;
/** @type {unknown} */
let teammates = TEAMMATES;

const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    requests.push(body);
    if (mode === "down" || (mode === "start-down" && body.action === "start")) return res.writeHead(500).end('{"error":"server error"}');
    if (body.action === "teammates" && mode === "old") return res.writeHead(400).end('{"error":"bad request"}');
    const reply =
      body.action === "teammates"
        ? mode === "unlinked"
          ? { linked: false, teammates: [] }
          : { linked: true, teammates }
        : body.action === "start"
          ? { url: SHARE_URL, reused: false, linked: true, host_name: "Ali (fake)", ...(body.to ? { sent: sendWorks } : {}) }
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
  sendWorks = true;
  teammates = TEAMMATES;
  if (home) rmSync(home, { recursive: true, force: true });
  home = "";
});
/** A fresh TAP_IN_HOME, linked (with a device key) unless `linked` is false. */
function freshHome(linked = true) {
  home = mkdtempSync(join(tmpdir(), "tap-in-teammates-"));
  if (linked) writeFileSync(join(home, "device.json"), JSON.stringify({ key: fakeDeviceKey("k"), created_at: "2026-12-11T00:00:00.000Z" }));
  return home;
}
const shareFile = () => join(home, "sharing", `${SESSION}.json`);
const commandFile = () => join(home, "commands", `${SESSION}.json`);
const callFile = () => join(home, "calls", `${ASK_ID}.json`);
function seedShare() {
  mkdirSync(join(home, "sharing"), { recursive: true });
  writeFileSync(shareFile(), JSON.stringify({ url: SHARE_URL, started_at: "2026-12-11T00:00:00.000Z" }));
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
const prompt = (/** @type {string} */ text) => event("UserPromptSubmit", { prompt: text });

/** @returns {Promise<{ status: number | null, stdout: string }>} */
function runHook(/** @type {string} */ name, /** @type {string} */ input) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [hookMjs, name], {
      env: { ...process.env, TAP_IN_HOME: home || freshHome(), NO_COLOR: "1", CLAUDE_PLUGIN_OPTION_SERVER_URL: serverUrl, CLAUDE_PID: "8484" },
    });
    let stdout = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.on("close", (status) => resolve({ status, stdout }));
    child.stdin.end(input);
  });
}
const out = (/** @type {string} */ s) => JSON.parse(s);
/** Claude's part of a UserPromptSubmit output. */
const forClaude = (/** @type {string} */ s) => String(out(s).hookSpecificOutput?.additionalContext ?? "");
/** No teammate's name, or team, reaches Claude. */
function noNames(/** @type {string} */ text) {
  for (const word of ["Noor", "Sam", "Kai", "Design", "Eng"]) assert.doesNotMatch(text, new RegExp(`\\b${word}\\b`), `Claude sees ${word}`);
}

// ---------------------------------------------------------------------------
// /tap-in:collaborate <name>
// ---------------------------------------------------------------------------

test("/tap-in:collaborate Noor Khan: looks up with the device key only, then shares and sends it to her", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Noor Khan"));
  assert.equal(r.status, 0);
  assert.deepEqual(requests[0], { action: "teammates", device_key: fakeDeviceKey("k") }, "nothing typed is sent for the lookup");
  const start = requests[1] ?? {};
  assert.equal(start.action, "start");
  assert.equal(start.to, NOOR_K);
  assert.equal(start.team_id, DESIGN);
  assert.equal(start.device_key, fakeDeviceKey("k"));
  assert.equal(existsSync(shareFile()), true);
  const host = out(r.stdout).systemMessage;
  assert.match(host, /Tap In is sharing this session as Ali \(fake\)/);
  assert.match(host, /Tap In sent it to Noor Khan \(Design\)\. It's in their list at http:\/\/localhost:5173\./);
  assert.match(forClaude(r.stdout), /sent the link to the teammate the host named/);
  assert.match(forClaude(r.stdout), new RegExp(SHARE_URL.replace(/[/.]/g, "\\$&")));
  noNames(forClaude(r.stdout));
});

test("/tap-in:collaborate Noor: two Noors, so sharing doesn't start; the host sees both, Claude neither", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Noor"));
  assert.deepEqual(requests.map((b) => b.action), ["teammates"]);
  assert.equal(existsSync(shareFile()), false);
  const host = out(r.stdout).systemMessage;
  assert.match(host, /More than one teammate is called “Noor”: Noor Khan \(Design\), Noor Ali \(Eng\)\. Sharing did not start/);
  noNames(forClaude(r.stdout));
});

test("/tap-in:collaborate Zed: no one by that name; lists the teammates and doesn't start", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Zed"));
  assert.deepEqual(requests.map((b) => b.action), ["teammates"]);
  assert.equal(existsSync(shareFile()), false);
  assert.match(out(r.stdout).systemMessage, /No one on your Tap In teams is called “Zed”, so sharing did not start\. Your teammates: Noor Khan \(Design\)/);
  noNames(forClaude(r.stdout));
});

test("/tap-in:collaborate Kai with no teammates at all: says to make or join a team", async () => {
  freshHome();
  teammates = [];
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Kai"));
  assert.match(out(r.stdout).systemMessage, /You aren't on a team with anyone yet/);
});

test("/tap-in:collaborate Kai, server down: sharing doesn't start, nothing shared", async () => {
  freshHome();
  mode = "down";
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Kai"));
  assert.equal(r.status, 0);
  assert.equal(existsSync(shareFile()), false);
  assert.match(out(r.stdout).systemMessage, /couldn't look up your teammates, so sharing did not start\. Nothing from this session was shared/);
});

test("/tap-in:collaborate Kai, an old server (no teammates action): the same, fail open", async () => {
  freshHome();
  mode = "old";
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Kai"));
  assert.deepEqual(requests.map((b) => b.action), ["teammates"]);
  assert.match(out(r.stdout).systemMessage, /couldn't look up your teammates/);
});

test("/tap-in:collaborate Kai, key not linked on the server: says to /tap-in:connect", async () => {
  freshHome();
  mode = "unlinked";
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Kai"));
  assert.equal(existsSync(shareFile()), false);
  assert.match(out(r.stdout).systemMessage, /run \/tap-in:connect\. Sharing did not start/);
});

test("/tap-in:collaborate Kai, the server couldn't send it: shares, and says so", async () => {
  freshHome();
  sendWorks = false;
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Kai"));
  assert.equal(existsSync(shareFile()), true);
  assert.match(out(r.stdout).systemMessage, /Tap In couldn't send it to Kai: they may have left Design/);
  assert.match(forClaude(r.stdout), /couldn't send the link to the teammate the host named/);
  noNames(forClaude(r.stdout));
});

test("/tap-in:collaborate Kai, already shared, start fails after the lookup: the host hears it wasn't sent, Claude never sees the name", async () => {
  freshHome();
  seedShare();
  mode = "start-down";
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Kai"));
  assert.deepEqual(requests.map((b) => b.action), ["teammates", "start"]);
  assert.match(out(r.stdout).systemMessage, /already sharing this session.*so it wasn't sent to Kai/);
  assert.match(forClaude(r.stdout), /already sharing this session/);
  noNames(forClaude(r.stdout));
});

test("/tap-in:collaborate on its own: no lookup, shares as before", async () => {
  freshHome();
  await runHook("UserPromptSubmit", prompt("/tap-in:collaborate"));
  assert.deepEqual(requests.map((b) => b.action), ["start"]);
  assert.equal(requests[0]?.to, undefined);
});

test("/tap-in:collaborate Kai is never sent as a prompt step, even while shared", async () => {
  freshHome();
  seedShare();
  await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Kai"));
  assert.deepEqual(requests.map((b) => b.action), ["teammates", "start"]);
});

// ---------------------------------------------------------------------------
// /tap-in:ask-teammate <name> <note>
// ---------------------------------------------------------------------------

test("/tap-in:ask-teammate Kai <note>: keeps the teammate and the rest as the note; tells the host", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate Kai one page or a wizard?"));
  assert.deepEqual(requests, [{ action: "teammates", device_key: fakeDeviceKey("k") }]);
  assert.deepEqual(JSON.parse(readFileSync(commandFile(), "utf8")), {
    prompt_id: PROMPT_ID,
    note: "one page or a wizard?",
    to: { user_id: KAI, team_id: DESIGN, name: "Kai", team: "Design" },
  });
  assert.equal(out(r.stdout).systemMessage, "Tap In will send this brief to Kai (Design) once you approve it.");
  assert.equal(out(r.stdout).hookSpecificOutput, undefined, "nothing for Claude");
});

test("/tap-in:ask-teammate, not linked: no lookup, all the words are the note (as before #84)", async () => {
  freshHome(false);
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate Kai one page?"));
  assert.equal(requests.length, 0);
  assert.equal(r.stdout, "");
  assert.deepEqual(JSON.parse(readFileSync(commandFile(), "utf8")), { prompt_id: PROMPT_ID, note: "Kai one page?" });
});

test("/tap-in:ask-teammate, no teammate matches: all the words are the note, nothing said", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate designer: one page?"));
  assert.equal(r.stdout, "");
  assert.deepEqual(JSON.parse(readFileSync(commandFile(), "utf8")), { prompt_id: PROMPT_ID, note: "designer: one page?" });
});

test("/tap-in:ask-teammate Noor: ambiguous, so no one is named; the host sees both", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate Noor one page?"));
  assert.deepEqual(JSON.parse(readFileSync(commandFile(), "utf8")), { prompt_id: PROMPT_ID, note: "Noor one page?" });
  assert.match(out(r.stdout).systemMessage, /More than one teammate is called “Noor”: Noor Khan \(Design\), Noor Ali \(Eng\)\. This brief won't go to anyone by name/);
});

test("/tap-in:ask-teammate, server down: no one is named, and the host is told", async () => {
  freshHome();
  mode = "down";
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate Kai one page?"));
  assert.equal(r.status, 0);
  assert.deepEqual(JSON.parse(readFileSync(commandFile(), "utf8")), { prompt_id: PROMPT_ID, note: "Kai one page?" });
  assert.match(out(r.stdout).systemMessage, /couldn't look up your teammates, so this brief won't go to anyone by name/);
});

const askEvent = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ extra = {}) =>
  event(name, {
    tool_name: ASK_TOOL,
    tool_use_id: ASK_ID,
    tool_input: { question: "One page or a wizard?" },
    tool_response: [{ type: "text", text: "Brief ready." }],
    ...extra,
  });

test("a named brief in a shared session: no extra prompt by default (Ali, Dec 11); the call file keeps the teammate", async () => {
  freshHome();
  seedShare();
  await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate Kai one page?"));
  const r = await runHook("PreToolUse", askEvent("PreToolUse"));
  assert.equal(r.stdout.includes("permissionDecision"), false);
  assert.deepEqual(JSON.parse(readFileSync(callFile(), "utf8")).to, { user_id: KAI, team_id: DESIGN, name: "Kai", team: "Design" });
});

test("a named brief with ask_prompt always: the prompt names the teammate and team", async () => {
  freshHome();
  seedShare();
  writeFileSync(join(home, "settings.json"), JSON.stringify({ ask_prompt: "always" }));
  await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate Kai one page?"));
  const r = await runHook("PreToolUse", askEvent("PreToolUse"));
  const hso = out(r.stdout).hookSpecificOutput;
  assert.equal(hso.permissionDecision, "ask");
  assert.equal(hso.permissionDecisionReason, "Tap In: send a brief to Kai (Design)? It shows in their Tap In list. Your note goes with it.");
});

test("a named brief that starts sharing: the prompt names the teammate and says it starts sharing", async () => {
  freshHome();
  await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate Kai"));
  const r = await runHook("PreToolUse", askEvent("PreToolUse"));
  const reason = out(r.stdout).hookSpecificOutput.permissionDecisionReason;
  assert.match(reason, /^Tap In: sending a brief to Kai \(Design\) will start sharing this session\./);
  assert.equal(JSON.parse(readFileSync(callFile(), "utf8")).may_start, true);
});

test("Claude's own ask_teammate (not the host's command turn) can't name a recipient", async () => {
  freshHome();
  seedShare();
  const r = await runHook(
    "PreToolUse",
    askEvent("PreToolUse", { tool_input: { question: "Q?", to: KAI, team_id: DESIGN, assignee: "Kai" } }),
  );
  assert.equal(r.stdout.includes("permissionDecision"), false, "no forced prompt in the default setting");
  assert.equal(JSON.parse(readFileSync(callFile(), "utf8")).to, undefined);
});

test("PostToolUse of a delivered named brief: says it was sent, with the link", async () => {
  freshHome();
  seedShare();
  mkdirSync(join(home, "calls"), { recursive: true });
  writeFileSync(callFile(), JSON.stringify({ session_id: SESSION, sent: { who: "a teammate", brief_url: BRIEF_URL, to_name: "Kai", delivered: true } }));
  const r = await runHook("PostToolUse", askEvent("PostToolUse"));
  assert.equal(out(r.stdout).systemMessage, `Tap In: sent the brief to Kai. It's in their Tap In list; you can also pass on this link: ${BRIEF_URL}`);
});

test("PostToolUse of a named brief the server couldn't send: says so, with the link to pass on", async () => {
  freshHome();
  seedShare();
  mkdirSync(join(home, "calls"), { recursive: true });
  writeFileSync(callFile(), JSON.stringify({ session_id: SESSION, sent: { who: "a teammate", brief_url: BRIEF_URL, to_name: "Kai", delivered: false } }));
  const r = await runHook("PostToolUse", askEvent("PostToolUse"));
  assert.match(out(r.stdout).systemMessage, /^Tap In: brief ready, but it couldn't be sent to Kai/);
  assert.match(out(r.stdout).systemMessage, new RegExp(`Send them this link: ${BRIEF_URL.replace(/[/.]/g, "\\$&")}$`));
});
