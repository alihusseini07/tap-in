// @ts-check
// Tap In hook script: one script for every hook event (decided in #1).
// Run by scripts/hook.sh with the event name as the first argument.
//
// Contract with Claude Code: event JSON on stdin; exit 0; stdout is either
// empty or a single JSON object for Claude Code to apply.
//
// Rules (CLAUDE.md; plans: docs/plans/2026-12-08-4-collaborate.md,
// docs/plans/2026-12-08-5-log-steps.md, docs/plans/2026-12-09-8-ask-teammate.md):
// - Nothing is sent until sharing starts. Sharing is a local file per session
//   (share.mjs); without it a hook returns before any network call. The only
//   exception: when a session that was shared ends (the host quits, clears or
//   switches it, #43) or is resumed, its share is stopped on the server
//   (session id only).
// - Sharing starts when the host types /tap-in:collaborate, or approves an
//   ask_teammate call that the MCP server (mcp.mjs) starts it for (#8, Ali,
//   Dec 9). UserPromptSubmit sees the command before the skill runs. It
//   fires for prompts the host submits, and for Claude Code's own
//   <task-notification> prompts, which can't match the anchored commands.
//   An ask_teammate call that would start sharing makes Claude Code ask the
//   host first, even in auto mode (tapInTool), so Claude can't start sharing
//   on its own. /tap-in:stop-sharing stops it.
// - /tap-in:ask-teammate (#11; plan:
//   docs/plans/2026-12-09-11-ask-teammate-command.md): the hook keeps the
//   command's turn and the host's words locally; an ask_teammate call in that
//   turn is marked as the host's, with their note, for the MCP server.
// - /tap-in:connect (#59; plan: docs/plans/2026-12-10-59-accounts.md): links
//   this Claude Code to the host's Tap In account (account.mjs). The one
//   command that calls the server before sharing starts; its link and code go
//   only to the host's terminal, and its prompt is never sent as a step.
// - While shared, each event sends only the step that stepFor (steps.mjs)
//   builds from an allowed list of fields, with secrets redacted on the
//   laptop (redact.mjs, #6): a one-line summary, a count-only result, ids,
//   the duration, and for prompts, Bash output, errors and Claude's reply,
//   the text. See steps.mjs for what is never sent. /tap-in:collaborate also
//   sends the project's folder name, redacted. #100: a Write's or Edit's
//   PostToolUse also sends its file change (files.mjs: the redacted diff and
//   whole file, never for secret-named, gitignored or outside files), as a
//   second request beside the step, unless the host set share_files to off.
// - Teammates' answers and viewers' steers come back on the main agent's
//   prompt, PostToolUse, PostToolUseFailure and Stop events (#10, #14;
//   plans: docs/plans/2026-12-09-10-one-tap-answer.md,
//   docs/plans/2026-12-09-14-steer-box.md): the event asks for them
//   (`deliver`), the server leases them under one claim, the hook prints
//   them for Claude (answers.mjs, each labelled as not from the host) and
//   the host, then acks the claim.
// - Only the host can start or stop sharing (#14; plan:
//   docs/plans/2026-12-09-14-steer-box.md): every PreToolUse, shared or not,
//   subagents' included, denies a call that names Tap In's local folder or
//   its server (guard.mjs). Local only; a denied call sends no step.
// - Synced permission prompts (#16; plan:
//   docs/plans/2026-12-09-16-approval-gate.md): while shared, every
//   permission prompt the host gets also shows on the live page
//   (PermissionRequest, gate.mjs), and a viewer or the host answers it.
//   A Bash command on Tap In's hard-to-undo list always prompts (PreToolUse
//   `ask`), even in auto mode.
// - Claude's questions (#17; plan:
//   docs/plans/2026-12-10-17-answer-questions.md): while shared, an
//   AskUserQuestion call also shows on the live page (PermissionRequest,
//   question.mjs), and viewers or the host answer it.
// - Waking an idle Claude (#78; plan: docs/plans/2026-12-10-78-wake-claude.md):
//   a second Stop hook, `Listen`, runs in the background (asyncRewake) while
//   shared and wakes Claude when an answer or a viewer's note comes
//   (listen.mjs). The host's next prompt and SessionEnd end it; the woken
//   turn's UserPromptSubmit shows the host who sent what.
// - Fail open: on any error, print nothing (or a short message) and exit 0.
//   Tap In must never block or break the host's session.
// - No npm dependencies: installed plugins get no `npm install`.

