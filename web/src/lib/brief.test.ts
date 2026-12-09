import { describe, expect, test } from 'vitest'
import { parseBrief, parseOptions, recommendedIndex } from './brief.ts'

// All data is fake.
const full = {
  why_you: 'You own the data model.',
  affects: ['db/schema.sql', 'api/users.ts'],
  undo: 'hard',
  context: {
    goal: 'Add sign-up',
    decisions_so_far: [{ what: 'Use email and password', by: 'Sam' }],
    constraints: ['Ship by Friday'],
  },
  evidence: [{ title: 'Proposed table', body: 'create table users (\n  id uuid\n)' }],
}

describe('parseBrief', () => {
  test('reads the documented shape (docs/data-model.md)', () => {
    expect(parseBrief(full)).toEqual({
      whyYou: 'You own the data model.',
      affects: ['db/schema.sql', 'api/users.ts'],
      undo: 'hard',
      context: {
        text: null,
        goal: 'Add sign-up',
        decisionsSoFar: [{ what: 'Use email and password', by: 'Sam' }],
        constraints: ['Ship by Friday'],
      },
      evidence: [{ title: 'Proposed table', body: 'create table users (\n  id uuid\n)' }],
    })
  })

  test('an empty brief has nothing in it', () => {
    expect(parseBrief({})).toEqual({
      whyYou: null,
      affects: [],
      undo: null,
      context: { text: null, goal: null, decisionsSoFar: [], constraints: [] },
      evidence: [],
    })
  })

  test('not an object at all is an empty brief', () => {
    const empty = parseBrief({})
    for (const value of [null, 'a string', 3, true, ['why_you']]) expect(parseBrief(value)).toEqual(empty)
  })

  test('fields of the wrong type drop out', () => {
    expect(
      parseBrief({
        why_you: ['not', 'a string'],
        affects: 'db/schema.sql',
        undo: 'maybe',
        context: 42,
        evidence: { title: 'x', body: 'y' },
      }),
    ).toEqual(parseBrief({}))
  })

  test('list items of the wrong type drop out, the rest stay', () => {
    const brief = parseBrief({
      affects: ['a.ts', 7, null, '  ', 'b.ts'],
      context: {
        decisions_so_far: [{ what: 'Kept', by: 'Sam' }, { by: 'Sam' }, 'loose', { what: 'No owner' }, { what: 'Bad owner', by: 5 }],
        constraints: ['One', 2, ''],
      },
      evidence: [{ title: 'No body' }, { body: 'No title' }, { title: 'Both', body: 'Text' }, 'loose'],
    })
    expect(brief.affects).toEqual(['a.ts', 'b.ts'])
    expect(brief.context.decisionsSoFar).toEqual([
      { what: 'Kept', by: 'Sam' },
      { what: 'No owner', by: null },
      { what: 'Bad owner', by: null },
    ])
    expect(brief.context.constraints).toEqual(['One'])
    expect(brief.evidence).toEqual([
      { title: 'Evidence', body: 'No title' },
      { title: 'Both', body: 'Text' },
    ])
  })

  test('strings are trimmed, and blank ones count as missing', () => {
    const brief = parseBrief({ why_you: '   ', undo: ' Easy ', context: { goal: '  Add sign-up  ' } })
    expect(brief.whyYou).toBeNull()
    expect(brief.undo).toBe('easy')
    expect(brief.context.goal).toBe('Add sign-up')
  })

  test('evidence keeps its line breaks and indentation, only trimming blank lines at the ends', () => {
    const brief = parseBrief({ evidence: [{ title: 'Diff', body: '\n\n  - old\n  + new\n\n' }] })
    expect(brief.evidence[0].body).toBe('  - old\n  + new')
  })

  test('a context written as plain text is kept as text', () => {
    expect(parseBrief({ context: '  The sign-up form needs a place to store names.  ' }).context).toEqual({
      text: 'The sign-up form needs a place to store names.',
      goal: null,
      decisionsSoFar: [],
      constraints: [],
    })
  })

  test('unknown keys are ignored', () => {
    expect(parseBrief({ ...full, catch_up: { files: ['x'] }, extra: 1 })).toEqual(parseBrief(full))
  })
})

describe('parseOptions', () => {
  test('reads labels and trade-offs', () => {
    expect(
      parseOptions([
        { label: 'One table', tradeoff: 'Simplest' },
        { label: 'Two tables', tradeoff: 'Cleaner split' },
      ]),
    ).toEqual([
      { label: 'One table', tradeoff: 'Simplest' },
      { label: 'Two tables', tradeoff: 'Cleaner split' },
    ])
  })

  test('a missing or blank trade-off is null; an option without a label drops out', () => {
    expect(
      parseOptions([{ label: 'A' }, { label: 'B', tradeoff: ' ' }, { tradeoff: 'No label' }, { label: '' }, 'C', null]),
    ).toEqual([
      { label: 'A', tradeoff: null },
      { label: 'B', tradeoff: null },
    ])
  })

  test('labels are kept exactly, since the answer must match one (#10)', () => {
    expect(parseOptions([{ label: ' Spaced ' }])).toEqual([{ label: ' Spaced ', tradeoff: null }])
  })

  test('not a list is no options (a plain approve or reject)', () => {
    for (const value of [null, {}, 'A', 1]) expect(parseOptions(value)).toEqual([])
  })
})

describe('recommendedIndex', () => {
  const options = parseOptions([{ label: 'One table' }, { label: 'Two tables' }])

  test('finds the option Claude recommends', () => {
    expect(recommendedIndex(options, 'Two tables')).toBe(1)
  })

  test('ignores case and spaces around it', () => {
    expect(recommendedIndex(options, '  two TABLES ')).toBe(1)
  })

  test('a recommendation that matches no option, or none at all, is -1', () => {
    expect(recommendedIndex(options, 'Three tables')).toBe(-1)
    expect(recommendedIndex(options, null)).toBe(-1)
    expect(recommendedIndex([], 'approve')).toBe(-1)
  })
})
