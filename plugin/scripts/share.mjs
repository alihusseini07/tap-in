// @ts-check
// Local state and the server call, shared by the hook script (hook.mjs) and
// the MCP server (mcp.mjs, #8). Nothing here runs on import.
//
// - Sharing is on while a share file exists for the session (#4):
//   ~/.claude/tap-in/sharing/<session_id>.json. TAP_IN_HOME overrides the
//   folder in tests.
// - A call file per ask_teammate call (#8): calls/<tool_use_id>.json. The
//   PreToolUse hook writes the session id there, because the MCP server's
//   CLAUDE_CODE_SESSION_ID goes stale after /clear (#8, Stage 1). The server
//   adds what it sent, for the PostToolUse hook's line to the host.
// - A command file per session (#11): commands/<session_id>.json. The host's
//   latest /tap-in:ask-teammate turn and their note, so the PreToolUse hook
//   can mark an ask_teammate call in that turn as the host's.
// - settings.json (#8): when Tap In forces the host's permission prompt for
//   ask_teammate ("start" or "always").
// - device.json (#59): the device key that links this Claude Code to the
//   host's Tap In account, made by /tap-in:connect. The server keeps only
//   its hash; `start` sends it so the session records its host.

import { randomBytes } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { redact } from "./redact.mjs";
import { TONE, block, bold, dim, viewerName } from "./text.mjs";

/** Longest starting or stopping may take (the first call can be a cold start). */
export const COMMAND_TIMEOUT_MS = 6000;

/**
 * The hosted hook function (#32), used until the host sets server_url. Hooks
 * never see plugin.json's default (#1), so it's repeated here; a test keeps
 * the two the same.
 */
const DEFAULT_SERVER_URL = "https://felvhjsudefownltvgub.supabase.co/functions/v1/hook";

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The plugin's MCP tools, as hooks see them (server "tapin", #8). */
export const ASK_TOOL = "mcp__plugin_tap-in_tapin__ask_teammate";
export const SET_PROMPT_TOOL = "mcp__plugin_tap-in_tapin__set_ask_prompt";
/** #100, Stage 7: the context Claude keeps for viewers' questions and briefs. */
export const SET_CONTEXT_TOOL = "mcp__plugin_tap-in_tapin__set_context";
/** #71: let someone else open a live session, or anyone; the host is asked every time. */
export const SHARE_TOOL = "mcp__plugin_tap-in_tapin__share_with";

/**
 * What's stored while a session is shared. `stop_pending` means sharing was
 * stopped here but the server hasn't confirmed the links are off yet: nothing
 * more is sent, and /tap-in:stop-sharing retries it. `command_prompt_id` is
 * the /tap-in:collaborate prompt's turn, whose reply (Claude repeating the
 * link) isn't sent, nor (#59) a /tap-in:connect turn's while shared.
 * `linked` (#59): the server found this Claude Code's account when sharing
 * started; `host_name` is that account's name, if it has one. `instructed`
 * (#107): Claude has been given DESCRIBE_COMMANDS and KEEP_CONTEXT for this
 * share, so the host's prompts don't repeat them.
 * @typedef {{ prompts: boolean, questions: boolean, notes: boolean }} ViewerSwitches
 * #117: `account` is the linked host's settings from the Settings page, as
 * `start` returned them; each only makes the plugin stricter.
 * @typedef {{ url: string, started_at: string, stop_pending?: boolean, command_prompt_id?: string, linked?: boolean, host_name?: string, instructed?: boolean, viewers?: ViewerSwitches, account?: AccountSettings }} Share
 */

