// @ts-check
// The project's own skills a viewer may ask Claude to run from the live page
// (#78, Stage 5; plan: docs/plans/2026-12-10-78-wake-claude.md).
//
// Ali, Dec 10: only the project's skills (<project>/.claude/skills/<folder>/
// SKILL.md), and only those Claude may invoke. A skill that sets
// `disable-model-invocation` stays host-only. The host's personal skills
// (~/.claude/skills), plugins' skills (Tap In's included) and Claude Code's
// built-ins are never offered: nothing here reads them.
//
// When sharing starts, each allowed skill's name and description go with the
// `start` request (the one new thing that leaves the laptop), the
// description redacted like any event value and cut. Before a viewer's skill
// request reaches Claude, the hook checks it again against the project's
// skills as they are then (`allowedSkill`).

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { cut, textCleaner } from "./steps.mjs";

/** Claude Code's skill names: lowercase letters, digits and hyphens. valid_skills checks the same. */
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/;
/** At most this many skills, as the database allows. */
const MAX_SKILLS = 30;
/** A description is cut to this, as the database allows. */
const MAX_DESCRIPTION = 300;
/** A SKILL.md larger than this isn't read: frontmatter sits at the top. */
const MAX_READ = 64 * 1024;

/** @typedef {{ name: string, description: string | null, modelInvocable: boolean }} SkillFile */

/** A frontmatter value: unquoted, single- or double-quoted, on one line. */
function scalar(/** @type {string} */ raw) {
  const v = raw.trim();
  if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
    return v.slice(1, -1).replace(/\\"/g, '"').replace(/''/g, "'");
  }
  return v;
}

/**
 * What Tap In needs from a SKILL.md's frontmatter: `name`, `description`
 * (one line, or a folded `>` / literal `|` block) and
 * `disable-model-invocation`. Null when there's no frontmatter.
 * @param {string} text
 * @returns {{ name?: string, description?: string, disableModelInvocation: boolean } | null}
 */
export function frontmatter(text) {
  const lines = text.replace(/^﻿/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return null;
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) return null;
  /** @type {{ name?: string, description?: string, disableModelInvocation: boolean }} */
  const out = { disableModelInvocation: false };
  for (let i = 1; i < end; i++) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(lines[i]);
    if (!m) continue;
    const [, key, rest] = m;
    let value = scalar(rest);
    if (/^[>|][+-]?$/.test(value)) {
      // A block: the indented lines after it.
      const block = [];
      while (i + 1 < end && (/^\s+\S/.test(lines[i + 1]) || lines[i + 1].trim() === "")) block.push(lines[++i].trim());
      value = block.join(value.startsWith(">") ? " " : "\n").trim();
    }
    if (key === "name") out.name = value;
    else if (key === "description") out.description = value;
    else if (key === "disable-model-invocation") out.disableModelInvocation = /^(true|yes|on)$/i.test(value);
  }
  return out;
}

/**
 * Every skill in the project's .claude/skills/, read from its SKILL.md. A
 * skill's name is its frontmatter `name`, else its folder's.
 * @param {unknown} cwd the project folder
 * @returns {SkillFile[]}
 */
function skillFiles(cwd) {
  if (typeof cwd !== "string" || !cwd) return [];
  const root = join(cwd, ".claude", "skills");
  /** @type {string[]} */
  let folders;
  try {
    folders = readdirSync(root);
  } catch {
    return [];
  }
  /** @type {SkillFile[]} */
  const skills = [];
  for (const folder of folders.sort()) {
    try {
      const text = readFileSync(join(root, folder, "SKILL.md"), "utf8");
      if (text.length > MAX_READ) continue;
      const fm = frontmatter(text);
      if (!fm) continue;
      const name = (fm.name ?? folder).trim();
      if (!SKILL_NAME.test(name)) continue;
      skills.push({ name, description: fm.description?.trim() || null, modelInvocable: !fm.disableModelInvocation });
    } catch {
      // No SKILL.md, or unreadable: not a skill.
    }
  }
  return skills;
}

/**
 * The project's folder, for finding its skills: Claude Code's
 * CLAUDE_PROJECT_DIR, which stays put when Claude `cd`s into a subfolder (as
 * the MCP server uses), else the event's cwd.
 * @param {Record<string, unknown>} event
 */
export function projectRoot(event) {
  return process.env.CLAUDE_PROJECT_DIR || (typeof event.cwd === "string" ? event.cwd : undefined);
}

/**
 * The project's skills a viewer may pick, to send when sharing starts:
 * model-invocable only, names unique, descriptions redacted and cut, at most
 * 30. Empty on any error: sharing never waits on this.
 * @param {unknown} cwd the project folder
 * @returns {{ name: string, description: string | null }[]}
 */
export function projectSkills(cwd) {
  try {
    const clean = textCleaner(typeof cwd === "string" ? cwd : undefined);
    /** @type {Map<string, { name: string, description: string | null }>} */
    const byName = new Map();
    for (const s of skillFiles(cwd)) {
      if (!s.modelInvocable || byName.has(s.name)) continue;
      let description = null;
      try {
        description = s.description ? cut(clean(s.description), MAX_DESCRIPTION) || null : null;
      } catch {
        // Redaction failed: the name alone (fail closed).
      }
      byName.set(s.name, { name: s.name, description });
      if (byName.size === MAX_SKILLS) break;
    }
    return [...byName.values()];
  } catch {
    return [];
  }
}

/**
 * Whether a viewer's skill request may reach Claude: it names one of the
 * project's skills that Claude may invoke, as they are now.
 * @param {unknown} cwd
 * @param {unknown} name
 */
export function allowedSkill(cwd, name) {
  if (typeof name !== "string" || !SKILL_NAME.test(name)) return false;
  try {
    return skillFiles(cwd).some((s) => s.name === name && s.modelInvocable);
  } catch {
    return false;
  }
}
