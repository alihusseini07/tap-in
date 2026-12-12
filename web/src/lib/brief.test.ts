import { describe, expect, test } from 'vitest'
import {
  answerLabel,
  awaitingAnswer,
  decisionOrder,
  decisionStatus,
  firstPart,
  formatClock,
  newAsk,
  parseBrief,
  parseOptions,
  recommendedIndex,
} from './brief.ts'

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
      hostNote: null,
      header: null,
      does: null,
      why: null,
    })
  })

  test("the host's note (#11): kept as text, trimmed; blank or not text is no note", () => {
    expect(parseBrief({ ...full, host_note: '  Kerry, mobile  drop-off was bad  ' }).hostNote).toBe('Kerry, mobile  drop-off was bad')
    // #17: a question's short header from AskUserQuestion.
    expect(parseBrief({ header: ' Sign-up ' }).header).toBe('Sign-up')
    for (const value of ['   ', 42, ['a note'], { text: 'a note' }, null]) {
      expect(parseBrief({ ...full, host_note: value }).hostNote).toBeNull()
    }
  })

  test("an approval's what it does (#80): Claude's words, trimmed; blank or not text is none", () => {
    expect(parseBrief({ does: '  Force-push main, overwriting remote history  ' }).does).toBe(
      'Force-push main, overwriting remote history',
    )
    for (const value of ['   ', 42, ['words'], { text: 'words' }, null]) expect(parseBrief({ does: value }).does).toBeNull()
  })

  test("why Claude is asking (#105): Claude's words, trimmed; blank or not text is none", () => {
    expect(parseBrief({ why: '  The sign-up tests need the table on staging.  ' }).why).toBe(
      'The sign-up tests need the table on staging.',
    )
    for (const value of ['   ', 42, ['words'], { text: 'words' }, null]) expect(parseBrief({ why: value }).why).toBeNull()
  })

  test('an empty brief has nothing in it', () => {
    expect(parseBrief({})).toEqual({
      whyYou: null,
      affects: [],
      undo: null,
      context: { text: null, goal: null, decisionsSoFar: [], constraints: [] },
      evidence: [],
      hostNote: null,
      header: null,
      does: null,
      why: null,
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

describe('decisionStatus', () => {
  // A decision row as the page gets it; all fake.
  const base = {
    status: 'open',
    blocking: false,
    deadline: null as string | null,
    answer: null as string | null,
    answered_by: null as string | null,
    recommendation: 'Two tables' as string | null,
    delivered_at: null as string | null,
  }
  const now = Date.parse('2026-12-09T14:00:00Z')
  const later = '2026-12-09T15:00:00Z'
  const earlier = '2026-12-09T13:00:00Z'

  test('open, not blocking, no deadline: Claude is carrying on', () => {
    expect(decisionStatus(base, now)).toEqual({ tone: 'continuing', text: 'Claude is continuing other work.' })
  })

  test('open, not blocking, with a deadline: answer by then', () => {
    expect(decisionStatus({ ...base, deadline: later }, now)).toEqual({
      tone: 'continuing',
      text: `Claude is continuing other work. Answer by ${formatClock(later, now)}.`,
    })
  })

  test('open, past the deadline: says so', () => {
    expect(decisionStatus({ ...base, deadline: earlier }, now)).toEqual({
      tone: 'continuing',
      text: `Claude is continuing other work. The deadline (${formatClock(earlier, now)}) has passed.`,
    })
  })

  test('open and blocking: Claude is waiting', () => {
    expect(decisionStatus({ ...base, blocking: true }, now)).toEqual({ tone: 'waiting', text: 'Claude is waiting on this.' })
    expect(decisionStatus({ ...base, blocking: true, deadline: later }, now).text).toBe(
      `Claude is waiting on this. Answer by ${formatClock(later, now)}.`,
    )
  })

  test('answered: who answered, and what', () => {
    expect(decisionStatus({ ...base, status: 'answered', answer: 'Two tables', answered_by: 'Maya' }, now)).toEqual({
      tone: 'done',
      text: 'Maya answered: Two tables',
    })
    expect(decisionStatus({ ...base, status: 'answered', answer: 'approve' }, now).text).toBe('A teammate answered: Approve')
  })

  test('answered and delivered: Claude has the answer (#10)', () => {
    const delivered = { ...base, status: 'answered', answer: 'Two tables', answered_by: 'Maya', delivered_at: '2026-12-09T14:01:00Z' }
    expect(decisionStatus(delivered, now)).toEqual({ tone: 'done', text: 'Maya answered: Two tables. Claude has the answer.' })
  })

  test('provisional, escalated and cancelled', () => {
    expect(decisionStatus({ ...base, status: 'provisional' }, now)).toEqual({
      tone: 'done',
      text: "No answer in time: going with Claude's pick for now (Two tables).",
    })
    expect(decisionStatus({ ...base, status: 'escalated' }, now)).toEqual({
      tone: 'muted',
      text: 'No answer in time: passed to a backup.',
    })
    expect(decisionStatus({ ...base, status: 'cancelled' }, now)).toEqual({ tone: 'muted', text: 'Cancelled.' })
  })
})

describe('formatClock', () => {
  test('today: the time only; another day: the day too', () => {
    const now = new Date(2026, 11, 9, 14, 0).getTime() // local time
    const today = new Date(2026, 11, 9, 15, 30).toISOString()
    const tomorrow = new Date(2026, 11, 10, 9, 0).toISOString()
    expect(formatClock(today, now)).toBe(new Date(today).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }))
    expect(formatClock(tomorrow, now)).toBe(
      new Date(tomorrow).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' }),
    )
  })
})

describe('answerLabel', () => {
  test('approve and reject read as words; an option label as it is', () => {
    expect(answerLabel('approve')).toBe('Approve')
    expect(answerLabel('reject')).toBe('Reject')
    expect(answerLabel('Two tables')).toBe('Two tables')
    expect(answerLabel(null)).toBe('')
  })
})

describe('decisionOrder', () => {
  const d = (id: string, status: string, minute: number) => ({ id, status, created_at: `2026-12-09T10:0${minute}:00Z` })

  test('open first, oldest first, then the rest, oldest first', () => {
    const order = decisionOrder([d('a', 'answered', 1), d('b', 'open', 3), d('c', 'open', 2), d('e', 'provisional', 0), d('f', 'answered', 4)])
    expect(order.map((x) => x.id)).toEqual(['c', 'b', 'e', 'a', 'f'])
  })

  test('ties by time keep a stable order by id; nothing in, nothing out', () => {
    expect(decisionOrder([d('z', 'open', 1), d('y', 'open', 1)]).map((x) => x.id)).toEqual(['y', 'z'])
    expect(decisionOrder([])).toEqual([])
  })
})

// #80: a new ask brings the decision panel up (desktop) or a banner (phones).
describe('newAsk', () => {
  const now = Date.parse('2026-12-09T14:00:00Z')
  type Row = { id: string; status: string; created_at: string; kind?: string; deadline?: string | null; part?: number | null }
  const row = (id: string, extra: Partial<Row> = {}): Row => ({ id, status: 'open', created_at: '2026-12-09T13:58:00Z', kind: 'choice', deadline: null, ...extra })
  const map = (...rows: Row[]) => new Map(rows.map((r) => [r.id, r]))

  test('nothing on the first load: what was there before the page opened is not new', () => {
    expect(newAsk(null, map(row('a')), now)).toBeNull()
  })

  test('a decision, approval or question that arrives open is new', () => {
    const before = map(row('a'))
    expect(newAsk(before, map(row('a'), row('b')), now)?.id).toBe('b')
    expect(newAsk(before, map(row('a'), row('c', { kind: 'approval', deadline: '2026-12-09T14:03:00Z' })), now)?.id).toBe('c')
    expect(newAsk(before, map(row('a'), row('d', { kind: 'question', deadline: '2026-12-09T14:05:00Z' })), now)?.id).toBe('d')
  })

  test('an update to one already seen is not new; nor is one that arrives answered or past its deadline', () => {
    const before = map(row('a'))
    expect(newAsk(before, map(row('a', { status: 'answered' })), now)).toBeNull()
    expect(newAsk(before, map(row('a'), row('b', { status: 'answered' })), now)).toBeNull()
    expect(newAsk(before, map(row('a'), row('c', { kind: 'approval', deadline: '2026-12-09T13:59:00Z' })), now)).toBeNull()
  })

  test("several at once (a call's questions): the first one asked", () => {
    const at = '2026-12-09T13:59:30Z'
    const after = map(row('q2', { kind: 'question', part: 1, created_at: at }), row('q1', { kind: 'question', part: 0, created_at: at }))
    expect(newAsk(map(), after, now)?.id).toBe('q1')
  })
})

// #16: a permission prompt the host got, shown on the page as an approval.
describe('approvals', () => {
  const now = Date.parse('2026-12-09T14:00:00Z')
  const later = '2026-12-09T14:03:00Z'
  const earlier = '2026-12-09T13:59:00Z'
  const base = {
    kind: 'approval',
    closed_reason: null as string | null,
    status: 'open',
    blocking: true,
    deadline: later as string | null,
    answer: null as string | null,
    answered_by: null as string | null,
    recommendation: null as string | null,
    delivered_at: null as string | null,
  }

  test('waiting: answer by the deadline, or it stays with the host', () => {
    expect(decisionStatus(base, now)).toEqual({
      tone: 'waiting',
      text: `Claude is waiting. Answer by ${formatClock(later, now)}, or it stays with the host.`,
    })
  })

  test('past its deadline, or timed out: it is with the host', () => {
    const gone = { tone: 'muted', text: "Nobody answered here in time. It's with the host." }
    expect(decisionStatus({ ...base, deadline: earlier }, now)).toEqual(gone)
    expect(decisionStatus({ ...base, status: 'cancelled', closed_reason: 'timeout' }, now)).toEqual(gone)
  })

  test('a viewer approved or denied it', () => {
    expect(decisionStatus({ ...base, status: 'answered', answer: 'approve', answered_by: 'Noor' }, now)).toEqual({
      tone: 'done',
      text: 'Approved by Noor.',
    })
    expect(decisionStatus({ ...base, status: 'answered', answer: 'reject', answered_by: 'Noor' }, now)).toEqual({
      tone: 'muted',
      text: 'Denied by Noor.',
    })
  })

  test('the host answered in their terminal', () => {
    expect(decisionStatus({ ...base, status: 'answered', answer: 'approve', closed_reason: 'terminal' }, now)).toEqual({
      tone: 'done',
      text: 'The host approved it in their terminal.',
    })
    expect(decisionStatus({ ...base, status: 'cancelled', closed_reason: 'terminal' }, now)).toEqual({
      tone: 'muted',
      text: 'The host stopped it in their terminal.',
    })
  })

  test('answerLabel says Deny for an approval', () => {
    expect(answerLabel('reject', 'approval')).toBe('Deny')
    expect(answerLabel('approve', 'approval')).toBe('Approve')
    expect(answerLabel('reject', 'choice')).toBe('Reject')
  })

  test('awaitingAnswer: open, and for an approval, before its deadline', () => {
    expect(awaitingAnswer(base, now)).toBe(true)
    expect(awaitingAnswer({ ...base, deadline: earlier }, now)).toBe(false)
    expect(awaitingAnswer({ ...base, status: 'answered' }, now)).toBe(false)
    expect(awaitingAnswer({ kind: 'choice', status: 'open', deadline: earlier }, now)).toBe(true)
  })

  test('decisionOrder puts an approval past its deadline with the closed ones', () => {
    const d = (id: string, minute: number, extra = {}) => ({ id, status: 'open', created_at: `2026-12-09T10:0${minute}:00Z`, ...extra })
    const order = decisionOrder([d('a', 1, { kind: 'approval', deadline: earlier }), d('b', 2), d('c', 3, { kind: 'approval', deadline: later })], now)
    expect(order.map((x) => x.id)).toEqual(['b', 'c', 'a'])
  })
})

// #17: one of Claude's questions (AskUserQuestion), shown on the page.
describe('questions', () => {
  const now = Date.parse('2026-12-10T14:00:00Z')
  const later = '2026-12-10T14:05:00Z'
  const earlier = '2026-12-10T13:59:00Z'
  const base = {
    kind: 'question',
    closed_reason: null as string | null,
    status: 'open',
    blocking: true,
    deadline: later as string | null,
    answer: null as string | null,
    answered_by: null as string | null,
    recommendation: null as string | null,
    delivered_at: null as string | null,
  }

  test('waiting: answer by the deadline, or it stays with the host', () => {
    expect(decisionStatus(base, now)).toEqual({
      tone: 'waiting',
      text: `Claude is waiting. Answer by ${formatClock(later, now)}, or it stays with the host.`,
    })
  })

  test('past its deadline, or timed out: it is with the host', () => {
    const gone = { tone: 'muted', text: "Nobody answered here in time. It's with the host." }
    expect(decisionStatus({ ...base, deadline: earlier }, now)).toEqual(gone)
    expect(decisionStatus({ ...base, status: 'cancelled', closed_reason: 'timeout' }, now)).toEqual(gone)
  })

  test('a viewer answered it; once delivered, Claude has it', () => {
    const answered = { ...base, status: 'answered', answer: 'Name, Company', answered_by: 'Noor' }
    expect(decisionStatus(answered, now)).toEqual({ tone: 'done', text: 'Noor answered: Name, Company.' })
    expect(decisionStatus({ ...answered, delivered_at: earlier }, now)).toEqual({
      tone: 'done',
      text: 'Noor answered: Name, Company. Claude has the answer.',
    })
  })

  test('the host answered or declined it in their terminal', () => {
    expect(decisionStatus({ ...base, status: 'answered', answer: 'Light', closed_reason: 'terminal' }, now)).toEqual({
      tone: 'done',
      text: 'The host answered in their terminal: Light.',
    })
    expect(decisionStatus({ ...base, status: 'answered', closed_reason: 'terminal' }, now)).toEqual({
      tone: 'done',
      text: 'The host answered in their terminal.',
    })
    expect(decisionStatus({ ...base, status: 'cancelled', closed_reason: 'terminal' }, now)).toEqual({
      tone: 'muted',
      text: 'The host declined it in their terminal.',
    })
  })

  test('awaitingAnswer: open, and before its deadline', () => {
    expect(awaitingAnswer(base, now)).toBe(true)
    expect(awaitingAnswer({ ...base, deadline: earlier }, now)).toBe(false)
  })

  test('decisionOrder puts a question past its deadline with the closed ones', () => {
    const d = (id: string, minute: number, extra = {}) => ({ id, status: 'open', created_at: `2026-12-10T10:0${minute}:00Z`, ...extra })
    const order = decisionOrder([d('a', 1, { kind: 'question', deadline: earlier }), d('b', 2), d('c', 3, { kind: 'question', deadline: later })], now)
    expect(order.map((x) => x.id)).toEqual(['b', 'c', 'a'])
  })

  test("an answered question whose call is still open says Claude gets it once the rest are answered", () => {
    const answered = { ...base, status: 'answered', answer: 'Two-step', answered_by: 'Noor' }
    expect(decisionStatus(answered, now, [base])).toEqual({
      tone: 'done',
      text: 'Noor answered: Two-step. Claude gets it once the other question is answered.',
    })
    expect(decisionStatus(answered, now, [base, base]).text).toBe(
      'Noor answered: Two-step. Claude gets it once the other questions are answered.',
    )
  })

  test("an answered question whose call timed out says Claude didn't get it", () => {
    const answered = { ...base, status: 'answered', answer: 'Two-step', answered_by: 'Noor' }
    expect(decisionStatus(answered, now, [{ ...base, status: 'cancelled', closed_reason: 'timeout' }])).toEqual({
      tone: 'muted',
      text: "Noor answered: Two-step. Time ran out on another question, so it went to the host and Claude didn't get this.",
    })
    // Delivered: Claude has every answer, whatever the others say.
    expect(decisionStatus({ ...answered, delivered_at: earlier }, now, [{ ...base, status: 'answered' }]).text).toBe(
      'Noor answered: Two-step. Claude has the answer.',
    )
  })

  test("decisionOrder keeps a call's questions in the order Claude asked them", () => {
    const at = { status: 'open', created_at: '2026-12-10T10:00:00Z', kind: 'question', deadline: later }
    const order = decisionOrder([{ id: 'a', part: 1, ...at }, { id: 'b', part: 0, ...at }], now)
    expect(order.map((x) => x.id)).toEqual(['b', 'a'])
  })
})

describe('firstPart (#80: a long "What it does" shows its first part, the rest on a click)', () => {
  test('text within the limit is whole, with nothing more', () => {
    expect(firstPart('Push main to origin', 300)).toEqual({ shown: 'Push main to origin', more: false })
    expect(firstPart('x'.repeat(300), 300)).toEqual({ shown: 'x'.repeat(300), more: false })
  })

  test('longer text is cut at the last space within the limit', () => {
    const text = 'word '.repeat(70).trim() // 349 characters
    const { shown, more } = firstPart(text, 300)
    expect(more).toBe(true)
    expect(shown.length).toBeLessThanOrEqual(300)
    expect(shown.endsWith('word')).toBe(true)
    expect(text.startsWith(shown)).toBe(true)
  })

  test('with no space near the limit, it cuts mid-word rather than losing most of it', () => {
    const { shown, more } = firstPart('a ' + 'b'.repeat(400), 300)
    expect(more).toBe(true)
    expect(shown).toHaveLength(300)
  })
})