/** Where Tap In keeps its local files. TAP_IN_HOME is for tests. */
export function tapInDir() {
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
export function readShare(/** @type {string} */ sessionId) {
  try {
    return JSON.parse(readFileSync(sharePath(sessionId), "utf8"));
  } catch {
    return null;
  }
}

/** The share only if it's live: events are sent and the reminder shows. */
export function liveShare(/** @type {string} */ sessionId) {
  const share = readShare(sessionId);
  return share && !share.stop_pending ? share : null;
}

/** Session ids with a stored share, live or stop-pending. */
export function storedShareIds() {
  return safeReaddir(sharingDir())
    .map((file) => file.replace(/\.json$/, ""))
    .filter((id) => UUID.test(id));
}

/** A private file in a private folder under tapInDir(). */
export function writePrivate(/** @type {string} */ path, /** @type {unknown} */ data) {
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  writeFileSync(path, JSON.stringify(data), { mode: 0o600 });
}

export function writeShare(/** @type {string} */ sessionId, /** @type {Share} */ share) {
  writePrivate(sharePath(sessionId), share);
}

/**
 * #107: Claude has had this share's instructions (DESCRIBE_COMMANDS and
 * KEEP_CONTEXT), so the host's later prompts don't repeat them. A share
 * started again is a new file, without the mark.
 */
export function markInstructed(/** @type {string} */ sessionId) {
  const share = liveShare(sessionId);
  if (share && !share.instructed) writeShare(sessionId, { ...share, instructed: true });
}

export function deleteShare(/** @type {string} */ sessionId) {
  rmSync(sharePath(sessionId), { force: true });
}

/** @returns {string[]} */
export function safeReaddir(/** @type {string} */ dir) {
  try {
    return readdirSync(dir);
  } catch {
    return [];
  }
}

/** The Edge Function the plugin talks to (also what guard.mjs protects, #14). */
export function serverUrl() {
  return process.env.CLAUDE_PLUGIN_OPTION_SERVER_URL || DEFAULT_SERVER_URL;
}

/**
 * POST one request, keeping the HTTP status (#59: a 404 means "unknown code",
 * not "server down"). Null if the server is unreachable or slow.
 * @param {Record<string, unknown>} body
 * @param {number} timeoutMs
 * @returns {Promise<{ status: number, reply: Record<string, unknown> | null } | null>}
 */
export async function postStatus(body, timeoutMs) {
  try {
    const res = await fetch(serverUrl(), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const reply = await res.json().catch(() => null);
    return { status: res.status, reply: reply !== null && typeof reply === "object" ? reply : null };
  } catch {
    return null;
  }
}

/**
 * POST one request to the Edge Function. Returns its JSON reply, or null if
 * the server is unreachable, slow, or says no (anything but a 2xx).
 * @param {Record<string, unknown>} body
 * @param {number} timeoutMs
 * @returns {Promise<Record<string, unknown> | null>}
 */
export async function post(body, timeoutMs) {
  const sent = await postStatus(body, timeoutMs);
  return sent && sent.status >= 200 && sent.status < 300 ? sent.reply : null;
}

/**
 * Who a brief is for: "Maya (designer)", "Maya", "the designer" or "a
 * teammate". Who Claude (or the host's words) suggests, not someone it was
 * sent to: Tap In notifies nobody (#88), except a teammate or team the host
 * named, whose browser can notify them (#121). Used for the host's prompt and
 * lines (hook.mjs) and the tool's reply (mcp.mjs), never on the page.
 * Callers redact and shorten the values first, as their output needs.
 * @param {string | null | undefined} role
 * @param {string | null | undefined} assignee
 */
export function forWhom(role, assignee) {
  if (assignee) return role ? `${assignee} (${role})` : assignee;
  return role ? `the ${role}` : "a teammate";
}

/** An http(s) link from a reply or a local file, or null. */
export function httpUrl(/** @type {unknown} */ value) {
  return typeof value === "string" && /^https?:\/\/\S+$/.test(value) ? value : null;
}

/**
 * Start sharing: ask the server for the session's link and store the share.
 * Used by /tap-in:collaborate (hook.mjs) and by ask_teammate (mcp.mjs).
 * The project's folder name is redacted before it's sent. #84: `to` also
 * sends the session's link to a teammate or a team the host named
 * (`/tap-in:collaborate <who>`); a named brief that starts sharing names no
 * one here, since only its /d/ link is sent to them.
 * @param {string} sessionId
 * @param {unknown} cwd the project folder, or nothing
 * #71: `open` (`/tap-in:collaborate anyone`) opens the link to anyone with it
 * until sharing stops, even once it was sent to someone.
 * @param {{ promptId?: string, skills?: { name: string, description: string | null }[], to?: Recipient, open?: boolean }} [opts]
 *   the /tap-in:collaborate command's turn; the project's skills viewers may
 *   pick (#78, skills.mjs's projectSkills: already redacted); who to send it
 *   to; whether to open it to anyone
 * @returns {Promise<{ url: string | null, sent?: boolean, limitedTo?: Audience[] }>} the link, or null
 *   if the server didn't give one; `sent`, whether it reached `to` (undefined
 *   when no one was named); #71: `limitedTo`, who may open the link once it
 *   was sent to someone (empty: anyone with it). Their names are untrusted:
 *   for the host's line only.
 */
export async function startShare(sessionId, cwd, { promptId, skills = [], to, open = false } = {}) {
  const project = typeof cwd === "string" && cwd ? redact(basename(cwd)) : undefined;
  // #59: a linked Claude Code says whose session it is.
  const deviceKey = readDeviceKey() ?? undefined;
  const reply = await post(
    {
      action: "start",
      session_id: sessionId,
      project,
      skills,
      device_key: deviceKey,
      ...(to ? (to.whole ? { team_id: to.team_id } : { to: to.user_id, team_id: to.team_id }) : {}),
      ...(open ? { open: true } : {}),
    },
    COMMAND_TIMEOUT_MS,
  );
  const url = httpUrl(reply?.url);
  if (!url) return { url: null };
  /** @type {Share} */
  const share = { url, started_at: new Date().toISOString() };
  if (promptId !== undefined) share.command_prompt_id = promptId;
  // #71: sent again while live (a send, or share_with), the same share keeps
  // its mark that Claude was given Tap In's instructions (#107).
  const before = liveShare(sessionId);
  if (before?.url === url && before.instructed) share.instructed = true;
  // #71: what viewers may do, from the host's account switches.
  const viewers = switchesFrom(reply?.viewers);
  if (viewers) share.viewers = viewers;
  if (deviceKey && reply?.linked === true) {
    share.linked = true;
    // #117: the account's Claude Code settings, from every start (a share
    // started again reloads them).
    const account = accountSettingsFrom(reply.settings);
    if (account) share.account = account;
    const name = viewerName(reply.host_name, 60);
    if (name) share.host_name = name;
  }
  writeShare(sessionId, share);
  const limitedTo = audienceFrom(reply?.limited_to);
  return to ? { url, sent: reply?.sent === true, limitedTo } : { url, limitedTo };
}

/**
 * #71: who a link is limited to, as the server's `start` says: a team or a
 * person by name. Names come from accounts, so they're cleaned for the
 * host's terminal (viewerName) and kept off Claude's context.
 * @typedef {{ kind: "team" | "person", name: string }} Audience
 */

/** @returns {Audience[]} the cleaned list; empty for anything malformed. */
export function audienceFrom(/** @type {unknown} */ list) {
  if (!Array.isArray(list)) return [];
  /** @type {Audience[]} */
  const out = [];
  for (const item of list.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    const kind = /** @type {{ kind?: unknown }} */ (item).kind;
    const name = viewerName(/** @type {{ name?: unknown }} */ (item).name, 60);
    if ((kind === "team" || kind === "person") && name) out.push({ kind, name });
  }
  return out;
}

/**
 * #71: "everyone on Design (fake), Mia and you": who can open a limited
 * link, for the host's line. Four at most, then how many more.
 * @param {Audience[]} limitedTo
 */
export function audienceLine(limitedTo) {
  const names = limitedTo.map((a) => (a.kind === "team" ? `everyone on ${a.name}` : a.name));
  const shown = names.length > 4 ? [...names.slice(0, 3), `${names.length - 3} more`] : names;
  return `${shown.join(", ")} and you`;
}

// ---------------------------------------------------------------------------
// Claude Code settings from the Settings page (#117)
// ---------------------------------------------------------------------------

/**
 * #117: the plugin settings a linked host set on the Settings page, as
 * `start` returns them and the share keeps them. Each can only make the
 * plugin stricter than Claude Code's own setting (Ali, Dec 13): no file
 * contents, notes that wait, a prompt before every brief, Tap In's list kept
 * on, and more commands that always ask.
 * @typedef {{ files_off: boolean, wake_off: boolean, ask_every_brief: boolean, gated_default: boolean, gated_extra: string[] }} AccountSettings
 */

/** The most extra commands the plugin takes from the account, as the server allows. */
const MAX_EXTRA = 20;

/**
 * The server's `settings`, checked: null when it's missing or malformed, so
 * only Claude Code's own settings apply. Extra commands are cleaned like the
 * host's own `gated_commands` (one line, no commas), since a matched one is
 * shown in the host's prompt and on the approval card.
 * @returns {AccountSettings | null}
 */
export function accountSettingsFrom(/** @type {unknown} */ v) {
  if (!isRecord(v)) return null;
  const { files_off, wake_off, ask_every_brief, gated_default, gated_extra } = v;
  const flags = [files_off, wake_off, ask_every_brief, gated_default];
  if (!flags.every((f) => typeof f === "boolean") || !Array.isArray(gated_extra)) return null;
  /** @type {string[]} */
  const extra = [];
  for (const item of gated_extra) {
    if (extra.length >= MAX_EXTRA) break;
    if (typeof item !== "string") continue;
    const clean = item
      .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029,]/g, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 80)
      .trim();
    if (clean) extra.push(clean);
  }
  return {
    files_off: /** @type {boolean} */ (files_off),
    wake_off: /** @type {boolean} */ (wake_off),
    ask_every_brief: /** @type {boolean} */ (ask_every_brief),
    gated_default: /** @type {boolean} */ (gated_default),
    gated_extra: extra,
  };
}

