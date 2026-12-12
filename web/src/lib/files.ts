// The file panel's logic (#100): a shared session's file changes, as the
// plugin sends them (plugin/scripts/files.mjs) and the server keeps them
// (`files`, pushed live; `file_texts`, fetched when a file opens). Pure
// functions, no Supabase or React, so tests drive them directly.
// Plan: docs/plans/2026-12-11-100-file-panel.md.
//
// Hunks are Claude Code's structuredPatch: { oldStart, oldLines, newStart,
// newLines, lines }, each line starting " ", "+", "-" or "\". The plugin
// rebuilt every line from the redacted texts, so the hunks and the whole
// file agree line for line.
import type { Database } from './database.types.ts'
import type { Step, Timeline } from './timeline.ts'

export type FileRow = Database['public']['Tables']['files']['Row']

/** The `files` columns the page loads and Realtime pushes (never text). */
export const FILE_COLUMNS = 'id, session_id, step_id, decision_id, path, created, too_big, created_at'

export interface Hunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

/** A file change's text, once fetched: `missing` when the server has none (removed at a stop, or not readable). */
export type FileText = { hunks: Hunk[] | null; text: string | null } | 'missing'

const isCount = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 0

/** Hunks from untrusted JSON: null unless every hunk is well formed. */
export function hunksFrom(value: unknown): Hunk[] | null {
  if (!Array.isArray(value)) return null
  for (const h of value) {
    if (h === null || typeof h !== 'object') return null
    const { oldStart, oldLines, newStart, newLines, lines } = h as Record<string, unknown>
    if (![oldStart, oldLines, newStart, newLines].every(isCount)) return null
    if (!Array.isArray(lines) || !lines.every((l) => typeof l === 'string' && /^[ +\-\\]/.test(l))) return null
  }
  return value as Hunk[]
}

/** A text's lines, not counting a final newline as one. */
export function linesOf(text: string): string[] {
  if (text === '') return []
  const lines = text.split('\n')
  if (text.endsWith('\n')) lines.pop()
  return lines
}

/** A new file's change: every line added. */
export function createdHunks(text: string): Hunk[] {
  const lines = linesOf(text)
  return lines.length ? [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: lines.length, lines: lines.map((l) => `+${l}`) }] : []
}

/**
 * An `affects` item as a path, as the plugin matched it (files.mjs,
 * `affectsPath`): trimmed, without wrapping backticks or quotes or a leading "./".
 */
