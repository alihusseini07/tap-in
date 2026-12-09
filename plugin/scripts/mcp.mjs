// @ts-check
// Tap In's MCP server (#8): ask_teammate and set_ask_prompt, over stdio.
// Plan: docs/plans/2026-12-09-8-ask-teammate.md.
//
// MCP over stdio is newline-delimited JSON-RPC 2.0. We answer the few
// methods Claude Code uses (initialize, tools/list, tools/call, ping) by
// hand: installed plugins get no `npm install`, so no SDK (#2). Only
// JSON-RPC goes to stdout.
//
// ask_teammate:
// - finds its session from the call file the PreToolUse hook wrote (the
//   server's own CLAUDE_CODE_SESSION_ID goes stale after /clear, #8 Stage 1),
//   falling back to that env id;
// - checks the brief and redacts every field on the laptop (fail closed);
// - starts sharing if the session isn't shared (Ali, Dec 9), but only when
//   the call file says the hook made Claude Code ask the host for this call
//   (`may_start`). The hook can fail open, so the server checks;
// - sends the brief to the Edge Function, and says "Sent" only when the
//   server confirms the decision. Fields outside the schema are never sent.
// set_ask_prompt: changes when the hook asks the host (settings.json).

import { realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  COMMAND_TIMEOUT_MS,
  UUID,
  httpUrl,
  liveShare,
  post,
  readCall,
  setAskPrompt,
  startShare,
  writeCall,
} from "./share.mjs";
import { textCleaner } from "./steps.mjs";

/** Protocol versions we speak, newest first. Claude Code 2.1.337 asks for 2025-11-25. */
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const ASK_DESCRIPTION = `Send a decision that belongs to someone else (a designer, architect, team lead…) to them as a short brief, through Tap In. Returns at once: don't make that decision yourself; carry on with work that doesn't depend on it. Their answer reaches you later as a message from Tap In.

If the session isn't shared yet, calling this starts sharing it (Tap In asks the host first): anyone with its link can watch the session and steer. Give the host the brief link from the result to pass on.

Write the brief for someone who hasn't seen this session and should decide in under a minute: one-line question, 2–3 options each with a one-line trade-off, your recommendation (one of the option labels) and why, what it affects and how hard it is to undo, and only the context the decision needs. Never include secrets.`;

const TOOLS = [
  {
    name: "ask_teammate",
    description: ASK_DESCRIPTION,
    inputSchema: {
      type: "object",
      properties: {
        question: { type: "string", description: "The decision, in one line (at most 500 characters)." },
        role: { type: "string", description: 'Who it belongs to, e.g. "designer", "architect", "team lead".' },
        assignee: { type: "string", description: "Their name, if known." },
        options: {
          type: "array",
          maxItems: 5,
          description: "2–3 options. Leave empty for a plain approve or reject.",
          items: {
            type: "object",
            properties: {
              label: { type: "string", description: "Short and unique; it's what they tap (at most 200 characters)." },
              tradeoff: { type: "string", description: "One line on what it costs and gains." },
            },
            required: ["label"],
          },
        },
        recommendation: { type: "string", description: "Your pick: exactly one of the option labels." },
        recommendation_reason: { type: "string", description: "Why, in a sentence or two." },
        why_you: { type: "string", description: 'Why this is theirs to decide, e.g. "You own the data model."' },
        affects: { type: "array", items: { type: "string" }, description: "Files or areas the decision touches." },
        undo: { type: "string", enum: ["easy", "hard"], description: "How hard it is to undo." },
        context: {
          type: "object",
          description: "Only what the decision needs.",
          properties: {
            goal: { type: "string", description: "The task's goal." },
            decisions_so_far: {
              type: "array",
              items: { type: "object", properties: { what: { type: "string" }, by: { type: "string" } }, required: ["what"] },
            },
            constraints: { type: "array", items: { type: "string" } },
          },
        },
        evidence: {
          type: "array",
          maxItems: 5,
          description: "Short supporting snippets (a schema, a diff), shown folded.",
          items: {
            type: "object",
            properties: { title: { type: "string" }, body: { type: "string", description: "At most 2,000 characters." } },
          },
        },
        blocking: { type: "boolean", description: "True only if nothing else can proceed until they answer." },
      },
      required: ["question", "role"],
    },
  },
  {
    name: "set_ask_prompt",
    description:
      'Change when Tap In asks the host before ask_teammate sends a brief. Use only when the host asks for it. "start" (the default): only when a brief would start sharing the session. "always": before every brief.',
    inputSchema: {
      type: "object",
      properties: { prompt: { type: "string", enum: ["always", "start"] } },
      required: ["prompt"],
    },
  },
];

