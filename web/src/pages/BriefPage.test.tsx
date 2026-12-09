import { cleanup, render, screen, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { LiveState } from '../lib/liveSession.ts'
import { emptyTimeline, merge, type Decision } from '../lib/timeline.ts'
import BriefPage from './BriefPage.tsx'

// The brief page with useLiveSession mocked: each test sets the state it
// returns. All data is fake.
let liveState: LiveState
const joinedAs: (string | null)[] = []
vi.mock('../lib/useLiveSession.ts', () => ({
  useLiveSession: (_client: unknown, _token: string, name: string | null) => {
    joinedAs.push(name)
    return liveState
  },
}))
vi.mock('../lib/supabase.ts', () => ({ getSupabase: () => ({}) }))

const SESSION_ID = '00000000-0000-4000-8000-000000000001'
const DECISION_ID = '00000000-0000-4000-8000-0000000000d1'
const session = {
  id: SESSION_ID,
  title: null,
  host_name: 'Sam',
  project: 'fake-demo-app',
  status: 'live',
  created_at: '2026-12-09T10:00:00Z',
  ended_at: null,
}

const fullBrief = {
  why_you: 'You own the data model.',
  affects: ['db/schema.sql', 'api/users.ts'],
  undo: 'hard',
  context: {
    goal: 'Add sign-up',
    decisions_so_far: [{ what: 'Email and password only', by: 'Jordan' }],
    constraints: ['Ship by Friday'],
  },
  evidence: [{ title: 'Proposed table', body: 'create table profiles (id uuid);' }],
}

function decision(patch: Partial<Decision> = {}): Decision {
  return {
    id: DECISION_ID,
    session_id: SESSION_ID,
    tool_use_id: 'toolu_fake_1',
    source: 'claude',
    role: 'data model owner',
    assignee: 'Maya',
    question: 'One `users` table or a separate `profiles` table?',
    options: [
      { label: 'One table', tradeoff: 'Simplest, no join' },
      { label: 'Two tables', tradeoff: 'Keeps auth data apart' },
    ],
    recommendation: 'Two tables',
    recommendation_reason: 'Auth columns stay private.',
    brief: fullBrief,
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
    created_at: '2026-12-09T10:01:00Z',
    ...patch,
  }
}

function show(state: Partial<LiveState>, path = '/d/fake-token') {
  liveState = { status: 'live', session, timeline: emptyTimeline, decisionId: DECISION_ID, ...state }
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/d/:token" element={<BriefPage />} />
        <Route path="/s/:token" element={<p>Live session page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

const withDecision = (d: Decision) => ({ timeline: merge(emptyTimeline, 'decisions', d) })

/** The list item (an option card, or a context line) whose text contains `text`. */
function listItem(text: string): HTMLElement {
  const item = screen.getAllByRole('listitem').find((li) => li.textContent?.includes(text))
  if (!item) throw new Error(`no list item with "${text}"`)
  return item
}

beforeEach(() => {
  joinedAs.length = 0
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('joining', () => {
  test('shows the brief without asking for a name: the remembered one, or blank', () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    show(withDecision(decision()))
    expect(joinedAs.at(-1)).toBe('Maya')
    expect(screen.queryByLabelText('Your name')).toBeNull()
    cleanup()

    localStorage.clear()
    show(withDecision(decision()))
    expect(joinedAs.at(-1)).toBe('')
  })

  test('connecting, a link that does not work, and an error say so', () => {
    show({ status: 'connecting', decisionId: null })
    expect(screen.getByText('Connecting…')).toBeTruthy()
    cleanup()

    show({ status: 'invalid-link', decisionId: null })
    expect(screen.getByText("This link doesn't work. It may have been turned off.")).toBeTruthy()
    cleanup()

    show({ status: 'error', error: 'connection failure', decisionId: null })
    expect(screen.getByText(/Something went wrong: connection failure/)).toBeTruthy()
  })

  test('a session link opened at /d/ goes to the live session', () => {
    show({ decisionId: null })
    expect(screen.getByText('Live session page')).toBeTruthy()
  })

  test('a decision the page cannot find says so', () => {
    show({})
    expect(screen.getByText("This decision isn't available.")).toBeTruthy()
  })

  test('sharing stopped before the decision loaded: says the host stopped', () => {
    show({ status: 'stopped' })
    expect(screen.getByText('The host stopped sharing.')).toBeTruthy()
    expect(screen.queryByText("This decision isn't available.")).toBeNull()
  })
})

describe('the brief', () => {
  test('shows every section of a full brief', () => {
    show(withDecision(decision()))
    const heading = screen.getByRole('heading', { level: 1 })
    expect(heading.textContent).toBe('One users table or a separate profiles table?')
    expect(within(heading).getByText('users').tagName).toBe('CODE')
    expect(screen.getByText('For Maya (data model owner)')).toBeTruthy()
    expect(screen.getByText('You own the data model.')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Claude is continuing other work.')

    expect(within(listItem('One table')).getByText('Simplest, no join')).toBeTruthy()
    expect(within(listItem('One table')).queryByText('Claude recommends')).toBeNull()
    expect(within(listItem('Two tables')).getByText('Claude recommends')).toBeTruthy()
    expect(within(listItem('Two tables')).getByText('Auth columns stay private.')).toBeTruthy()

    expect(screen.getByText('Hard to undo')).toBeTruthy()
    expect(screen.getByText('db/schema.sql').tagName).toBe('CODE')
    expect(screen.getByText('Add sign-up')).toBeTruthy()
    expect(listItem('Email and password only').textContent).toContain('(Jordan)')
    expect(screen.getByText('Ship by Friday')).toBeTruthy()

    const evidence = screen.getByText('Proposed table').closest('details')!
    expect(evidence.open).toBe(false)
    expect(within(evidence).getByText('create table profiles (id uuid);')).toBeTruthy()

    const live = screen.getByRole('link', { name: 'Open the live session' })
    expect(live.getAttribute('href')).toBe('/s/fake-token')
    expect(screen.getByText(/in Sam's session \(fake-demo-app\)/)).toBeTruthy()
  })

  test('missing sections are left out', () => {
    show(withDecision(decision({ brief: {}, recommendation_reason: null })))
    expect(screen.getByText('Options')).toBeTruthy()
    for (const title of ['What it affects', 'Context', 'Evidence']) expect(screen.queryByText(title)).toBeNull()
    expect(screen.queryByText(/Why:/)).toBeNull()
  })

  test('a malformed brief drops the bad fields and shows the rest', () => {
    show(withDecision(decision({ brief: { why_you: 7, affects: 'not a list', undo: 'maybe', context: 'Plain text context' } })))
    expect(screen.getByText('Plain text context')).toBeTruthy()
    expect(screen.queryByText('What it affects')).toBeNull()
  })

  test('no options: a plain approve or reject, with Claude recommendation', () => {
    show(withDecision(decision({ options: [], recommendation: 'approve', recommendation_reason: 'Only adds a table.' })))
    expect(screen.getByText('Approve or reject')).toBeTruthy()
    expect(screen.getByText(/Claude recommends:/).textContent).toBe('Claude recommends: Approve')
    expect(screen.getByText('Only adds a table.')).toBeTruthy()
  })

  test('a recommendation that matches no option shows on its own', () => {
    show(withDecision(decision({ recommendation: 'Three tables' })))
    expect(screen.queryByText('Claude recommends')).toBeNull()
    expect(screen.getByText(/Claude recommends:/).textContent).toBe('Claude recommends: Three tables')
  })

  test('renders text, never HTML', () => {
    show(withDecision(decision({ question: '<script>alert(1)</script> <b>bold</b>' })))
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('<script>alert(1)</script> <b>bold</b>')
    expect(document.querySelector('script, b')).toBeNull()
  })
})

describe('the status line', () => {
  test('blocking: Claude is waiting', () => {
    show(withDecision(decision({ blocking: true })))
    expect(screen.getByRole('status').textContent).toBe('Claude is waiting on this.')
  })

  test('a deadline: answer by it', () => {
    show(withDecision(decision({ deadline: new Date(Date.now() + 3_600_000).toISOString() })))
    expect(screen.getByRole('status').textContent).toMatch(/^Claude is continuing other work\. Answer by .+\.$/)
  })

  test('answered: who and what, the note, and the chosen option marked', () => {
    show(withDecision(decision({ status: 'answered', answer: 'One table', answered_by: 'Maya', note: 'Keep it simple' })))
    expect(screen.getByRole('status').textContent).toBe('Maya answered: One table“Keep it simple”')
    expect(within(listItem('One table')).getByText('The answer')).toBeTruthy()
    expect(within(listItem('Two tables')).queryByText('The answer')).toBeNull()
  })

  test('provisional, escalated and cancelled', () => {
    show(withDecision(decision({ status: 'provisional', answer: 'Two tables' })))
    expect(screen.getByRole('status').textContent).toBe("No answer in time: going with Claude's pick for now (Two tables).")
    cleanup()
    show(withDecision(decision({ status: 'escalated' })))
    expect(screen.getByRole('status').textContent).toBe('No answer in time: passed to a backup.')
    cleanup()
    show(withDecision(decision({ status: 'cancelled' })))
    expect(screen.getByRole('status').textContent).toBe('Cancelled.')
  })

  test('sharing stopped: says so, and the brief stays readable', () => {
    show({ status: 'stopped', ...withDecision(decision()) })
    expect(screen.getByText('The host stopped sharing. This brief is as it was then.')).toBeTruthy()
    expect(screen.getByText('Options')).toBeTruthy()
  })
})
