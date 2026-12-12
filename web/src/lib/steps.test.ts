import { describe, expect, test } from 'vitest'
import { groupLabel, groupMinorSteps, lineCounts, pastTense, stepIcon, stepWords } from './steps.ts'
import type { Step, TimelineItem } from './timeline.ts'

// All data is fake.
let nextId = 1
function step(patch: Partial<Step>): Step {
  const id = nextId++
  return {
    id,
    session_id: 's',
    kind: 'tool',
    tool_use_id: `toolu_fake_${id}`,
    tool_name: 'Read',
    agent_id: null,
    summary: 'Reading `a.ts`',
    detail: null,
    content: null,
    status: 'done',
    prompt_id: null,
    started_at: '2026-12-09T10:00:00Z',
    finished_at: null,
    duration_ms: null,
    ...patch,
  }
}
const item = (row: Step): TimelineItem => ({ type: 'step', row })

describe('pastTense', () => {
  test('every verb the plugin uses', () => {
    const cases: [string, string][] = [
      ['Reading `a.ts`', 'Read `a.ts`'],
      ['Writing `a.ts`', 'Wrote `a.ts`'],
      ['Editing `a.ts`', 'Edited `a.ts`'],
      ['Running `npm test`', 'Ran `npm test`'],
      ['Running: install the deps', 'Ran: install the deps'],
      ['Searching the code for `x`', 'Searched the code for `x`'],
      ['Searching the web for "x"', 'Searched the web for "x"'],
      ['Finding files matching src/*.ts', 'Found files matching src/*.ts'],
      ['Fetching example.com', 'Fetched example.com'],
      ['Starting a subagent: review', 'Started a subagent: review'],
      ['Using the `x` skill', 'Used the `x` skill'],
      ['Updating the to-do list', 'Updated the to-do list'],
      ['Asking the host a question', 'Asked the host a question'],
      ['Writing a decision brief', 'Wrote a decision brief'],
      ['Loading a tool', 'Loaded a tool'],
      ['Changing when Tap In asks the host', 'Changed when Tap In asks the host'],
    ]
    for (const [now, past] of cases) expect(pastTense(now)).toBe(past)
  })

  test('unknown verbs and lowercase words are unchanged', () => {
    expect(pastTense('Interrupted')).toBe('Interrupted')
    expect(pastTense('reading a.ts')).toBe('reading a.ts')
    expect(pastTense('Readings of a.ts')).toBe('Readings of a.ts')
  })

  test('running and didn\'t-finish steps, prompts and replies keep their wording', () => {
    expect(stepWords(step({ status: 'running' }))).toBe('Reading `a.ts`')
    expect(stepWords(step({ status: 'failed', detail: "Didn't finish" }))).toBe('Reading `a.ts`')
    expect(stepWords(step({ status: 'failed', detail: 'Failed (exit 1)' }))).toBe('Read `a.ts`')
    expect(stepWords(step({ kind: 'prompt', status: null, summary: 'Reading list' }))).toBe('Reading list')
  })
})

describe('stepIcon', () => {
  test('by tool, with Tap In\'s own ask_teammate as an ask', () => {
    expect(stepIcon(step({ tool_name: 'Grep' }))).toBe('search')
    expect(stepIcon(step({ tool_name: 'Bash' }))).toBe('run')
    expect(stepIcon(step({ tool_name: 'mcp__plugin_tap-in_tapin__ask_teammate' }))).toBe('ask')
    expect(stepIcon(step({ tool_name: 'mcp__other__thing' }))).toBe('other')
  })
})

describe('groupMinorSteps', () => {
  test('two or more finished reads and searches in a row group; one alone does not', () => {
    const a = step({}), b = step({ tool_name: 'Grep' }), c = step({ tool_name: 'Bash' }), d = step({})
    const entries = groupMinorSteps([item(a), item(b), item(c), item(d)])
    expect(entries).toEqual([{ type: 'group', rows: [a, b] }, item(c), item(d)])
  })

  test('running, failed and subagent steps break a run, and are never grouped', () => {
    const rows = [step({}), step({ status: 'running' }), step({}), step({ status: 'failed' }), step({}), step({ agent_id: 'agent_fake' }), step({})]
    expect(groupMinorSteps(rows.map(item)).map((e) => e.type)).toEqual(['step', 'step', 'step', 'step', 'step', 'step', 'step'])
  })

  test('order is kept around a group', () => {
    const first = step({ kind: 'prompt', tool_name: null, status: null })
    const reads = [step({}), step({}), step({ tool_name: 'Glob' })]
    const last = step({ kind: 'reply', tool_name: null, status: null })
    const entries = groupMinorSteps([first, ...reads, last].map(item))
    expect(entries).toEqual([item(first), { type: 'group', rows: reads }, item(last)])
  })
})

describe('groupLabel', () => {
  test('counts each kind, in words', () => {
    expect(groupLabel([step({}), step({}), step({}), step({ tool_name: 'Grep' }), step({ tool_name: 'Grep' })])).toBe(
      'Read 3 files · searched the code 2 times',
    )
    expect(groupLabel([step({ tool_name: 'Grep' }), step({ tool_name: 'Glob' })])).toBe('Searched the code once · found files once')
    expect(groupLabel([step({}), step({ tool_name: 'Glob' })])).toBe('Read 1 file · found files once')
  })
})

describe('lineCounts (#57, #100)', () => {
  test("a file change's lines added and removed, or a new file's added; nothing for any other result", () => {
    expect(lineCounts('+24 −6')?.slice(1, 3)).toEqual(['24', '6'])
    expect(lineCounts('+24 -6')?.slice(1, 3)).toEqual(['24', '6'])
    expect(lineCounts('+38')?.slice(1, 3)).toEqual(['38', undefined])
    expect(lineCounts('3 lines')).toBeNull()
    expect(lineCounts(null)).toBeNull()
  })
})