// ---------------------------------------------------------------------------
// Checking and cleaning a brief
// ---------------------------------------------------------------------------

/**
 * @typedef {{ label: string, tradeoff?: string }} Option
 * @typedef {{
 *   question: string, role: string, assignee?: string, options: Option[],
 *   recommendation?: string, recommendation_reason?: string,
 *   brief: Record<string, unknown>, blocking: boolean
 * }} AskFields
 */

/**
 * Check ask_teammate's arguments and redact every value, keeping only the
 * schema's fields. Lengths are checked after redaction, on what would be
 * sent. If the redactor throws, nothing is returned to send (fail closed).
 * @param {unknown} args
 * @param {(text: string) => string} clean the redactor
 * @returns {{ fields: AskFields } | { problems: string[] }}
 */
export function prepareAsk(args, clean) {
  try {
    return check(args, clean);
  } catch {
    return { problems: ["Tap In couldn't check the brief for secrets"] };
  }
}

/**
 * @param {unknown} args
 * @param {(text: string) => string} clean
 * @returns {{ fields: AskFields } | { problems: string[] }}
 */
function check(args, clean) {
  /** @type {string[]} */
  const problems = [];
  const a = isObject(args) ? args : {};

  /**
   * @param {string} path
   * @param {unknown} value
   * @param {number} max
   * @param {boolean} [required]
   * @returns {string | undefined}
   */
  const text = (path, value, max, required = false) => {
    if (value === undefined || value === null) {
      if (required) problems.push(`${path} is required`);
      return undefined;
    }
    if (typeof value !== "string") {
      problems.push(`${path} must be text`);
      return undefined;
    }
    const cleaned = value.trim() ? clean(value.trim()) : "";
    if (!cleaned) {
      if (required) problems.push(`${path} can't be empty`);
      return undefined;
    }
    if (cleaned.length > max) problems.push(`${path} is longer than ${max} characters`);
    return cleaned;
  };

  /**
   * @template T
   * @param {string} path
   * @param {unknown} value
   * @param {number} maxItems
   * @param {(item: unknown, path: string) => T | undefined} each
   * @returns {T[] | undefined}
   */
  const list = (path, value, maxItems, each) => {
    if (value === undefined || value === null) return undefined;
    if (!Array.isArray(value)) {
      problems.push(`${path} must be a list`);
      return undefined;
    }
    if (value.length > maxItems) problems.push(`${path} can have at most ${maxItems} items`);
    return value.slice(0, maxItems).flatMap((item, i) => {
      const out = each(item, `${path}[${i}]`);
      return out === undefined ? [] : [out];
    });
  };

  /**
   * @param {string} path
   * @param {unknown} value
   * @returns {Record<string, unknown> | undefined}
   */
  const object = (path, value) => {
    if (value === undefined || value === null) return undefined;
    if (!isObject(value)) problems.push(`${path} must be an object`);
    return isObject(value) ? value : undefined;
  };

  const question = text("question", a.question, 500, true);
  const role = text("role", a.role, 100, true);
  const assignee = text("assignee", a.assignee, 100);

  const options =
    list("options", a.options, 5, (o, path) => {
      const option = object(path, o) ?? {};
      const label = text(`${path}.label`, option.label, 200, true);
      const tradeoff = text(`${path}.tradeoff`, option.tradeoff, 500);
      return label === undefined ? undefined : tradeoff === undefined ? { label } : { label, tradeoff };
    }) ?? [];
  const labels = options.map((o) => o.label);
  if (new Set(labels).size < labels.length) problems.push("each option needs a different label");

  const recommendation = text("recommendation", a.recommendation, 200);
  if (recommendation !== undefined && labels.length > 0 && !labels.includes(recommendation)) {
    problems.push("recommendation must be one of the options' labels");
  }
  const recommendationReason = text("recommendation_reason", a.recommendation_reason, 2000);

  /** @type {Record<string, unknown>} */
  const brief = {};
  const whyYou = text("why_you", a.why_you, 500);
  if (whyYou !== undefined) brief.why_you = whyYou;
  const affects = list("affects", a.affects, 20, (v, path) => text(path, v, 200));
  if (affects?.length) brief.affects = affects;
  if (a.undo !== undefined && a.undo !== null) {
    if (a.undo === "easy" || a.undo === "hard") brief.undo = a.undo;
    else problems.push('undo must be "easy" or "hard"');
  }
  const context = object("context", a.context);
  if (context) {
    /** @type {Record<string, unknown>} */
    const c = {};
    const goal = text("context.goal", context.goal, 500);
    if (goal !== undefined) c.goal = goal;
    const decisions = list("context.decisions_so_far", context.decisions_so_far, 10, (d, path) => {
      const decision = object(path, d) ?? {};
      const what = text(`${path}.what`, decision.what, 300, true);
      const by = text(`${path}.by`, decision.by, 100);
      return what === undefined ? undefined : by === undefined ? { what } : { what, by };
    });
    if (decisions?.length) c.decisions_so_far = decisions;
    const constraints = list("context.constraints", context.constraints, 10, (v, path) => text(path, v, 300));
    if (constraints?.length) c.constraints = constraints;
    if (Object.keys(c).length) brief.context = c;
  }
  const evidence = list("evidence", a.evidence, 5, (e, path) => {
    const item = object(path, e) ?? {};
    const title = text(`${path}.title`, item.title, 200);
    const body = text(`${path}.body`, item.body, 2000);
    if (title === undefined && body === undefined) return undefined;
    return { ...(title === undefined ? {} : { title }), ...(body === undefined ? {} : { body }) };
  });
  if (evidence?.length) brief.evidence = evidence;

  if (a.blocking !== undefined && a.blocking !== null && typeof a.blocking !== "boolean") {
    problems.push("blocking must be true or false");
  }

  if (problems.length || question === undefined || role === undefined) return { problems };
  /** @type {AskFields} */
  const fields = { question, role, options, brief, blocking: a.blocking === true };
  if (assignee !== undefined) fields.assignee = assignee;
  if (recommendation !== undefined) fields.recommendation = recommendation;
  if (recommendationReason !== undefined) fields.recommendation_reason = recommendationReason;
  return { fields };
}

