// The live session's rows, merged from the first load and Realtime events
// (#13). Pure functions, no Supabase: the load and the events can arrive in
// any order, so every row is kept by id and merged (docs/data-model.md,
// "Realtime").
import type { Database } from './database.types.ts'
import type { FileRow } from './files.ts'

type Tables = Database['public']['Tables']
export type Step = Tables['steps']['Row']
export type Decision = Tables['decisions']['Row']
export type Steer = Tables['steers']['Row']

/** The `sessions` columns a browser may read (`claude_session_id` is hidden). */
export const SESSION_COLUMNS =
  'id, title, host_name, project, status, created_at, ended_at, skills, viewers_answer_prompts, viewers_answer_questions, viewers_send_notes'
export type SessionInfo = Pick<
  Tables['sessions']['Row'],
  | 'id'
  | 'title'
  | 'host_name'
  | 'project'
  | 'status'
  | 'created_at'
  | 'ended_at'
  | 'skills'
  // #71: what viewers may do, from the host's account.
  | 'viewers_answer_prompts'
  | 'viewers_answer_questions'
  | 'viewers_send_notes'
>

export interface Timeline {
  readonly steps: ReadonlyMap<number, Step>
  readonly decisions: ReadonlyMap<string, Decision>
  readonly steers: ReadonlyMap<number, Steer>
  /** #100: file changes' metadata (no text), for the file panel; not in the timeline's list. */
  readonly files: ReadonlyMap<number, FileRow>
}

export const emptyTimeline: Timeline = { steps: new Map(), decisions: new Map(), steers: new Map(), files: new Map() }

interface Rows {
  steps: Step
  decisions: Decision
  steers: Steer
  files: FileRow
}
export type Table = keyof Rows

const finished = (s: Step) => s.status === 'done' || s.status === 'failed'

/** Is `incoming` an older copy of `held` that must not replace it? */
function isStale<T extends Table>(table: T, held: Rows[T], incoming: Rows[T]): boolean {
  if (table === 'steps') return finished(held as Step) && !finished(incoming as Step)
  if (table === 'decisions') return (held as Decision).status !== 'open' && (incoming as Decision).status === 'open'
  return false
}

/**
 * Adds or replaces a row by id. A step that has finished never goes back to
 * running, and a decision that left `open` never goes back to it.
 */
export function merge<T extends Table>(timeline: Timeline, table: T, row: Rows[T]): Timeline {
  const rows = timeline[table] as ReadonlyMap<Rows[T]['id'], Rows[T]>
  const held = rows.get(row.id)
  if (held && isStale(table, held, row)) return timeline
  return { ...timeline, [table]: new Map(rows).set(row.id, row) }
}

/** Removes a row by id. A delete for an id the page doesn't hold changes nothing. */
export function remove<T extends Table>(timeline: Timeline, table: T, id: Rows[T]['id']): Timeline {
  const rows = timeline[table] as ReadonlyMap<Rows[T]['id'], Rows[T]>
  if (!rows.has(id)) return timeline
  const next = new Map(rows)
  next.delete(id)
  return { ...timeline, [table]: next }
}

export type TimelineItem =
  | { type: 'step'; row: Step }
  | { type: 'decision'; row: Decision }
  | { type: 'steer'; row: Steer }

const ORDER = { step: 0, decision: 1, steer: 2 }
const timeOf = (item: TimelineItem) => Date.parse(item.type === 'step' ? item.row.started_at : item.row.created_at)

/** Steps, decisions and steers in one list, by time (the database's clock), then id. */
export function timelineItems(timeline: Timeline): TimelineItem[] {
  const items: TimelineItem[] = [
    ...[...timeline.steps.values()].map((row) => ({ type: 'step' as const, row })),
    ...[...timeline.decisions.values()].map((row) => ({ type: 'decision' as const, row })),
    ...[...timeline.steers.values()].map((row) => ({ type: 'steer' as const, row })),
  ]
  return items.sort(
    (a, b) =>
      timeOf(a) - timeOf(b) ||
      ORDER[a.type] - ORDER[b.type] ||
      // #17: a call's questions, made at the same moment, in the order Claude asked them.
      (a.type === 'decision' && b.type === 'decision' ? (a.row.part ?? 0) - (b.row.part ?? 0) : 0) ||
      (typeof a.row.id === 'number' && typeof b.row.id === 'number'
        ? a.row.id - b.row.id
        : String(a.row.id).localeCompare(String(b.row.id))),
  )
}

export interface Span {
  code: boolean
  text: string
}

/**
 * Splits a summary on backtick pairs: "Reading `src/a.ts`" gives text, then
 * code. An unmatched or empty pair stays text. The page renders the parts as
 * React text, never as HTML.
 */
export function codeSpans(summary: string): Span[] {
  const parts = summary.split('`')
  const pairs = Math.floor((parts.length - 1) / 2)
  const spans: Span[] = []
  const addText = (text: string) => {
    const last = spans.at(-1)
    if (last && !last.code) last.text += text
    else if (text) spans.push({ code: false, text })
  }
  parts.forEach((part, i) => {
    if (i % 2 === 0) addText(part)
    else if (i <= pairs * 2 - 1 && part) spans.push({ code: true, text: part })
    else if (i <= pairs * 2 - 1) addText('``')
    else addText('`' + part)
  })
  return spans
}
