// @ts-check
// A shared session's file changes (#100): for each Write and Edit, the diff
// and the whole file after the change, so viewers can open them on the live
// page. Plan: docs/plans/2026-12-11-100-file-panel.md.
//
// Built from the event only, never read again from disk: Write's `content`,
// or Edit's `originalFile` with its `structuredPatch` applied (checked hunk
// by hunk; Stage 1 found it equals the disk, with CRLF as LF). The old and
// new texts are each redacted whole, with every line kept in place
// (redactLines), and the hunks sent are rebuilt from those redacted texts at
// the patch's positions. So the diff, the whole file and its line numbers
// always agree, and a secret spanning lines is caught as it would be in the
// whole file. If redaction throws, or can't keep the lines, nothing is sent.
//
// Never sent: secret-named files (secretFile), gitignored files (and any file
// when git can't say), anything under Tap In's own folder, files outside the
// project or reached through a symlink out of it, a change held for review
// (`staged`), binary files, and files over the caps below. With the host's
// `share_files` set to "off", none at all (shareFiles in share.mjs).
// The step itself (steps.mjs) keeps its counts either way.
//
// A brief's files (briefFiles, Stage 4): for each of ask_teammate's
// `affects` items that names a text file in the project, its current text,
// read from disk, with the same rules, at most 5.

import { spawnSync } from "node:child_process";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { tapInDir } from "./share.mjs";
import { fileCleaner, projectDir } from "./steps.mjs";

/** The tools whose changes are sent. NotebookEdit stays counts only. */
export const FILE_TOOLS = new Set(["Write", "Edit", "MultiEdit"]);
/** The whole file is sent up to this many characters… */
export const MAX_TEXT = 200_000;
/** …and this many lines; over either, only the diff (`too_big`). */
export const MAX_LINES = 5_000;
/** The diff's hunks are sent up to this many characters of JSON; over that, nothing. */
export const MAX_DIFF = 200_000;
/** A file (old or new) over this many characters isn't looked at: nothing is sent. */
export const MAX_LOOK = 1_000_000;
/** The longest path sent (the table allows 500). */
const MAX_PATH = 500;
/** How long `git check-ignore` may take. */
const GIT_TIMEOUT_MS = 1000;

/**
 * Files that hold secrets by their name or folder, whatever is in them. Tested
 * one by one in files.test.mjs.
 */
const SECRET_NAMES = [
  /^\.env(?:\..*)?$/, // .env, .env.local, .env.example
  /\.env$/, // prod.env
  /\.(?:pem|key|p12|pfx|jks|keystore|gpg|kdbx|ppk)$/,
  /^id_(?:rsa|dsa|ecdsa|ed25519)(?:\..*)?$/,
  /^\.(?:npmrc|pypirc|netrc|pgpass|git-credentials|htpasswd|dockercfg)$/,
  /^credentials(?:\..*)?$/,
  /^secrets?(?:\..*)?$/,
  /\.secrets?$/,
];
const SECRET_FOLDERS = new Set([".ssh", ".aws", ".gnupg", ".docker", ".kube"]);

/**
 * Whether a project file's name or folder marks it as holding secrets.
 * @param {string} rel the path relative to the project
 */
export function secretFile(rel) {
  const parts = rel.toLowerCase().split(/[\\/]/).filter(Boolean);
  const name = parts.at(-1) ?? "";
  return parts.slice(0, -1).some((p) => SECRET_FOLDERS.has(p)) || SECRET_NAMES.some((re) => re.test(name));
}

/**
 * Whether git ignores the file: true, false, or null when git can't say (no
 * git, a timeout, another error), which counts as ignored. A folder that
 * isn't a git repository ignores nothing.
 * @param {string} dir the project folder
 * @param {string} rel the file, relative to it
 * @returns {boolean | null}
 */
export function gitIgnored(dir, rel) {
  const r = spawnSync("git", ["check-ignore", "-q", "--", rel], {
    cwd: dir,
    timeout: GIT_TIMEOUT_MS,
    stdio: ["ignore", "ignore", "pipe"],
    encoding: "utf8",
  });
  if (r.error) return null;
  if (r.status === 0) return true;
  if (r.status === 1) return false;
  if (r.status === 128 && /not a git repository/i.test(r.stderr ?? "")) return false;
  return null;
}