/** @returns {value is Record<string, unknown>} */
function isObject(/** @type {unknown} */ value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// The tools
// ---------------------------------------------------------------------------

/** A tool result for Claude. Text only: structuredContent would replace it (#8, Stage 1). */
function result(/** @type {string} */ message, isError = false) {
  return isError ? { content: [{ type: "text", text: message }], isError: true } : { content: [{ type: "text", text: message }] };
}

const NOT_YOURS = "Tell the host, and don't make this decision yourself.";

/**
 * @param {unknown} args
 * @param {unknown} toolUseId the call's id, from _meta
 */
async function askTeammate(args, toolUseId) {
  const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const prepared = prepareAsk(args, textCleaner(projectDir));
  if (!("fields" in prepared)) {
    return result(`Not sent: ${prepared.problems.join("; ")}. Fix the brief and call ask_teammate again.`, true);
  }
  const { fields } = prepared;

  const call = readCall(toolUseId);
  const fromCall = call?.session_id;
  const fromEnv = process.env.CLAUDE_CODE_SESSION_ID;
  const sessionId = typeof fromCall === "string" && UUID.test(fromCall) ? fromCall : fromEnv && UUID.test(fromEnv) ? fromEnv : null;
  if (!sessionId) return result(`Not sent: Tap In couldn't tell which Claude Code session this is. ${NOT_YOURS}`, true);

  /** @type {string | null} */
  let started = null;
  if (!liveShare(sessionId)) {
    // Start sharing only if the hook asked the host for this call (it marks
    // may_start). Without that (the hook didn't run, or saw the session
    // shared), never start: the env id alone may be stale, and nobody asked.
    if (call?.may_start !== true) {
      return result(
        `Not sent: this session isn't shared, and Tap In couldn't confirm sharing it with the host. Ask the host to run /tap-in:collaborate, then call ask_teammate again. ${NOT_YOURS}`,
        true,
      );
    }
    // Claude Code's pid is our parent's (#8, Stage 1): /clear then stops it.
    started = await startShare(sessionId, projectDir, { pid: String(process.ppid) });
    if (!started) {
      return result(
        `Not sent: Tap In couldn't reach its server to start sharing this session, so the brief wasn't sent. Nothing from this session was shared. ${NOT_YOURS}`,
        true,
      );
    }
  }

  const reply = await post(
    {
      action: "ask",
      session_id: sessionId,
      tool_use_id: typeof toolUseId === "string" && toolUseId.length <= 200 ? toolUseId : undefined,
      source: "claude",
      ...fields,
    },
    COMMAND_TIMEOUT_MS,
  );
  const briefUrl = httpUrl(reply?.url);
  if (!briefUrl) {
    const shared = started ? ` Tap In did start sharing this session: ${started} (stop with /tap-in:stop-sharing).` : "";
    return result(`Not sent: Tap In's server didn't accept the brief or couldn't be reached.${shared} ${NOT_YOURS}`, true);
  }

  const who = fields.assignee ? `${fields.assignee} (${fields.role})` : `the ${fields.role}`;
  writeCall(toolUseId, {
    session_id: sessionId,
    sent: started ? { who, brief_url: briefUrl, session_url: started } : { who, brief_url: briefUrl },
  });
  const lines = [
    `Sent to ${who}. Don't make this decision yourself; continue with work that doesn't depend on it. The answer will reach you later as a message from Tap In.`,
    `Give the host this brief link to pass on: ${briefUrl}`,
  ];
  if (started) {
    lines.push(
      `Tap In started sharing this session to send it: ${started}. Tell the host that prompts, commands, command output and your replies are now shared, with secrets redacted, and that they can stop with /tap-in:stop-sharing.`,
    );
  }
  return result(lines.join("\n"));
}

/** @param {unknown} args */
function setAskPromptTool(args) {
  const prompt = isObject(args) ? args.prompt : undefined;
  if (prompt !== "always" && prompt !== "start") return result('Not changed: prompt must be "always" or "start".', true);
  setAskPrompt(prompt);
  return result(
    prompt === "always"
      ? "Tap In will now ask the host before every brief is sent."
      : "Tap In will now ask the host only when a brief would start sharing this session.",
  );
}

// ---------------------------------------------------------------------------
// JSON-RPC over stdio
// ---------------------------------------------------------------------------

/**
 * The reply to one message, or null for a notification.
 * @param {unknown} message
 * @returns {Promise<object | null>}
 */
async function reply(message) {
  const msg = isObject(message) ? message : {};
  const id = msg.id;
  if (id === undefined || id === null) return null; // a notification: no reply
  const ok = (/** @type {unknown} */ res) => ({ jsonrpc: "2.0", id, result: res });
  const fail = (/** @type {number} */ code, /** @type {string} */ message) => ({ jsonrpc: "2.0", id, error: { code, message } });
  const params = isObject(msg.params) ? msg.params : {};
  switch (msg.method) {
    case "initialize": {
      const asked = params.protocolVersion;
      const version = typeof asked === "string" && PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0];
      return ok({ protocolVersion: version, capabilities: { tools: {} }, serverInfo: { name: "tap-in", version: "0.1.0" } });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: TOOLS });
    case "tools/call": {
      const meta = isObject(params._meta) ? params._meta : {};
      if (params.name === "ask_teammate") return ok(await askTeammate(params.arguments, meta["claudecode/toolUseId"]));
      if (params.name === "set_ask_prompt") return ok(setAskPromptTool(params.arguments));
      return fail(-32602, "Unknown tool");
    }
    default:
      return fail(-32601, "Method not found");
  }
}

function send(/** @type {object} */ message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function main() {
  /** @type {Set<Promise<void>>} */
  const pending = new Set();
  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    if (!line.trim()) return;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    const task = reply(msg)
      .then((out) => {
        if (out) send(out);
      })
      .catch(() => {
        const id = isObject(msg) ? msg.id : undefined;
        if (id !== undefined && id !== null) send({ jsonrpc: "2.0", id, error: { code: -32603, message: "Internal error" } });
      })
      .finally(() => pending.delete(task));
    pending.add(task);
  });
  // Claude Code closes stdin to stop us: finish what's in flight, then exit.
  lines.on("close", () => {
    Promise.allSettled([...pending]).then(() => process.exit(0));
  });
}

// Run only as the server, not when a test imports prepareAsk.
const entry = process.argv[1];
let isMain = false;
try {
  isMain = entry !== undefined && realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
} catch {
  isMain = false;
}
if (isMain) main();