import {
  ASK_TOOL,
  SET_CONTEXT_TOOL,
  SET_PROMPT_TOOL,
  SHARE_TOOL,
  UUID,
  accountOf,
  askPrompt,
  audienceFrom,
  audienceLine,
  deleteCall,
  endAskCommand,
  deleteShare,
  forWhom,
  hostMarkFor,
  httpUrl,
  keepAskCommand,
  INSTRUCTIONS,
  liveShare,
  markInstructed,
  post,
  readCall,
  readShare,
  shareFiles,
  sharedWhat,
  sharingMessage,
  startShare,
  viewersCan,
  storedShareIds,
  sweepCalls,
  writeCall,
} from "./share.mjs";
import {
  FINISH_STOP,
  finishStops,
  finishStopsDetached,
  sessionEnd,
  stopShare,
  takeNotice,
  takeProcessNotice,
  writeNotice,
} from "./session-end.mjs";
import { HOST_NOTE_MAX } from "./brief.mjs";
import { TONE, block, bold, dim, styled } from "./text.mjs";
import { connectCommand } from "./account.mjs";
import { deliveryOutput } from "./answers.mjs";
import { BLOCKED_CLAUDE, BLOCKED_HOST, touchesTapIn } from "./guard.mjs";
import { stepFor } from "./steps.mjs";
import { FILE_TOOLS, fileChangeFor } from "./files.mjs";
import { gatePermissionRequest, gatePreToolUse, gateRan } from "./gate.mjs";
import { QUESTION_TOOL, questionPermissionRequest, questionRan } from "./question.mjs";
import { LISTEN, endListener, endSession, listen, takeWakeLines } from "./listen.mjs";
import { projectRoot, projectSkills } from "./skills.mjs";
import { askRecipient, collaborateRecipient, pickCalled, pickShown, shareWithRecipient, takePick, teammateLabel } from "./teammates.mjs";
import { SEND, SEND_READ_MS, sendAll, sendDetached } from "./send.mjs";
import { AUTO_UPDATE_LINE, turnOnAutoUpdate } from "./auto-update.mjs";
import { FOR_CLAUDE_COPIED, copyToClipboard } from "./clipboard.mjs";

/** Longest we wait for stdin before giving up (ms). Hooks must stay fast. */
const STDIN_TIMEOUT_MS = 2000;
/**
 * SessionEnd hooks share a 1.5 s budget that a plugin can't raise, and
 * Claude Code kills the hook's children if it's still running then (#43,
 * Stage 1). Stdin came in 0–3 ms in every run.
 */
const SESSION_END_STDIN_MS = 500;
/** Longest an event POST may take. Hooks time out at 10 s (hooks.json). */
const EVENT_TIMEOUT_MS = 3000;
/** Longest the ack after printing answers may take (#10): event + ack stay well inside 10 s. */
const ACK_TIMEOUT_MS = 3000;
/** #100: a file change's upload, sent after its step by the detached sender (#107). */
const FILE_TIMEOUT_MS = 5000;
/** Events whose additionalContext reaches Claude (#10, Stage 1): these ask for answers and steers. */
const DELIVERY_EVENTS = new Set(["UserPromptSubmit", "PostToolUse", "PostToolUseFailure", "Stop"]);
/**
 * #107: requests no one waits for, handed to a detached sender (send.mjs)
 * only once the output is written, in the order they were queued: a step or a
 * file change, then the ack of answers and steers the output printed (#10,
 * #14), so they're printed before they're acked.
 * @type {import("./send.mjs").Outgoing[]}
 */
const detached = [];

/** #84: a teammate's name after it sends them the session. */
const COLLABORATE = /^\s*\/tap-in:collaborate(?:\s+|$)([\s\S]*)$/;
const STOP_SHARING = /^\s*\/tap-in:stop-sharing(\s|$)/;
/** #11: the host's words after the command are their note. */
const ASK_TEAMMATE = /^\s*\/tap-in:ask-teammate(?:\s+|$)([\s\S]*)$/;
/** #59: link this Claude Code to the host's account; a code after it comes from the web page. */
const CONNECT = /^\s*\/tap-in:connect(?:\s+|$)([\s\S]*)$/;

