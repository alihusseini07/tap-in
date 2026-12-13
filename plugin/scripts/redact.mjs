// @ts-check
// The redactor (#6): replaces keys, tokens, passwords and .env values with
// [REDACTED] on the host's laptop, before anything is sent. Used by steps.mjs
// on every value taken from a hook event. Plan:
// docs/plans/2026-12-08-6-redact-secrets.md.
//
// Best effort, and a second layer: steps.mjs still sends only an allowed list
// of fields. Labels stay ("OPENAI_API_KEY=[REDACTED]", "Bearer [REDACTED]") so
// viewers can follow what happened. [REDACTED] matches none of the rules, so
// redacting twice changes nothing.
//
// An unquoted value never starts with "[", so [REDACTED] (and YAML lists) are
// left alone.
//
// Every regex here must stay linear: PreToolUse runs this before the tool
// does. Names are capped at 100 characters, and each rule can only start at
// a word boundary or after punctuation. The tests time them on adversarial input.
//
// No npm dependencies (installed plugins get no `npm install`); Node 20+.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

export const REDACTED = "[REDACTED]";

/** Words that make a name secret, as one part of it (API_KEY, apiKey, x-api-key). */
const SECRET_PARTS = new Set([
  "key", "apikey", "secret", "secrets", "token", "tokens", "password", "passwords", "passwd", "pass", "pwd",
  "passphrase", "credential", "credentials", "creds", "signature", "sig", "dsn", "cookie", "authorization",
]);
/** Run-together names ("accesstoken", "PRIVATEKEY") end with one of these. */
const SECRET_ENDINGS = /(?:token|secret|password|passwd|apikey|privatekey|accesskey|secretkey)$/;

/** Whether a variable, field, header or flag name looks like it holds a secret. */
function isSecretName(/** @type {string} */ name) {
  const parts = name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
  return parts.some((part) => SECRET_PARTS.has(part) || SECRET_ENDINGS.test(part));
}