/** The account's settings kept with this session's live share, or null (not shared, not linked, or an older server). */
export function accountOf(/** @type {string | null | undefined} */ sessionId) {
  return (sessionId && liveShare(sessionId)?.account) || null;
}

/** "off" in a userConfig option, any case or spacing. */
export const optionOff = (/** @type {string | undefined} */ value) => (value ?? "").trim().toLowerCase() === "off";

/**
 * #100: whether file contents are sent: the files Claude changes (each change
 * and the whole file) and a brief's files. On unless `share_files` is "off"
 * (counts only) or, #117, the account turned them off.
 * @param {AccountSettings | null} account
 */
export function filesOn(account, env = process.env) {
  return !optionOff(env.CLAUDE_PLUGIN_OPTION_SHARE_FILES) && !account?.files_off;
}

/**
 * #78: whether a viewer's note or a teammate's answer wakes Claude when it's
 * idle (listen.mjs). On (Ali, Dec 10) unless `wake_on_notes` is "off" or,
 * #117, the account turned it off.
 * @param {AccountSettings | null} account
 */
export function wakesOn(account, env = process.env) {
  return !optionOff(env.CLAUDE_PLUGIN_OPTION_WAKE_ON_NOTES) && !account?.wake_off;
}

/**
 * #8: when ask_teammate asks the host first, from the laptop's choice
 * (`set_ask_prompt`), or "always" when (#117) the account asks for it.
 * @param {AccountSettings | null} account
 * @param {"start" | "always"} local
 * @returns {"start" | "always"}
 */
