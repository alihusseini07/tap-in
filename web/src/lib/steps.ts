// How the live page words and groups Claude's steps (#50). Pure functions.
import type { Step, TimelineItem } from './timeline.ts'

/**
 * The plugin's verbs (plugin/scripts/steps.mjs) and their past tense. A step
 * that finished reads as done ("Read `api/users.ts`"), like a log, while a
 * running one keeps the -ing form.
 */
const PAST: Record<string, string> = {
  Reading: 'Read',
  Writing: 'Wrote',
  Editing: 'Edited',
  Running: 'Ran',
  Searching: 'Searched',
  Finding: 'Found',
  Fetching: 'Fetched',
  Starting: 'Started',
  Using: 'Used',
  Updating: 'Updated',
  Asking: 'Asked',
  Loading: 'Loaded',
  Changing: 'Changed',
}

/** "Reading `a.ts`" → "Read `a.ts`". Summaries that don't start with a known verb are unchanged. */
export function pastTense(summary: string): string {
  const match = /^([A-Z][a-z]+)(?=[\s:]|$)/.exec(summary)
  const past = match && PAST[match[1]]
  return past ? past + summary.slice(match[1].length) : summary
}

/** A step that ended because its turn did (denied, interrupted): not a real failure. */
export function didNotFinish(step: Step): boolean {
  return step.status === 'failed' && step.detail === "Didn't finish"
}

/** The words a row shows: past tense once the step has really finished. */
export function stepWords(step: Step): string {
  if (step.kind !== 'tool' || step.status === 'running' || step.status === null || didNotFinish(step)) return step.summary
  return pastTense(step.summary)
}

export type StepIcon = 'read' | 'edit' | 'run' | 'search' | 'web' | 'agent' | 'todo' | 'skill' | 'ask' | 'other'

const ICONS: Record<string, StepIcon> = {
  Read: 'read',
  Write: 'edit',
  Edit: 'edit',
  MultiEdit: 'edit',
  NotebookEdit: 'edit',
  Bash: 'run',
  Grep: 'search',
  Glob: 'search',
  WebSearch: 'web',
  WebFetch: 'web',
  Task: 'agent',
  Agent: 'agent',
  TodoWrite: 'todo',
  Skill: 'skill',
  AskUserQuestion: 'ask',
}

/** Which icon a tool step gets. Tap In's own tools (mcp__…ask_teammate) ask a teammate. */
export function stepIcon(step: Step): StepIcon {
  const tool = step.tool_name ?? ''
  if (tool in ICONS) return ICONS[tool]
  if (tool.endsWith('ask_teammate')) return 'ask'
  return 'other'
}

const MINOR = new Set(['Read', 'Grep', 'Glob'])

/** A finished read or search by the main agent: the steps that group. */
function isMinor(item: TimelineItem): item is { type: 'step'; row: Step } {
  return (
    item.type === 'step' &&
    item.row.kind === 'tool' &&
    item.row.status === 'done' &&
    item.row.agent_id === null &&
    MINOR.has(item.row.tool_name ?? '')
  )
}

export type Entry = TimelineItem | { type: 'group'; rows: Step[] }

/**
 * Folds runs of two or more finished reads and searches (Read, Grep, Glob)
 * into one group entry (Ali, Dec 9). Running, failed and subagent steps, and
 * anything else, break a run. Order is kept.
 */
export function groupMinorSteps(items: TimelineItem[]): Entry[] {
  const entries: Entry[] = []
  let run: Step[] = []
  const flush = () => {
    if (run.length >= 2) entries.push({ type: 'group', rows: run })
    else if (run.length === 1) entries.push({ type: 'step', row: run[0] })
    run = []
  }
  for (const item of items) {
    if (isMinor(item)) run.push(item.row)
    else {
      flush()
      entries.push(item)
    }
  }
  flush()
  return entries
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** A group's one line: "Read 3 files · searched the code 2 times · found files once". */
export function groupLabel(rows: Step[]): string {
  const count = (tool: string) => rows.filter((r) => r.tool_name === tool).length
  const times = (n: number) => (n === 1 ? 'once' : `${n} times`)
  const parts = [
    count('Read') && `read ${plural(count('Read'), 'file', 'files')}`,
    count('Grep') && `searched the code ${times(count('Grep'))}`,
    count('Glob') && `found files ${times(count('Glob'))}`,
  ].filter((p): p is string => Boolean(p))
  const line = parts.join(' · ')
  return line.charAt(0).toUpperCase() + line.slice(1)
}

/** A step's result as lines added and removed ("+24 −6" from Write and Edit, #57; a new file's "+38" has no removed), or null for any other result. */
export const lineCounts = (detail: string | null) => (detail ? /^\+(\d+)(?: [−-](\d+))?$/.exec(detail) : null)