/** @returns {Promise<string>} */
function readStdin(/** @type {number} */ timeoutMs) {
  return new Promise((resolve) => {
    let data = "";
    const timer = setTimeout(() => resolve(data), timeoutMs);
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

/** Built when shown, not when the file loads: a block reads the terminal's width (#80, audit). */
const SERVER_ENDED = () => block(TONE.warn, "Sharing ended: no activity from Claude Code for an hour", [
  "Tap In's server had already ended this share, so sharing stopped here too. Its links no longer open.",
  [dim("Run /tap-in:collaborate to share this session again; teammates' answers and notes still waiting reach Claude then.")],
]);

/** After "It " for the host's block, or ", but " in Claude's sentence (stoppedMessage). */
const LINKS_MAY_STILL_OPEN =
  "couldn't reach its server to turn the links off, so they may still open. Run /tap-in:stop-sharing to turn them off.";

/**
 * A message for the host, plus the same news for Claude, so the skill can
 * repeat it. For other events, the message only. #80: the host's is a
 * coloured block; Claude's the same news in plain words, without the codes.
 * @param {string} name
 * @param {string} host
 * @param {string} claude
 */
function tell(name, host, claude) {
  if (name !== "UserPromptSubmit") return { systemMessage: host };
  return {
    systemMessage: host,
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: claude },
  };
}

/**
 * #80: the host's block and Claude's words for a stop that the server
 * confirmed or couldn't: by /tap-in:stop-sharing, or `when` it was resumed.
 * After a resume, the host's next step is sharing again, so a confirmed
 * stop says that instead of what stopping means.
 */
function stoppedMessage(/** @type {boolean} */ confirmed, /** @type {string} */ when = "") {
  const after = when ? ` ${when}` : "";
  if (confirmed) {
    const what = `Tap In stopped sharing${when ? ` this session${after}` : ""}`;
    const line = when ? [dim("Run /tap-in:collaborate to share it again.")] : "Its links no longer open, and nothing more is sent.";
    return { host: block(TONE.off, what, [line]), claude: `${what}. Its links no longer open, and nothing more is sent.` };
  }
  return {
    host: block(TONE.warn, `Tap In stopped sending from this session${after}`, [`It ${LINKS_MAY_STILL_OPEN}`]),
    claude: `Tap In stopped sending from this session${after}, but ${LINKS_MAY_STILL_OPEN}`,
  };
}

/**
 * /tap-in:collaborate: start sharing (or show the link if already sharing).
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
async function startSharing(sessionId, event, words = "") {
  // #84: a teammate's or a team's name (never a role, #71) after the command sends the session to that
  // teammate. It's matched on the laptop; if it can't be, sharing doesn't
  // start, and when several match, Claude asks the host which one first.
  // #71: `anyone` opens the link to anyone with it, even once it was sent to
  // a team or a person. Matched before teammates' names.
  if (/^anyone$/i.test(words.trim())) return shareAndSend(sessionId, event, "UserPromptSubmit", undefined, true);
  if (words.trim()) {
    if (typeof event.prompt_id !== "string") return null;
    const named = await collaborateRecipient(sessionId, event.prompt_id, words);
    if (!("to" in named)) return withHostLine("UserPromptSubmit", block(TONE.warn, named.host), named.claude);
    return shareAndSend(sessionId, event, "UserPromptSubmit", named.to);
  }
  return shareAndSend(sessionId, event, "UserPromptSubmit");
}

/**
 * Start sharing (or show the link if already sharing), and send the link to
 * `to` if a teammate was named (#84): from /tap-in:collaborate's prompt, or
 * from the host's pick in Claude's question (PostToolUse).
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 * @param {"UserPromptSubmit" | "PostToolUse"} hookEventName
 * @param {import("./share.mjs").Recipient} [to]
 * @param {boolean} [open] open the link to anyone with it (#71)
 */
async function shareAndSend(sessionId, event, hookEventName, to, open = false) {
  const promptId = typeof event.prompt_id === "string" ? event.prompt_id : undefined;
  const { url, sent, limitedTo = [] } = await startShare(sessionId, event.cwd, { promptId, skills: projectSkills(projectRoot(event)), to, open });
  if (!url) {
    // Already sharing: the server is unreachable now, but the share stands.
    const share = liveShare(sessionId);
    if (share) {
      const reach = `Tap In couldn't reach its server just now${to ? `, so it wasn't sent to ${teammateLabel(to)}` : ""}.`;
      // #127: still the live link, so the host can pass it on.
      const copied = copyToClipboard(share.url);
      // Teammates' names are untrusted (#84): the host's block only.
      return withHostLine(
        hookEventName,
        block(TONE.on, "Tap In is already sharing this session", [
          ["Link: ", bold(share.url)],
          ...(copied ? [[dim("Copied to your clipboard.")]] : []),
          [dim(`${reach} Stop with /tap-in:stop-sharing`)],
        ]),
        `Tap In is already sharing this session: ${share.url} · Stop with /tap-in:stop-sharing (Tap In couldn't reach its server just now${to ? ", so it wasn't sent to the teammate the host named" : ""}.)${copied ? FOR_CLAUDE_COPIED : ""}`,
      );
    }
    const words = "Tap In couldn't reach its server, so sharing did not start. Nothing from this session was shared. Try /tap-in:collaborate again.";
    return withHostLine(
      hookEventName,
      block(TONE.warn, "Sharing didn't start", ["Tap In couldn't reach its server. Nothing from this session was shared.", [dim("Try /tap-in:collaborate again.")]]),
      words,
    );
  }
  // #127: the link the host passes on goes on their clipboard, unless it was
  // just sent to the teammate they named: it's on their pages already.
  const copied = (!to || !sent) && copyToClipboard(url);
  const message = sharingMessage(url, liveShare(sessionId), limitedTo, copied);
  if (copied) message.claude += FOR_CLAUDE_COPIED;
  if (!to) return withHostLine(hookEventName, message.host, message.claude);
  // Teammates' names are untrusted (#84): the host's block only, never Claude's.
  const origin = new URL(url).origin;
  return sent
    ? withHostLine(
        hookEventName,
        `${message.host}\n${block(TONE.todo, `Sent to ${teammateLabel(to)}`, [`It's on their Tap In home page at ${origin}, and their browser can notify them.`])}`,
        `${message.claude}\nTap In also sent the link to the teammate the host named; it's in their Tap In list, and their browser can notify them.`,
      )
    : withHostLine(
        hookEventName,
        `${message.host}\n${block(TONE.warn, `Couldn't send it to ${teammateLabel(to)}`, [
          `${to.whole ? "You may have left that team" : `They may have left ${to.team}`}, or this Claude Code was disconnected. Send the link yourself.`,
        ])}`,
        `${message.claude}\nTap In couldn't send the link to the teammate the host named; the host can pass it on.`,
      );
}

/**
 * Output where the host and Claude see different words (#84): the host's
 * line can name teammates, Claude's doesn't (but for the pick question).
 * @param {"UserPromptSubmit" | "PostToolUse"} hookEventName
 * @param {string} host
 * @param {string} claude
 */
function withHostLine(hookEventName, host, claude) {
  return { systemMessage: host, hookSpecificOutput: { hookEventName, additionalContext: claude } };
}

/**
 * /tap-in:stop-sharing: stop this session's share, and retry every stop the
 * server hasn't confirmed yet (including ones left by a quit, /clear or
 * resume, whose session ids differ from this one).
 */