export function askPromptFor(account, local) {
  return local === "always" || account?.ask_every_brief ? "always" : "start";
}

/** Whether this session's notes wake Claude (Claude Code's setting, and #117 the account's). */
export function wakeOnNotes(/** @type {string | null} */ sessionId = null) {
  return wakesOn(accountOf(sessionId));
}

/** Whether this session sends file contents (Claude Code's setting, and #117 the account's). */
export function shareFiles(/** @type {string | null} */ sessionId = null) {
  return filesOn(accountOf(sessionId));
}

/**
 * #117: one line for the host's sharing message, naming what the account
 * made stricter, or null when it changed nothing.
 * @param {AccountSettings | null | undefined} account
 */
export function accountLine(account) {
  if (!account) return null;
  const parts = [];
  if (account.files_off) parts.push("no file contents");
  if (account.wake_off) parts.push("notes wait for your next prompt");
  if (account.ask_every_brief) parts.push("you're asked before every brief");
  const n = account.gated_extra.length;
  const more = `${n} more ${n === 1 ? "command" : "commands"}`;
  if (account.gated_default) parts.push(n ? `Tap In's hard-to-undo list and ${more} ask first` : "Tap In's hard-to-undo list asks first");
  else if (n) parts.push(`${more} ${n === 1 ? "asks" : "ask"} first`);
  return parts.length ? `From your Tap In settings: ${parts.join("; ")}.` : null;
}

/** #71: the server's `viewers` (the session's switches), or null when it's missing or malformed. */
export function switchesFrom(/** @type {unknown} */ v) {
  if (!v || typeof v !== "object") return null;
  const { prompts, questions, notes } = /** @type {Record<string, unknown>} */ (v);
  return typeof prompts === "boolean" && typeof questions === "boolean" && typeof notes === "boolean" ? { prompts, questions, notes } : null;
}

/**
 * What viewers can do, for the host's sharing message and ask_teammate's
 * consent prompt. #71: with the session's switches (from the host's account
 * page), only what they allow; without them (not shared yet, or an older
 * server), everything, which errs on the side of saying more. #117: whether
 * a note wakes Claude follows the account's settings too, once shared.
 * @param {ViewerSwitches | null} [can]
 * @param {AccountSettings | null} [account]
 */
