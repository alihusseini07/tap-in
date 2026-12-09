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
// - Until redaction exists (#6), each event sends a step built here from an
//   allowed list of fields (stepFor): a one-line summary such as "Reading
//   `src/signup.tsx`", a count-only result, ids and the duration. Paths are
//   relative to the project, or the file name only. /tap-in:collaborate also
//   sends the project's folder name. Never prompt text, raw commands, Grep
//   patterns, file bodies, tool output, error text, replies or the
//   transcript. Claude's free text (Bash and subagent descriptions, WebSearch
//   queries, Glob patterns, Skill names) goes as written until #6.
// - Fail open: on any error, print nothing (or a short message) and exit 0.
//   Tap In must never block or break the host's session.
// - No npm dependencies: installed plugins get no `npm install`.

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";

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
 * more is sent, and /tap-in:stop-sharing retries it.
 * @typedef {{ url: string, pid: string | null, started_at: string, stop_pending?: boolean }} Share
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

/** Longest summary or result sent (the table allows 500). */
const MAX_LINE = 200;

/** A trimmed string field, or null. */
function str(/** @type {unknown} */ value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Cut to `max` characters, ending with an ellipsis when cut. */
function cut(/** @type {string} */ text, max = MAX_LINE) {
  const line = text.replace(/\s+/g, " ");
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/**
 * A path as viewers may see it: relative to the project when inside it,
 * otherwise the file name only (an absolute path carries the host's username).
 * Without a project folder, the file name only.
 * @param {string} path
 * @param {string | null} cwd
 */
function shownPath(path, cwd) {
  if (!cwd) return basename(path) || ".";
  const full = resolve(cwd, path);
  const rel = relative(cwd, full);
  if (rel === "") return ".";
  if (rel.startsWith("..") || isAbsolute(rel)) return basename(full);
  return rel;
}

/**
 * The session's folder, if paths may be shown relative to it. A folder at the
 * root, one level below it, or above the home folder (`/`, `/Users`) would
 * leave the username in relative paths, so those count as none.
 * @param {unknown} cwd
 * @returns {string | null}
 */
function projectDir(cwd) {
  if (typeof cwd !== "string" || !isAbsolute(cwd)) return null;
  const dir = resolve(cwd);
  if (dir.split(/[\\/]/).filter(Boolean).length < 2) return null;
  const toHome = relative(dir, homedir());
  if (toHome !== "" && !toHome.startsWith("..") && !isAbsolute(toHome)) return null;
  return dir;
}

/**
 * The one-line summary of a tool call, from an allowed list of fields only.
 * @param {string} tool
 * @param {Record<string, unknown>} input
 * @param {string | null} cwd
 */
function toolSummary(tool, input, cwd) {
  const path = (/** @type {string} */ key) => {
    const value = str(input[key]);
    return value ? `\`${cut(shownPath(value, cwd), 120)}\`` : null;
  };
  const text = (/** @type {string} */ key) => {
    const value = str(input[key]);
    return value ? cut(value, 150) : null;
  };
  switch (tool) {
    case "Read":
      return `Reading ${path("file_path") ?? "a file"}`;
    case "Write":
      return `Writing ${path("file_path") ?? "a file"}`;
    case "Edit":
    case "MultiEdit":
      return `Editing ${path("file_path") ?? "a file"}`;
    case "NotebookEdit":
      return `Editing ${path("notebook_path") ?? "a notebook"}`;
    case "Bash": {
      // Claude's plain-English description, never the command (#6).
      const description = text("description");
      return description ? `Running: ${description}` : "Running a command";
    }
    case "Grep": {
      // The pattern stays local: it can be the secret being searched for.
      const where = path("path");
      return where ? `Searching the code in ${where}` : "Searching the code";
    }
    case "Glob": {
      // An absolute path inside braces ({/a,/b}/*.ts) isn't cut like a path.
      const raw = str(input.pattern);
      if (raw && /[{,]\s*[/~]/.test(raw)) return "Finding files";
      const pattern = path("pattern");
      return pattern ? `Finding files matching ${pattern}` : "Finding files";
    }
    case "WebSearch": {
      const query = text("query");
      return query ? `Searching the web for "${query}"` : "Searching the web";
    }
    case "WebFetch": {
      // The host only: paths and query strings can carry tokens.
      let host = null;
      try {
        host = new URL(str(input.url) ?? "").host || null;
      } catch {
        // Not a URL.
      }
      return host ? `Fetching ${host}` : "Fetching a web page";
    }
    case "Task":
    case "Agent": {
      const description = text("description");
      return description ? `Starting a subagent: ${description}` : "Starting a subagent";
    }
    case "Skill": {
      const skill = text("skill");
      return skill ? `Using the \`${skill}\` skill` : "Using a skill";
    }
    case "TodoWrite":
      return "Updating the to-do list";
    case "AskUserQuestion":
      return "Asking the host a question";
    case "ToolSearch":
      return "Loading a tool";
  }
  const mcp = /^mcp__(.+)__([^_].*)$/.exec(tool);
  if (mcp) return `Using \`${cut(mcp[2] ?? "", 60)}\` (\`${cut(mcp[1] ?? "", 60)}\`)`;
  return `Using \`${cut(tool, 60)}\``;
}

/** "1 line", "2 lines". */
function count(/** @type {number} */ n, /** @type {string} */ noun) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/**
 * A short, count-only result for a finished tool, or undefined.
 * @param {string} tool
 * @param {unknown} response
 */
function toolResult(tool, response) {
  if (response === null || typeof response !== "object") return undefined;
  const r = /** @type {Record<string, unknown>} */ (response);
  if (tool === "Read") {
    const file = /** @type {Record<string, unknown> | undefined} */ (r.file);
    const content = file?.content;
    if (typeof content !== "string") return undefined;
    // numLines counts a final newline as a line (#5, Stage 1), so count here.
    const lines = content === "" ? 0 : content.split("\n").length - (content.endsWith("\n") ? 1 : 0);
    return count(lines, "line");
  }
  if (tool === "Grep" && typeof r.numMatches === "number") return count(r.numMatches, "match");
  if ((tool === "Glob" || tool === "Grep") && typeof r.numFiles === "number") {
    return count(r.numFiles, "file") + (r.truncated === true ? "+" : "");
  }
  return undefined;
}

/**
 * A failed tool's result: the exit code if the error starts with one. The
 * error text itself stays local.
 * @param {Record<string, unknown>} event
 */
function failureResult(event) {
  if (event.is_interrupt === true) return "Interrupted";
  const exit = /^Exit code (\d{1,3})\b/.exec(typeof event.error === "string" ? event.error : "");
  return exit ? `Failed (exit ${exit[1]})` : "Failed";
}

/**
 * What one event sends while shared (#5). Built from an allowed list of
 * fields, so a new event field stays local until someone chooses to send it.
 * No raw content until redaction (#6).
 * @param {string} sessionId
 * @param {string} name
 * @param {Record<string, unknown>} event
 */
function stepFor(sessionId, name, event) {
  /** @type {Record<string, unknown>} */
  const body = { action: "event", session_id: sessionId, hook_event_name: name };
  for (const key of ["tool_use_id", "tool_name", "agent_id", "prompt_id"]) {
    const value = event[key];
    if (typeof value === "string" && value.length > 0 && value.length <= 100) body[key] = value;
  }

  if (name === "UserPromptSubmit") {
    // Claude Code's own prompt when a background task finishes (#5, Stage 1).
    const notice = typeof event.prompt === "string" && event.prompt.trimStart().startsWith("<task-notification>");
    body.kind = notice ? "notice" : "prompt";
    body.summary = notice ? "A background task finished" : "Host sent a prompt";
    return body;
  }

  if (name === "PreToolUse" || name === "PostToolUse" || name === "PostToolUseFailure") {
    const tool = typeof body.tool_name === "string" ? body.tool_name : "a tool";
    const input = event.tool_input !== null && typeof event.tool_input === "object" ? event.tool_input : {};
    const cwd = projectDir(event.cwd);
    body.summary = cut(toolSummary(tool, /** @type {Record<string, unknown>} */ (input), cwd));
    if (name !== "PreToolUse") {
      const result = name === "PostToolUse" ? toolResult(tool, event.tool_response) : failureResult(event);
      if (result) body.result = cut(result);
      const ms = event.duration_ms;
      if (typeof ms === "number" && Number.isInteger(ms) && ms >= 0) body.duration_ms = ms;
    }
  }
  return body;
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
  const project = typeof event.cwd === "string" ? basename(event.cwd) : undefined;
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
  writeShare(sessionId, { url, pid: process.env.CLAUDE_PID || null, started_at: new Date().toISOString() });
  return tell(
    "UserPromptSubmit",
    `Tap In is sharing this session. Anyone with this link can watch and steer: ${url} · Stop with /tap-in:stop-sharing`,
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

  const body = stepFor(sessionId, name, event);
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
