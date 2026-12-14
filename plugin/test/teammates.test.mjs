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
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { audienceFrom, audienceLine, switchesFrom, viewersCan } from "../scripts/share.mjs";
import { cleanTeammates, matchTeammate, teammateList } from "../scripts/teammates.mjs";
import { sendLog, sendersDone } from "./senders.mjs";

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
  { user_id: NOOR_K, name: "Noor Khan", role: "Designer", team_id: DESIGN, team: "Design" },
  { user_id: SAM, name: "Sam Lee", role: "Lead dev", team_id: DESIGN, team: "Design" },
  { user_id: KAI, name: "Kai", role: null, team_id: DESIGN, team: "Design" },
  { user_id: NOOR_A, name: "Noor Ali", role: "Designer", team_id: ENG, team: "Eng" },
  { user_id: SAM, name: "Sam Lee", role: "Developer", team_id: ENG, team: "Eng" },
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

test("#71: matchTeammate never matches a role (Ali, Dec 13: someone else may have it)", () => {
  assert.deepEqual(matchTeammate("lead dev: tabs or spaces?", TEAMMATES), { none: true });
  assert.deepEqual(matchTeammate("Designer one page or a wizard?", TEAMMATES), { none: true });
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
  assert.equal(teammateList(TEAMMATES), "Noor Khan, Designer (Design), Sam Lee, Lead dev (Design), Kai (Design), Noor Ali, Designer (Eng)");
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
/** #71: the session's switches in start's reply (`viewers`); undefined: not in the reply. */
/** @type {unknown} */
let viewersReply;
/** #71: who the server says the link is limited to (start's `limited_to`); undefined: not in the reply. */
/** @type {unknown} */
let limitedTo;
/** @type {unknown} */
let teammates = TEAMMATES;
/** Stage 9b: the account's teams. Solo has only the host, so it can't be sent to. */
const SOLO = "00000000-0000-4000-8000-0000000084e9";
/** @type {unknown} */
let teamList = [];
const TEAMS = [
  { team_id: DESIGN, name: "Design", members: 3 },
  { team_id: ENG, name: "Eng", members: 2 },
  { team_id: SOLO, name: "Solo", members: 1 },
];
teamList = TEAMS;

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
          : { linked: true, teammates, teams: teamList }
        : body.action === "start"
          ? {
              url: SHARE_URL,
              reused: false,
              linked: true,
              host_name: "Ali (fake)",
              ...(body.to || body.team_id ? { sent: sendWorks } : {}),
              ...(limitedTo !== undefined ? { limited_to: limitedTo } : {}),
              ...(viewersReply !== undefined ? { viewers: viewersReply } : {}),
            }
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
  limitedTo = undefined;
  viewersReply = undefined;
  teammates = TEAMMATES;
  teamList = TEAMS;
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
function runHook(/** @type {string} */ name, /** @type {string} */ input, /** @type {Record<string, string>} */ extraEnv = {}) {
  return new Promise((resolve) => {
    const tapInHome = home || freshHome();
    const child = spawn(process.execPath, [hookMjs, name], {
      // #80's blocks wrap at the terminal's width: wide, so a line stays whole here.
      // #107: TAP_IN_SEND_LOG, so the requests a hook leaves to its detached sender are in before the test looks.
      env: { ...process.env, TAP_IN_HOME: tapInHome, TAP_IN_SEND_LOG: sendLog(tapInHome), NO_COLOR: "1", TAP_IN_COLUMNS: "400", CLAUDE_PLUGIN_OPTION_SERVER_URL: serverUrl, CLAUDE_PID: "8484", ...extraEnv },
    });
    let stdout = "";
    child.stdout.on("data", (c) => (stdout += c));
    child.on("close", (status) => sendersDone(sendLog(tapInHome)).then(() => resolve({ status, stdout })));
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
  assert.match(host, /Sent to Noor Khan, Designer \(Design\)/);
  assert.match(host, /It's on their Tap In home page at http:\/\/localhost:5173, and their browser can notify them\./);
  assert.match(forClaude(r.stdout), /sent the link to the teammate the host named/);
  assert.match(forClaude(r.stdout), new RegExp(SHARE_URL.replace(/[/.]/g, "\\$&")));
  noNames(forClaude(r.stdout));
});

test("#127 /tap-in:collaborate <who>: copies the link only when it couldn't be sent to them", async () => {
  for (const works of [true, false]) {
    freshHome();
    sendWorks = works;
    const script = join(home, "clipboard.sh");
    writeFileSync(script, `#!/bin/sh\ncat > "${join(home, "clipboard.txt")}"\n`);
    chmodSync(script, 0o755);
    const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Kai"), { TAP_IN_CLIPBOARD: script });
    assert.equal(/Copied to your clipboard\./.test(out(r.stdout).systemMessage), !works, `sent: ${works}`);
    assert.equal(existsSync(join(home, "clipboard.txt")), !works, `sent: ${works}`);
    rmSync(home, { recursive: true, force: true });
    home = "";
  }
});

test("/tap-in:collaborate Zed: no one by that name; lists the teammates and doesn't start", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Zed"));
  assert.deepEqual(requests.map((b) => b.action), ["teammates"]);
  assert.equal(existsSync(shareFile()), false);
  assert.match(out(r.stdout).systemMessage, /No one on your Tap In teams is called “Zed”, so sharing did not start\. Your teammates: Noor Khan, Designer \(Design\)/);
  noNames(forClaude(r.stdout));
});

test("/tap-in:collaborate Kai with no teammates at all: says to make or join a team", async () => {
  freshHome();
  teammates = [];
  teamList = [TEAMS[2]];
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
  assert.match(out(r.stdout).systemMessage, /Couldn't send it to Kai \(Design\)/);
  assert.match(out(r.stdout).systemMessage, /They may have left Design/);
  assert.match(forClaude(r.stdout), /couldn't send the link to the teammate the host named/);
  noNames(forClaude(r.stdout));
});

test("/tap-in:collaborate Kai, already shared, start fails after the lookup: the host hears it wasn't sent, Claude never sees the name", async () => {
  freshHome();
  seedShare();
  mode = "start-down";
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Kai"));
  assert.deepEqual(requests.map((b) => b.action), ["teammates", "start"]);
  assert.match(out(r.stdout).systemMessage, /so it wasn't sent to Kai \(Design\)/);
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
  assert.match(out(r.stdout).systemMessage, /Tap In will send this brief to Kai \(Design\)\./);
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
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate quick one: one page?"));
  assert.equal(r.stdout, "");
  assert.deepEqual(JSON.parse(readFileSync(commandFile(), "utf8")), { prompt_id: PROMPT_ID, note: "quick one: one page?" });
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
  assert.equal(hso.permissionDecisionReason, "Tap In: send a brief to Kai (Design)?\n• It shows on their Tap In pages, and their browser can notify them.\n• Your note goes with it.");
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
  assert.match(out(r.stdout).systemMessage, /Brief sent to Kai/);
  assert.ok(out(r.stdout).systemMessage.includes(`You can also pass on this link: ${BRIEF_URL}`));
});

test("PostToolUse of a named brief the server couldn't send: says so, with the link to pass on", async () => {
  freshHome();
  seedShare();
  mkdirSync(join(home, "calls"), { recursive: true });
  writeFileSync(callFile(), JSON.stringify({ session_id: SESSION, sent: { who: "a teammate", brief_url: BRIEF_URL, to_name: "Kai", delivered: false } }));
  const r = await runHook("PostToolUse", askEvent("PostToolUse"));
  assert.match(out(r.stdout).systemMessage, /Brief ready, but it couldn't be sent to Kai/);
  assert.ok(out(r.stdout).systemMessage.includes(`Send them this link: ${BRIEF_URL}`));
});

// ---------------------------------------------------------------------------
// Several matches: Claude asks the host which one, in the terminal only
// ---------------------------------------------------------------------------

const PICK_LABELS = ["Noor Khan, Designer (Design)", "Noor Ali, Designer (Eng)"];
const PICK_ID = "toolu_fake_pick_84a1";
/** Claude's pick question, as the hook told it to ask. */
const pickInput = (/** @type {Record<string, unknown>} */ extra = {}) => ({
  questions: [
    {
      question: "Which teammate did you mean?",
      header: "Teammate",
      multiSelect: false,
      options: PICK_LABELS.map((label) => ({ label })),
    },
  ],
  ...extra,
});
const questionEvent = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ extra = {}) =>
  event(name, { tool_name: "AskUserQuestion", tool_use_id: PICK_ID, tool_input: pickInput(), ...extra });
const picked = (/** @type {string} */ label) =>
  questionEvent("PostToolUse", { tool_response: { questions: pickInput().questions, answers: { "Which teammate did you mean?": label } } });

test("/tap-in:collaborate noor: two Noors, so Claude is told to ask the host, with exactly their labels; no share yet", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate noor"));
  assert.deepEqual(requests.map((b) => b.action), ["teammates"]);
  assert.equal(existsSync(shareFile()), false);
  assert.match(out(r.stdout).systemMessage, /More than one teammate matches “noor”: Noor Khan, Designer \(Design\), Noor Ali, Designer \(Eng\)\. Claude will ask you which one/);
  const claude = forClaude(r.stdout);
  assert.match(claude, /AskUserQuestion/);
  for (const label of PICK_LABELS) assert.ok(claude.includes(`"${label}"`), label);
  const command = JSON.parse(readFileSync(commandFile(), "utf8"));
  assert.equal(command.kind, "collaborate");
  assert.deepEqual(command.candidates.map((/** @type {any} */ c) => c.user_id), [NOOR_K, NOOR_A]);
});

test("the pick question is kept off the live page, and the host's terminal answer starts sharing and sends to that teammate", async () => {
  freshHome();
  await runHook("UserPromptSubmit", prompt("/tap-in:collaborate noor"));
  requests = [];
  const pr = await runHook("PermissionRequest", questionEvent("PermissionRequest"));
  assert.equal(pr.stdout, "", "nothing answers it: it's the host's");
  assert.equal(requests.length, 0, "not put on the page");
  assert.equal(JSON.parse(readFileSync(commandFile(), "utf8")).asked, true);
  const r = await runHook("PostToolUse", picked("Noor Ali, Designer (Eng)"));
  const start = requests.find((b) => b.action === "start") ?? {};
  assert.equal(start.to, NOOR_A);
  assert.equal(start.team_id, ENG);
  assert.equal(existsSync(shareFile()), true);
  assert.match(out(r.stdout).systemMessage, /Sent to Noor Ali, Designer \(Eng\)/);
  noNames(forClaude(r.stdout));
  assert.equal(JSON.parse(readFileSync(commandFile(), "utf8")).candidates, undefined, "the turn no longer waits");
});

test("the pick question while shared: still kept off the page", async () => {
  freshHome();
  seedShare();
  await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate noor one page?"));
  requests = [];
  await runHook("PermissionRequest", questionEvent("PermissionRequest"));
  assert.equal(requests.some((b) => b.action === "question"), false);
});

test("a pick question Claude answered itself (answers in its input) picks no one", async () => {
  freshHome();
  await runHook("UserPromptSubmit", prompt("/tap-in:collaborate noor"));
  await runHook("PermissionRequest", questionEvent("PermissionRequest", { tool_input: pickInput({ answers: { "Which teammate did you mean?": PICK_LABELS[0] } }) }));
  requests = [];
  const r = await runHook("PostToolUse", picked(PICK_LABELS[0] ?? ""));
  assert.equal(requests.some((b) => b.action === "start"), false);
  assert.match(out(r.stdout).systemMessage, /couldn't confirm you answered that question yourself/);
});

test("a pick never shown to the host (no PermissionRequest) picks no one", async () => {
  freshHome();
  await runHook("UserPromptSubmit", prompt("/tap-in:collaborate noor"));
  const r = await runHook("PostToolUse", picked(PICK_LABELS[1] ?? ""));
  assert.equal(requests.some((b) => b.action === "start"), false);
  assert.match(out(r.stdout).systemMessage, /no teammate was picked/);
});

test("an answer that isn't one of the matches (typed in the terminal) picks no one", async () => {
  freshHome();
  await runHook("UserPromptSubmit", prompt("/tap-in:collaborate noor"));
  await runHook("PermissionRequest", questionEvent("PermissionRequest"));
  const r = await runHook("PostToolUse", picked("Sam Lee, Lead dev (Design)"));
  assert.equal(requests.some((b) => b.action === "start"), false);
  assert.match(out(r.stdout).systemMessage, /wasn't one of the teammates Tap In listed/);
});

test("/tap-in:ask-teammate noor <note>: the pick becomes who the brief goes to", async () => {
  freshHome();
  seedShare();
  const r1 = await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate noor one page or a wizard?"));
  assert.match(forClaude(r1.stdout), /write the brief and call ask_teammate/);
  assert.equal(JSON.parse(readFileSync(commandFile(), "utf8")).note, "one page or a wizard?");
  await runHook("PermissionRequest", questionEvent("PermissionRequest"));
  const r2 = await runHook("PostToolUse", picked("Noor Khan, Designer (Design)"));
  assert.match(out(r2.stdout).systemMessage, /Tap In will send this brief to Noor Khan, Designer \(Design\)/);
  noNames(forClaude(r2.stdout));
  await runHook("PreToolUse", askEvent("PreToolUse"));
  assert.equal(JSON.parse(readFileSync(callFile(), "utf8")).to.user_id, NOOR_K);
});

test("a question with other options in that turn isn't the pick question: synced as usual, picks no one", async () => {
  freshHome();
  await runHook("UserPromptSubmit", prompt("/tap-in:collaborate noor"));
  const other = { questions: [{ question: "Tabs or spaces?", header: "Style", multiSelect: false, options: [{ label: "Tabs" }, { label: "Spaces" }] }] };
  await runHook("PermissionRequest", questionEvent("PermissionRequest", { tool_input: other }));
  assert.equal(JSON.parse(readFileSync(commandFile(), "utf8")).asked, undefined);
  const r = await runHook("PostToolUse", questionEvent("PostToolUse", { tool_input: other, tool_response: { answers: { "Tabs or spaces?": "Tabs" } } }));
  assert.equal(r.stdout.includes("teammate"), false);
});

// ---------------------------------------------------------------------------
// A whole team (Stage 9b)
// ---------------------------------------------------------------------------

test("/tap-in:collaborate design: sends the session to the whole team (team_id, no person)", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate design"));
  const start = requests.find((b) => b.action === "start") ?? {};
  assert.equal(start.team_id, DESIGN);
  assert.equal("to" in start, false);
  assert.match(out(r.stdout).systemMessage, /Sent to Everyone on Design/);
  noNames(forClaude(r.stdout));
});

test("a team of one (only the host) isn't matched", async () => {
  freshHome();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate solo"));
  assert.equal(requests.some((b) => b.action === "start"), false);
  assert.match(out(r.stdout).systemMessage, /No one on your Tap In teams is called “solo”/);
});

test("/tap-in:ask-teammate eng <note>: the brief goes to the whole team; the call file keeps it", async () => {
  freshHome();
  seedShare();
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:ask-teammate eng tabs or spaces?"));
  assert.match(out(r.stdout).systemMessage, /Tap In will send this brief to Everyone on Eng\./);
  assert.deepEqual(JSON.parse(readFileSync(commandFile(), "utf8")).to, { team_id: ENG, name: "Eng", team: "Eng", whole: true });
  await runHook("PreToolUse", askEvent("PreToolUse"));
  assert.deepEqual(JSON.parse(readFileSync(callFile(), "utf8")).to, { team_id: ENG, name: "Eng", team: "Eng", whole: true });
});

test("audit: shown, then Esc, then the same question again with answers filled in by Claude picks no one", async () => {
  freshHome();
  await runHook("UserPromptSubmit", prompt("/tap-in:collaborate noor"));
  // Shown to the host, who presses Esc: no PostToolUse.
  await runHook("PreToolUse", questionEvent("PreToolUse"));
  await runHook("PermissionRequest", questionEvent("PermissionRequest"));
  // Claude calls it again, pre-answered, and (say) it's never shown.
  const preAnswered = pickInput({ answers: { "Which teammate did you mean?": PICK_LABELS[0] } });
  await runHook("PreToolUse", questionEvent("PreToolUse", { tool_input: preAnswered }));
  requests = [];
  const r = await runHook("PostToolUse", picked(PICK_LABELS[0] ?? ""));
  assert.equal(requests.some((b) => b.action === "start"), false, "sharing didn't start");
  assert.match(out(r.stdout).systemMessage, /couldn't confirm you answered that question yourself/);
});

test("audit: a pre-answered call that does reach PermissionRequest clears the mark too", async () => {
  freshHome();
  await runHook("UserPromptSubmit", prompt("/tap-in:collaborate noor"));
  await runHook("PermissionRequest", questionEvent("PermissionRequest"));
  const preAnswered = pickInput({ answers: { "Which teammate did you mean?": PICK_LABELS[0] } });
  await runHook("PermissionRequest", questionEvent("PermissionRequest", { tool_input: preAnswered }));
  assert.equal(JSON.parse(readFileSync(commandFile(), "utf8")).asked, undefined);
});

// ---------------------------------------------------------------------------
// Who can open the link (#71)
// ---------------------------------------------------------------------------

test("#71: once sent to Design, the host's line says only they (and the host) can open it, and how to open it to anyone", async () => {
  freshHome();
  limitedTo = [{ kind: "team", name: "Design" }];
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate design"));
  const host = out(r.stdout).systemMessage;
  assert.match(host, /Only everyone on Design and you can open it\./);
  assert.match(host, /To let anyone with the link in: \/tap-in:collaborate anyone/);
  assert.doesNotMatch(host, /Anyone with it can/);
  // Claude hears who in general, never the names.
  assert.match(forClaude(r.stdout), /Only the teams and people the host sent it to, and the host, can open this link/);
  noNames(forClaude(r.stdout));
});

test("#71: plain /tap-in:collaborate on a limited session says who can open the link", async () => {
  freshHome();
  limitedTo = [
    { kind: "team", name: "Design" },
    { kind: "person", name: "Mia (fake)" },
  ];
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate"));
  assert.match(out(r.stdout).systemMessage, /Only everyone on Design, Mia \(fake\) and you can open it\./);
  assert.equal(requests.some((b) => b.action === "teammates"), false);
});

test("#71: /tap-in:collaborate anyone opens the link, with no teammate lookup", async () => {
  freshHome();
  limitedTo = [];
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate Anyone"));
  const start = requests.find((b) => b.action === "start") ?? {};
  assert.equal(start.open, true);
  assert.equal("team_id" in start, false);
  assert.equal(requests.some((b) => b.action === "teammates"), false);
  assert.match(out(r.stdout).systemMessage, /Anyone with it can/);
});

test("#71: a plain share never sends open", async () => {
  freshHome();
  await runHook("UserPromptSubmit", prompt("/tap-in:collaborate"));
  assert.equal("open" in (requests.find((b) => b.action === "start") ?? {}), false);
});

test("#71: the server's list is cleaned for the terminal, and a long one is cut", () => {
  assert.deepEqual(audienceFrom([{ kind: "team", name: "Design\u001b[31m" }, { kind: "boss", name: "X" }, "junk", { kind: "person" }]), [
    { kind: "team", name: "Design[31m" },
  ]);
  assert.deepEqual(audienceFrom("nope"), []);
  const many = ["A", "B", "C", "D", "E"].map((name) => ({ kind: /** @type {const} */ ("person"), name }));
  assert.equal(audienceLine(many), "A, B, C, 2 more and you");
  assert.equal(audienceLine([{ kind: "team", name: "Ops" }]), "everyone on Ops and you");
});

// ---------------------------------------------------------------------------
// share_with (#71): Claude widening a live session, the host asked each time
// ---------------------------------------------------------------------------

const SHARE_TOOL = "mcp__plugin_tap-in_tapin__share_with";
const SHARE_ID = "toolu_fake_share_71a1";
const shareCall = () => join(home, "calls", `${SHARE_ID}.json`);
const shareWith = (/** @type {string} */ name, /** @type {Record<string, unknown>} */ extra = {}) =>
  event(name, { tool_name: SHARE_TOOL, tool_use_id: SHARE_ID, tool_input: { who: "Noor Khan" }, ...extra });
const decision = (/** @type {string} */ stdout) => out(stdout).hookSpecificOutput;

test("#71: share_with on a session that isn't shared is refused, and asks nothing", async () => {
  freshHome();
  const r = await runHook("PreToolUse", shareWith("PreToolUse"));
  assert.equal(decision(r.stdout).permissionDecision, "deny");
  assert.match(decision(r.stdout).permissionDecisionReason, /isn't sharing this session/);
  assert.equal(existsSync(shareCall()), false);
});

test("#71: share_with a teammate by full name asks the host, naming them, and keeps who for the MCP server", async () => {
  freshHome();
  seedShare();
  const r = await runHook("PreToolUse", shareWith("PreToolUse"));
  assert.equal(decision(r.stdout).permissionDecision, "ask");
  assert.match(decision(r.stdout).permissionDecisionReason, /^Tap In: let Noor Khan, Designer \(Design\) open this live session\?/);
  assert.equal(JSON.parse(readFileSync(shareCall(), "utf8")).share_with.to.user_id, NOOR_K);
});

test("#71: share_with anyone asks the host, with no teammate lookup", async () => {
  freshHome();
  seedShare();
  const r = await runHook("PreToolUse", shareWith("PreToolUse", { tool_input: { who: "Anyone" } }));
  assert.equal(decision(r.stdout).permissionDecision, "ask");
  assert.match(decision(r.stdout).permissionDecisionReason, /open this live session to anyone with its link/);
  assert.equal(requests.some((b) => b.action === "teammates"), false);
  assert.deepEqual(JSON.parse(readFileSync(shareCall(), "utf8")).share_with, { open: true });
});

test("#71: share_with a role is refused (never by role)", async () => {
  freshHome();
  seedShare();
  const r = await runHook("PreToolUse", shareWith("PreToolUse", { tool_input: { who: "designer" } }));
  assert.equal(decision(r.stdout).permissionDecision, "deny");
  assert.match(decision(r.stdout).permissionDecisionReason, /a role doesn't count/);
  assert.equal(existsSync(shareCall()), false);
});

test("#71: share_with a shared first name is refused without naming who matches (Ali, Dec 13)", async () => {
  freshHome();
  seedShare();
  const r = await runHook("PreToolUse", shareWith("PreToolUse", { tool_input: { who: "noor" } }));
  assert.equal(decision(r.stdout).permissionDecision, "deny");
  assert.match(decision(r.stdout).permissionDecisionReason, /Ask the host for the person's full name/);
  assert.doesNotMatch(decision(r.stdout).permissionDecisionReason, /Khan|Ali|Designer|Design|Eng/);
});

test("#71: share_with from an unlinked Claude Code is refused, pointing at /tap-in:connect", async () => {
  freshHome(false);
  seedShare();
  const r = await runHook("PreToolUse", shareWith("PreToolUse"));
  assert.equal(decision(r.stdout).permissionDecision, "deny");
  assert.match(decision(r.stdout).permissionDecisionReason, /\/tap-in:connect/);
});

test("#71: share_with's PostToolUse shows the host who it went to and who can open the link, then forgets the call", async () => {
  freshHome();
  seedShare();
  mkdirSync(join(home, "calls"), { recursive: true });
  writeFileSync(
    shareCall(),
    JSON.stringify({ session_id: SESSION, shared: { to_name: "Noor Khan, Designer (Design)", sent: true, limited_to: [{ kind: "person", name: "Noor Khan" }] } }),
  );
  const r = await runHook("PostToolUse", shareWith("PostToolUse", { tool_response: [] }));
  assert.match(out(r.stdout).systemMessage, /Sent to Noor Khan, Designer \(Design\)/);
  assert.match(out(r.stdout).systemMessage, /Only Noor Khan and you can open the link\./);
  assert.equal(existsSync(shareCall()), false);
});

test("#71: what viewers can do follows the session's switches; unknown, it says everything", () => {
  const all = viewersCan();
  assert.match(all, /^watch, steer .*, answer Claude's questions, and approve or deny actions Claude asks you about$/);
  assert.equal(viewersCan({ prompts: false, questions: false, notes: false }), "watch");
  assert.equal(viewersCan({ prompts: false, questions: true, notes: false }), "watch and answer Claude's questions");
  assert.doesNotMatch(viewersCan({ prompts: false, questions: true, notes: true }), /approve or deny/);
  assert.deepEqual(switchesFrom({ prompts: false, questions: true, notes: true }), { prompts: false, questions: true, notes: true });
  assert.equal(switchesFrom({ prompts: "no", questions: true, notes: true }), null);
  assert.equal(switchesFrom(null), null);
});

test("#71: the host's sharing line says only what the account's switches allow", async () => {
  freshHome();
  limitedTo = [];
  viewersReply = { prompts: false, questions: true, notes: false };
  const r = await runHook("UserPromptSubmit", prompt("/tap-in:collaborate"));
  assert.match(out(r.stdout).systemMessage, /Anyone with it can watch and answer Claude's questions\./);
});
