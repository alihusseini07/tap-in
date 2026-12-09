// @ts-check
// Tap In hook script: one script for every hook event (decided in #1).
// Run by scripts/hook.sh with the event name as the first argument.
//
// Contract with Claude Code: event JSON on stdin; exit 0; stdout is either
// empty or a single JSON object for Claude Code to apply.
//
// Rules (CLAUDE.md; plans: docs/plans/2026-12-08-4-collaborate.md and
// docs/plans/2026-12-08-5-log-steps.md):
// - Nothing is sent until the host runs /collaborate. Sharing is a local file
//   per session (sharingDir()); without it a hook returns before any network
//   call. The only exception: when a session that was shared is resumed or
//   cleared, its share is stopped on the server (session id only).
// - The host starts and stops sharing by typing /tap-in:collaborate or
//   /tap-in:stop-sharing. UserPromptSubmit sees the command before the skill
//   runs. It fires for prompts the host submits, and for Claude Code's own
//   <task-notification> prompts, which can't match the anchored commands, so
//   Claude can't start sharing.
// - While shared, each event sends only the step that stepFor (steps.mjs)
//   builds from an allowed list of fields, with secrets redacted on the
//   laptop (redact.mjs, #6): a one-line summary, a count-only result, ids,
//   the duration, and for prompts, Bash output, errors and Claude's reply,
//   the text. See steps.mjs for what is never sent. /tap-in:collaborate also
//   sends the project's folder name, redacted.
// - Fail open: on any error, print nothing (or a short message) and exit 0.
//   Tap In must never block or break the host's session.
// - No npm dependencies: installed plugins get no `npm install`.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { redact } from "./redact.mjs";
import { stepFor } from "./steps.mjs";

/** Longest we wait for stdin before giving up (ms). Hooks must stay fast. */
const STDIN_TIMEOUT_MS = 2000;
/** Longest an event POST may take. Hooks time out at 10 s (hooks.json). */
const EVENT_TIMEOUT_MS = 3000;
/** Longest starting or stopping may take (the first call can be a cold start). */
const COMMAND_TIMEOUT_MS = 6000;

/** The local stack's function, used until the host sets server_url (#32 sets a hosted default). */
const DEFAULT_SERVER_URL = "http://127.0.0.1:54321/functions/v1/hook";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLLABORATE = /^\s*\/tap-in:collaborate(\s|$)/;
const STOP_SHARING = /^\s*\/tap-in:stop-sharing(\s|$)/;

/**
 * What's stored while a session is shared. `stop_pending` means sharing was
 * stopped here but the server hasn't confirmed the links are off yet: nothing
 * more is sent, and /tap-in:stop-sharing retries it. `command_prompt_id` is
 * the /tap-in:collaborate prompt's turn, whose reply (Claude repeating the
 * link) isn't sent.
 * @typedef {{ url: string, pid: string | null, started_at: string, stop_pending?: boolean, command_prompt_id?: string }} Share
 */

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

/** Where Tap In keeps its local files. TAP_IN_HOME is for tests. */
function tapInDir() {
  return process.env.TAP_IN_HOME || join(homedir(), ".claude", "tap-in");
}

/** Where "this session is shared" files live. */
function sharingDir() {
  return join(tapInDir(), "sharing");
}

/** Only UUID-shaped ids are used, so an id can never point outside the folder. */
function sharePath(/** @type {string} */ sessionId) {
  return join(sharingDir(), `${sessionId}.json`);
}

/** The stored share, live or stop-pending. @returns {Share | null} */
function readShare(/** @type {string} */ sessionId) {
  try {
    return JSON.parse(readFileSync(sharePath(sessionId), "utf8"));
  } catch {
    return null;
  }
}

/** The share only if it's live: events are sent and the reminder shows. */
function liveShare(/** @type {string} */ sessionId) {
  const share = readShare(sessionId);
  return share && !share.stop_pending ? share : null;
}

/** Session ids with a stored share, live or stop-pending. */
function storedShareIds() {
  return safeReaddir(sharingDir())
    .map((file) => file.replace(/\.json$/, ""))
    .filter((id) => UUID.test(id));
}

