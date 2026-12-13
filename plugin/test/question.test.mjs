// @ts-check
// Claude's questions from the page (#17): while shared, the PermissionRequest
// hook puts an AskUserQuestion call on the live page, one card per question,
// waits for viewers, the host or the time limit, and answers for the host
// with `updatedInput.answers` once every card is answered. PostToolUse tells
// Claude who answered, or closes the cards with the host's picks. Only
// allowed fields are sent, redacted; answers map back by position.
//
// A local HTTP listener stands in for the Edge Function. TAP_IN_HOME points
// at a temp folder. All data is fake.
import { after, afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { unwrap } from "./blocks.mjs";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { answersFrom, hostPicks, questionsFor } from "../scripts/question.mjs";
import { sendLog, sendersDone } from "./senders.mjs";

const hookMjs = process.env.TAP_IN_HOOK_UNDER_TEST || fileURLToPath(new URL("../scripts/hook.mjs", import.meta.url));

const SESSION = "00000000-0000-4000-8000-000000000017";
const CWD = "/tmp/tap-in-test/fake-user/demo-app";
const PROMPT_ID = "00000000-0000-4000-8000-0000000017f1";
const FAKE_URL = "http://localhost:5173/s/fake-share-token-0017";
const CALL = "toolu_question_1";

/** Fake keys, built at runtime (CLAUDE.md, Rules). */
const fakeKey = () => "sk-ant-api03-" + "q".repeat(93) + "AA";

/** One AskUserQuestion call: a single-choice question and a multi-select one. */
const QUESTIONS = [
  {
    question: "One-step or two-step sign-up?",
    header: "Sign-up",
    multiSelect: false,
    options: [
      { label: "One-step", description: "Email and password on one screen" },
      { label: "Two-step", description: "Email first, then details" },
    ],
  },
  {
    question: "Which fields do we ask for?",
    header: "Fields",
    multiSelect: true,
    options: [{ label: "Name" }, { label: "Phone" }, { label: "Company" }],
  },
];

// ---------------------------------------------------------------------------
// The fake Edge Function
// ---------------------------------------------------------------------------

/** @type {Record<string, any>[]} */
let requests = [];
/** Replies to question_result polls, in order; the last one repeats. */
/** @type {Record<string, unknown>[][]} */
let polls = [];
/** Replies to closes, by kind; default: every part cancelled. */
/** @type {Record<string, Record<string, unknown>[]>} */
let closeReplies = {};
/** The `event` action's reply (e.g. a steer to deliver). */
/** @type {Record<string, unknown>} */
let eventReply = {};
/** question_result answers {"live": false}. */
let notLive = false;
let pollCount = 0;

const part = (/** @type {number} */ n, /** @type {Record<string, unknown>} */ extra = {}) => ({
  decision_id: `11111111-1111-4111-8111-11111111111${n}`,
  part: n,
  status: "open",
  answer: null,
  picks: null,
  note: null,
  answered_by: null,
  closed_reason: null,
  ...extra,
});
const OPEN = [part(0), part(1)];
const byNoor = (/** @type {number} */ n, /** @type {string[]} */ picks, /** @type {string | null} */ note = null) =>
  part(n, { status: "answered", picks, answer: picks.join(", "), answered_by: "Noor", note });
const ANSWERED = [byNoor(0, ["Two-step"], "Fewer drop-offs."), byNoor(1, ["Name", "Company"])];

const server = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    requests.push(body);
    const send = (/** @type {number} */ status, /** @type {unknown} */ reply) =>
      res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(reply));
    if (body.action === "question") {
      return send(200, { decisions: body.questions.map((/** @type {unknown} */ _q, /** @type {number} */ n) => ({ decision_id: part(n).decision_id, part: n, reused: false })) });
    }
    if (body.action === "question_result") {
      if (notLive) return send(200, { live: false });
      if (body.close) return send(200, { parts: closeReplies[body.close] ?? OPEN.map((p) => ({ ...p, status: "cancelled", closed_reason: "timeout" })) });
      const reply = polls[Math.min(pollCount, polls.length - 1)] ?? OPEN;
      pollCount++;
      return send(200, { parts: reply });
    }
    if (body.action === "event") return send(200, eventReply);
    return send(200, {});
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
  polls = [];
  closeReplies = {};
  eventReply = {};
  notLive = false;
  pollCount = 0;
  if (home) rmSync(home, { recursive: true, force: true });
  home = "";
});