async function stopSharing(/** @type {string} */ sessionId) {
  const targets = storedShareIds().filter((id) => id === sessionId || readShare(id)?.stop_pending);
  if (targets.length === 0) {
    return tell(
      "UserPromptSubmit",
      block(TONE.off, "Tap In isn't sharing this session", ["There was nothing to stop."]),
      "Tap In isn't sharing this session, so there was nothing to stop.",
    );
  }
  // In parallel, so a slow server can't push the hook past its 10 s timeout.
  const confirmed = (await Promise.all(targets.map(stopShare))).every(Boolean);
  const message = stoppedMessage(confirmed);
  return tell("UserPromptSubmit", message.host, message.claude);
}

/**
 * SessionStart:
 * - a new launch (startup, resume) finishes stops left pending, e.g. by a
 *   quit while the server was down (#43, Ali, Dec 9), in the background;
 * - resume (also --continue) stops this session's share, still live if
 *   Claude Code crashed (Ali, Dec 8);
 * - clear shows the note SessionEnd left: Claude Code runs SessionEnd first
 *   and waits for it (#43, Stage 1).
 * - startup turns on auto-update for Tap In's marketplace, once, when the
 *   host never set it (#127).
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
async function sessionStart(sessionId, event) {
  /** @type {object | null} */
  let output = null;
  if (event.source === "resume" && liveShare(sessionId)) {
    const confirmed = await stopShare(sessionId);
    const message = stoppedMessage(confirmed, "when it was resumed").host;
    // Claude Code doesn't show SessionStart's systemMessage on resume (#4,
    // Stage 4), so the next prompt shows it too.
    writeNotice(sessionId, message);
    output = { systemMessage: message };
  }
  // After the resume's own stop: started before it, the finisher could find
  // that share pending too and send its stop twice (seen on Linux).
  if (event.source === "startup" || event.source === "resume") finishStopsDetached();
  if (output) return output;
  // #127: once, from an installed copy, when the host never set it. Local only.
  if (event.source === "startup" && turnOnAutoUpdate()) {
    return { systemMessage: block(TONE.todo, AUTO_UPDATE_LINE.heading, AUTO_UPDATE_LINE.lines) };
  }
  if (event.source === "clear") {
    const note = takeProcessNotice();
    if (note) return { systemMessage: note };
  }
  // #107: a compaction can drop the instructions the share's first prompt
  // gave Claude (DESCRIBE_COMMANDS, KEEP_CONTEXT): give them again. Local only.
  if (event.source === "compact" && liveShare(sessionId)) {
    return { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: INSTRUCTIONS } };
  }
  return null;
}

/** PreToolUse's answer that refuses a call, with a reason for Claude. */
function denyCall(/** @type {string} */ reason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason } };
}

/**
 * #71: share_with's PreToolUse. Only on a shared session; the recipient is
 * matched here, on the laptop, and written to the call file, which is all
 * the MCP server sends (never Claude's arguments again); then the host is
 * asked, every time, even in auto mode. The prompt stays in the terminal
 * (gate.mjs's NOT_SYNCED), so a viewer can't approve it.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
async function shareWithPre(sessionId, event) {
  sweepCalls();
  if (!liveShare(sessionId)) {
    return denyCall(
      "Tap In isn't sharing this session, so there's no one to let in yet. Tell the host they can run /tap-in:collaborate with a teammate's or a team's name to share it with them.",
    );
  }
  const input = event.tool_input !== null && typeof event.tool_input === "object" ? /** @type {Record<string, unknown>} */ (event.tool_input) : {};
  const found = await shareWithRecipient(input.who);
  if ("deny" in found) return denyCall(found.deny);
  writeCall(event.tool_use_id, { session_id: sessionId, share_with: "open" in found ? { open: true } : { to: found.to } });
  return askHost(
    "open" in found
      ? "Tap In: open this live session to anyone with its link?\n• Anyone with the link can then watch it until you stop sharing, even if you sent it to someone."
      : `Tap In: let ${teammateLabel(found.to)} open this live session?\n• It's sent to them: it shows on their Tap In pages, and their browser can notify them.\n• Anyone you sent it to before keeps access; if anyone with the link could open it, from now on only the people you sent it to and you can.`,
  );
}

/**
 * #71: share_with's PostToolUse: the host's line for what the MCP server did
 * (kept in the call file), then forget the call.
 * @param {string} name
 * @param {Record<string, unknown>} event
 */
function shareWithRan(name, event) {
  const done = readCall(event.tool_use_id)?.shared;
  deleteCall(event.tool_use_id);
  if (name !== "PostToolUse" || !done || typeof done !== "object") return null;
  const shared = /** @type {Record<string, unknown>} */ (done);
  if (shared.open === true) {
    return { systemMessage: block(TONE.on, "Your live session is open to anyone with its link", [[dim("Until you stop sharing: /tap-in:stop-sharing")]]) };
  }
  const toName = typeof shared.to_name === "string" ? shared.to_name.slice(0, 130) : "them";
  if (shared.sent !== true) {
    return {
      systemMessage: block(TONE.warn, `Couldn't send it to ${toName}`, [
        "They may have left the team, or this Claude Code was disconnected. Nothing changed.",
      ]),
    };
  }
  const limited = audienceFrom(shared.limited_to);
  return {
    systemMessage: block(TONE.todo, `Sent to ${toName}`, [
      "It's on their Tap In pages, and their browser can notify them.",
      ...(limited.length ? [`Only ${audienceLine(limited)} can open the link.`] : []),
    ]),
  };
}

/** PreToolUse's answer that makes Claude Code ask the host first, even in auto mode. */
function askHost(/** @type {string} */ reason) {
  return { hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } };
}