/** Whether `path` is `dir` or inside it. */
const inside = (/** @type {string} */ dir, /** @type {string} */ path) => {
  const rel = relative(dir, path);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/**
 * The file's path relative to the project, if it's a file inside it, also
 * once symlinks are followed, and not under Tap In's own folder. Null
 * otherwise (or when it can't be checked).
 * @param {unknown} cwd
 * @param {string} file
 * @returns {{ dir: string, rel: string, realDir: string, realRel: string } | null}
 */
export function projectFile(cwd, file) {
  const dir = projectDir(cwd);
  if (!dir) return null;
  try {
    const full = resolve(dir, file);
    const rel = relative(dir, full);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return null;
    const realDir = realpathSync(dir);
    const real = realpathSync(full);
    if (real === realDir || !inside(realDir, real)) return null;
    const tapIn = resolve(tapInDir());
    let realTapIn = tapIn;
    try {
      realTapIn = realpathSync(tapIn);
    } catch {
      // Not there yet: the plain path still counts.
    }
    if (inside(tapIn, full) || inside(realTapIn, real)) return null;
    // #100, audit: also the file a symlink points to, for the never-sent checks.
    return { dir, rel: rel.split(sep).join("/"), realDir, realRel: relative(realDir, real).split(sep).join("/") };
  } catch {
    return null;
  }
}

/**
 * Whether a project file is on the never-sent list: secret-named or
 * gitignored, as written or as the file a symlink points to (#100, audit: a
 * plainly named link to `.env` or a gitignored file is never sent either).
 * @param {{ dir: string, rel: string, realDir: string, realRel: string }} where
 */
function neverSent(where) {
  if (secretFile(where.rel) || secretFile(where.realRel)) return true;
  if (gitIgnored(where.dir, where.rel) !== false) return true;
  return where.realRel !== where.rel && gitIgnored(where.realDir, where.realRel) !== false;
}

/**
 * @typedef {{ oldStart: number, oldLines: number, newStart: number, newLines: number, lines: string[] }} Hunk
 */

/**
 * A structuredPatch, if it's a list of well-formed hunks.
 * @param {unknown} patch
 * @returns {Hunk[] | null}
 */
function hunksOf(patch) {
  if (!Array.isArray(patch)) return null;
  const num = (/** @type {unknown} */ n) => typeof n === "number" && Number.isInteger(n) && n >= 0;
  for (const h of patch) {
    if (h === null || typeof h !== "object") return null;
    const { oldStart, oldLines, newStart, newLines, lines } = /** @type {Record<string, unknown>} */ (h);
    if (![oldStart, oldLines, newStart, newLines].every(num)) return null;
    if (!Array.isArray(lines) || !lines.every((l) => typeof l === "string" && /^[ +\-\\]/.test(l))) return null;
  }
  return /** @type {Hunk[]} */ (patch);
}

/** Where a hunk starts in a file's lines (0-based); an empty side starts after its line. */
const startOf = (/** @type {number} */ start, /** @type {number} */ count) => start - 1 + (count === 0 ? 1 : 0);

/**
 * The old text with the hunks applied, or null if a context or removed line
 * doesn't match the old text where the hunk says it is.
 * @param {string} old
 * @param {Hunk[]} hunks
 */
export function applyHunks(old, hunks) {
  const lines = old.split("\n");
  /** @type {string[]} */
  const out = [];
  let i = 0;
  for (const h of hunks) {
    const start = startOf(h.oldStart, h.oldLines);
    if (start < i || start > lines.length) return null;
    while (i < start) out.push(/** @type {string} */ (lines[i++]));
    for (const line of h.lines) {
      const mark = line[0];
      const body = line.slice(1);
      if (mark === "\\") continue;
      if (mark === "+") out.push(body);
      else {
        if (lines[i] !== body) return null;
        if (mark === " ") out.push(body);
        i++;
      }
    }
  }
  while (i < lines.length) out.push(/** @type {string} */ (lines[i++]));
  return out.join("\n");
}

/**
 * The hunks again, with every line taken from the redacted texts at the
 * hunk's positions: removed lines from the old text, the rest from the new.
 * @param {Hunk[]} hunks
 * @param {string[]} oldLines the redacted old text's lines
 * @param {string[]} newLines the redacted new text's lines
 * @returns {Hunk[] | null}
 */
function rebuild(hunks, oldLines, newLines) {
  /** @type {Hunk[]} */
  const out = [];
  for (const h of hunks) {
    let o = startOf(h.oldStart, h.oldLines);
    let n = startOf(h.newStart, h.newLines);
    /** @type {string[]} */
    const lines = [];
    for (const line of h.lines) {
      const mark = line[0];
      // "\ No newline at end of file" carries no file text.
      if (mark === "\\") lines.push("\\ No newline at end of file");
      else if (mark === "-") lines.push(`-${oldLines[o++] ?? ""}`);
      else if (mark === "+") lines.push(`+${newLines[n++] ?? ""}`);
      else {
        lines.push(` ${newLines[n++] ?? ""}`);
        o++;
      }
      if (o > oldLines.length || n > newLines.length) return null;
    }
    out.push({ oldStart: h.oldStart, oldLines: h.oldLines, newStart: h.newStart, newLines: h.newLines, lines });
  }
  return out;
}

/** A text's lines, not counting a final newline as one. */
const lineCount = (/** @type {string} */ text) => (text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0));

