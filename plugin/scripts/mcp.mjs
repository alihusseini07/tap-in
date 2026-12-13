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
// - checks the brief and redacts every field on the laptop, fail closed
//   (prepareAsk, brief.mjs);
// - starts sharing if the session isn't shared (Ali, Dec 9), but only when
//   the call file says the hook made Claude Code ask the host for this call
//   (`may_start`). The hook can fail open, so the server checks;
// - sends the brief to the Edge Function, and says "Brief ready" only when
//   the server confirms the decision. Fields outside the schema are never
//   sent. It never says the brief went to anyone, Tap In sends it to nobody (only
//   people already watching may get a desktop notification, #121),
//   and the host passes the link on (#88), except a brief the host sent to
//   a teammate by name, once the server put it in their list (#84);
// - in the host's /tap-in:ask-teammate turn (the call file says so, #11),
//   sends `source: "host"` and the host's note as `brief.host_note`,
//   redacted and cut to 280 characters (prepareHostNote); and (#84) the
//   teammate the host named (`to`, `team_id`) with the device key;
// - (#100, Stage 4) attaches the current text of up to 5 project files the
//   brief's `affects` names (briefFiles, files.mjs: redacted, never secret-
//   named, gitignored or outside files), unless the host set share_files off.
// set_ask_prompt: changes when the hook asks the host (settings.json).
// set_context (#100, Stage 7): keeps the context viewers see with Claude's
// questions and briefs, redacted, for the call's session (readContext);
// ask_teammate falls back to it when its brief has no context of its own.

import { createInterface } from "node:readline";
import { TOOLS, isObject, prepareAsk, prepareContext, prepareHostNote } from "./brief.mjs";
import {
  COMMAND_TIMEOUT_MS,
  DESCRIBE_COMMANDS,
  KEEP_CONTEXT,
  UUID,
  accountOf,
  deleteCall,
  forWhom,
  httpUrl,
  liveShare,
  markInstructed,
  post,
  readCall,
  readContext,
  readDeviceKey,
  recipientFrom,
  setAskPrompt,
  shareFiles,
  sharedWhat,
  startShare,
  writeCall,
  writeContext,
} from "./share.mjs";
import { textCleaner } from "./steps.mjs";
import { briefFiles } from "./files.mjs";
import { projectSkills } from "./skills.mjs";
import { teammateLabel } from "./teammates.mjs";

/** Protocol versions we speak, newest first. Claude Code 2.1.337 asks for 2025-11-25. */
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];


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
  const clean = textCleaner(projectDir);
  const prepared = prepareAsk(args, clean);
  if (!("fields" in prepared)) {
    return result(`Not sent: ${prepared.problems.join("; ")}. Fix the brief and call ask_teammate again.`, true);
  }
  const { fields } = prepared;

  const call = readCall(toolUseId);
  // #11: the host's /tap-in:ask-teammate turn, marked by the hook (never by
  // Claude's arguments), with the host's note, redacted here.
  const fromHost = call?.source === "host";
  const hostNote = prepareHostNote(fromHost ? call?.host_note : undefined, clean);
  if (!("note" in hostNote)) return result(`Not sent: ${hostNote.problems.join("; ")}. ${NOT_YOURS}`, true);
  if (hostNote.note !== undefined) fields.brief.host_note = hostNote.note;

  const sessionId = sessionOf(call);
  if (!sessionId) return result(`Not sent: Tap In couldn't tell which Claude Code session this is. ${NOT_YOURS}`, true);
  // #100, Stage 7: a brief with no context of its own carries the one Claude keeps.
  if (fields.brief.context === undefined) {
    const kept = readContext(sessionId);
    if (kept) fields.brief.context = kept;
  }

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
    started = (await startShare(sessionId, projectDir, { skills: projectSkills(projectDir) })).url;
    if (!started) {
      return result(
        `Not sent: Tap In couldn't reach its server to start sharing this session, so the brief wasn't sent. Nothing from this session was shared. ${NOT_YOURS}`,
        true,
      );
    }
  }

  // #84: the teammate the host named in their /tap-in:ask-teammate prompt,
  // from the call file the hook wrote (never Claude's arguments). The device
  // key lets the server check they're on a team with the host.
  const to = fromHost ? recipientFrom(call?.to) : null;
  const deviceKey = to ? readDeviceKey() : null;
  // #100: the affected files' current text, from Claude's raw `affects`
  // (each item is checked against the project, then redacted).
  const files = shareFiles(sessionId) && isObject(args) ? briefFiles(args.affects, projectDir) : [];
  const reply = await post(
    {
      action: "ask",
      session_id: sessionId,
      tool_use_id: typeof toolUseId === "string" && toolUseId.length <= 200 ? toolUseId : undefined,
      source: fromHost ? "host" : "claude",
      ...fields,
      ...(files.length ? { files } : {}),
      ...(to && deviceKey ? { ...(to.whole ? {} : { to: to.user_id }), team_id: to.team_id, device_key: deviceKey } : {}),
    },
    COMMAND_TIMEOUT_MS,
  );
  const briefUrl = httpUrl(reply?.url);
  if (!briefUrl) {
    const shared = started ? ` Tap In did start sharing this session: ${started} (stop with /tap-in:stop-sharing).` : "";
    return result(`Not sent: Tap In's server didn't accept the brief or couldn't be reached.${shared} ${NOT_YOURS}`, true);
  }

  const who = forWhom(fields.role, fields.assignee);
  const delivered = to ? reply?.sent === true : undefined;
  writeCall(toolUseId, {
    session_id: sessionId,
    sent: {
      who,
      brief_url: briefUrl,
      ...(started ? { session_url: started } : {}),
      ...(to ? { to_name: teammateLabel(to), delivered } : {}),
    },
  });
  const after = "Don't make this decision yourself; continue with work that doesn't depend on it. The answer will reach you later as a message from Tap In.";
  // The teammate's name stays out of Claude's context (#84): it's untrusted.
  const lines = delivered
    ? [
        `Brief ready, and Tap In sent it to the teammate the host named: it's in their Tap In list, and their browser can notify them. ${after}`,
        `Tell the host it was sent, and that they can also pass on this brief link: ${briefUrl}`,
      ]
    : [
        to
          ? `Brief ready, but Tap In couldn't send it to the teammate the host named; the host passes the brief link on. ${after}`
          : `Brief ready for ${who}. Tap In sends it to nobody: the host passes the brief link on. ${after}`,
        `Give the host this brief link to pass on: ${briefUrl}`,
      ];
  if (started) {
    lines.push(
      `Tap In started sharing this session for the brief: ${started}. Tell the host that ${sharedWhat(accountOf(sessionId)).replace("Claude's replies", "your replies")} are now shared, with secrets redacted, that viewers can answer your questions to the host and approve or deny actions you ask the host about, and that they can stop with /tap-in:stop-sharing.`,
      // #80: so Claude describes Bash calls from now on. #107: once per share,
      // so the host's next prompt doesn't repeat them.
      DESCRIBE_COMMANDS,
      KEEP_CONTEXT,
    );
    markInstructed(sessionId);
  }
  return result(lines.join("\n"));
}