function freshHome() {
  home = mkdtempSync(join(tmpdir(), "tap-in-question-"));
  return home;
}
function seedShare() {
  mkdirSync(join(home || freshHome(), "sharing"), { recursive: true });
  writeFileSync(join(home, "sharing", `${SESSION}.json`), JSON.stringify({ url: FAKE_URL, started_at: "2026-12-10T00:00:00.000Z" }));
}
const files = () => (existsSync(join(home, "questions")) ? readdirSync(join(home, "questions")) : []);

/**
 * Run the hook script. `onSpawn` gets the child, e.g. to send it SIGTERM.
 * @param {string} name
 * @param {Record<string, unknown>} event
 * @param {{ env?: Record<string, string>, onSpawn?: (child: import("node:child_process").ChildProcess) => void }} [opts]
 * @returns {Promise<{ status: number | null, stdout: string, out: Record<string, any> | null }>}
 */
function runHook(name, event, { env = {}, onSpawn } = {}) {
  return new Promise((resolve) => {
    const tapInHome = home || freshHome();
    const child = spawn(process.execPath, [hookMjs, name], {
      env: {
        ...process.env,
        TAP_IN_HOME: tapInHome,
        // #107: so the requests a hook leaves to its detached sender are in before the test looks.
        TAP_IN_SEND_LOG: sendLog(tapInHome),
        CLAUDE_PLUGIN_OPTION_SERVER_URL: serverUrl,
        CLAUDE_PLUGIN_OPTION_GATED_COMMANDS: "",
        TAP_IN_QUESTION_WAIT_MS: "2000",
        TAP_IN_GATE_POLL_MS: "40",
        ...env,
      },
    });
    let stdout = "";
    child.stdout.on("data", (c) => (stdout += c));
    const killer = setTimeout(() => child.kill("SIGKILL"), 15000);
    child.on("close", (status) => {
      clearTimeout(killer);
      sendersDone(sendLog(tapInHome)).then(() => resolve({ status, stdout, out: stdout ? JSON.parse(stdout) : null }));
    });
    child.stdin.end(JSON.stringify(event));
    onSpawn?.(child);
  });
}

/** An AskUserQuestion call's events: its PreToolUse, its prompt, and its PostToolUse with `answers`. */
function ask(/** @type {Record<string, unknown>[]} */ questions = QUESTIONS) {
  const base = { session_id: SESSION, cwd: CWD, prompt_id: PROMPT_ID, permission_mode: "auto" };
  const tool_input = { questions };
  return {
    pre: { ...base, hook_event_name: "PreToolUse", tool_name: "AskUserQuestion", tool_input, tool_use_id: CALL },
    prompt: { ...base, hook_event_name: "PermissionRequest", tool_name: "AskUserQuestion", tool_input, permission_suggestions: [] },
    post: (/** @type {Record<string, string>} */ answers) => ({
      ...base,
      hook_event_name: "PostToolUse",
      tool_name: "AskUserQuestion",
      tool_input: { ...tool_input, answers },
      tool_response: { questions, answers, annotations: {} },
      tool_use_id: CALL,
      duration_ms: 1,
    }),
  };
}

const sent = () => requests.filter((r) => r.action === "question");
const closes = () => requests.filter((r) => r.action === "question_result" && r.close);

// ---------------------------------------------------------------------------
// What's sent, and mapping answers back
// ---------------------------------------------------------------------------