/**
 * The plugin's own MCP tools (#8). All local: nothing here is sent.
 * - ask_teammate, PreToolUse: record the call's session for the MCP server
 *   (its own session id goes stale after /clear), and make Claude Code ask
 *   the host first when the call would start sharing, or for every brief if
 *   the host chose that (Ali, Dec 9).
 * - ask_teammate, PostToolUse: show the host the brief link (and the share
 *   link, if the call started sharing), then forget the call.
 * - set_ask_prompt, PreToolUse: loosening the setting needs the host's OK.
 * - set_context (#100, Stage 7), PreToolUse: record the call's session for
 *   the MCP server, as for ask_teammate. Nothing is sent.
 * @param {string} sessionId
 * @param {string} name
 * @param {Record<string, unknown>} event
 * @returns {object | null}
 */
function tapInTool(sessionId, name, event) {
  const input = event.tool_input !== null && typeof event.tool_input === "object" ? /** @type {Record<string, unknown>} */ (event.tool_input) : {};
  if (event.tool_name === SET_PROMPT_TOOL) {
    if (name !== "PreToolUse" || input.prompt !== "start") return null;
    // #117 (pre-PR audit): the Settings page can still ask before every brief,
    // and it wins, so the prompt mustn't promise fewer prompts.
    const still = accountOf(sessionId)?.ask_every_brief
      ? "\n• Your Tap In Settings page still asks before every brief, so you'll keep being asked until you turn that off there."
      : "";
    return askHost(`Tap In: Claude wants to stop asking before each brief, and ask only when a brief would start sharing this session.${still}`);
  }
  // #71: share_with's PreToolUse is async (shareWithPre, from handle).
  if (event.tool_name === SHARE_TOOL) return name === "PreToolUse" ? null : shareWithRan(name, event);
  if (event.tool_name === SET_CONTEXT_TOOL) {
    if (name === "PreToolUse") {
      sweepCalls();
      writeCall(event.tool_use_id, { session_id: sessionId });
    } else deleteCall(event.tool_use_id);
    return null;
  }
  if (event.tool_name !== ASK_TOOL) return null;

  if (name === "PreToolUse") {
    sweepCalls();
    // For the host's own prompt: local only, so not redacted.
    const short = (/** @type {unknown} */ v) => (typeof v === "string" && v.trim() ? v.trim().slice(0, 100) : null);
    const who = forWhom(short(input.role), short(input.assignee));
    // #11: a call in the host's /tap-in:ask-teammate turn is the host's, and
    // carries their note (raw here; the MCP server redacts it).
    const host = hostMarkFor(sessionId, event.prompt_id);
    // #80 (Ali, Dec 11): one point a line in Claude Code's dialog, not one wall of text.
    const withNote = host?.host_note ? "\n• Your note goes with it." : "";
    // #84: a teammate or team the host named, named in the prompt whenever
    // there is one (Ali, Dec 11: no extra prompt just for naming someone).
    const named = host?.to ? teammateLabel(host.to) : null;
    if (!liveShare(sessionId)) {
      // The only way the MCP server may start sharing: the host is asked.
      // #117: from Claude Code's own settings only, since the account's come
      // with `start`. They can only make sharing send less, so this never
      // says less than what's sent.
      writeCall(event.tool_use_id, { session_id: sessionId, may_start: true, ...host });
      return askHost(
        [
          named
            ? `Tap In: sending a brief to ${named} will start sharing this session.`
            : `Tap In: making a brief for ${who} will start sharing this session.`,
          `• Anyone with its link can ${viewersCan()}.`,
          `• Shared, with secrets redacted: ${sharedWhat()}.`,
          named ? "• The brief shows on their Tap In pages, and their browser can notify them." : "• Nobody is notified: you pass the brief's link on.",
        ].join("\n") + withNote,
      );
    }
    writeCall(event.tool_use_id, { session_id: sessionId, ...host });
    if (askPrompt(sessionId) === "always") {
      return askHost(
        named
          ? `Tap In: send a brief to ${named}?\n• It shows on their Tap In pages, and their browser can notify them.${withNote}`
          : `Tap In: make a brief for ${who}?\n• It goes to nobody: you pass its link on. Anyone watching may get a notification.${withNote}`,
      );
    }
    return null;
  }

  if (name === "PostToolUse" || name === "PostToolUseFailure") {
    const sent = readCall(event.tool_use_id)?.sent;
    deleteCall(event.tool_use_id);
    const briefUrl = httpUrl(sent?.brief_url);
    if (name !== "PostToolUse" || !sent || !briefUrl) return null;
    const lines = [];
    const sessionUrl = httpUrl(sent.session_url);
    if (sessionUrl) lines.push(sharingMessage(sessionUrl, liveShare(sessionId)).host);
    const toName = typeof sent.to_name === "string" ? sent.to_name.slice(0, 130) : null;
    // #127: the brief's link goes on the host's clipboard, unless it reached
    // the teammate they named (it's on their pages). With several briefs in a
    // turn, the last one's stays (Ali, Dec 13).
    const copied = !(toName && sent.delivered === true) && copyToClipboard(briefUrl);
    const copiedLine = copied ? [[dim("Copied to your clipboard.")]] : [];
    if (toName && sent.delivered === true) {
      // #84: sent to a teammate or team the host named, on their pages now.
      lines.push(block(TONE.todo, `Brief sent to ${toName}`, [["It's on their Tap In pages, and their browser can notify them. You can also pass on this link: ", bold(briefUrl)]]));
    } else if (toName) {
      lines.push(
        block(TONE.warn, `Brief ready, but it couldn't be sent to ${toName}`, [
          "They may have left the team, or this Claude Code was disconnected.",
          ["Send them this link: ", bold(briefUrl)],
          ...copiedLine,
        ]),
      );
    } else {
      // Ready, not sent: Tap In sends it to nobody; the host passes it on (#88).
      // #121: anyone already watching may get a desktop notification, but a
      // share this brief just started has nobody watching yet.
      // #80: a blue block, something for the host to do.
      const who = typeof sent.who === "string" ? sent.who.slice(0, 210) : "a teammate";
      lines.push(
        block(TONE.todo, `Brief ready for ${who}`, [
          ["Send them this link: ", bold(briefUrl)],
          ...copiedLine,
          [dim(sessionUrl ? "Nobody is notified: you pass it on." : "It goes to nobody: you pass it on. Anyone watching may get a notification.")],
        ]),
      );
    }
    return { systemMessage: lines.join("\n") };
  }
  return null;
}

