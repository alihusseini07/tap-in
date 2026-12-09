// @ts-check
// What one hook event sends while a session is shared (#5): a step built on
// the host's laptop from an allowed list of fields. Used by hook.mjs.
// Plan: docs/plans/2026-12-08-5-log-steps.md.
//
// Until redaction exists (#6): a one-line summary ("Reading `src/signup.tsx`",
// "Running: <Claude's description>"), a count-only result, ids and the
// duration. Path fields are relative to the project, or the file name only.
// Never prompt text, raw commands, Grep patterns, file bodies, tool output,
// error text, replies or the transcript. Claude's free text (Bash and subagent
// descriptions, WebSearch queries, Glob patterns, Skill names) goes as written.
// A new event field stays local until someone adds it here.

import { homedir } from "node:os";
import { basename, isAbsolute, relative, resolve } from "node:path";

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
export function stepFor(sessionId, name, event) {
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
