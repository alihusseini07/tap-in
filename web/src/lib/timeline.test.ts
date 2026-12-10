import { describe, expect, test } from 'vitest'
import {
  codeSpans,
  emptyTimeline,
  merge,
  remove,
  timelineItems,
  type Decision,
  type Steer,
  type Step,
} from './timeline.ts'

// All data is fake.
const SESSION = '00000000-0000-4000-8000-000000000001'

function step(id: number, patch: Partial<Step> = {}): Step {
  return {
    id,
    session_id: SESSION,
    kind: 'tool',
    tool_use_id: `toolu_fake_${id}`,
    tool_name: 'Bash',
    agent_id: null,
    summary: 'Running `sleep 5`',
    detail: null,
    content: null,
    status: 'running',
    prompt_id: null,
    started_at: '2026-12-09T10:00:00.000Z',
    finished_at: null,
    duration_ms: null,
    ...patch,
  }
}

function decision(id: string, patch: Partial<Decision> = {}): Decision {
  return {
    id,
    session_id: SESSION,
    tool_use_id: null,
    source: 'claude',
    role: 'designer',
    assignee: 'Maya',
    question: 'One-step or two-step sign-up?',
    options: [],
    recommendation: null,
    recommendation_reason: null,
    brief: {},
    blocking: false,
    status: 'open',
    deadline: null,
    fallback: null,
    answer: null,
    note: null,
    answered_by: null,
    answered_by_user: null,
    answered_at: null,
    delivered_at: null,
    claim_id: null,
    claimed_at: null,
    kind: 'choice',
    closed_reason: null,
    call_id: null,
    part: null,
    multi_select: false,
    picks: null,
    created_at: '2026-12-09T10:00:00.000Z',
    ...patch,
  }
}

function steer(id: number, patch: Partial<Steer> = {}): Steer {
  return {
    id,
    session_id: SESSION,
    body: 'Use the existing button styles',
    author_name: 'Maya',
    author_user: null,
    skill: null,
    created_at: '2026-12-09T10:00:00.000Z',
    delivered_at: null,
    claim_id: null,
    claimed_at: null,
    ...patch,
  }
}

const done = { status: 'done', detail: '0 lines', finished_at: '2026-12-09T10:00:05.000Z', duration_ms: 5012 }

describe('merge', () => {
  test('an insert then an update of the same step leaves one step, updated', () => {
    let t = merge(emptyTimeline, 'steps', step(1))
    t = merge(t, 'steps', step(1, done))
    expect([...t.steps.values()]).toEqual([step(1, done)])
  })

  test('a running copy never takes a finished step back to running', () => {
    // The update arrived before the insert, or the first load returned an older copy.
    let t = merge(emptyTimeline, 'steps', step(1, done))
    t = merge(t, 'steps', step(1))
    expect(t.steps.get(1)?.status).toBe('done')
  })

  test('a finished step can still change its result', () => {
    // PostToolUse arriving after the step was closed as "Didn't finish" (#5).
    let t = merge(emptyTimeline, 'steps', step(1, { status: 'failed', detail: "Didn't finish" }))
    t = merge(t, 'steps', step(1, done))
    expect(t.steps.get(1)?.status).toBe('done')
  })

  test('an open copy never takes an answered decision back to open', () => {
    const id = '00000000-0000-4000-8000-0000000000d1'
    let t = merge(emptyTimeline, 'decisions', decision(id, { status: 'answered', answer: 'Two-step', answered_by: 'Maya' }))
    t = merge(t, 'decisions', decision(id))
    expect(t.decisions.get(id)?.status).toBe('answered')
  })

  test('does not change the state it was given', () => {
    const t = merge(emptyTimeline, 'steers', steer(1))
    expect(emptyTimeline.steers.size).toBe(0)
    expect(t.steers.size).toBe(1)
  })
})

describe('remove', () => {
  test('a delete for an id the page does not hold changes nothing', () => {
    const t = merge(emptyTimeline, 'steps', step(1))
    expect(remove(t, 'steps', 2)).toBe(t)
  })

  test('a delete for a held id removes it', () => {
    const t = remove(merge(emptyTimeline, 'steps', step(1)), 'steps', 1)
    expect(t.steps.size).toBe(0)
  })
})

describe('timelineItems', () => {
  test('steps, decisions and steers come out in time order, ties by id', () => {
    let t = emptyTimeline
    t = merge(t, 'steps', step(3, { started_at: '2026-12-09T10:00:02.000Z' }))
    t = merge(t, 'steps', step(2, { started_at: '2026-12-09T10:00:00.000Z' }))
    t = merge(t, 'steps', step(1, { started_at: '2026-12-09T10:00:00.000Z' }))
    t = merge(t, 'decisions', decision('00000000-0000-4000-8000-0000000000d1', { created_at: '2026-12-09T10:00:01.000Z' }))
    t = merge(t, 'steers', steer(1, { created_at: '2026-12-09T10:00:03.000Z' }))
    expect(timelineItems(t).map((item) => `${item.type} ${item.row.id}`)).toEqual([
      'step 1',
      'step 2',
      'decision 00000000-0000-4000-8000-0000000000d1',
      'step 3',
      'steer 1',
    ])
  })

  test("#17: a call's questions, made at the same moment, come out in the order Claude asked them", () => {
    const at = { created_at: '2026-12-10T10:00:00.000Z', kind: 'question', call_id: 'toolu_fake_q' }
    let t = emptyTimeline
    // The second question has the smaller id, so ids alone would put it first.
    t = merge(t, 'decisions', decision('00000000-0000-4000-8000-0000000000a2', { ...at, part: 0 }))
    t = merge(t, 'decisions', decision('00000000-0000-4000-8000-0000000000a1', { ...at, part: 1 }))
    expect(timelineItems(t).map((item) => item.row.id)).toEqual(['00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a1'])
  })
})

describe('codeSpans', () => {
  test('backtick pairs become code', () => {
    expect(codeSpans('Reading `src/a.ts`')).toEqual([
      { code: false, text: 'Reading ' },
      { code: true, text: 'src/a.ts' },
    ])
  })

  test('an unmatched backtick stays text', () => {
    expect(codeSpans('Running `ls` and `oops')).toEqual([
      { code: false, text: 'Running ' },
      { code: true, text: 'ls' },
      { code: false, text: ' and `oops' },
    ])
  })

  test('an empty pair stays text', () => {
    expect(codeSpans('a `` b')).toEqual([{ code: false, text: 'a `` b' }])
  })

  test('markup is just text', () => {
    expect(codeSpans('<script>alert(1)</script> `<b>x</b>`')).toEqual([
      { code: false, text: '<script>alert(1)</script> ' },
      { code: true, text: '<b>x</b>' },
    ])
  })
})
