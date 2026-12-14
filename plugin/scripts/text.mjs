// @ts-check
// Text helpers with no imports of their own (Node's aside), so every plugin script can use
// them without an import cycle (#59, architecture review): share.mjs can't
// import steps.mjs or answers.mjs, which import it.
//
// - str, cut, cutBlock: trimming and cutting (from steps.mjs, #5, #6);
// - lineCount: a text's lines, not counting a final newline (from steps.mjs,
//   #5; shared with files.mjs, #100, architecture review);
// - viewerText, viewerName: untrusted text made safe for the host's terminal
//   (from answers.mjs, #10, #14), also used for an account's name and email
//   from the server (#59);
// - styled: colour for the host's terminal (#78, #59);
// - block, TONE, bold, dim, blockWidth: the host's coloured blocks (#80).
//
// steps.mjs and answers.mjs re-export what they used to define, so their
// callers are unchanged.

import { openSync } from "node:fs";
import { WriteStream } from "node:tty";

/** Longest one-line summary by default. */
const MAX_LINE = 200;

/** A trimmed string field, or null. */
export function str(/** @type {unknown} */ value) {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** Cut to `max` characters on one line, ending with an ellipsis when cut. */
export function cut(/** @type {string} */ text, max = MAX_LINE) {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}

/** Cut to `max` characters, keeping line breaks, ending with an ellipsis when cut. */
export function cutBlock(/** @type {string} */ text, /** @type {number} */ max) {
  const block = text.trim();
  return block.length > max ? `${block.slice(0, max - 1)}…` : block;
}

/**
 * Control characters (but line breaks and tabs) and bidirectional overrides:
 * untrusted text that could move the host's cursor, recolour their terminal
 * or flip how a line reads.
 */
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g;

/** A non-blank string, control characters stripped, cut to `max` (line breaks kept), or null. */
export function viewerText(/** @type {unknown} */ value, /** @type {number} */ max) {
  const s = str(typeof value === "string" ? value.replace(CONTROL, "") : value);
  return s ? cutBlock(s, max) : null;
}

/** The same, on one line (any whitespace, \u2028 and \u2029 included, becomes a space). */
export function viewerName(/** @type {unknown} */ value, /** @type {number} */ max) {
  const s = viewerText(value, max);
  return s ? cut(s, max) : null;
}

/**
 * #127: the line under a link that went on the host's clipboard, for a block
 * (its own line, as /tap-in:connect's, #80); nothing when it didn't.
 * @param {boolean} copied
 * @returns {BlockLine[]}
 */
export function copiedLine(copied) {
  return copied ? [[dim("Copied to your clipboard.")]] : [];
}

/** A headless run (`-p`, the SDKs): nobody is at the terminal (#78, Stage 1; #127). */
export function headless() {
  return (process.env.CLAUDE_CODE_ENTRYPOINT ?? "").startsWith("sdk-");
}

/**
 * Colour for the host's terminal: Claude Code renders these codes in a
 * hook's systemMessage. NO_COLOR (no-color.org) leaves them out.
 * @param {string} code an SGR code, e.g. "1;96"
 * @param {string} text
 */
export function styled(code, text) {
  return process.env.NO_COLOR ? text : `\u001b[${code}m${text}\u001b[0m`;
}

/**
 * #80: Tap In's colours in the host's terminal, one per meaning (Ali, Dec 11):
 * on (sharing), something for the host to do, a viewer's note or action, a
 * teammate's answer, something that needs a look, and off (stopped).
 */
export const TONE = { on: "92", todo: "94", viewer: "96", answer: "38;5;213", warn: "93", off: "91" };

/**
 * Longest line in a block, after its bar (#80). Claude Code wraps a longer
 * line without the bar, so the hook wraps it first, to the host's terminal:
 * its width less 8 (Claude Code's indent, the bar, a margin), between 40 and
 * 160. Read from the controlling terminal (/dev/tty), since the hook's own
 * stdin and stdout are pipes; 100 if there's none. TAP_IN_COLUMNS sets the
 * width in tests. (Ali, Dec 11: 72 wrapped too much.)
 * @returns {number}
 */
export function blockWidth() {
  if (width === undefined) {
    const columns = Number(process.env.TAP_IN_COLUMNS) || terminalColumns();
    width = columns ? Math.max(40, Math.min(160, columns - 8)) : 100;
  }
  return width;
}
/** @type {number | undefined} */
let width;

/** The terminal's width in columns, or 0. Never throws, and leaves nothing open. */
function terminalColumns() {
  try {
    const stream = new WriteStream(openSync("/dev/tty", "w"));
    const columns = stream.columns ?? 0;
    stream.destroy();
    return columns;
  } catch {
    return 0;
  }
}

/** A piece of a block line in bold white: what to copy or act on (a link, a code, an answer). */
export const bold = (/** @type {string} */ text) => ({ text, code: "1;97" });
/** A piece in dim text: the small print. */
export const dim = (/** @type {string} */ text) => ({ text, code: "2" });

/**
 * @typedef {{ text: string, code?: string }} Piece
 * @typedef {string | Piece | Array<string | Piece>} BlockLine plain text, or styled pieces
 */

/**
 * Wrap pieces at spaces within `width`. A word too long for a line keeps its
 * own (a link is never broken). Pieces with no space between them stay glued.
 * @param {Piece[]} pieces
 * @param {number} width
 * @returns {Piece[][][]} lines of words, each word its pieces
 */
function wrapPieces(pieces, width) {
  /** @type {Piece[][]} */
  const words = [];
  let gap = false;
  for (const { text, code } of pieces) {
    text
      .replace(/\s+/g, " ")
      .split(" ")
      .forEach((part, i) => {
        if (i > 0) gap = true;
        if (!part) return;
        const last = words.at(-1);
        if (last && !gap) last.push({ text: part, code });
        else words.push([{ text: part, code }]);
        gap = false;
      });
  }
  const size = (/** @type {Piece[]} */ word) => word.reduce((n, p) => n + p.text.length, 0);
  /** @type {Piece[][][]} */
  const lines = [];
  let length = 0;
  for (const word of words) {
    const line = lines.at(-1);
    if (line && length + 1 + size(word) <= width) {
      line.push(word);
      length += 1 + size(word);
    } else {
      lines.push([word]);
      length = size(word);
    }
  }
  return lines;
}

/** A wrapped line, styled piece by piece, so a colour never runs past the line. */
function render(/** @type {Piece[][]} */ line) {
  /** @type {Piece[]} */
  const runs = [];
  line.forEach((word, i) => {
    // The space between two words keeps their style only when both have it.
    const before = line[i - 1]?.at(-1)?.code;
    const pieces = i > 0 ? [{ text: " ", code: before === word[0]?.code ? before : undefined }, ...word] : word;
    for (const piece of pieces) {
      const last = runs.at(-1);
      if (last && last.code === piece.code) last.text += piece.text;
      else runs.push({ ...piece });
    }
  });
  return runs.map((r) => (r.code ? styled(r.code, r.text) : r.text)).join("");
}

/**
 * A block for the host's terminal (#80, from #59's barred and #78's notes):
 * a bar in `tone` on every line, the heading bold in that colour (or, given
 * as pieces, styled piece by piece), then the lines, each wrapped within
 * blockWidth(). A leading line break starts it
 * below Claude Code's "… says:".
 * @param {string} tone a TONE value
 * @param {BlockLine} heading
 * @param {BlockLine[]} [lines]
 */
export function block(tone, heading, lines = []) {
  const bar = styled(`1;${tone}`, "▌");
  /** @type {(line: BlockLine, code?: string) => Piece[]} */
  const pieces = (line, code) =>
    (Array.isArray(line) ? line : [line]).map((p) => (typeof p === "string" ? { text: p, code } : p));
  const rows = [
    // A heading given as text is bold in the bar's colour; given as pieces, each keeps its own style.
    ...wrapPieces(typeof heading === "string" ? pieces(heading, `1;${tone}`) : pieces(heading), blockWidth()),
    ...lines.flatMap((line) => wrapPieces(pieces(line), blockWidth())),
  ];
  return `\n${rows.map((row) => `${bar} ${render(row)}`).join("\n")}`;
}

/** A text's lines, not counting a final newline as one (#5, Stage 1): Read's "N lines", and #100's whole-file cap. */
export function lineCount(/** @type {string} */ text) {
  return text === "" ? 0 : text.split("\n").length - (text.endsWith("\n") ? 1 : 0);
}

/**
 * #105: a Bash description split at its last "Why:" (capitalised, at the
 * start or after a space), as DESCRIBE_COMMANDS asks Claude to write it:
 * what the command does before it, why Claude runs it now after. Separators
 * left at the end of what it does go. No marker: all of it is what it does.
 * Run it on redacted text: the split must never cut a secret in two (#11).
 * @param {string} text
 * @returns {{ does: string | null, why: string | null }}
 */
export function splitWhy(text) {
  const t = text.trim();
  let at = -1;
  for (const m of t.matchAll(/(?:^|\s)Why:/g)) at = m.index + m[0].length - "Why:".length;
  if (at < 0) return { does: t || null, why: null };
  const does = t.slice(0, at).replace(/[\s;,:\u2013\u2014-]+$/, "");
  const why = t.slice(at + "Why:".length).trim();
  return { does: does || null, why: why || null };
}