function writeShare(/** @type {string} */ sessionId, /** @type {Share} */ share) {
  mkdirSync(sharingDir(), { recursive: true, mode: 0o700 });
  writeFileSync(sharePath(sessionId), JSON.stringify(share), { mode: 0o600 });
}

function deleteShare(/** @type {string} */ sessionId) {
  rmSync(sharePath(sessionId), { force: true });
}

/**
 * POST one request to the Edge Function. Returns its JSON reply, or null if
 * the server is unreachable, slow, or says no.
 * @param {Record<string, unknown>} body
 * @param {number} timeoutMs
 * @returns {Promise<Record<string, unknown> | null>}
 */
async function post(body, timeoutMs) {
  try {
    const res = await fetch(process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL || DEFAULT_SERVER_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    const reply = await res.json();
    return reply !== null && typeof reply === "object" ? reply : null;
  } catch {
    return null;
  }
}

/**
 * Stop a share: mark it stop-pending first (so nothing more is sent, even if
 * the server is down), then turn the links off on the server. Only a
 * confirmed stop deletes the file; otherwise it stays pending for a retry.
 * @returns {Promise<boolean>} whether the server confirmed
 */
async function stopShare(/** @type {string} */ sessionId) {
  const share = readShare(sessionId);
  if (share && !share.stop_pending) writeShare(sessionId, { ...share, stop_pending: true });
  const reply = await post({ action: "stop", session_id: sessionId }, COMMAND_TIMEOUT_MS);
  if (reply === null) return false;
  deleteShare(sessionId);
  return true;
}

const LINKS_MAY_STILL_OPEN =
  "but couldn't reach its server to turn the links off, so they may still open. Run /tap-in:stop-sharing to turn them off.";

/**
 * A message for the host, plus the same news for Claude, so the skill can
 * repeat it. For other events, the message only.
 * @param {string} name
 * @param {string} message
 */
function tell(name, message) {
  if (name !== "UserPromptSubmit") return { systemMessage: message };
  return {
    systemMessage: message,
    hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: message },
  };
}

/**
 * /tap-in:collaborate: start sharing (or show the link if already sharing).
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
async function startSharing(sessionId, event) {
  const project = typeof event.cwd === "string" ? redact(basename(event.cwd)) : undefined;
  const reply = await post({ action: "start", session_id: sessionId, project }, COMMAND_TIMEOUT_MS);
  const url = reply?.url;
  if (typeof url !== "string" || !/^https?:\/\//.test(url)) {
    // Already sharing: the server is unreachable now, but the share stands.
    const share = liveShare(sessionId);
    if (share) {
      return tell(
        "UserPromptSubmit",
        `Tap In is already sharing this session: ${share.url} · Stop with /tap-in:stop-sharing (Tap In couldn't reach its server just now.)`,
      );
    }
    return tell(
      "UserPromptSubmit",
      "Tap In couldn't reach its server, so sharing did not start. Nothing from this session was shared. Try /tap-in:collaborate again.",
    );
  }
  /** @type {Share} */
  const share = { url, pid: process.env.CLAUDE_PID || null, started_at: new Date().toISOString() };
  if (typeof event.prompt_id === "string") share.command_prompt_id = event.prompt_id;
  writeShare(sessionId, share);
  return tell(
    "UserPromptSubmit",
    `Tap In is sharing this session. Anyone with this link can watch and steer: ${url} · Prompts, commands, command output and Claude's replies are shared, with secrets redacted. · Stop with /tap-in:stop-sharing`,
  );
}

/**
 * /tap-in:stop-sharing: stop this session's share, and retry every stop the
 * server hasn't confirmed yet (including ones left by resume or /clear,
 * whose session ids differ from this one).
 */
async function stopSharing(/** @type {string} */ sessionId) {
  const targets = storedShareIds().filter((id) => id === sessionId || readShare(id)?.stop_pending);
  if (targets.length === 0) {
    return tell("UserPromptSubmit", "Tap In isn't sharing this session, so there was nothing to stop.");
  }
  // In parallel, so a slow server can't push the hook past its 10 s timeout.
  const confirmed = (await Promise.all(targets.map(stopShare))).every(Boolean);
  return tell(
    "UserPromptSubmit",
    confirmed
      ? "Tap In stopped sharing. Its links no longer open, and nothing more is sent."
      : `Tap In stopped sending from this session, ${LINKS_MAY_STILL_OPEN}`,
  );
}