test("questionsFor: each question, header, labels and descriptions, nothing else", () => {
  const built = questionsFor({ cwd: CWD, tool_input: { questions: QUESTIONS, extra: "not sent" } });
  assert.deepEqual(built, {
    questions: [
      {
        question: "One-step or two-step sign-up?",
        options: [
          { label: "One-step", tradeoff: "Email and password on one screen" },
          { label: "Two-step", tradeoff: "Email first, then details" },
        ],
        multi_select: false,
        brief: { header: "Sign-up" },
      },
      {
        question: "Which fields do we ask for?",
        options: [{ label: "Name" }, { label: "Phone" }, { label: "Company" }],
        multi_select: true,
        brief: { header: "Fields" },
      },
    ],
    labels: [["One-step", "Two-step"], ["Name", "Phone", "Company"]],
  });
});

test("#100, Stage 7: each question carries the context Claude keeps (set_context)", () => {
  freshHome();
  mkdirSync(join(home, "context"), { recursive: true });
  const context = { goal: "Add sign-up", constraints: ["Ship by Friday"] };
  writeFileSync(join(home, "context", `${SESSION}.json`), JSON.stringify({ context, at: "2026-12-12T00:00:00.000Z" }));
  const saved = process.env.TAP_IN_HOME;
  process.env.TAP_IN_HOME = home;
  try {
    const built = questionsFor({ session_id: SESSION, cwd: CWD, tool_input: { questions: QUESTIONS } });
    assert.deepEqual(built?.questions.map((q) => q.brief), [{ header: "Sign-up", context }, { header: "Fields", context }]);
  } finally {
    if (saved === undefined) delete process.env.TAP_IN_HOME;
    else process.env.TAP_IN_HOME = saved;
  }
});

test("questionsFor: secrets are redacted in every field", () => {
  const key = fakeKey();
  const built = questionsFor({
    cwd: CWD,
    tool_input: {
      questions: [
        {
          question: `Rotate ${key} now?`,
          header: `Key ${key}`,
          options: [{ label: `Use ${key}`, description: `Keeps ${key}` }, { label: "Make a new one" }],
        },
      ],
    },
  });
  assert.ok(built);
  assert.doesNotMatch(JSON.stringify(built), /sk-ant-api03/);
  assert.match(JSON.stringify(built), /\[REDACTED\]/);
});

test("questionsFor fails closed: nothing to send", () => {
  const key = fakeKey();
  const one = (/** @type {Record<string, unknown>} */ q) => ({ cwd: CWD, tool_input: { questions: [q] } });
  const two = [{ label: "A" }, { label: "B" }];
  assert.equal(questionsFor(one({ question: "Which?", options: [{ label: "Only" }] })), null, "one option");
  assert.equal(questionsFor(one({ question: "", options: two })), null, "no question");
  assert.equal(questionsFor(one({ question: "Which?", options: [{ label: "A" }, { description: "no label" }] })), null, "a label missing");
  assert.equal(questionsFor(one({ question: "Which?", options: [{ label: "x".repeat(201) }, { label: "B" }] })), null, "a label over 200");
  assert.equal(questionsFor(one({ question: "x".repeat(501), options: two })), null, "a question over 500");
  assert.equal(
    questionsFor(one({ question: "Which key?", options: [{ label: `Use ${key}` }, { label: `Use ${key.replace("AA", "BB")}` }] })),
    null,
    "two labels the same once redacted",
  );
  assert.equal(questionsFor({ cwd: CWD, tool_input: { questions: [QUESTIONS[0], QUESTIONS[0]] } }), null, "the same question twice");
  assert.equal(questionsFor({ cwd: CWD, tool_input: { questions: Array(5).fill(QUESTIONS[0]) } }), null, "five questions");
  assert.equal(questionsFor({ cwd: CWD, tool_input: {} }), null, "no questions");
  const throws = () => () => {
    throw new Error("redactor broke");
  };
  assert.equal(questionsFor({ cwd: CWD, tool_input: { questions: QUESTIONS } }, throws), null, "redaction throws");
});

