#!/usr/bin/env node
// A PR that changes plugin/ must raise the plugin's version (#127).
//
// Claude Code updates an installed plugin only when its version changes: with
// `version` set, a new commit with the same version is not an update, and with
// none, every commit to the repo is one, web-only too (#127, Stage 1). So
// Tap In keeps `version` and raises it with every change to plugin/, and CI's
// plugin-validate job runs this on pull requests.
//
// Usage: node scripts/check-plugin-version.mjs [base ref, default origin/main]
// Compares the working tree's plugin/ and plugin.json with the base ref's.
// In CI, HEAD is the PR merged into main, so this is the PR's own change;
// locally, merge main into the branch first (#115's rule).

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MANIFEST = "plugin/.claude-plugin/plugin.json";
const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/;

/**
 * Compares two MAJOR.MINOR.PATCH versions: negative, 0 or positive; null if either isn't one.
 * @param {unknown} a
 * @param {unknown} b
 */
export function compareVersions(a, b) {
  const pa = typeof a === "string" ? SEMVER.exec(a) : null;
  const pb = typeof b === "string" ? SEMVER.exec(b) : null;
  if (!pa || !pb) return null;
  for (let i = 1; i <= 3; i++) {
    const d = Number(pa[i]) - Number(pb[i]);
    if (d !== 0) return d;
  }
  return 0;
}

/**
 * The check itself: null when it passes, else what's wrong.
 * @param {{ changed: string[], base: unknown, head: unknown }} input
 *   changed: files under plugin/ that differ from the base; base and head: their versions
 */
export function versionProblem({ changed, base, head }) {
  if (changed.length === 0) return null;
  const order = compareVersions(head, base);
  if (order === null) return `plugin.json's version must be MAJOR.MINOR.PATCH (it's ${JSON.stringify(head)}, and main's is ${JSON.stringify(base)}).`;
  if (order > 0) return null;
  return [
    `plugin/ changed (${changed.length} file${changed.length === 1 ? "" : "s"}, e.g. ${changed[0]}), but plugin.json's version is ${head}, not higher than main's ${base}.`,
    `Raise "version" in ${MANIFEST}: hosts only get a plugin update when it changes.`,
  ].join("\n");
}

function main() {
  const base = process.argv[2] || "origin/main";
  const git = (/** @type {string[]} */ ...args) => execFileSync("git", args, { encoding: "utf8" });
  const changed = git("diff", "--name-only", base, "--", "plugin/").split("\n").filter(Boolean);
  const baseVersion = JSON.parse(git("show", `${base}:${MANIFEST}`)).version;
  const headVersion = JSON.parse(readFileSync(MANIFEST, "utf8")).version;
  const problem = versionProblem({ changed, base: baseVersion, head: headVersion });
  if (problem) {
    console.error(problem);
    process.exit(1);
  }
  console.log(changed.length ? `plugin/ changed and its version went from ${baseVersion} to ${headVersion}.` : "plugin/ didn't change.");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