/**
 * SessionStart: a resumed or cleared session stops sharing (Ali, Dec 8).
 * - resume (also --continue) keeps the session id, so its own share is found;
 * - /clear gives a new id, so shares from the same Claude Code process
 *   (CLAUDE_PID) are found instead.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
async function sessionStart(sessionId, event) {
  if (event.source === "resume" && liveShare(sessionId)) {
    const confirmed = await stopShare(sessionId);
    const message = confirmed
      ? "Tap In stopped sharing this session when it was resumed. Run /tap-in:collaborate to share it again."
      : `Tap In stopped sending from this session when it was resumed, ${LINKS_MAY_STILL_OPEN}`;
    // Claude Code doesn't show SessionStart's systemMessage on resume (#4,
    // Stage 4), so the next prompt shows it too.
    writeNotice(sessionId, message);
    return tell("SessionStart", message);
  }
  if (event.source === "clear" && process.env.CLAUDE_PID) {
    const ids = storedShareIds().filter((id) => id !== sessionId && liveShare(id)?.pid === process.env.CLAUDE_PID);
    if (ids.length === 0) return null;
    const confirmed = (await Promise.all(ids.map(stopShare))).every(Boolean);
    return tell(
      "SessionStart",
      confirmed
        ? "Tap In stopped sharing because the conversation was cleared. Run /tap-in:collaborate to share the new one."
        : `Tap In stopped sending because the conversation was cleared, ${LINKS_MAY_STILL_OPEN}`,
    );
  }
  return null;
}

/** A one-time message for the host, shown with the session's next prompt. */
function noticePath(/** @type {string} */ sessionId) {
  return join(tapInDir(), "notices", `${sessionId}.txt`);
}

function writeNotice(/** @type {string} */ sessionId, /** @type {string} */ message) {
  try {
    mkdirSync(dirname(noticePath(sessionId)), { recursive: true, mode: 0o700 });
    writeFileSync(noticePath(sessionId), message, { mode: 0o600 });
  } catch {
    // Only a message: losing it must not stop the hook.
  }
}

/** Read and delete the session's notice. @returns {string | null} */
function takeNotice(/** @type {string} */ sessionId) {
  try {
    const message = readFileSync(noticePath(sessionId), "utf8");
    rmSync(noticePath(sessionId), { force: true });
    return message;
  } catch {
    return null;
  }
}

/** @returns {string[]} */
function safeReaddir(/** @type {string} */ dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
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

  if (name === "SessionStart") {
    const output = await sessionStart(sessionId, event);
    if (output) return output;
  }

  if (name === "UserPromptSubmit") {
    const notice = takeNotice(sessionId);
    const output = await promptOutput(sessionId, event);
    if (!notice) return output;
    /** @type {{ systemMessage?: string }} */
    const merged = output ?? {};
    return { ...merged, systemMessage: merged.systemMessage ? `${notice}\n${merged.systemMessage}` : notice };
  }

  return eventOutput(sessionId, name, event);
}

/**
 * UserPromptSubmit: the two commands, or a normal prompt.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 */
async function promptOutput(sessionId, event) {
  if (typeof event.prompt === "string") {
    if (COLLABORATE.test(event.prompt)) return startSharing(sessionId, event);
    if (STOP_SHARING.test(event.prompt)) return stopSharing(sessionId);
  }
  return eventOutput(sessionId, "UserPromptSubmit", event);
}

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
  await post(body, EVENT_TIMEOUT_MS);

  // A reminder on every host prompt while sharing (Ali, Dec 8). Host only.
  if (name === "UserPromptSubmit" && body.kind === "prompt") {
    return { systemMessage: `Tap In is sharing this session: ${share.url} · Stop with /tap-in:stop-sharing` };
  }
  return null;
}

async function main() {
  try {
    const raw = await readStdin();
    const event = JSON.parse(raw);
    if (event === null || typeof event !== "object") return;
    const output = await handle(process.argv[2] ?? "", event);
    if (output) process.stdout.write(JSON.stringify(output));
  } catch {
    // Fail open: print nothing.
  }
}

await main();
process.exit(0);