test("answersFrom: the viewers' picks, back in Claude's own words, by position", () => {
  const key = fakeKey();
  const questions = [{ question: "Which key?", options: [{ label: `Use ${key}` }, { label: "Make a new one" }] }, QUESTIONS[1]];
  const labels = [["Use [REDACTED]", "Make a new one"], ["Name", "Phone", "Company"]];
  assert.deepEqual(answersFrom({ questions }, labels, [{ part: 0, picks: ["Use [REDACTED]"] }, { part: 1, picks: ["Company", "Name"] }]), {
    "Which key?": `Use ${key}`,
    "Which fields do we ask for?": "Company, Name",
  });
  assert.equal(answersFrom({ questions }, labels, [{ part: 0, picks: ["Something else"] }, { part: 1, picks: ["Name"] }]), null, "not one of the labels");
  assert.equal(answersFrom({ questions }, labels, [{ part: 0, picks: ["Use [REDACTED]", "Make a new one"] }, { part: 1, picks: ["Name"] }]), null, "two picks for single choice");
  assert.equal(answersFrom({ questions }, labels, [{ part: 0, picks: ["Make a new one"] }]), null, "a question unanswered");
});

test("hostPicks: the host's answers as the page's labels; typed text is never sent", () => {
  const labels = [["One-step", "Two-step"], ["Name", "Phone", "Company"]];
  assert.deepEqual(hostPicks({ questions: QUESTIONS }, labels, { "One-step or two-step sign-up?": "One-step", "Which fields do we ask for?": "Name, Company" }), [
    ["One-step"],
    ["Name", "Company"],
  ]);
  assert.deepEqual(hostPicks({ questions: QUESTIONS }, labels, { "One-step or two-step sign-up?": "Something I typed" }), [null, null]);
});

// ---------------------------------------------------------------------------
// The hook
// ---------------------------------------------------------------------------

test("not shared: nothing is sent and the question stays in the terminal", async () => {
  const call = ask();
  await runHook("PreToolUse", call.pre);
  const r = await runHook("PermissionRequest", call.prompt);
  assert.equal(r.stdout, "");
  assert.equal(requests.length, 0);
});

test("every card answered on the page: Claude Code gets the answers in Claude's words", async () => {
  freshHome();
  seedShare();
  polls = [OPEN, [ANSWERED[0], part(1)], ANSWERED];
  const call = ask();
  await runHook("PreToolUse", call.pre);
  const r = await runHook("PermissionRequest", call.prompt);
  assert.equal(sent().length, 1);
  assert.equal(sent()[0].tool_use_id, CALL);
  assert.equal(sent()[0].wait_s, 10, "the wait, in seconds, at least 10");
  assert.deepEqual(r.out, {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: {
        behavior: "allow",
        updatedInput: {
          questions: QUESTIONS,
          answers: { "One-step or two-step sign-up?": "Two-step", "Which fields do we ask for?": "Name, Company" },
        },
      },
    },
  });
  assert.equal(closes().length, 0);
});

