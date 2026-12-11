// Sending a session or a decision to a teammate by name (#84).
//
// `/tap-in:collaborate <name>` and `/tap-in:ask-teammate <name> <note>` name
// the recipient in the host's own prompt. The UserPromptSubmit hook asks the
// server for the linked account's teammates (`teammates`, sending only the
// device key), then matches the start of the host's words against their
// names here, on the laptop: nothing the host typed is sent for the lookup
// (Ali, Dec 11). The recipient never comes from Claude's arguments, so a
// viewer's note can't get anything sent to anyone.
//
// Teammates' names are self-chosen, so they're untrusted: cleaned with
// viewerName, and shown only on the host's line and in the consent prompt,
// never in Claude's context.

import { postStatus, readDeviceKey, UUID } from "./share.mjs";
import { viewerName } from "./text.mjs";

/** The lookup runs in the host's prompt (UserPromptSubmit, 30 s): keep it short. */
export const TEAMMATES_TIMEOUT_MS = 3000;
/** The longest name a host can type: this many leading words. */
const MAX_NAME_WORDS = 4;

/**
 * @typedef {{ user_id: string, name: string, team_id: string, team: string }} Teammate
 * @typedef {{ status: "unlinked" } | { status: "unreachable" } | { status: "ok", teammates: Teammate[] }} Lookup
 * @typedef {{ match: Teammate, rest: string } | { ambiguous: Teammate[] } | { none: true }} Match
 */

/**
 * The linked account's teammates. "unlinked" when this Claude Code has no
 * device key or the server doesn't know it; "unreachable" when the server is
 * down, slow or too old to have the action. Never throws.
 * @returns {Promise<Lookup>}
 */
export async function fetchTeammates() {
  const key = readDeviceKey();
  if (!key) return { status: "unlinked" };
  const sent = await postStatus({ action: "teammates", device_key: key }, TEAMMATES_TIMEOUT_MS);
  const reply = sent && sent.status >= 200 && sent.status < 300 ? sent.reply : null;
  if (!reply) return { status: "unreachable" };
  if (reply.linked !== true) return { status: "unlinked" };
  return { status: "ok", teammates: cleanTeammates(reply.teammates) };
}

/**
 * The server's list, made safe: ids must be UUIDs, names one clean line.
 * @param {unknown} list
 * @returns {Teammate[]}
 */
export function cleanTeammates(list) {
  if (!Array.isArray(list)) return [];
  /** @type {Teammate[]} */
  const out = [];
  for (const t of list.slice(0, 500)) {
    if (t === null || typeof t !== "object") continue;
    const { user_id, team_id } = /** @type {Record<string, unknown>} */ (t);
    const name = viewerName(/** @type {Record<string, unknown>} */ (t).name, 60);
    const team = viewerName(/** @type {Record<string, unknown>} */ (t).team, 60);
    if (typeof user_id !== "string" || !UUID.test(user_id) || typeof team_id !== "string" || !UUID.test(team_id)) continue;
    if (!name || !team) continue;
    out.push({ user_id, name, team_id, team });
  }
  return out;
}

/** A name or typed word, compared without case, a leading @ or trailing punctuation. */
const fold = (/** @type {string} */ s) => s.replace(/^@/, "").replace(/[,:;.!?]+$/, "").toLowerCase();

/**
 * Who the start of the host's words names, and the rest (the note).
 * The longest run of leading words (up to 4) equal to a teammate's whole
 * name wins; otherwise the first word equal to a teammate's first name.
 * One person in several teams is one match (their first team).
 * @param {string} words what the host typed after the command
 * @param {Teammate[]} teammates
 * @returns {Match}
 */
export function matchTeammate(words, teammates) {
  const tokens = words.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0 || teammates.length === 0) return { none: true };
  /** @param {(t: Teammate) => boolean} test @param {number} used */
  const pick = (test, used) => {
    /** @type {Map<string, Teammate>} */
    const people = new Map();
    for (const t of teammates) if (test(t) && !people.has(t.user_id)) people.set(t.user_id, t);
    if (people.size === 0) return null;
    const found = [...people.values()];
    if (found.length > 1) return { ambiguous: found };
    return { match: found[0], rest: tokens.slice(used).join(" ") };
  };
  for (let n = Math.min(MAX_NAME_WORDS, tokens.length); n >= 1; n--) {
    const typed = tokens.slice(0, n).map(fold).join(" ");
    const whole = pick((t) => t.name.split(/\s+/).map(fold).join(" ") === typed, n);
    if (whole) return /** @type {Match} */ (whole);
  }
  const first = fold(tokens[0]);
  const byFirst = pick((t) => fold(t.name.split(/\s+/)[0] ?? "") === first, 1);
  return /** @type {Match} */ (byFirst ?? { none: true });
}

/** "Noor Khan (Design)": a teammate as the host sees them. */
export const teammateLabel = (/** @type {Teammate} */ t) => `${t.name} (${t.team})`;

