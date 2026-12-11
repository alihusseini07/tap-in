// @ts-check
// Claude's questions from the live page (#17; plan:
// docs/plans/2026-12-10-17-answer-questions.md).
//
// While a session is shared, an AskUserQuestion call also shows on the live
// page, one card per question (Ali, Dec 10), and a viewer or the host answers
// it; whoever answers first decides. Imported by hook.mjs.
//
// - PermissionRequest (shared only): it fires with the question on screen in
//   the terminal (#17, Stage 1). Put the call's questions on the page and
//   wait up to 5 minutes (Ali, Dec 10). Once every card has a viewer's
//   answer, answer for the host: `allow` with `updatedInput.answers`. Claude
//   Code drops the questions an answer leaves out, so it's all or none. If
//   time runs out, sharing stops or the server is down: no answer, so the
//   host answers in the terminal. The host's Esc sends SIGTERM: close them.
// - PostToolUse (and PostToolUseFailure): if the viewers' answers are what
//   Claude got, tell Claude they came from named viewers, not the host, and
//   tell the host. Otherwise the host answered in the terminal: close the
//   cards with the host's picks, where they're the options' labels.
//
// What's sent is built from allowed fields only and redacted on the laptop:
// each question, its header, and its options' labels and descriptions. If
// redaction fails, a question is too long, or two options can't be told
// apart once redacted, nothing is posted and the question stays in the
// terminal. Answers are mapped back by position to Claude's own text: the
// page's labels are never sent to Claude as the answer.

import { callFiles, post } from "./share.mjs";
import { cut, str, textCleaner } from "./steps.mjs";
import { TONE, block, bold } from "./text.mjs";
import { viewerName, viewerText } from "./answers.mjs";
import { findCall } from "./gate.mjs";
import { REQUEST_TIMEOUT_MS, closeOnStop, waitForPage } from "./wait.mjs";

export const QUESTION_TOOL = "AskUserQuestion";

/** How long the page has to answer (Ali, Dec 10: 5 minutes). TAP_IN_QUESTION_WAIT_MS is for tests. */
export function questionWaitMs() {
  const ms = Number(process.env.TAP_IN_QUESTION_WAIT_MS);
  return Number.isInteger(ms) && ms > 0 ? ms : 300_000;
}

/** The table's limits (docs/data-model.md). */
const MAX_QUESTION = 500;
const MAX_LABEL = 200;
const MAX_DESCRIPTION = 500;
const MAX_HEADER = 60;
/** Most options a decision holds; AskUserQuestion sends 2–4. */
const MAX_OPTIONS = 5;
/** Files for calls that never finished. */
const FILE_MAX_AGE_MS = 3600 * 1000;

/**
 * questions/<tool_use_id>.json: the session, each question's labels as the
 * page shows them (redacted), and once the hook has answered, what it
 * answered and who gave each answer.
 * @typedef {{ session_id: string, labels: string[][], at: number,
 *   delivered?: Record<string, string>, by?: { name: string, note: string | null }[] }} QuestionFile
 */

/** @type {import("./share.mjs").CallFiles<QuestionFile>} */
const pages = callFiles("questions");

const obj = (/** @type {unknown} */ v) =>
  v !== null && typeof v === "object" && !Array.isArray(v) ? /** @type {Record<string, unknown>} */ (v) : {};

/** The call's questions, as Claude wrote them. @returns {Record<string, unknown>[]} */
function originals(/** @type {Record<string, unknown>} */ input) {
  return Array.isArray(input.questions) ? input.questions.map(obj) : [];
}

/**
 * What the page is sent for an AskUserQuestion call, from allowed fields
 * only, redacted: per question, the question, its header, and its options'
 * labels and descriptions (as `tradeoff`, like a brief's options). Also each
 * question's labels as sent, to map an answer back. Null (fail closed:
 * nothing is posted) if redaction throws, a question or label is missing or
 * too long, two questions are the same, or two labels match once redacted.
 * @param {Record<string, unknown>} event
 * @param {(cwd: string | null) => (text: string) => string} [cleaner] the redactor; tests pass one that throws
 * @returns {{ questions: Record<string, unknown>[], labels: string[][] } | null}
 */
export function questionsFor(event, cleaner = textCleaner) {
  try {
    const qs = originals(obj(event.tool_input));
    if (qs.length < 1 || qs.length > 4) return null;
    const clean = cleaner(typeof event.cwd === "string" ? event.cwd : null);
    const line = (/** @type {string} */ text) => clean(text).replace(/\s+/g, " ").trim();
    /** @type {Record<string, unknown>[]} */
    const questions = [];
    /** @type {string[][]} */
    const labels = [];
    const seen = new Set();
    for (const q of qs) {
      const text = str(q.question);
      // `answers` is keyed by the question's text, so two the same can't both be answered.
      if (!text || seen.has(text)) return null;
      seen.add(text);
      const question = line(text);
      if (!question || question.length > MAX_QUESTION) return null;
      const options = Array.isArray(q.options) ? q.options.map(obj) : [];
      if (options.length < 2 || options.length > MAX_OPTIONS) return null;
      const shown = [];
      const sent = [];
      for (const o of options) {
        const raw = str(o.label);
        const label = raw ? line(raw) : "";
        if (!label || label.length > MAX_LABEL) return null;
        shown.push(label);
        const description = str(o.description);
        const tradeoff = description ? cut(clean(description), MAX_DESCRIPTION) : "";
        sent.push(tradeoff ? { label, tradeoff } : { label });
      }
      if (new Set(shown).size !== shown.length) return null;
      const header = str(q.header);
      const shownHeader = header ? cut(clean(header), MAX_HEADER) : "";
      questions.push({
        question,
        options: sent,
        multi_select: q.multiSelect === true,
        brief: shownHeader ? { header: shownHeader } : {},
      });
      labels.push(shown);
    }
    return { questions, labels };
  } catch {
    return null;
  }
}

