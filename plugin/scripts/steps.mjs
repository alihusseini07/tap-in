// @ts-check
// What one hook event sends while a session is shared (#5, #6): a step built
// on the host's laptop from an allowed list of fields. Used by hook.mjs.
// Plans: docs/plans/2026-12-08-5-log-steps.md, docs/plans/2026-12-08-6-redact-secrets.md.
//
// Sent: a one-line summary ("Reading `src/signup.tsx`", "Running `npm test`"),
// a count-only result ("3 lines", a file change's "+24 −6" (#57)), ids and
// the duration; and as `content`, the host's prompt, Bash output, a failed
// tool's error text and Claude's final reply.
// Path fields are relative to the project, or the file name only.
// Every value taken from the event goes through the redactor (redact.mjs)
// first, so secrets arrive as [REDACTED]. If redaction fails, the step is
// sent without any of them (fail closed).
// Never sent here: file bodies (Read, Write, Edit), other tools' input and
// output, Claude's text between actions, <task-notification> text or the
// transcript. #100: a Write's or Edit's file change (its redacted diff and
// whole file) is built separately, by files.mjs, and sent as its own request.
// A new event field stays local until someone adds it here.

import { homedir } from "node:os";
import { basename, isAbsolute, relative, resolve } from "node:path";
import { head, knownValues, redact, redactLines } from "./redact.mjs";
import { ASK_TOOL, SET_CONTEXT_TOOL, SET_PROMPT_TOOL, readDeviceKey } from "./share.mjs";
import { cut, cutBlock, str } from "./text.mjs";

// The text helpers live in text.mjs (#59), re-exported for this file's callers.
export { cut, cutBlock, str };

/** Longest summary or result sent (the table allows 500). */
/** Longest prompt, output or error text sent as content. */
const MAX_CONTENT = 4000;
/** Longest reply sent as content (the table allows 10,000). */
const MAX_REPLY = 8000;
/** Raw text looked at before redacting: enough for any field, and fast. */
const MAX_RAW = 16000;
/** Tools whose error text can quote the file text being written (#6, audit). */
const FILE_WRITERS = new Set(["Write", "Edit", "MultiEdit", "NotebookEdit"]);

/**
 * The host's home folder shown as ~, so commands, output, prompts and replies
 * don't carry the username (#6, audit). Only a whole path part matches:
 * /Users/ali doesn't touch /Users/alice.
 */
function tildeHome(/** @type {string} */ text) {
  const home = homedir();
  if (home.length < 2 || !text.includes(home)) return text;
  const escaped = home.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text.replace(new RegExp(String.raw`${escaped}(?=$|[/\s"'\x60:;,)\]])`, "g"), "~");
}

/**
 * Turns raw event text into text safe to send. Returns null for nothing, and
 * in "fail closed" mode (no redactor), where every event value is dropped.
 * @typedef {(text: string | null) => string | null} Clean
 */

/**
 * The redactor for one event: patterns plus the values it can see locally
 * (the project's .env files, secret-named environment variables, and #59's
 * device key), loaded the first time it's needed.
 * @param {Record<string, unknown>} event
 * @returns {(text: string) => string}
 */
function redactorFor(event) {
  /** @type {string[] | null} */
  let known = null;
  return (text) => redact(text, (known ??= withDeviceKey(knownValues(projectDir(event.cwd), process.env))));
}

/** #59: the device key is hidden wherever it shows up, like a .env value. */
function withDeviceKey(/** @type {string[]} */ known) {
  const key = readDeviceKey();
  return key ? [...known, key] : known;
}

/**
 * The same redaction for text that isn't from a hook event: ask_teammate's
 * brief (#8). Patterns, the project's .env values and secret-named
 * environment variables become [REDACTED], then the home folder becomes ~.
 * @param {string | null | undefined} cwd the project folder
 * @returns {(text: string) => string}
 */
export function textCleaner(cwd) {
  const scrub = redactorFor({ cwd });
  return (text) => tildeHome(scrub(head(text, MAX_RAW)));
}

/**
 * #100: the redaction for a whole file's text (files.mjs): the same rules
 * and known values as a step's, with every line kept in place, then the home
 * folder as ~. Returns null when the lines couldn't be kept: send no text.
 * @param {unknown} cwd the project folder
 * @returns {(text: string) => string | null}
 */
export function fileCleaner(cwd) {
  /** @type {string[] | null} */
  let known = null;
  return (text) => {
    const out = redactLines(text, (known ??= withDeviceKey(knownValues(projectDir(cwd), process.env))));
    return out === null ? null : tildeHome(out);
  };
}

/**
 * A path as viewers may see it: relative to the project when inside it,
 * otherwise the file name only (an absolute path carries the host's username).
 * Without a project folder, the file name only.
 * @param {string} path
 * @param {string | null} cwd
 */