export function viewersCan(can = null, account = null) {
  const parts = ["watch"];
  if (!can || can.notes) parts.push(wakesOn(account) ? "steer (a note wakes Claude when it's idle)" : "steer");
  if (!can || can.questions) parts.push("answer Claude's questions");
  if (!can || can.prompts) parts.push("approve or deny actions Claude asks you about");
  if (parts.length === 1) return "watch";
  if (parts.length === 2) return parts.join(" and ");
  return `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;
}

/**
 * What sharing sends, for the host's messages (#6; #78: the project's skills,
 * so viewers can pick one).
 */
/**
 * #80: for Claude only, on every host prompt while shared (and when
 * ask_teammate starts sharing). Claude writes a Bash call's description
 * before any hook sees the call, so it has to be asked ahead of time. The
 * description is what an approval card shows as "What it does", and (#105)
 * the part after its "Why:" what it shows as "Why" (`splitWhy`, text.mjs).
 * #112 (Ali, Dec 13, after his real test and two wording spikes): "why
 * you're running it now" got "the user asked", which the card's "Claude says"
 * only restated. So a why comes as a full sentence, and not at all when the
 * request is the only reason; Claude still gives one for a step it chose
 * itself ("the test fails while tmp/cache exists"). What it deletes stays in
 * the first part: asking the why for risk too repeated it.
 */
export const DESCRIBE_COMMANDS =
  "While this session is shared through Tap In, give each Bash call a description that says what the command changes (name what it deletes or overwrites) and whether that can be undone, then \"Why:\" and the reason you're running it, as a full sentence. Leave Why out when the only reason is that the user asked for this command: viewers already see their request.";

/**
 * #100, Stage 7 (Ali, Dec 12): for Claude only, beside DESCRIBE_COMMANDS: keep
 * the context viewers see with Claude's questions and briefs up to date.
 * #107, Stage 5 (Ali, Dec 12): only just before a question or a brief, where
 * viewers see it, so other turns make no Tap In call (each was a ToolSearch
 * and a set_context call, in every shared run).
 */
export const KEEP_CONTEXT =
  "While this session is shared through Tap In, viewers see the context you keep with set_context (the task's goal, the decisions made so far and the constraints) beside your questions to the host and your briefs. Just before you call AskUserQuestion or ask_teammate, call set_context first if any of those changed since you last set it. Don't call it at other times. Never include secrets.";

/** #107: both instructions, as Claude gets them: once per share, and again after a compaction. */
export const INSTRUCTIONS = `${DESCRIBE_COMMANDS}\n\n${KEEP_CONTEXT}`;

/**
 * #100: what sharing sends, for the host's messages; file changes unless
 * `share_files` is off or (#117) the account turned them off.
 * @param {AccountSettings | null} [account]
 */
export function sharedWhat(account = null) {
  const files = filesOn(account)
    ? "the files Claude changes (each change and the whole file) and a brief's files (never secret-named or gitignored files; turn off with share_files), "
    : "";
  return `prompts, commands, command output, Claude's replies, ${files}and the names and descriptions of this project's skills Claude may run`;
}

/**
 * What the host is told when sharing starts, by /collaborate or ask_teammate.
 * A linked Claude Code (#59) names the account it shares as, so a laptop
 * linked to the wrong account shows at once. `host` is a green block for the
 * terminal (#80); `claude` the same news in plain words, for Claude's context.
 * @param {string} url
 * @param {Share | null} [share] the stored share, for the account
 * @param {Audience[]} [limitedTo] who may open the link, once it was sent to someone (#71)
 * @param {boolean} [copied] the link is on the host's clipboard (#127)
 * @returns {{ host: string, claude: string }}
 */
export function sharingMessage(url, share, limitedTo = [], copied = false) {
  const what = sharedWhat(share?.account);
  const as = share?.linked ? ` as ${share.host_name || "your Tap In account"}` : "";
  // #71: once sent to a team or a person, only they (and the host) can open
  // it. Their names go on the host's line only; Claude's says who in general.
  const limited = limitedTo.length > 0;
  return {
    host: block(TONE.on, `Tap In is sharing this session${as}`, [
      ["Link: ", bold(url)],
      // #127: its own line, as /tap-in:connect's (#80).
      ...(copied ? [[dim("Copied to your clipboard.")]] : []),
      limited
        ? `Only ${audienceLine(limitedTo)} can open it. They can ${viewersCan(share?.viewers, share?.account)}.`
        : `Anyone with it can ${viewersCan(share?.viewers, share?.account)}.`,
      ...(limited ? [[dim("To let anyone with the link in: /tap-in:collaborate anyone")]] : []),
      [dim(`Shared, with secrets redacted: ${what}.`)],
      // #117: what the Settings page made stricter, so the host knows where it came from.
      ...(accountLine(share?.account) ? [[dim(/** @type {string} */ (accountLine(share?.account)))]] : []),
      [dim("Stop with /tap-in:stop-sharing")],
    ]),
    claude: limited
      ? `Tap In is sharing this session${as}. Only the teams and people the host sent it to, and the host, can open this link: ${url} · ${what[0]?.toUpperCase()}${what.slice(1)} are shared, with secrets redacted. · Stop with /tap-in:stop-sharing`
      : `Tap In is sharing this session${as}. Anyone with this link can ${viewersCan(share?.viewers, share?.account)}: ${url} · ${what[0]?.toUpperCase()}${what.slice(1)} are shared, with secrets redacted. · Stop with /tap-in:stop-sharing`,
  };
}

// ---------------------------------------------------------------------------
// The device key (#59)
// ---------------------------------------------------------------------------

/** 32 random bytes, base64url: what the Edge Function accepts. */
const DEVICE_KEY = /^[A-Za-z0-9_-]{43}$/;

function devicePath() {
  return join(tapInDir(), "device.json");
}

/** This Claude Code's device key, or null when /tap-in:connect never ran. */
export function readDeviceKey() {
  try {
    const key = JSON.parse(readFileSync(devicePath(), "utf8"))?.key;
    return typeof key === "string" && DEVICE_KEY.test(key) ? key : null;
  } catch {
    return null;
  }
}

/** A new device key, not yet stored (saveDeviceKey keeps it once the server took it). */
export function newDeviceKey() {
  return randomBytes(32).toString("base64url");
}

/** Keeps `key` as this Claude Code's device key (0600), replacing any earlier one. */
export function saveDeviceKey(/** @type {string} */ key) {
  writePrivate(devicePath(), { key, created_at: new Date().toISOString() });
}

// ---------------------------------------------------------------------------
// Per-call files (#8, #16)
// ---------------------------------------------------------------------------

/** Claude Code's call ids are toolu_… ; anything else never names a file. */
const CALL_ID = /^[A-Za-z0-9_-]{1,100}$/;
/** Call and command files older than this belong to calls that never ran (denied). */
const CALL_FILE_MAX_AGE_MS = 24 * 3600 * 1000;

/**
 * One folder of per-call files under tapInDir(): <folder>/<tool_use_id>.json,
 * private to the host. An id that isn't shaped like Claude Code's never names
 * a file, so it can't point outside the folder.
 * @template T
 * @typedef {{
 *   read(id: unknown): T | null,
 *   write(id: unknown, record: T): boolean,
 *   remove(id: unknown): void,
 *   ids(): string[],
 *   sweep(maxAgeMs: number): void,
 * }} CallFiles
 */

/**
 * The per-call files in `folder`: ask_teammate's call files (#8) and #16's
 * prompt notes (gate.mjs).
 * @template T
 * @param {string} folder
 * @returns {CallFiles<T>}
 */
export function callFiles(folder) {
  const dir = () => join(tapInDir(), folder);
  const path = (/** @type {unknown} */ id) => (typeof id === "string" && CALL_ID.test(id) ? join(dir(), `${id}.json`) : null);
  return {
    read(id) {
      const file = path(id);
      if (!file) return null;
      try {
        const record = JSON.parse(readFileSync(file, "utf8"));
        return record !== null && typeof record === "object" ? record : null;
      } catch {
        return null;
      }
    },
    write(id, record) {
      const file = path(id);
      if (!file) return false;
      writePrivate(file, record);
      return true;
    },
    remove(id) {
      const file = path(id);
      if (file) rmSync(file, { force: true });
    },
    ids: () => safeReaddir(dir()).map((file) => file.replace(/\.json$/, "")).filter((id) => CALL_ID.test(id)),
    sweep: (maxAgeMs) => sweepDir(dir(), maxAgeMs),
  };
}

/** Delete the files in `dir` older than `maxAgeMs`. */
function sweepDir(/** @type {string} */ dir, /** @type {number} */ maxAgeMs) {
  const now = Date.now();
  for (const file of safeReaddir(dir)) {
    try {
      const path = join(dir, file);
      if (now - statSync(path).mtimeMs > maxAgeMs) rmSync(path, { force: true });
    } catch {
      // Gone already.
    }
  }
}

/**
 * What a call file holds: the session (from the PreToolUse hook); whether
 * the call may start sharing (`may_start`: the hook made Claude Code ask the
 * host because the session wasn't shared); whether the host asked for it
 * with /tap-in:ask-teammate (`source: "host"`, with their note, raw: the MCP
 * server redacts it, #11), and the teammate they named (`to`, #84); and,
 * once the brief went out, what was sent (from the MCP server): `delivered`
 * is whether the server put it in the named teammate's list. #71: for
 * share_with, who the hook matched and the host approved (`share_with`), and
 * then what the MCP server did (`shared`).
 * @typedef {{
 *   session_id: string, may_start?: boolean, source?: "host", host_note?: string, to?: Recipient,
 *   sent?: { who: string, brief_url: string, session_url?: string, to_name?: string, delivered?: boolean },
 *   share_with?: { open: true } | { to: Recipient },
 *   shared?: { open: true } | { to_name: string, sent: boolean, limited_to: Audience[] }
 * }} CallRecord
 */

/** @type {CallFiles<CallRecord>} */
const calls = callFiles("calls");

export const readCall = (/** @type {unknown} */ toolUseId) => calls.read(toolUseId);
/** @returns {boolean} whether it was written */
export const writeCall = (/** @type {unknown} */ toolUseId, /** @type {CallRecord} */ record) => calls.write(toolUseId, record);
export const deleteCall = (/** @type {unknown} */ toolUseId) => calls.remove(toolUseId);

// ---------------------------------------------------------------------------
// The context Claude keeps for viewers (#100, Stage 7)
// ---------------------------------------------------------------------------

/**
 * set_context's latest context for a session (goal, decisions_so_far,
 * constraints), redacted by the MCP server before it's kept. Local only:
 * context/<session_id>.json (0600); sent only with the session's questions
 * and briefs, while it's shared. Files over a day old are swept.
 * @type {CallFiles<{ context: Record<string, unknown>, at: string }>}
 */
const contexts = callFiles("context");
const CONTEXT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** The session's context, or null when Claude kept none (or cleared it). */
export function readContext(/** @type {unknown} */ sessionId) {
  const context = contexts.read(sessionId)?.context;
  return context !== null && typeof context === "object" && !Array.isArray(context) && Object.keys(context).length > 0
    ? /** @type {Record<string, unknown>} */ (context)
    : null;
}

/** Keeps `context` as the session's (an empty one clears it). @returns {boolean} whether it was written */
export function writeContext(/** @type {unknown} */ sessionId, /** @type {Record<string, unknown>} */ context) {
  contexts.sweep(CONTEXT_MAX_AGE_MS);
  return contexts.write(sessionId, { context, at: new Date().toISOString() });
}

/** Delete call files left by calls that never ran, and old command files. */
export function sweepCalls() {
  calls.sweep(CALL_FILE_MAX_AGE_MS);
  sweepDir(commandsDir(), CALL_FILE_MAX_AGE_MS);
}

// ---------------------------------------------------------------------------
// Command files (#11)
// ---------------------------------------------------------------------------

/**
 * The host's latest /tap-in:ask-teammate in a session: its turn, and the
 * words after the command exactly as typed (raw: the MCP server redacts and
 * cuts them when sent). Local only: commands/<session_id>.json, replaced by
 * the next command and deleted at that turn's Stop. Callers only say which
 * turn they're in; matching it to the command's turn happens here.
 * @typedef {{ prompt_id: string, note?: string, to?: Recipient, kind?: "collaborate", candidates?: Recipient[], asked?: boolean }} AskCommand
 * #84: the teammate the host named, as the server listed them (names
 * cleaned), for the consent prompt, the host's lines and the server.
 * `candidates` (#84, Ali, Dec 11): more than one teammate matched, and Claude
 * asks the host which (a terminal-only question); `asked` once the hook saw
 * that question shown to the host. `kind` "collaborate": the turn is
 * /tap-in:collaborate's, waiting for the pick to start sharing.
 * `whole` (#84, Stage 9b): the whole team, with no user_id; `name` is the team's.
 * @typedef {{ user_id?: string, team_id: string, name: string, team: string, role?: string, whole?: true }} Recipient
 */

function commandsDir() {
  return join(tapInDir(), "commands");
}

/** Only UUID-shaped ids name a file. */
function commandPath(/** @type {string} */ sessionId) {
  return UUID.test(sessionId) ? join(commandsDir(), `${sessionId}.json`) : null;
}

/** The session's command, if it's from this turn. @returns {AskCommand | null} */
function commandIn(/** @type {string} */ sessionId, /** @type {unknown} */ promptId) {
  const path = commandPath(sessionId);
  if (!path || typeof promptId !== "string") return null;
  try {
    const record = JSON.parse(readFileSync(path, "utf8"));
    return isRecord(record) && record.prompt_id === promptId ? /** @type {AskCommand} */ (record) : null;
  } catch {
    return null;
  }
}

/**
 * UserPromptSubmit for /tap-in:ask-teammate: remember its turn and the host's
 * words. Returns the note kept ("" for none).
 * @param {string} sessionId
 * @param {string} promptId
 * @param {string} words the note: what the host typed after the command (and
 *   after the teammate's name, #84)
 * @param {Recipient} [to] the teammate the host named (#84)
 * @param {{ kind?: "collaborate", candidates?: Recipient[] }} [extra] the
 *   matches when more than one teammate matched, and whose turn it is (#84)
 */
export function keepAskCommand(sessionId, promptId, words, to, { kind, candidates } = {}) {
  const path = commandPath(sessionId);
  const note = words.trim();
  /** @type {AskCommand} */
  const record = { prompt_id: promptId };
  if (note) record.note = note;
  if (to) record.to = to;
  if (kind) record.kind = kind;
  if (candidates?.length) record.candidates = candidates;
  if (path) writePrivate(path, record);
  return note;
}

/**
 * #84: this turn's command, if it's waiting for the host to pick a teammate.
 * @param {string} sessionId
 * @param {unknown} promptId
 * @returns {AskCommand & { candidates: Recipient[] } | null}
 */
export function pickCommand(sessionId, promptId) {
  const command = commandIn(sessionId, promptId);
  if (!command || !Array.isArray(command.candidates)) return null;
  const candidates = command.candidates.map(recipientFrom).filter((r) => r !== null);
  return candidates.length > 1 ? { ...command, candidates } : null;
}

/**
 * #84: update this turn's command (the pick question was shown, or the host
 * picked): `changes` are merged in; a key set to undefined is dropped.
 * @param {string} sessionId
 * @param {unknown} promptId
 * @param {Partial<AskCommand>} changes
 */
export function updateCommand(sessionId, promptId, changes) {
  const path = commandPath(sessionId);
  const command = commandIn(sessionId, promptId);
  if (!path || !command) return;
  /** @type {Record<string, unknown>} */
  const next = { ...command, ...changes };
  for (const key of Object.keys(next)) if (next[key] === undefined) delete next[key];
  writePrivate(path, next);
}

/**
 * For an ask_teammate call in this turn: the host's mark, note and named
 * teammate (#84) to put in its call file, or null if the turn isn't the
 * host's /tap-in:ask-teammate.
 * @param {string} sessionId
 * @param {unknown} promptId
 * @returns {{ source: "host", host_note?: string, to?: Recipient } | null}
 */
export function hostMarkFor(sessionId, promptId) {
  const command = commandIn(sessionId, promptId);
  // #84: a /tap-in:collaborate turn waiting for a pick isn't a brief's turn.
  if (!command || command.kind === "collaborate") return null;
  /** @type {{ source: "host", host_note?: string, to?: Recipient }} */
  const mark = { source: "host" };
  if (typeof command.note === "string" && command.note) mark.host_note = command.note;
  const to = recipientFrom(command.to);
  if (to) mark.to = to;
  return mark;
}

/**
 * #84: a stored recipient, checked again (the file is local, but read back).
 * @param {unknown} value
 * @returns {Recipient | null}
 */
export function recipientFrom(value) {
  if (!isRecord(value)) return null;
  const { user_id, team_id, name, team } = value;
  // A whole team (Stage 9b): no person.
  if (value.whole === true) {
    if (typeof team_id !== "string" || !UUID.test(team_id) || typeof team !== "string" || !team) return null;
    return { team_id, name: team.slice(0, 60), team: team.slice(0, 60), whole: true };
  }
  if (typeof user_id !== "string" || !UUID.test(user_id) || typeof team_id !== "string" || !UUID.test(team_id)) return null;
  if (typeof name !== "string" || !name || typeof team !== "string" || !team) return null;
  const role = typeof value.role === "string" && value.role ? value.role.slice(0, 40) : undefined;
  return role
    ? { user_id, team_id, name: name.slice(0, 60), team: team.slice(0, 60), role }
    : { user_id, team_id, name: name.slice(0, 60), team: team.slice(0, 60) };
}

/** Stop: the command's turn is over, so its raw note goes. Another turn's Stop leaves it. */
export function endAskCommand(/** @type {string} */ sessionId, /** @type {unknown} */ promptId) {
  const path = commandPath(sessionId);
  if (path && commandIn(sessionId, promptId)) rmSync(path, { force: true });
}

// ---------------------------------------------------------------------------
// Settings (#8)
// ---------------------------------------------------------------------------

/**
 * When Tap In forces the host's permission prompt for ask_teammate (Ali,
 * Dec 9): "start" (the default) only when the call would start sharing;
 * "always" for every brief. #117: "always" too when the account asks for it
 * (the share's settings from the Settings page).
 * @returns {"start" | "always"}
 */
export function askPrompt(/** @type {string | null} */ sessionId = null) {
  return askPromptFor(accountOf(sessionId), readSettings().ask_prompt === "always" ? "always" : "start");
}

/** Keeps any other settings already in the file. */
export function setAskPrompt(/** @type {"start" | "always"} */ value) {
  writePrivate(settingsPath(), { ...readSettings(), ask_prompt: value });
}

function settingsPath() {
  return join(tapInDir(), "settings.json");
}

/** The settings file as an object; {} when it's missing or not an object. */
function readSettings() {
  try {
    const settings = JSON.parse(readFileSync(settingsPath(), "utf8"));
    return isRecord(settings) ? settings : {};
  } catch {
    return {};
  }
}

/** @returns {value is Record<string, unknown>} */
function isRecord(/** @type {unknown} */ value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