test("then PostToolUse tells Claude the answers came from a named viewer, not the host", async () => {
  freshHome();
  seedShare();
  polls = [ANSWERED];
  eventReply = { claim_id: "22222222-2222-4222-8222-222222222222", answers: [], steers: [{ steer_id: 9, body: "Keep it short.", author_name: "Sam", created_at: "2026-12-10T00:00:00Z", repeat: false }] };
  const call = ask();
  await runHook("PreToolUse", call.pre);
  const answered = await runHook("PermissionRequest", call.prompt);
  const r = await runHook("PostToolUse", call.post(answered.out?.hookSpecificOutput.decision.updatedInput.answers));
  const context = r.out?.hookSpecificOutput.additionalContext ?? "";
  assert.match(context, /came from viewers on Tap In's live page, not from the host/);
  assert.match(context, /"One-step or two-step sign-up\?": Noor answered "Two-step"\. Their note: "Fewer drop-offs\."/);
  assert.match(context, /"Which fields do we ask for\?": Noor answered "Name, Company"\./);
  assert.match(context, /Keep it short\./, "a steer delivered on the same event is kept too");
  // #80 (Ali, Dec 11): the host sees what was picked, in a decision answer's magenta block.
  const host = r.out?.systemMessage ?? "";
  assert.ok(host.startsWith("\n"), "a block of its own");
  assert.match(
    unwrap(host),
    /^Questions answered · Noor, on Tap In's live page Q: One-step or two-step sign-up\? A: Two-step Note: "Fewer drop-offs\." Q: Which fields do we ask for\? A: Name, Company\s/,
  );
  assert.doesNotMatch(unwrap(host), /· Noor Q:|Company · Noor/, "one viewer: not named on each answer");
  assert.equal(closes().length, 0, "the cards stay answered by Noor");
  assert.deepEqual(files(), [], "the local file is gone");
});

test("two viewers answered: the host's block names who picked each answer (#80)", async () => {
  freshHome();
  seedShare();
  polls = [[ANSWERED[0], { ...ANSWERED[1], answered_by: "Sam" }]];
  const call = ask();
  await runHook("PreToolUse", call.pre);
  const answered = await runHook("PermissionRequest", call.prompt);
  const r = await runHook("PostToolUse", call.post(answered.out?.hookSpecificOutput.decision.updatedInput.answers));
  assert.match(
    unwrap(r.out?.systemMessage ?? ""),
    /^Questions answered · Noor and Sam, on Tap In's live page Q: One-step or two-step sign-up\? A: Two-step · Noor Note: "Fewer drop-offs\." Q: Which fields do we ask for\? A: Name, Company · Sam$/,
  );
});

test("the host answers in the terminal first: the hook steps aside, and PostToolUse closes the cards with their picks", async () => {
  freshHome();
  seedShare();
  polls = [OPEN, [part(0, { status: "answered", closed_reason: "terminal" }), part(1, { status: "answered", closed_reason: "terminal" })]];
  const call = ask();
  await runHook("PreToolUse", call.pre);
  const waiting = runHook("PermissionRequest", call.prompt);
  // The host answers once the question is on screen, after the cards are made.
  await new Promise((resolve) => setTimeout(resolve, 300));
  const post = await runHook("PostToolUse", call.post({ "One-step or two-step sign-up?": "One-step", "Which fields do we ask for?": "Something I typed" }));
  assert.equal(post.out?.hookSpecificOutput?.additionalContext, undefined, "Claude isn't told a viewer answered");
  const r = await waiting;
  assert.equal(r.stdout, "");
  const terminal = closes().filter((c) => c.close === "terminal");
  assert.equal(terminal.length, 1);
  assert.deepEqual(terminal[0].picks, [["One-step"], null], "typed text isn't sent");
});

test("a viewer answered, but the host's answer is what Claude got: the cards are the host's", async () => {
  freshHome();
  seedShare();
  polls = [ANSWERED];
  const call = ask();
  await runHook("PreToolUse", call.pre);
  await runHook("PermissionRequest", call.prompt);
  const r = await runHook("PostToolUse", call.post({ "One-step or two-step sign-up?": "One-step", "Which fields do we ask for?": "Phone" }));
  assert.equal(r.out?.hookSpecificOutput?.additionalContext, undefined);
  assert.deepEqual(closes().map((c) => [c.close, c.picks]), [["terminal", [["One-step"], ["Phone"]]]]);
});

test("only some cards answered when time runs out: no answer, the cards close, the question is the host's", async () => {
  freshHome();
  seedShare();
  polls = [[ANSWERED[0], part(1)]];
  closeReplies = { timeout: [ANSWERED[0], part(1, { status: "cancelled", closed_reason: "timeout" })] };
  const call = ask();
  await runHook("PreToolUse", call.pre);
  const r = await runHook("PermissionRequest", call.prompt, { env: { TAP_IN_QUESTION_WAIT_MS: "300" } });
  assert.equal(r.stdout, "");
  assert.deepEqual(closes().map((c) => c.close), ["timeout"]);
});

test("the last card answered just before the time-out close still counts", async () => {
  freshHome();
  seedShare();
  polls = [OPEN];
  closeReplies = { timeout: ANSWERED };
  const call = ask();
  await runHook("PreToolUse", call.pre);
  const r = await runHook("PermissionRequest", call.prompt, { env: { TAP_IN_QUESTION_WAIT_MS: "200" } });
  assert.equal(r.out?.hookSpecificOutput.decision.behavior, "allow");
});

test("sharing stops mid-wait: the hook steps aside", async () => {
  freshHome();
  seedShare();
  notLive = true;
  const call = ask();
  await runHook("PreToolUse", call.pre);
  const r = await runHook("PermissionRequest", call.prompt);
  assert.equal(r.stdout, "");
  assert.equal(closes().length, 0);
});

test("the host's Esc (SIGTERM): the cards close as stopped", async () => {
  freshHome();
  seedShare();
  const call = ask();
  await runHook("PreToolUse", call.pre);
  const r = await runHook("PermissionRequest", call.prompt, {
    env: { TAP_IN_QUESTION_WAIT_MS: "10000" },
    onSpawn: (child) => setTimeout(() => child.kill("SIGTERM"), 400),
  });
  assert.equal(r.stdout, "");
  assert.deepEqual(closes().map((c) => c.close), ["stopped"]);
  assert.deepEqual(files(), []);
});

test("a question that can't be sent safely stays terminal-only", async () => {
  freshHome();
  seedShare();
  const key = fakeKey();
  const call = ask([{ question: "Which key?", options: [{ label: `Use ${key}` }, { label: `Use ${key.replace("AA", "BB")}` }] }]);
  await runHook("PreToolUse", call.pre);
  const r = await runHook("PermissionRequest", call.prompt);
  assert.equal(r.stdout, "");
  assert.equal(sent().length, 0);
  assert.doesNotMatch(JSON.stringify(requests), /sk-ant-api03/);
});

test("a question with no noted call (no PreToolUse while shared) isn't synced", async () => {
  freshHome();
  seedShare();
  const r = await runHook("PermissionRequest", ask().prompt);
  assert.equal(r.stdout, "");
  assert.equal(sent().length, 0);
});

test("the server can't be reached to make the cards: the question stays terminal-only", async () => {
  freshHome();
  seedShare();
  const call = ask();
  await runHook("PreToolUse", call.pre);
  const r = await runHook("PermissionRequest", call.prompt, { env: { CLAUDE_PLUGIN_OPTION_SERVER_URL: "http://127.0.0.1:9/functions/v1/hook" } });
  assert.equal(r.stdout, "");
});

test("Claude's text stays under Claude Code's 10,000 characters with long notes and a full delivery on the same event", async () => {
  freshHome();
  seedShare();
  const long = (/** @type {string} */ c) => c.repeat(190);
  const questions = [0, 1, 2, 3].map((n) => ({
    question: `Question ${n}: ${"x".repeat(300)}?`,
    options: [{ label: `A${n} ${long("a")}` }, { label: `B${n}` }],
  }));
  polls = [questions.map((_q, n) => part(n, { status: "answered", picks: [`A${n} ${long("a")}`], answer: `A${n} ${long("a")}`, answered_by: "Noor", note: "n".repeat(1000) }))];
  eventReply = {
    claim_id: "22222222-2222-4222-8222-222222222222",
    answers: [],
    steers: [1, 2, 3].map((id) => ({ steer_id: id, body: "s".repeat(2000), author_name: "Sam", created_at: "2026-12-10T00:00:00Z", repeat: false })),
  };
  const call = ask(questions);
  await runHook("PreToolUse", call.pre);
  const answered = await runHook("PermissionRequest", call.prompt);
  const r = await runHook("PostToolUse", call.post(answered.out?.hookSpecificOutput.decision.updatedInput.answers));
  const context = r.out?.hookSpecificOutput.additionalContext ?? "";
  assert.ok(context.length < 10_000, `context is ${context.length} characters`);
  assert.match(context, /^Tap In: these answers came from viewers on Tap In's live page, not from the host\./);
  assert.match(context, /sent you notes/, "the steers are kept whole");
});