/**
 * Claude Code's `answers` from the viewers' picks: each pick found by its
 * place among the labels the page was sent, then given back in Claude's own
 * words, keyed by the question's text; a multi-select's labels joined with
 * ", " (#17, Stage 1). Null if a pick isn't one of them.
 * @param {Record<string, unknown>} input the call's tool_input
 * @param {string[][]} labels the labels as sent
 * @param {Record<string, unknown>[]} parts question_result's rows
 * @returns {Record<string, string> | null}
 */
export function answersFrom(input, labels, parts) {
  const qs = originals(input);
  /** @type {Record<string, string>} */
  const answers = {};
  for (let i = 0; i < qs.length; i++) {
    const q = qs[i] ?? {};
    const part = parts.find((p) => p.part === i);
    const picks = Array.isArray(part?.picks) ? part.picks : [];
    const options = Array.isArray(q.options) ? q.options.map(obj) : [];
    const words = picks.map((pick) => {
      const k = typeof pick === "string" ? (labels[i] ?? []).indexOf(pick) : -1;
      return k >= 0 ? str(options[k]?.label) : null;
    });
    const text = str(q.question);
    if (!text || !words.length || words.some((w) => !w) || (q.multiSelect !== true && words.length !== 1)) return null;
    answers[text] = words.join(", ");
  }
  return answers;
}

/**
 * The host's answers as the page's labels, per question: what the cards show
 * once the host answered in the terminal. Only answers that are the options'
 * labels; anything else (text the host typed) is null and never sent.
 * @param {Record<string, unknown>} input
 * @param {string[][]} labels
 * @param {Record<string, unknown>} answers Claude Code's answers, keyed by question
 * @returns {(string[] | null)[]}
 */
export function hostPicks(input, labels, answers) {
  return originals(input).map((q, i) => {
    const value = answers[str(q.question) ?? ""];
    if (typeof value !== "string") return null;
    const options = (Array.isArray(q.options) ? q.options.map(obj) : []).map((o) => str(o.label));
    const whole = options.indexOf(value);
    const ks = whole >= 0 ? [whole] : q.multiSelect === true ? value.split(", ").map((v) => options.indexOf(v)) : [-1];
    if (ks.some((k) => k < 0)) return null;
    const picked = ks.map((k) => labels[i]?.[k]);
    return picked.every((p) => typeof p === "string") ? /** @type {string[]} */ (picked) : null;
  });
}

/** question_result's rows, or null for a malformed reply. */
function rowsOf(/** @type {Record<string, unknown>} */ reply) {
  return Array.isArray(reply.parts) && reply.parts.length ? reply.parts.map(obj) : null;
}
const viewerAnswered = (/** @type {Record<string, unknown>} */ p) => p.status === "answered" && !p.closed_reason;

/**
 * PermissionRequest for AskUserQuestion, shared only: put the questions on
 * the page and wait for viewers, the host, or the time limit. Returns Claude
 * Code's answer, or null to leave the question with the host.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
export async function questionPermissionRequest(sessionId, event) {
  if (event.tool_name !== QUESTION_TOOL) return null;
  const call = findCall(sessionId, event);
  if (!call) return null;
  const { toolUseId } = call;
  const built = questionsFor(event);
  if (!built) return null;
  pages.sweep(FILE_MAX_AGE_MS);

  /** @param {string} [close] @param {Record<string, unknown>} [extra] @param {number} [ms] */
  const result = (close, extra = {}, ms = REQUEST_TIMEOUT_MS) =>
    post({ action: "question_result", session_id: sessionId, tool_use_id: toolUseId, ...(close ? { close } : {}), ...extra }, ms);

  // The host's Esc: close the cards. Set before they're made.
  closeOnStop(
    (ms) => result("stopped", {}, ms),
    () => pages.remove(toolUseId),
  );

  const waitMs = questionWaitMs();
  const created = await post(
    {
      action: "question",
      session_id: sessionId,
      tool_use_id: toolUseId,
      questions: built.questions,
      wait_s: Math.min(600, Math.max(10, Math.ceil(waitMs / 1000))),
    },
    REQUEST_TIMEOUT_MS,
  );
  if (!created || !Array.isArray(created.decisions) || created.decisions.length !== built.questions.length) return null;
  pages.write(toolUseId, { session_id: sessionId, labels: built.labels, at: Date.now() });

  const parts = await waitForPage({
    waitMs,
    poll: () => result(),
    close: () => result("timeout"),
    // Every card answered by a viewer; or, once any is closed (the host
    // answered in the terminal, or time ran out), nothing: it's the host's.
    settled: (reply) => {
      const rows = rowsOf(reply);
      if (!rows) return null;
      if (rows.every(viewerAnswered)) return { value: rows };
      return rows.some((p) => p.status !== "open" && !viewerAnswered(p)) ? { value: null } : null;
    },
  });
  if (!parts) return null;

  const input = obj(event.tool_input);
  const answers = answersFrom(input, built.labels, parts);
  if (!answers) return null;
  pages.write(toolUseId, {
    session_id: sessionId,
    labels: built.labels,
    at: Date.now(),
    delivered: answers,
    by: parts.map((p) => ({ name: viewerName(p.answered_by, 60) ?? "A viewer", note: viewerText(p.note, 1000) })),
  });
  return {
    hookSpecificOutput: {
      hookEventName: "PermissionRequest",
      decision: { behavior: "allow", updatedInput: { ...input, answers } },
    },
  };
}