/**
 * Decide what to tell Claude Code for one event.
 * @param {string} name the hook event, from hooks.json
 * @param {Record<string, unknown>} event the parsed hook event
 * @returns {Promise<object | null>} JSON to print, or null to print nothing
 */
async function handle(name, event) {
  const sessionId = event.session_id;
  if (typeof sessionId !== "string" || !UUID.test(sessionId)) return null;

  // First: SessionEnd only ever stops a share, and never posts an event.
  if (name === "SessionEnd") {
    // #78: /clear leaves a running listener alive; this lets it go, with its unshown lines.
    endSession(sessionId);
    sessionEnd(sessionId, event);
    return null;
  }

  // #16: a prompt the host got, shown on the page while shared; #17: Claude's questions too.
  if (name === "PermissionRequest") {
    // #84: the pick question stays in the terminal: the host's answer alone picks.
    if (event.tool_name === QUESTION_TOOL && pickShown(sessionId, event)) return null;
    if (!liveShare(sessionId)) return null;
    return event.tool_name === QUESTION_TOOL ? questionPermissionRequest(sessionId, event) : gatePermissionRequest(sessionId, event);
  }

  if (name === "SessionStart") {
    const output = await sessionStart(sessionId, event);
    if (output) return output;
  }

  if (name === "UserPromptSubmit") {
    // #78: Claude is busy again, so an idle listener gives up; for a turn a
    // wake started, the host sees who sent what.
    endListener(sessionId);
    const notice = [takeNotice(sessionId), takeProcessNotice(), takeWakeLines(sessionId)].filter(Boolean).join("\n");
    const output = await promptOutput(sessionId, event);
    return notice ? mergeOutputs({ systemMessage: notice }, output) : output;
  }

  // #14: Tap In's files and server are the host's alone.
  if (name === "PreToolUse" && guarded(event)) {
    return {
      systemMessage: block(TONE.warn, BLOCKED_HOST.heading, BLOCKED_HOST.lines),
      hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: BLOCKED_CLAUDE },
    };
  }

  // #84: each new question call starts unconfirmed as the host's pick.
  if (name === "PreToolUse" && event.tool_name === QUESTION_TOOL) pickCalled(sessionId, event);

  // #11: the host's /tap-in:ask-teammate turn is over, so its raw note goes.
  if (name === "Stop" && !event.agent_id) endAskCommand(sessionId, event.prompt_id);

  // The plugin's own tools first: a PreToolUse may need to know whether the
  // session was shared before this call.
  const toolOutput =
    name === "PreToolUse" && event.tool_name === SHARE_TOOL
      ? await shareWithPre(sessionId, event)
      : name === "PreToolUse" || name.startsWith("PostToolUse")
        ? tapInTool(sessionId, name, event)
        : null;
  // #16: note the call for its prompt, and force one for the hard-to-undo list;
  // after it ran, close its card on the page (#17: or a question's cards).
  const gateOutput = await gateStep(sessionId, name, event);
  // #84: the host picked a teammate in Claude's question (before the step,
  // so a /tap-in:collaborate pick that starts sharing sends it too).
  const pickOutput = name === "PostToolUse" && event.tool_name === QUESTION_TOOL ? await picked(sessionId, event) : null;
  const output = await eventOutput(sessionId, name, event);
  // ask_teammate's own PostToolUse can bring an answer too (#10): keep both lines.
  return mergeOutputs(mergeOutputs(mergeOutputs(pickOutput, toolOutput), gateOutput), output);
}

/**
 * #16, failing open: PreToolUse notes the call (and asks for one on the
 * list), PostToolUse and PostToolUseFailure close its card, or for Claude's
 * question its cards (#17). Shared only, except that a note left from when
 * it was shared is still deleted.
 * @param {string} sessionId
 * @param {string} name
 * @param {Record<string, unknown>} event
 * @returns {Promise<object | null>}
 */
async function gateStep(sessionId, name, event) {
  try {
    const shared = Boolean(liveShare(sessionId));
    if (name === "PreToolUse") return shared ? gatePreToolUse(sessionId, event) : null;
    if (name.startsWith("PostToolUse")) {
      const gated = await gateRan(sessionId, event, shared);
      return event.tool_name === QUESTION_TOOL ? mergeOutputs(gated, await questionRan(sessionId, event, shared)) : gated;
    }
  } catch {
    // Fail open.
  }
  return null;
}

/** The guard (#14), failing open: if it throws, the call goes ahead. */
function guarded(/** @type {Record<string, unknown>} */ event) {
  try {
    return touchesTapIn(event);
  } catch {
    return false;
  }
}