export function shownPath(path, cwd) {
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
export function projectDir(cwd) {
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
 * @param {Clean} clean
 */
function toolSummary(tool, input, cwd, clean) {
  const path = (/** @type {string} */ key) => {
    const value = str(input[key]);
    const shown = value ? clean(shownPath(value, cwd)) : null;
    return shown ? `\`${cut(shown, 120)}\`` : null;
  };
  const text = (/** @type {string} */ key, max = 150) => {
    const value = clean(str(input[key]));
    return value ? cut(value, max) : null;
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
      // The command itself (#6), else Claude's plain-English description.
      const command = text("command", 180);
      if (command) return `Running \`${command}\``;
      const description = text("description");
      return description ? `Running: ${description}` : "Running a command";
    }
    case "Grep": {
      const pattern = text("pattern", 100);
      const where = path("path");
      const what = pattern ? `Searching the code for \`${pattern}\`` : "Searching the code";
      return where ? `${what} in ${where}` : what;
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
        host = clean(new URL(str(input.url) ?? "").host || null);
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
    // Tap In's own tools (#8). Not the brief: the decision row carries it.
    // Not who it's for either: Claude picks the role, nobody is sent
    // anything, and the page doesn't show it (#88).
    case ASK_TOOL:
      return "Writing a decision brief";
    case SET_PROMPT_TOOL:
      return "Changing when Tap In asks the host";
    // #100, Stage 7: not the context itself; questions and briefs carry it.
    case SET_CONTEXT_TOOL:
      return "Updating the context for viewers";
  }
  const mcp = /^mcp__(.+)__([^_].*)$/.exec(tool);
  if (mcp) return `Using \`${cut(mcp[2] ?? "", 60)}\` (\`${cut(mcp[1] ?? "", 60)}\`)`;
  return `Using \`${cut(tool, 60)}\``;
}

/** "1 line", "2 lines". */
function count(/** @type {number} */ n, /** @type {string} */ noun) {
  return `${n} ${noun}${n === 1 ? "" : "s"}`;
}

/** A text's lines, not counting a final newline as one (#5, Stage 1). */
function lineCount(/** @type {string} */ text) {
  return text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/**
 * A file change's "+N −M" from Edit's or Write's structuredPatch (#57): lines
 * starting "+" and "-", across every hunk. Built from the two counts only, so
 * none of the patch's text is sent. Undefined for a missing, empty or
 * malformed patch.
 * @param {unknown} patch
 */
function patchCounts(patch) {
  if (!Array.isArray(patch) || patch.length === 0) return undefined;
  let added = 0;
  let removed = 0;
  for (const hunk of patch) {
    const lines = hunk !== null && typeof hunk === "object" ? /** @type {Record<string, unknown>} */ (hunk).lines : undefined;
    if (!Array.isArray(lines)) return undefined;
    for (const line of lines) {
      if (typeof line !== "string") return undefined;
      if (line.startsWith("+")) added += 1;
      else if (line.startsWith("-")) removed += 1;
    }
  }
  return `+${added} −${removed}`;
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
    return count(lineCount(content), "line");
  }
  // Lines added and removed (#57). A change held for the host's review
  // (`staged`) didn't happen, so it has none.
  if (tool === "Write" || tool === "Edit" || tool === "MultiEdit") {
    if (r.staged === true) return undefined;
    // A new file's patch is empty, so count what was written.
    if (tool === "Write" && r.type === "create") {
      return typeof r.content === "string" ? `+${lineCount(r.content)}` : undefined;
    }
    // An overwrite with an empty patch has no counts: "+N" would read as a new file.
    if (tool === "Write" && r.type !== "update") return undefined;
    return patchCounts(r.structuredPatch);
  }
  if (tool === "Grep" && typeof r.numMatches === "number") return count(r.numMatches, "match");
  if ((tool === "Glob" || tool === "Grep") && typeof r.numFiles === "number") {
    return count(r.numFiles, "file") + (r.truncated === true ? "+" : "");
  }
  return undefined;
}

/**
 * A failed tool's result: the exit code if the error starts with one. The
 * error text goes separately, redacted, as content (toolContent).
 * @param {Record<string, unknown>} event
 */
function failureResult(event) {
  if (event.is_interrupt === true) return "Interrupted";
  const exit = /^Exit code (\d{1,3})\b/.exec(typeof event.error === "string" ? event.error : "");
  return exit ? `Failed (exit ${exit[1]})` : "Failed";
}

/**
 * A finished tool's content: Bash output, or a failed tool's error text.
 * Every other tool's output stays local.
 * @param {string} name PostToolUse or PostToolUseFailure
 * @param {string} tool
 * @param {Record<string, unknown>} event
 */
function toolContent(name, tool, event) {
  // A failed Write or Edit can quote the text it was writing, which stays local.
  if (name === "PostToolUseFailure") return FILE_WRITERS.has(tool) ? null : str(event.error);
  const r = event.tool_response;
  if (tool !== "Bash" || r === null || typeof r !== "object") return null;
  const { stdout, stderr } = /** @type {Record<string, unknown>} */ (r);
  const out = typeof stdout === "string" ? stdout : "";
  const err = typeof stderr === "string" ? stderr : "";
  return str(out && err && !out.endsWith("\n") ? `${out}\n${err}` : out + err);
}

/** A reply's first line, without Markdown heading or list marks, for its summary. */
function firstLine(/** @type {string} */ text) {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return line.replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|>\s*)/, "");
}