export function affectsPath(item: string): string {
  return item
    .trim()
    .replace(/^([`'"])(.*)\1$/, '$2')
    .trim()
    .replace(/^\.\//, '')
}

/** Where a hunk side starts, as the 1-based number of its first line (an empty side starts after its line). */
const firstNo = (start: number, count: number) => start + (count === 0 ? 1 : 0)

export type DiffRow =
  | { type: 'line'; mark: ' ' | '+' | '-'; oldNo: number | null; newNo: number | null; text: string }
  /** Unchanged lines between hunks, folded. `newTo` null: up to the file's end, which isn't known. */
  | { type: 'gap'; id: string; oldFrom: number; newFrom: number; newTo: number | null; count: number | null }

/**
 * The Changes view's rows: each hunk's lines with their old and new line
 * numbers, and the unchanged lines around and between hunks as gaps.
 * A gap in `expanded` is shown as its lines, from the whole file; without
 * the whole file (too big) gaps stay folded. A gap after the last hunk is
 * shown only when the file's length is known.
 */
export function diffRows(hunks: Hunk[], text: string | null, expanded: ReadonlySet<string> = new Set()): DiffRow[] {
  const file = text === null ? null : linesOf(text)
  const rows: DiffRow[] = []
  const gap = (oldFrom: number, newFrom: number, newTo: number | null) => {
    if (newTo !== null && newTo < newFrom) return
    const id = `${newFrom}`
    if (file && newTo !== null && expanded.has(id)) {
      for (let n = newFrom; n <= newTo; n++) {
        rows.push({ type: 'line', mark: ' ', oldNo: oldFrom + (n - newFrom), newNo: n, text: file[n - 1] ?? '' })
      }
      return
    }
    rows.push({ type: 'gap', id, oldFrom, newFrom, newTo, count: newTo === null ? null : newTo - newFrom + 1 })
  }

  let oldNext = 1
  let newNext = 1
  for (const h of hunks) {
    let o = firstNo(h.oldStart, h.oldLines)
    let n = firstNo(h.newStart, h.newLines)
    gap(oldNext, newNext, n - 1)
    for (const line of h.lines) {
      const mark = line[0]
      const body = line.slice(1)
      if (mark === '\\') continue
      if (mark === '+') rows.push({ type: 'line', mark: '+', oldNo: null, newNo: n++, text: body })
      else if (mark === '-') rows.push({ type: 'line', mark: '-', oldNo: o++, newNo: null, text: body })
      else rows.push({ type: 'line', mark: ' ', oldNo: o++, newNo: n++, text: body })
    }
    oldNext = o
    newNext = n
  }
  if (hunks.length > 0) {
    if (file) gap(oldNext, newNext, file.length)
  }
  return rows
}

/** The new-file line numbers a change added, for the File view's marks. */
export function addedLines(hunks: Hunk[]): Set<number> {
  const added = new Set<number>()
  for (const h of hunks) {
    let n = firstNo(h.newStart, h.newLines)
    for (const line of h.lines) {
      if (line[0] === '+') added.add(n++)
      else if (line[0] === ' ') n++
    }
  }
  return added
}

/** Lines added and removed across hunks. */
export function countLines(hunks: Hunk[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of hunks.flatMap((h) => h.lines)) {
    if (line[0] === '+') added++
    else if (line[0] === '-') removed++
  }
  return { added, removed }
}

/** One change to a file, or a brief's copy of it. */
export interface FileEntry {
  file: FileRow
  /** created: a new file; edited: a Write or Edit; attached: a brief's copy. */
  kind: 'created' | 'edited' | 'attached'
  /** When it happened: the step's end, else the row's time. */
  at: string
  /** The step's "+24 −6", if it has one. */
  detail: string | null
}

function entryOf(file: FileRow, steps: Timeline['steps']): FileEntry {
  const step: Step | undefined = file.step_id === null ? undefined : steps.get(file.step_id)
  return {
    file,
    kind: file.decision_id !== null ? 'attached' : file.created ? 'created' : 'edited',
    at: step?.finished_at ?? step?.started_at ?? file.created_at,
    detail: step?.detail ?? null,
  }
}

const newestFirst = (a: FileEntry, b: FileEntry) => Date.parse(b.at) - Date.parse(a.at) || b.file.id - a.file.id

/** Every change to `path` in the session, newest first. */
export function entriesFor(timeline: Timeline, path: string): FileEntry[] {
  return [...timeline.files.values()]
    .filter((f) => f.path === path)
    .map((f) => entryOf(f, timeline.steps))
    .sort(newestFirst)
}

export interface ChangedFile {
  path: string
  /** Its newest entry. */
  latest: FileEntry
  /** How many times Claude changed it (a brief's copy doesn't count). */
  changes: number
}

/** Every file in the session's changes and briefs, the most recently touched first. */
export function changedFiles(timeline: Timeline): ChangedFile[] {
  const byPath = new Map<string, FileEntry[]>()
  for (const f of timeline.files.values()) {
    const list = byPath.get(f.path) ?? []
    list.push(entryOf(f, timeline.steps))
    byPath.set(f.path, list)
  }
  return [...byPath.entries()]
    .map(([path, list]) => {
      const sorted = list.sort(newestFirst)
      return { path, latest: sorted[0]!, changes: sorted.filter((e) => e.kind !== 'attached').length }
    })
    .sort((a, b) => newestFirst(a.latest, b.latest))
}

/** The path of the file a brief attached for one of its `affects` items, if any. */
export function attachedPath(timeline: Timeline, decisionId: string, item: string): string | null {
  const path = affectsPath(item)
  for (const f of timeline.files.values()) if (f.decision_id === decisionId && f.path === path) return f.path
  return null
}

/** The file change a step sent, if any. */
export function fileOfStep(timeline: Timeline, stepId: number): FileRow | undefined {
  for (const f of timeline.files.values()) if (f.step_id === stepId) return f
  return undefined
}