/**
 * The call's session: from the call file the PreToolUse hook wrote, else the
 * server's own id (stale after /clear, #8 Stage 1). Null when neither is one.
 * @param {{ session_id?: unknown } | null} call
 */
function sessionOf(call) {
  const fromCall = call?.session_id;
  const fromEnv = process.env.CLAUDE_CODE_SESSION_ID;
  return typeof fromCall === "string" && UUID.test(fromCall) ? fromCall : fromEnv && UUID.test(fromEnv) ? fromEnv : null;
}

/**
 * #100, Stage 7: keep the context viewers see with Claude's questions and
 * briefs. Checked and redacted like a brief's, then kept locally for the
 * call's session; nothing is sent here.
 * @param {unknown} args
 * @param {unknown} toolUseId
 */
function setContextTool(args, toolUseId) {
  const prepared = prepareContext(args, textCleaner(process.env.CLAUDE_PROJECT_DIR || process.cwd()));
  if (!("context" in prepared)) return result(`Not kept: ${prepared.problems.join("; ")}. Fix it and call set_context again.`, true);
  const sessionId = sessionOf(readCall(toolUseId));
  deleteCall(toolUseId);
  if (!sessionId || !writeContext(sessionId, prepared.context)) {
    return result("Not kept: Tap In couldn't tell which Claude Code session this is.", true);
  }
  return result(
    Object.keys(prepared.context).length
      ? "Context kept. While this session is shared, viewers see it with your questions, and with briefs that have no context of their own."
      : "Context cleared.",
  );
}

/**
 * #71: let someone else open this live session, or anyone. Only what the
 * PreToolUse hook matched and the host approved (the call file's
 * `share_with`), never Claude's arguments: without that file (the hook
 * failed open), nothing is sent. Their names stay out of Claude's context.
 * @param {unknown} toolUseId
 */
async function shareWithTool(toolUseId) {
  const call = readCall(toolUseId);
  const plan = isObject(call?.share_with) ? call.share_with : null;
  const sessionId = sessionOf(call);
  const nothing = "Nothing changed: Tap In couldn't confirm this with the host. Tell the host they can run /tap-in:collaborate with a teammate's or a team's name (or anyone) themselves.";
  if (!plan || !sessionId) return result(nothing, true);
  if (!liveShare(sessionId)) {
    deleteCall(toolUseId);
    return result("Nothing changed: this session isn't shared any more.", true);
  }
  const open = "open" in plan && plan.open === true;
  const to = open || !("to" in plan) ? null : recipientFrom(plan.to);
  if (!open && !to) return result(nothing, true);
  const projectDir = process.env.CLAUDE_PROJECT_DIR || process.cwd();
  const started = await startShare(sessionId, projectDir, { skills: projectSkills(projectDir), ...(to ? { to } : { open: true }) });
  if (!started.url) return result("Nothing changed: Tap In couldn't reach its server. Try again later.", true);
  writeCall(toolUseId, {
    session_id: sessionId,
    shared: open
      ? { open: true }
      : { to_name: teammateLabel(/** @type {import("./share.mjs").Recipient} */ (to)), sent: started.sent === true, limited_to: started.limitedTo ?? [] },
  });
  if (open) return result("Done: anyone with this session's link can open it now, until the host stops sharing.");
  return started.sent === true
    ? result("Done: Tap In sent the session to the teammate or team the host approved; it's on their Tap In pages, where they can open the link, and their browser can notify them.")
    : result("Not sent: Tap In couldn't send the session to them (they may have left the team, or this Claude Code was disconnected). Nothing changed. Tell the host.", true);
}

/** @param {unknown} args */
function setAskPromptTool(args) {
  const prompt = isObject(args) ? args.prompt : undefined;
  if (prompt !== "always" && prompt !== "start") return result('Not changed: prompt must be "always" or "start".', true);
  setAskPrompt(prompt);
  return result(
    prompt === "always"
      ? "Tap In will now ask the host before every brief."
      : "Tap In will now ask the host only when a brief would start sharing this session, unless the host's Tap In Settings page asks before every brief.",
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
      if (params.name === "set_context") return ok(setContextTool(params.arguments, meta["claudecode/toolUseId"]));
      if (params.name === "share_with") return ok(await shareWithTool(meta["claudecode/toolUseId"]));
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

main();
