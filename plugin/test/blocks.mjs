// @ts-check
// #80: a test helper. The host's messages are blocks (text.mjs's block): a
// bar on every line, long lines wrapped. `unwrap` reads one back as plain
// text, so a test can match a sentence whatever the wrapping: the colour
// codes go, each "▌ " line joins the one before with a space, and a block
// starts on a line of its own.

/** @param {string} text */
export function unwrap(text) {
  return text
    .replace(/\u001b\[[0-9;]*m/g, "")
    .replace(/\n▌ /g, " ")
    .replace(/^▌ /, "")
    .trim();
}
