import { describe, expect, test } from 'vitest'
import {
  addedLines,
  affectsPath,
  attachedPath,
  changedFiles,
  countLines,
  createdHunks,
  diffRows,
  entriesFor,
  fileOfStep,
  hunksFrom,
  linesOf,
  type FileRow,
  type Hunk,
} from './files.ts'
import { emptyTimeline, merge, type Step, type Timeline } from './timeline.ts'

// The file panel's logic (#100). All data is fake.
const SESSION = '00000000-0000-4000-8000-000000000001'

const FILE = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
/** Line 10 replaced by two lines, with 3 lines of context, as Claude Code makes it. */
const HUNK: Hunk = { oldStart: 7, oldLines: 7, newStart: 7, newLines: 8, lines: [' line 7', ' line 8', ' line 9', '-old 10', '+line 10', '+line 11', ' line 12', ' line 13', ' line 14'] }
/** The whole file after that change: its new side's lines 7–14 are "line 7" to "line 14". */
const AFTER = FILE

function step(id: number, patch: Partial<Step> = {}): Step {
  return {
    id,
    session_id: SESSION,
    kind: 'tool',
    tool_use_id: `toolu_fake_${id}`,
    tool_name: 'Edit',
    agent_id: null,
    summary: 'Editing `src/app.ts`',
    detail: '+2 −1',
    content: null,
    status: 'done',
    prompt_id: null,
    started_at: `2026-12-11T10:0${id}:00.000Z`,
    finished_at: `2026-12-11T10:0${id}:01.000Z`,
    duration_ms: 1000,
    ...patch,
  }
}

function file(id: number, patch: Partial<FileRow> = {}): FileRow {
  return {
    id,
    session_id: SESSION,
    step_id: id,
    decision_id: null,
    path: 'src/app.ts',
    created: false,
    too_big: false,
    created_at: `2026-12-11T10:0${id}:02.000Z`,
    ...patch,
  }
}

function timeline(steps: Step[], files: FileRow[]): Timeline {
  let t = emptyTimeline
  for (const s of steps) t = merge(t, 'steps', s)
  for (const f of files) t = merge(t, 'files', f)
  return t
}

describe('hunksFrom', () => {
  test('keeps well-formed hunks, refuses anything else', () => {
    expect(hunksFrom([HUNK])).toEqual([HUNK])
    expect(hunksFrom(null)).toBeNull()
    expect(hunksFrom({ lines: [] })).toBeNull()
    expect(hunksFrom([{ ...HUNK, oldStart: -1 }])).toBeNull()
    expect(hunksFrom([{ ...HUNK, lines: ['no mark'] }])).toBeNull()
    expect(hunksFrom([{ ...HUNK, lines: [3] }])).toBeNull()
  })
})

describe('diffRows', () => {
  test('a hunk with old and new line numbers, and the gaps around it folded', () => {
    const rows = diffRows([HUNK], AFTER)
    expect(rows[0]).toEqual({ type: 'gap', id: '1', oldFrom: 1, newFrom: 1, newTo: 6, count: 6 })
    expect(rows.slice(1, 10)).toEqual([
      { type: 'line', mark: ' ', oldNo: 7, newNo: 7, text: 'line 7' },
      { type: 'line', mark: ' ', oldNo: 8, newNo: 8, text: 'line 8' },
      { type: 'line', mark: ' ', oldNo: 9, newNo: 9, text: 'line 9' },
      { type: 'line', mark: '-', oldNo: 10, newNo: null, text: 'old 10' },
      { type: 'line', mark: '+', oldNo: null, newNo: 10, text: 'line 10' },
      { type: 'line', mark: '+', oldNo: null, newNo: 11, text: 'line 11' },
      { type: 'line', mark: ' ', oldNo: 11, newNo: 12, text: 'line 12' },
      { type: 'line', mark: ' ', oldNo: 12, newNo: 13, text: 'line 13' },
      { type: 'line', mark: ' ', oldNo: 13, newNo: 14, text: 'line 14' },
    ])
    // After the hunk, to the file's end (20 lines).
    expect(rows[10]).toEqual({ type: 'gap', id: '15', oldFrom: 14, newFrom: 15, newTo: 20, count: 6 })
    expect(rows).toHaveLength(11)
  })

  test('an expanded gap shows its lines from the whole file, numbered on both sides', () => {
    const rows = diffRows([HUNK], AFTER, new Set(['1', '15']))
    expect(rows[0]).toEqual({ type: 'line', mark: ' ', oldNo: 1, newNo: 1, text: 'line 1' })
    expect(rows[5]).toEqual({ type: 'line', mark: ' ', oldNo: 6, newNo: 6, text: 'line 6' })
    expect(rows.at(-1)).toEqual({ type: 'line', mark: ' ', oldNo: 19, newNo: 20, text: 'line 20' })
    expect(rows.filter((r) => r.type === 'gap')).toEqual([])
  })

  test('without the whole file (too big), gaps before and between hunks stay folded, and none after the last', () => {
    const second: Hunk = { oldStart: 17, oldLines: 1, newStart: 18, newLines: 1, lines: ['-a', '+b'] }
    const rows = diffRows([HUNK, second], null, new Set(['1', '15']))
    expect(rows.filter((r) => r.type === 'gap')).toEqual([
      { type: 'gap', id: '1', oldFrom: 1, newFrom: 1, newTo: 6, count: 6 },
      { type: 'gap', id: '15', oldFrom: 14, newFrom: 15, newTo: 17, count: 3 },
    ])
    expect(rows.at(-1)).toEqual({ type: 'line', mark: '+', oldNo: null, newNo: 18, text: 'b' })
  })

  test('a hunk at the top has no gap before it; "\\ No newline" lines are left out', () => {
    const top: Hunk = { oldStart: 1, oldLines: 2, newStart: 1, newLines: 2, lines: [' first', '-last', '\\ No newline at end of file', '+final', '\\ No newline at end of file'] }
    const rows = diffRows([top], 'first\nfinal')
    expect(rows.map((r) => (r.type === 'line' ? `${r.mark}${r.text}` : 'gap'))).toEqual([' first', '-last', '+final'])
  })

  test('an insertion (an empty old side) numbers from the line after', () => {
    const insert: Hunk = { oldStart: 1, oldLines: 0, newStart: 2, newLines: 1, lines: ['+between'] }
    const rows = diffRows([insert], 'one\nbetween\ntwo\n')
    expect(rows[0]).toEqual({ type: 'gap', id: '1', oldFrom: 1, newFrom: 1, newTo: 1, count: 1 })
    expect(rows[1]).toEqual({ type: 'line', mark: '+', oldNo: null, newNo: 2, text: 'between' })
    expect(rows[2]).toEqual({ type: 'gap', id: '3', oldFrom: 2, newFrom: 3, newTo: 3, count: 1 })
  })

  test("a new file's change is every line added", () => {
    const hunks = createdHunks('n1\nn2\n')
    expect(diffRows(hunks, 'n1\nn2\n')).toEqual([
      { type: 'line', mark: '+', oldNo: null, newNo: 1, text: 'n1' },
      { type: 'line', mark: '+', oldNo: null, newNo: 2, text: 'n2' },
    ])
    expect(createdHunks('')).toEqual([])
  })

  test('text with markup stays text: rows carry it as strings', () => {
    const rows = diffRows(createdHunks('<script>alert(1)</script>\n'), null)
    expect(rows[0]).toMatchObject({ text: '<script>alert(1)</script>' })
  })
})

