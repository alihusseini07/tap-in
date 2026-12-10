// The project's skills a viewer can ask Claude to run from the note bar
// (#78, Stage 5; plan: docs/plans/2026-12-10-78-wake-claude.md). The host's
// plugin sends them when sharing starts: only the project's own skills that
// Claude may invoke, names and descriptions, redacted. Tap In's commands and
// Claude Code's built-ins are never among them, and the page says so if a
// viewer types one.
import type { Json } from './database.types.ts'

export interface Skill {
  readonly name: string
  readonly description: string | null
}

/** The same shape the database's valid_skills checks. */
const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/

/** A session's `skills` JSON as a list; anything malformed drops out. */
export function skillsFrom(json: Json | undefined): Skill[] {
  if (!Array.isArray(json)) return []
  const seen = new Set<string>()
  const skills: Skill[] = []
  for (const item of json) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) continue
    const name = item.name
    if (typeof name !== 'string' || !SKILL_NAME.test(name) || seen.has(name)) continue
    seen.add(name)
    const description = typeof item.description === 'string' && item.description.trim() ? item.description.trim() : null
    skills.push({ name, description })
  }
  return skills
}

/**
 * A note that starts with a command, `/name` then a space or the end: the
 * command's name (`clear`, `tap-in:collaborate`, `pre-pr-audit`) and the rest
 * of the note. Null for anything else, e.g. "/api/users is slow".
 */
export function leadingCommand(body: string): { name: string; rest: string } | null {
  const match = /^\s*\/([A-Za-z][\w:-]*)(?:\s+([\s\S]*))?$/.exec(body)
  return match ? { name: match[1], rest: (match[2] ?? '').trim() } : null
}
