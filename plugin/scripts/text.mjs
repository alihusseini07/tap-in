// @ts-check
// Text helpers with no imports of their own, so every plugin script can use
// them without an import cycle (#59, architecture review): share.mjs can't
// import steps.mjs or answers.mjs, which import it.
//
// - str, cut, cutBlock: trimming and cutting (from steps.mjs, #5, #6);
// - viewerText, viewerName: untrusted text made safe for the host's terminal
//   (from answers.mjs, #10, #14), also used for an account's name and email
//   from the server (#59);
// - styled: colour for the host's terminal (#78, #59).
//
// steps.mjs and answers.mjs re-export what they used to define, so their
// callers are unchanged.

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
 * Colour for the host's terminal: Claude Code renders these codes in a
 * hook's systemMessage. NO_COLOR (no-color.org) leaves them out.
 * @param {string} code an SGR code, e.g. "1;96"
 * @param {string} text
 */
export function styled(code, text) {
  return process.env.NO_COLOR ? text : `\u001b[${code}m${text}\u001b[0m`;
}