/** Values that are never secrets, whatever their name. */
function harmless(/** @type {string} */ value) {
  return (
    value === "" ||
    value.includes(REDACTED) ||
    /^-?\d+(?:\.\d+)?$/.test(value) ||
    /^(?:true|false|null|none|nil|undefined|yes|no)$/i.test(value) ||
    // A reference, not a value: $TOKEN, ${TOKEN}, $(cat file), {{ secret }}.
    /^(?:\$|\{\{)/.test(value)
  );
}

/** Whole private key blocks; without an END line, to the end of the text. */
const PRIVATE_KEY =
  /-----BEGIN[ A-Z0-9]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?(?:-----END[ A-Z0-9]*PRIVATE KEY(?: BLOCK)?-----|$)/g;

/** Keys whose shape gives them away. */
const KEY_SHAPES = new RegExp(
  [
    String.raw`\bsk-[A-Za-z0-9_-]{20,}`, // Anthropic, OpenAI
    String.raw`\bgh[pousr]_[A-Za-z0-9]{36,}`, // GitHub
    String.raw`\bgithub_pat_[A-Za-z0-9_]{22,}`,
    String.raw`\bxox[abposr]-[A-Za-z0-9-]{10,}`, // Slack
    String.raw`https://hooks\.slack\.com/services/[A-Za-z0-9/]+`,
    String.raw`\b(?:AKIA|ASIA|ABIA|ACCA)[A-Z0-9]{16}(?![A-Za-z0-9])`, // AWS access key id
    String.raw`\bAIza[0-9A-Za-z_-]{35}(?![\w-])`, // Google
    String.raw`\b[spr]k_(?:live|test)_[A-Za-z0-9]{16,}`, // Stripe
    String.raw`\bsb_(?:secret|publishable)_[A-Za-z0-9_-]{16,}`, // Supabase
    String.raw`\bnpm_[A-Za-z0-9]{36,}`,
    String.raw`\bglpat-[A-Za-z0-9_-]{20,}`, // GitLab
    String.raw`\bhf_[A-Za-z0-9]{30,}`, // Hugging Face
    String.raw`\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+`, // JWT (Supabase's legacy keys too)
  ].join("|"),
  "g",
);

/** Headers whose whole value is secret, spaces and all. */
const SECRET_HEADER = /(?<![\w-])((?:proxy-)?authorization|(?:set-)?cookie)([ \t]*:[ \t]*)([^\r\n"']+)/gi;

/** "Bearer <token>" anywhere. */
const BEARER = /\b(bearer)(\s+)([A-Za-z0-9._~+/-]{8,}=*)/gi;

/** "Basic <base64>" anywhere (inside an Authorization header it's already gone). */
const BASIC = /\b(Basic)(\s+)([A-Za-z0-9+/]{8,}={0,2})(?![\w+/=])/g;

/** curl -u user:password, --user user:password. */
const CURL_USER = /(?<![\w-])(-u|--user)([ \t]+|=)([^\s:"']+):([^\s"'[][^\s"']*)/g;

/** mysql -p<password> (the password joined to the flag). */
const MYSQL_PASSWORD = /(\bmysql(?:dump|admin|import|show|slap)?\b[^\n|;&]{0,200}?\s)-p(?=[^\s[-])(\S+)/g;

/** user:password@ in a URL. */
const URL_CREDENTIALS = /\b([a-z][a-z0-9+.-]{0,30}:\/\/)[^\s:@/]+:[^\s@/]+@/gi;

/**
 * #59: a /tap-in:connect link's token (22 URL-safe characters). Whoever
 * approves the link within 10 minutes ties the host's laptop to their own
 * account, so it must never reach the live page, e.g. through a viewer
 * getting Claude to run `pbpaste` while the link is on the clipboard.
 */
const CONNECT_LINK = /(\/connect\/)[A-Za-z0-9_-]{22}(?![A-Za-z0-9_-])/g;

const NAME = String.raw`[A-Za-z_][\w.-]{0,99}`;
const QUOTED = String.raw`"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|` + "`[^`\\n]*`";

/** NAME=value: .env lines, export, query strings, --flag=value. */
const ASSIGN = new RegExp(String.raw`(?<![\w.])(${NAME})([ \t]*=[ \t]*)(${QUOTED}|[^\s"'\x60&;,<>()|=[][^\s"'\x60&;,<>()|]*)`, "g");

/** name: value, "name": "value", 'name': value: YAML, JSON and headers. */
const COLON = new RegExp(String.raw`(?<![\w.-])(["']?)(${NAME})\1([ \t]*:[ \t]*)(${QUOTED}|[^\s,"'}\][][^\s,"'}\]]*)`, "g");

/** --name value (a separate argument). */
const FLAG = /(?<![\w-])(--)([A-Za-z][\w-]{0,99})([ \t]+)([^\s"'[-][^\s"']*|"[^"\n]*"|'[^'\n]*')/g;

/** A value with its quotes kept. */
function hide(/** @type {string} */ value) {
  const q = value[0];
  if ((q === '"' || q === "'" || q === "`") && value.length >= 2 && value.endsWith(q)) {
    return harmless(value.slice(1, -1)) ? value : `${q}${REDACTED}${q}`;
  }
  return harmless(value) ? value : REDACTED;
}

/**
 * The text with every secret it can find replaced by [REDACTED].
 * @param {string} text
 * @param {readonly string[]} [known] literal values to hide wherever they appear (knownValues)
 */
export function redact(text, known = []) {
  let out = text.replace(PRIVATE_KEY, REDACTED);
  for (const value of [...known].sort((a, b) => b.length - a.length)) {
    if (value.length >= MIN_KNOWN && out.includes(value)) out = out.split(value).join(REDACTED);
  }
  return out
    .replace(SECRET_HEADER, (all, name, sep, value) => (value.includes(REDACTED) ? all : `${name}${sep}${REDACTED}`))
    .replace(KEY_SHAPES, REDACTED)
    .replace(BEARER, (all, word, space, token) => {
      // Prose ("bearer instruments") isn't a token.
      if (/^[a-z]+$/.test(token)) return all;
      const dot = token.endsWith(".") ? "." : "";
      return `${word}${space}${REDACTED}${dot}`;
    })
    .replace(BASIC, (all, word, space, value) => (/^[a-z]+$/.test(value) ? all : `${word}${space}${REDACTED}`))
    .replace(URL_CREDENTIALS, `$1${REDACTED}@`)
    .replace(CONNECT_LINK, `$1${REDACTED}`)
    .replace(CURL_USER, (all, flag, sep, user, pass) => (harmless(pass) ? all : `${flag}${sep}${user}:${REDACTED}`))
    .replace(MYSQL_PASSWORD, `$1-p${REDACTED}`)
    .replace(ASSIGN, (all, name, sep, value) => (isSecretName(name) ? `${name}${sep}${hide(value)}` : all))
    .replace(COLON, (all, q, name, sep, value) => (isSecretName(name) ? `${q}${name}${q}${sep}${hide(value)}` : all))
    .replace(FLAG, (all, dashes, name, sep, value) => (isSecretName(name) ? `${dashes}${name}${sep}${hide(value)}` : all));
}

/**
 * #100: redact a whole file and keep every line where it was, so a diff's
 * line numbers still point at the right lines. A private key block becomes
 * [REDACTED] on its first line and empty lines after it; every other rule
 * already stays within a line. Returns null if the line count still
 * changed (a known value spanning lines, say): the caller sends no text.
 * @param {string} text
 * @param {readonly string[]} [known]
 * @returns {string | null}
 */
export function redactLines(text, known = []) {
  const kept = text.replace(PRIVATE_KEY, (block) => REDACTED + "\n".repeat(block.split("\n").length - 1));
  const out = redact(kept, known);
  return out.split("\n").length === text.split("\n").length ? out : null;
}

/** Known values shorter than this are skipped (PORT=3000, DEBUG=true). */
const MIN_KNOWN = 8;
/** .env files bigger than this are skipped. */
const MAX_ENV_FILE = 64 * 1024;
/** .env.example and the like hold placeholders, not secrets. */
const ENV_FILE = /^\.env(?:\.[\w.-]+)?$/;
const PLACEHOLDER_FILE = /\.(?:example|sample|template|dist|defaults)$/;

/**
 * Whether a .env value is worth hiding everywhere it appears. A secret-named
 * one always is; any other only if it looks like data, not a plain word
 * (NODE_ENV=development) or a bare address (SITE_URL=http://localhost:5173).
 * @param {string} name
 * @param {string} value
 */
function worthHiding(name, value) {
  if (value.length < MIN_KNOWN || harmless(value)) return false;
  if (isSecretName(name)) return true;
  if (/^[A-Za-z_-]+$/.test(value)) return false;
  if (/^https?:\/\/[^\s@/?#]+\/?$/.test(value)) return false;
  return true;
}

/** One .env line's name and value, quotes and trailing comment removed. */
function parseEnvLine(/** @type {string} */ line) {
  const m = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*=\s*(.*?)\s*$/.exec(line);
  if (!m) return null;
  const name = m[1] ?? "";
  let value = m[2] ?? "";
  const q = value[0];
  if ((q === '"' || q === "'") && value.length >= 2 && value.endsWith(q)) value = value.slice(1, -1);
  else value = value.replace(/\s+#.*$/, "");
  return { name, value };
}

/**
 * #118: the variables the shell sets to a folder. `pwd` makes a name secret
 * (DB_PWD), so PWD counted as secret-named, and its value, the working
 * folder, was hidden in every absolute project path. OLDPWD reads as one word
 * and isn't caught today; it's here so a change to the words can't start.
 * Only knownValues skips them: `PWD=…`, `--pwd …` and `"pwd": …` in text are
 * still hidden.
 */
const FOLDER_VARIABLES = new Set(["PWD", "OLDPWD"]);

/**
 * The literal values to hide wherever they appear, longest first: every
 * value worth hiding in the project folder's .env files, and the values of
 * secret-named environment variables, but never the working folder's (#118).
 * Never throws: what can't be read is skipped, and the patterns still apply.
 * @param {string | null} dir the project folder (steps.mjs's projectDir), or null
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
export function knownValues(dir, env) {
  /** @type {Set<string>} */
  const values = new Set();
  for (const [name, value] of Object.entries(env)) {
    if (typeof value === "string" && value.length >= MIN_KNOWN && isSecretName(name) && !FOLDER_VARIABLES.has(name) && !harmless(value)) values.add(value);
  }
  if (dir) {
    let files = /** @type {string[]} */ ([]);
    try {
      files = readdirSync(dir).filter((f) => ENV_FILE.test(f) && !PLACEHOLDER_FILE.test(f));
    } catch {
      // No folder: patterns only.
    }
    for (const file of files) {
      try {
        const path = join(dir, file);
        if (!statSync(path).isFile() || statSync(path).size > MAX_ENV_FILE) continue;
        for (const line of readFileSync(path, "utf8").split(/\r?\n/)) {
          const entry = parseEnvLine(line);
          if (entry && worthHiding(entry.name, entry.value)) values.add(entry.value);
        }
      } catch {
        // Unreadable: skip it.
      }
    }
  }
  return [...values].sort((a, b) => b.length - a.length);
}

/**
 * The start of a long text, at most `max` characters, cut back to the last
 * line break (or space), so a secret is never split in two: half a key no
 * longer matches its pattern. Redact the result, then cut it to size.
 * @param {string} text
 * @param {number} max
 */
export function head(text, max) {
  if (text.length <= max) return text;
  const slice = text.slice(0, max + 1);
  const nl = slice.lastIndexOf("\n");
  if (nl > 0) return slice.slice(0, nl).trimEnd();
  for (let i = slice.length - 1; i > 0; i--) {
    if (/[\s,;]/.test(slice[i] ?? "")) return slice.slice(0, i).trimEnd();
  }
  return "";
}