/** Most Claude gets in one event's additionalContext: Claude Code takes up to 10,000 characters. */
const MAX_CONTEXT = 9500;

/**
 * Two outputs for one event as one: `first`'s fields win, the host sees
 * both `systemMessage` lines, `first`'s on top, and Claude gets both
 * `additionalContext` texts (#17: who answered its question, plus any
 * answers and steers), within MAX_CONTEXT. `second`'s stays whole (answers
 * and steers are acked once printed, so a cut one would be lost); `first`'s
 * is cut to fit, and says so.
 * Hook outputs are plain JSON of several shapes, hence `any`.
 * @param {Record<string, any> | null} first
 * @param {Record<string, any> | null} second
 * @returns {Record<string, any> | null}
 */
function mergeOutputs(first, second) {
  if (!first || !second) return first ?? second;
  const systemMessage = [first.systemMessage, second.systemMessage].filter(Boolean).join("\n");
  /** @type {Record<string, any>} */
  const merged = { ...second, ...first, ...(systemMessage ? { systemMessage } : {}) };
  /** @type {string | undefined} */
  const own = first.hookSpecificOutput?.additionalContext;
  /** @type {string | undefined} */
  const rest = second.hookSpecificOutput?.additionalContext;
  if (own && rest) {
    const CUT = " … (cut to fit Claude Code's limit)";
    const room = MAX_CONTEXT - rest.length - 2;
    const fitted = own.length <= room ? own : `${own.slice(0, Math.max(0, room - CUT.length))}${CUT}`;
    merged.hookSpecificOutput = { ...second.hookSpecificOutput, ...first.hookSpecificOutput, additionalContext: `${fitted}\n\n${rest}` };
  }
  return merged;
}

/**
 * UserPromptSubmit: the four commands, or a normal prompt.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
async function promptOutput(sessionId, event) {
  if (typeof event.prompt === "string") {
    const collaborate = COLLABORATE.exec(event.prompt);
    if (collaborate) return startSharing(sessionId, event, collaborate[1] ?? "");
    if (STOP_SHARING.test(event.prompt)) return stopSharing(sessionId);
    // #59: never sent as a step, even while shared: it can carry a code.
    const connect = CONNECT.exec(event.prompt);
    if (connect) return connectCommand(sessionId, event, connect[1] ?? "");
    const ask = ASK_TEAMMATE.exec(event.prompt);
    if (ask) return mergeOutputs(await askCommand(sessionId, event, ask[1] ?? ""), await eventOutput(sessionId, "UserPromptSubmit", event));
  }
  return eventOutput(sessionId, "UserPromptSubmit", event);
}

/**
 * /tap-in:ask-teammate (#11): keep the turn and the host's words, locally,
 * for the PreToolUse hook. Nothing is sent here; the skill has Claude write
 * the brief and call ask_teammate. A shared session sends the prompt as its
 * usual step (eventOutput). #84: a linked host's words may start with a
 * teammate's name (matched on the laptop, teammates.mjs): the brief goes to
 * them, and the rest is the note.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 * @param {string} words what the host typed after the command
 * @returns {Promise<object | null>}
 */
async function askCommand(sessionId, event, words) {
  if (typeof event.prompt_id !== "string") return null;
  // #84: a teammate's or a team's name (never a role, #71) first sends the brief to them; the rest is
  // the note. Several matches: Claude asks the host which one first.
  const named = await askRecipient(words);
  // Kept whole: textCleaner caps raw text safely (head) before redacting it.
  const note = keepAskCommand(sessionId, event.prompt_id, named.note, named.to, { candidates: named.candidates });
  const blocks = named.host ? [block(named.to ? TONE.todo : TONE.warn, named.host)] : [];
  if (note.length > HOST_NOTE_MAX) {
    blocks.push(
      block(TONE.warn, `Your note is over ${HOST_NOTE_MAX} characters`, [
        `Tap In will cut it to ${HOST_NOTE_MAX} for the teammate. Claude reads all of it to write the brief.`,
      ]),
    );
  }
  if (named.claude) return withHostLine("UserPromptSubmit", blocks.join("\n"), named.claude);
  return blocks.length ? { systemMessage: blocks.join("\n") } : null;
}

/**
 * #84: PostToolUse of Claude's question, in a turn waiting for the host to
 * pick a teammate: a /tap-in:collaborate pick starts sharing and sends; a
 * /tap-in:ask-teammate pick is who the brief goes to. Fails open.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 * @returns {Promise<object | null>}
 */
async function picked(sessionId, event) {
  try {
    const pick = takePick(sessionId, event);
    if (!pick) return null;
    if ("failed" in pick) {
      const next =
        pick.kind === "collaborate"
          ? "Sharing did not start. Tell the host to type /tap-in:collaborate with the teammate's full name."
          : "Write the brief anyway if the host still wants it: it goes to no one by name, and the host passes its link on.";
      return withHostLine("PostToolUse", block(TONE.warn, "No teammate was picked", [pick.failed]), `Tap In: no teammate was picked from that question. ${next}`);
    }
    if (pick.kind === "collaborate") return await shareAndSend(sessionId, event, "PostToolUse", pick.to);
    return withHostLine(
      "PostToolUse",
      block(TONE.todo, `Tap In will send this brief to ${teammateLabel(pick.to)}`),
      "Tap In: the host picked the teammate. Now write the brief and call ask_teammate once: Tap In sends it to them.",
    );
  } catch {
    return null;
  }
}