/**
 * What one event sends while shared (#5, #6). Built from an allowed list of
 * fields, so a new event field stays local until someone chooses to send it.
 * Every value from the event is redacted first; if redaction throws, the step
 * is sent with none of them (fail closed).
 * @param {string} sessionId
 * @param {string} name
 * @param {Record<string, unknown>} event
 * @param {(text: string) => string} [scrub] the redactor; tests pass one that throws
 */
export function stepFor(sessionId, name, event, scrub = redactorFor(event)) {
  try {
    // Redact first: a known .env value can hold the home folder itself.
    return buildStep(sessionId, name, event, (text) => (text ? tildeHome(scrub(head(text, MAX_RAW))) : null));
  } catch {
    return buildStep(sessionId, name, event, () => null);
  }
}

/**
 * How a turn Tap In's listener woke starts (#78, Stage 1): Claude Code's
 * task notification with hooks.json's rewakeSummary. Kept equal to it by a
 * test.
 */
export const WAKE_SUMMARY = "Tap In: the live page woke Claude";
const WAKE_NOTIFICATION = `<task-notification>\n<summary>${WAKE_SUMMARY}</summary>`;

/**
 * @param {string} sessionId
 * @param {string} name
 * @param {Record<string, unknown>} event
 * @param {Clean} clean
 */
function buildStep(sessionId, name, event, clean) {
  /** @type {Record<string, unknown>} */
  const body = { action: "event", session_id: sessionId, hook_event_name: name };
  for (const key of ["tool_use_id", "tool_name", "agent_id", "prompt_id"]) {
    const value = event[key];
    if (typeof value === "string" && value.length > 0 && value.length <= 100) body[key] = value;
  }
  const tool = typeof body.tool_name === "string" ? body.tool_name : "a tool";

  if (name === "UserPromptSubmit") {
    // Claude Code's own prompt when a background task finishes (#5, Stage 1),
    // or when Tap In's listener woke Claude (#78). Its text stays local.
    const notice = typeof event.prompt === "string" && event.prompt.trimStart().startsWith("<task-notification>");
    if (notice) {
      body.kind = "notice";
      body.summary = /** @type {string} */ (event.prompt).trimStart().startsWith(WAKE_NOTIFICATION)
        ? "The live page woke Claude"
        : "A background task finished";
      return body;
    }
    const prompt = clean(str(event.prompt));
    body.kind = "prompt";
    body.summary = prompt ? cut(prompt) || "Host sent a prompt" : "Host sent a prompt";
    if (prompt) body.content = cutBlock(prompt, MAX_CONTENT);
    return body;
  }

  if (name === "PreToolUse" || name === "PostToolUse" || name === "PostToolUseFailure") {
    const input = event.tool_input !== null && typeof event.tool_input === "object" ? event.tool_input : {};
    const cwd = projectDir(event.cwd);
    body.summary = cut(toolSummary(tool, /** @type {Record<string, unknown>} */ (input), cwd, clean));
    if (name !== "PreToolUse") {
      const result = name === "PostToolUse" ? toolResult(tool, event.tool_response) : failureResult(event);
      if (result) body.result = cut(result);
      const ms = event.duration_ms;
      if (typeof ms === "number" && Number.isInteger(ms) && ms >= 0) body.duration_ms = ms;
      const content = clean(toolContent(name, tool, event));
      if (content) body.content = cutBlock(content, MAX_CONTENT);
    }
    return body;
  }

  if (name === "Stop") {
    // Claude's final reply for the turn (#6). No text, no reply step.
    const text = str(event.last_assistant_message);
    if (!text) return body;
    const reply = clean(text);
    body.kind = "reply";
    body.summary = (reply && cut(firstLine(reply))) || "Claude replied";
    if (reply) body.content = cutBlock(reply, MAX_REPLY);
  }
  return body;
}