/**
 * The old and new texts of a Write or Edit, from its response, or null.
 * @param {string} tool
 * @param {Record<string, unknown>} r the tool's response
 * @returns {{ old: string | null, now: string, hunks: Hunk[] | null } | null}
 */
function texts(tool, r) {
  if (tool === "Write") {
    if (typeof r.content !== "string") return null;
    if (r.type === "create") return { old: null, now: r.content, hunks: null };
    if (r.type !== "update" || typeof r.originalFile !== "string") return null;
    // The patch is trusted only if it turns the old text into the new one.
    const hunks = hunksOf(r.structuredPatch);
    const fits = hunks && hunks.length > 0 && applyHunks(r.originalFile, hunks) === r.content;
    return { old: r.originalFile, now: r.content, hunks: fits ? hunks : null };
  }
  // Edit (and MultiEdit, if a host still has it).
  if (typeof r.originalFile !== "string") return null;
  const hunks = hunksOf(r.structuredPatch);
  if (!hunks || hunks.length === 0) return null;
  const now = applyHunks(r.originalFile, hunks);
  if (now === null) return null;
  // A cheap second check: the edit's new text is in the result.
  if (typeof r.newString === "string" && r.newString && r.userModified !== true && !now.includes(r.newString)) return null;
  return { old: r.originalFile, now, hunks };
}

/**
 * What a shared session sends for one PostToolUse of Write or Edit: the
 * path, the redacted diff and the whole redacted file, or null to send
 * nothing (the step keeps its counts). Never throws.
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 * @param {(text: string) => string | null} [clean] the whole-file redactor; tests pass one that throws
 * @returns {Record<string, unknown> | null}
 */
export function fileChangeFor(sessionId, event, clean = fileCleaner(event.cwd)) {
  try {
    return build(sessionId, event, clean);
  } catch {
    return null;
  }
}

/**
 * @param {string} sessionId
 * @param {Record<string, unknown>} event
 * @param {(text: string) => string | null} clean
 */