/**
 * The host's line under each prompt while shared (#80). Host only. A small
 * pop of colour (Ali, Dec 11): a green dot and "Tap In" in plain cyan, no
 * bar or bold, so it's quieter than the blocks.
 */
const SHARING_MARKER = `${styled("32", "●")} ${styled("36", "Tap In")} sharing ${styled("2", "· stop with /tap-in:stop-sharing")}`;

/**
 * Any event: send its step if shared; on the host's prompt, show the reminder.
 * @param {string} sessionId
 * @param {string} name
 * @param {Record<string, unknown>} event
 * @returns {Promise<object | null>}
 */
async function eventOutput(sessionId, name, event) {
  // Not shared (or stopped): nothing leaves the laptop.
  const share = liveShare(sessionId);
  if (!share) return null;

  // The /tap-in:collaborate turn's reply only repeats the link: not sent.
  const commandTurn = name === "Stop" && share.command_prompt_id !== undefined && event.prompt_id === share.command_prompt_id;
  const body = stepFor(sessionId, name, commandTurn ? { ...event, last_assistant_message: undefined } : event);
  // #10, #14: ask for answers and steers only where the context reaches the main
  // agent: a subagent's context stays in the subagent (Stage 1).
  const deliver = DELIVERY_EVENTS.has(name) && !event.agent_id;
  // #107: PreToolUse's reply was only read for {"live": false}, which the
  // next hook that waits gets too, so its step goes to the detached sender and
  // Claude doesn't wait for the round trip. record_step takes a late
  // PreToolUse after its PostToolUse as a no-op.
  if (name === "PreToolUse") {
    detached.push({ body, timeoutMs: EVENT_TIMEOUT_MS });
    return null;
  }
  const reply = await post(deliver ? { ...body, deliver: true } : body, EVENT_TIMEOUT_MS);
  // The server ended the share already, e.g. after 60 idle minutes (#43):
  // stop here too, so the host isn't shown a dead link.
  if (reply?.live === false) {
    deleteShare(sessionId);
    return { systemMessage: SERVER_ENDED() };
  }
  // #100: a Write's or Edit's diff and whole file, as its own request, so a
  // failed upload can't lose the step or the delivery. #107: sent by the
  // detached sender once the step is recorded (record_file needs its row), so
  // the upload never holds the hook up.
  const file =
    name === "PostToolUse" && FILE_TOOLS.has(String(event.tool_name)) && shareFiles(sessionId) ? fileChangeFor(sessionId, event) : null;
  if (file) detached.push({ body: file, timeoutMs: FILE_TIMEOUT_MS });
  const delivered = deliver ? deliveryOutput(reply, { cwd: projectRoot(event) }) : null;

  const hostPrompt = name === "UserPromptSubmit" && body.kind === "prompt";
  /** Lines for the host, and context for Claude. */
  const lines = [];
  const context = [];
  if (delivered) {
    // #10, #14: acked once printed (the queue goes out after the output). If
    // the ack is lost, they come again after the lease, marked as possibly
    // seen already.
    detached.push({ body: { action: "ack", session_id: sessionId, claim_id: delivered.claimId }, timeoutMs: ACK_TIMEOUT_MS });
    lines.push(delivered.hostMessage);
    // #78: null for only a refused skill request: a line for the host, nothing for Claude.
    if (delivered.context !== null) context.push(delivered.context);
  }
  // A line on every host prompt while sharing, so the host always knows (Ali,
  // Dec 8). #80: a short marker, not the link (/tap-in:collaborate shows it
  // again), and none under a note or answer, which already names Tap In.
  if (hostPrompt && lines.length === 0) lines.push(SHARING_MARKER);
  // #80: so a Bash call's description says what it changes, for approval
  // cards; #100, Stage 7: so viewers see the task's context with Claude's
  // questions and briefs. #107: once per share, since they stay in the
  // conversation (SessionStart gives them again after a compaction).
  if (hostPrompt && !share.instructed) {
    context.push(INSTRUCTIONS);
    markInstructed(sessionId);
  }

  /** @type {{ systemMessage?: string, hookSpecificOutput?: object }} */
  const output = {};
  if (lines.length) output.systemMessage = lines.join("\n");
  if (context.length) output.hookSpecificOutput = { hookEventName: name, additionalContext: context.join("\n\n") };
  return lines.length || context.length ? output : null;
}

/** @returns {Promise<number>} the exit code: 0, or 2 when the listener wakes Claude (#78) */
async function main() {
  try {
    const name = process.argv[2] ?? "";
    if (name === FINISH_STOP) {
      await finishStops();
      return 0;
    }
    if (name === SEND) {
      await sendAll(await readStdin(SEND_READ_MS));
      return 0;
    }
    const raw = await readStdin(name === "SessionEnd" ? SESSION_END_STDIN_MS : STDIN_TIMEOUT_MS);
    const event = JSON.parse(raw);
    if (event === null || typeof event !== "object") return 0;
    if (name === LISTEN) return await listen(event);
    const output = await handle(name, event);
    // Wait for the write: Node writes to a pipe asynchronously on macOS.
    if (output) await new Promise((resolve) => process.stdout.write(JSON.stringify(output), () => resolve(undefined)));
    // #107: only now, after the output, what's queued goes out (the ack last).
    await sendDetached(detached);
  } catch {
    // Fail open: print nothing.
  }
  return 0;
}

process.exit(await main());