/** The first word the host typed, cleaned, for "no one is called …". */
export function typedName(/** @type {string} */ words) {
  return viewerName(words.trim().split(/\s+/)[0] ?? "", 60) || "that";
}

/** Up to 10 teammates' labels, one person once, for the host's line. */
export function teammateList(/** @type {Teammate[]} */ teammates) {
  const seen = new Set();
  const labels = [];
  for (const t of teammates) {
    if (seen.has(t.user_id)) continue;
    seen.add(t.user_id);
    labels.push(teammateLabel(t));
  }
  const more = labels.length > 10 ? `, and ${labels.length - 10} more` : "";
  return labels.slice(0, 10).join(", ") + more;
}

// ---------------------------------------------------------------------------
// The two commands (hook.mjs)
// ---------------------------------------------------------------------------

/**
 * A teammate as the share and call files keep them.
 * @param {Teammate} t
 * @returns {import("./share.mjs").Recipient}
 */
const recipient = (t) => ({ user_id: t.user_id, team_id: t.team_id, name: t.name, team: t.team });

/** The first teammate's whole name, for "type more of the name". */
const example = (/** @type {Teammate[]} */ found) => found[0]?.name ?? "";

/**
 * `/tap-in:collaborate <words>`: the teammate to send the session to, or
 * why sharing doesn't start. `host` is the host's line (it may name
 * teammates); `claude` is Claude's, which never does.
 * @param {string} words
 * @returns {Promise<{ to: import("./share.mjs").Recipient } | { host: string, claude: string }>}
 */
export async function collaborateRecipient(words) {
  const lookup = await fetchTeammates();
  const alone = "To share it without sending it to anyone, run /tap-in:collaborate on its own.";
  if (lookup.status === "unlinked") {
    return {
      host: `Tap In sends a session to a teammate by name only once this Claude Code is linked to your Tap In account: run /tap-in:connect. Sharing did not start. ${alone}`,
      claude:
        "Tap In did not start sharing: this Claude Code isn't linked to a Tap In account, so it can't send the session to a teammate by name. Tell the host to run /tap-in:connect, or /tap-in:collaborate on its own.",
    };
  }
  if (lookup.status === "unreachable") {
    return {
      host: `Tap In couldn't look up your teammates, so sharing did not start. Nothing from this session was shared. Try again. ${alone}`,
      claude: "Tap In couldn't reach its server to look up the host's teammates, so sharing did not start. Nothing from this session was shared.",
    };
  }
  const found = matchTeammate(words, lookup.teammates);
  if ("match" in found) return { to: recipient(found.match) };
  if ("ambiguous" in found) {
    return {
      host: `More than one teammate is called “${typedName(words)}”: ${teammateList(found.ambiguous)}. Sharing did not start: type more of the name, e.g. /tap-in:collaborate ${example(found.ambiguous)}`,
      claude: "Tap In did not start sharing: more than one of the host's teammates has that name. Tell the host to type more of the name, as Tap In showed them.",
    };
  }
  const list = lookup.teammates.length
    ? `Your teammates: ${teammateList(lookup.teammates)}.`
    : "You aren't on a team with anyone yet: make one or join one on Tap In's Teams page.";
  return {
    host: `No one on your Tap In teams is called “${typedName(words)}”, so sharing did not start. ${list} ${alone}`,
    claude: "Tap In did not start sharing: none of the host's teammates has the name they typed. Tell the host to check the names Tap In showed them.",
  };
}

/**
 * `/tap-in:ask-teammate <words>`: the teammate the brief goes to, if the
 * words start with one, and the rest as the note. Anything unclear keeps
 * today's behaviour (all the words are the note, and no one is named); the
 * host's line says why when they may have meant someone. Not linked: no
 * lookup at all.
 * @param {string} words
 * @returns {Promise<{ note: string, to?: import("./share.mjs").Recipient, host?: string }>}
 */
export async function askRecipient(words) {
  if (!words.trim() || !readDeviceKey()) return { note: words };
  const lookup = await fetchTeammates();
  if (lookup.status === "unreachable") {
    return { note: words, host: "Tap In couldn't look up your teammates, so this brief won't go to anyone by name. You'll get its link to pass on." };
  }
  if (lookup.status !== "ok") return { note: words };
  const found = matchTeammate(words, lookup.teammates);
  if ("match" in found) {
    return {
      note: found.rest,
      to: recipient(found.match),
      host: `Tap In will send this brief to ${teammateLabel(found.match)} once you approve it.`,
    };
  }
  if ("ambiguous" in found) {
    return {
      note: words,
      host: `More than one teammate is called “${typedName(words)}”: ${teammateList(found.ambiguous)}. This brief won't go to anyone by name; you'll get its link to pass on. To send it, run /tap-in:ask-teammate again with more of the name, e.g. ${example(found.ambiguous)}.`,
    };
  }
  return { note: words };
}