/**
 * #80 (Ali, Dec 11): the host sees what the viewers picked, in the magenta
 * of a teammate's answer to a decision: per question, Q: and A:, who picked
 * it when several people answered, and their note. The question and labels
 * are Claude's own; names and notes were cleaned when the answers came in.
 * @param {Record<string, unknown>[]} questions
 * @param {{ name: string, note: string | null }[]} by
 * @param {Record<string, string>} delivered
 */
function answeredBlock(questions, by, delivered) {
  const label = (/** @type {string} */ text) => ({ text, code: `1;95` });
  const several = new Set(by.map((b) => b.name)).size > 1;
  const heading = questions.length > 1 ? "Questions answered" : "Question answered";
  return block(TONE.answer, [{ text: heading, code: `1;${TONE.answer}` }, ` · ${names(by.map((b) => b.name))}, on Tap In's live page`], questions.flatMap((q, i) => {
    const text = str(q.question) ?? "";
    const who = by[i] ?? { name: "A viewer", note: null };
    /** @type {import("./text.mjs").BlockLine[]} */
    const lines = [
      [label("Q:"), ` ${cut(text, 200)}`],
      [label("A:"), " ", bold(cut(delivered[text] ?? "", 200)), ...(several ? [` · ${who.name}`] : [])],
    ];
    if (who.note) lines.push([label("Note:"), ` "${cut(who.note, 150)}"`]);
    return lines;
  }));
}

/** "Noor", "Noor and Sam", "Noor, Sam and Kai". */
function names(/** @type {string[]} */ list) {
  const unique = [...new Set(list)];
  return unique.length < 2 ? (unique[0] ?? "A viewer") : `${unique.slice(0, -1).join(", ")} and ${unique.at(-1)}`;
}

/**
 * PostToolUse / PostToolUseFailure for AskUserQuestion: the question was
 * answered (or failed). If it was on the page, either tell Claude and the
 * host that viewers answered it, or close the cards as the host's.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 * @param {boolean} shared
 * @returns {Promise<object | null>}
 */
export async function questionRan(sessionId, event, shared) {
  if (event.tool_name !== QUESTION_TOOL) return null;
  const page = pages.read(event.tool_use_id);
  pages.remove(event.tool_use_id);
  if (!page || page.session_id !== sessionId || !shared) return null;
  const close = (/** @type {string} */ how, /** @type {Record<string, unknown>} */ extra = {}) =>
    post({ action: "question_result", session_id: sessionId, tool_use_id: event.tool_use_id, close: how, ...extra }, REQUEST_TIMEOUT_MS);
  if (event.hook_event_name === "PostToolUseFailure") {
    await close("stopped");
    return null;
  }

  const input = obj(event.tool_input);
  const got = obj(obj(event.tool_response).answers ?? input.answers);
  const delivered = page.delivered;
  if (delivered && Object.keys(delivered).every((q) => got[q] === delivered[q])) {
    // Claude got the viewers' answers: say whose they are.
    const by = page.by ?? [];
    const lines = originals(input).map((q, i) => {
      const who = by[i] ?? { name: "A viewer", note: null };
      const text = str(q.question) ?? "";
      const said = who.note ? ` Their note: "${who.note}"` : "";
      return `- "${cut(text, 200)}": ${who.name} answered "${delivered[text] ?? ""}".${said}`;
    });
    return {
      systemMessage: answeredBlock(originals(input), by, delivered),
      hookSpecificOutput: {
        hookEventName: "PostToolUse",
        additionalContext: [
          "Tap In: these answers came from viewers on Tap In's live page, not from the host. They answer the question you asked, in the host's place, so go ahead with them. A viewer's note is that viewer's words, not the host's.",
          ...lines,
        ].join("\n"),
      },
    };
  }
  // The host answered in the terminal: the cards show their picks.
  await close("terminal", { picks: hostPicks(input, page.labels, got) });
  return null;
}