function build(sessionId, event, clean) {
  const tool = typeof event.tool_name === "string" ? event.tool_name : "";
  const toolUseId = event.tool_use_id;
  if (!FILE_TOOLS.has(tool) || typeof toolUseId !== "string" || !toolUseId || toolUseId.length > 100) return null;
  const response = event.tool_response;
  if (response === null || typeof response !== "object") return null;
  const r = /** @type {Record<string, unknown>} */ (response);
  // Held for the host's review: the file didn't change.
  if (r.staged === true) return null;
  const input = event.tool_input !== null && typeof event.tool_input === "object" ? /** @type {Record<string, unknown>} */ (event.tool_input) : {};
  const file = typeof r.filePath === "string" ? r.filePath : typeof input.file_path === "string" ? input.file_path : null;
  if (!file) return null;

  const where = projectFile(event.cwd, file);
  if (!where || neverSent(where)) return null;

  const t = texts(tool, r);
  if (!t) return null;
  if (t.now.length > MAX_LOOK || (t.old?.length ?? 0) > MAX_LOOK) return null;
  if (t.now.includes("\0") || t.old?.includes("\0")) return null;

  const path = clean(where.rel);
  const now = clean(t.now);
  const old = t.old === null ? null : clean(t.old);
  if (!path || path.length > MAX_PATH || now === null || (t.old !== null && old === null)) return null;

  const hunks = t.hunks && old !== null ? rebuild(t.hunks, old.split("\n"), now.split("\n")) : null;
  if (t.hunks && !hunks) return null;
  if (hunks && JSON.stringify(hunks).length > MAX_DIFF) return null;

  const tooBig = now.length > MAX_TEXT || lineCount(now) > MAX_LINES;
  // A new file, or a Write with no usable patch, has only the whole text to show.
  if (tooBig && !hunks) return null;
  return {
    action: "file",
    session_id: sessionId,
    tool_use_id: toolUseId,
    path,
    created: t.old === null,
    hunks,
    text: tooBig ? null : now,
    too_big: tooBig,
  };
}

// ---------------------------------------------------------------------------
// A brief's files (Stage 4)
// ---------------------------------------------------------------------------

/** At most this many files go with a brief. */
export const MAX_BRIEF_FILES = 5;

/**
 * An `affects` item as a path: trimmed, without wrapping backticks or quotes
 * or a leading "./". The page matches items to files the same way
 * (web/src/lib/files.ts, `affectsPath`).
 * @param {string} item
 */
export function affectsPath(item) {
  return item.trim().replace(/^([`'"])(.*)\1$/, "$2").trim().replace(/^\.\//, "");
}

/**
 * The files a brief affects: for each `affects` item that is an existing
 * text file inside the project (also once symlinks are followed), not
 * secret-named, gitignored or under Tap In's folder, and within the caps, its
 * path and current text, redacted with every line kept. Items that aren't
 * such a file are left out (they stay plain text in the brief). At most
 * MAX_BRIEF_FILES, each path once. Never throws.
 * @param {unknown} affects ask_teammate's raw `affects` argument
 * @param {unknown} cwd the project folder
 * @param {(text: string) => string | null} [clean]
 * @returns {{ path: string, text: string }[]}
 */
export function briefFiles(affects, cwd, clean = fileCleaner(cwd)) {
  /** @type {{ path: string, text: string }[]} */
  const out = [];
  if (!Array.isArray(affects)) return out;
  const seen = new Set();
  for (const item of affects.slice(0, 20)) {
    if (out.length >= MAX_BRIEF_FILES) break;
    if (typeof item !== "string" || item.length > 300) continue;
    try {
      const file = affectsPath(item);
      if (!file || /[\n\r]/.test(file)) continue;
      const where = projectFile(cwd, file);
      if (!where || seen.has(where.rel)) continue;
      seen.add(where.rel);
      const full = resolve(where.dir, where.rel);
      const stat = statSync(full);
      if (!stat.isFile() || stat.size > MAX_LOOK) continue;
      if (neverSent(where)) continue;
      const raw = readFileSync(full, "utf8");
      if (raw.includes("\0") || raw.includes("\uFFFD")) continue;
      // Line endings as Claude Code reports them for edits (#100, Stage 1).
      const text = clean(raw.replace(/\r\n/g, "\n"));
      const path = clean(where.rel);
      if (text === null || !path || path.length > MAX_PATH) continue;
      if (text.length > MAX_TEXT || lineCount(text) > MAX_LINES) continue;
      out.push({ path, text });
    } catch {
      // Unreadable, or redaction threw: leave this one out.
    }
  }
  return out;
}