describe('marks and counts', () => {
  test("addedLines: the new file's line numbers the change added", () => {
    expect([...addedLines([HUNK])]).toEqual([10, 11])
  })
  test('countLines and linesOf', () => {
    expect(countLines([HUNK])).toEqual({ added: 2, removed: 1 })
    expect(linesOf('a\nb\n')).toEqual(['a', 'b'])
    expect(linesOf('a\nb')).toEqual(['a', 'b'])
    expect(linesOf('')).toEqual([])
  })
  test("affectsPath gives what the plugin's gives, so a brief's Touches link to the files it attached (#100, architecture review)", () => {
    const plugin = Object.values(import.meta.glob('../../../plugin/scripts/files.mjs', { eager: true }))[0] as {
      affectsPath: (item: string) => string
    }
    for (const item of [' `src/a.ts` ', "'./src/a.ts'", '"api/users.ts"', './README.md', 'supabase/migrations/', '`a.ts', 'the sign-up flow', '  ./`x`  ']) {
      expect(affectsPath(item), item).toBe(plugin.affectsPath(item))
    }
  })

  test('affectsPath matches the plugin: backticks, quotes and ./ go', () => {
    expect(affectsPath(' `src/a.ts` ')).toBe('src/a.ts')
    expect(affectsPath("'./src/a.ts'")).toBe('src/a.ts')
    expect(affectsPath('the sign-up flow')).toBe('the sign-up flow')
  })
})

describe('entries and the file list', () => {
  const steps = [step(1), step(2, { tool_name: 'Write', detail: '+4', summary: 'Writing `src/new.ts`' }), step(3, { detail: '+1 −0' })]
  const files = [
    file(1),
    file(2, { path: 'src/new.ts', created: true }),
    file(3),
    file(9, { step_id: null, decision_id: '00000000-0000-4000-8000-0000000000d1', path: 'src/app.ts', created_at: '2026-12-11T09:59:00.000Z' }),
  ]
  const t = timeline(steps, files)

  test("a file's entries, newest first, with their kind, time and counts", () => {
    expect(entriesFor(t, 'src/app.ts').map((e) => [e.file.id, e.kind, e.at, e.detail])).toEqual([
      [3, 'edited', '2026-12-11T10:03:01.000Z', '+1 −0'],
      [1, 'edited', '2026-12-11T10:01:01.000Z', '+2 −1'],
      [9, 'attached', '2026-12-11T09:59:00.000Z', null],
    ])
    expect(entriesFor(t, 'nope.ts')).toEqual([])
  })

  test('every file, most recently touched first, counting changes but not briefs', () => {
    expect(changedFiles(t).map((f) => [f.path, f.changes, f.latest.kind])).toEqual([
      ['src/app.ts', 2, 'edited'],
      ['src/new.ts', 1, 'created'],
    ])
    expect(changedFiles(emptyTimeline)).toEqual([])
  })

  test("a step's file, and a brief's attached file for an affects item", () => {
    expect(fileOfStep(t, 2)?.path).toBe('src/new.ts')
    expect(fileOfStep(t, 99)).toBeUndefined()
    expect(attachedPath(t, '00000000-0000-4000-8000-0000000000d1', '`src/app.ts`')).toBe('src/app.ts')
    expect(attachedPath(t, '00000000-0000-4000-8000-0000000000d1', 'src/other.ts')).toBeNull()
    expect(attachedPath(t, '00000000-0000-4000-8000-0000000000d2', 'src/app.ts')).toBeNull()
  })
})
