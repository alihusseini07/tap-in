import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { LiveState } from '../lib/liveSession.ts'
import { emptyTimeline, merge, type Decision } from '../lib/timeline.ts'
import App from '../App.tsx'
import SessionPage from './SessionPage.tsx'

// A decision's /d/ link (#9, #10; since #50 the live session with the
// decision panel open on it), with useLiveSession mocked: each test sets the
// state it returns. All data is fake.
let liveState: LiveState
const joinedAs: (string | null)[] = []
vi.mock('../lib/useLiveSession.ts', () => ({
  useLiveSession: (_client: unknown, _token: string, name: string | null) => {
    joinedAs.push(name)
    return liveState
  },
}))
// #59: no account in this browser.
vi.mock('../lib/useAccount.ts', () => ({
  useAccount: () => [{ status: 'signed-out' }, async () => {}],
  useIdentityGeneration: () => 0,
}))
// The client's rpc, for answering (#10): records each call; `error` fails answer_decision.
const fake = vi.hoisted(() => ({
  calls: [] as { fn: string; args: unknown }[],
  error: null as { code: string; message: string } | null,
}))
vi.mock('../lib/supabase.ts', () => ({
  getSupabase: () => ({
    rpc: async (fn: string, args: unknown) => {
      fake.calls.push({ fn, args })
      return fn === 'answer_decision' && fake.error ? { data: null, error: fake.error } : { data: [{}], error: null }
    },
  }),
}))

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
  skills: [],
  viewers_answer_prompts: true,
  viewers_answer_questions: true,
  viewers_send_notes: true,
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
    kind: 'choice',
    closed_reason: null,
    call_id: null,
    part: null,
    multi_select: false,
    picks: null,
    created_at: '2026-12-09T10:01:00Z',
    ...patch,
  }
}

function show(state: Partial<LiveState>, path = '/d/fake-token') {
  liveState = { status: 'live', session, timeline: emptyTimeline, decisionId: DECISION_ID, stoppedAt: null, isHost: false, ...state }
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/d/:token" element={<SessionPage />} />
        <Route path="/s/:token" element={<p>Live session page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

const withDecision = (d: Decision) => ({ timeline: merge(emptyTimeline, 'decisions', d) })

/** The decision panel. */
const panel = () => screen.getByRole('region', { name: 'Decision' })

/** The panel's list item (an option card, or a context line) whose text contains `text`. */
function listItem(text: string): HTMLElement {
  const item = within(panel()).getAllByRole('listitem').find((li) => li.textContent?.includes(text))
  if (!item) throw new Error(`no list item with "${text}"`)
  return item
}

beforeEach(() => {
  joinedAs.length = 0
  fake.calls.length = 0
  fake.error = null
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

  test('a session link opened at /d/ asks for a name at /s/, as a fresh visit to /s/ would', async () => {
    // Through the app's own routes: the redirect must not carry /d/'s blank name over.
    liveState = { status: 'live', session, timeline: emptyTimeline, decisionId: null, stoppedAt: null, isHost: false }
    render(
      <MemoryRouter initialEntries={['/d/fake-token']}>
        <App />
      </MemoryRouter>,
    )
    expect(await screen.findByLabelText('Your name')).toBeTruthy()
  })

  test('a session link opened at /d/ goes to the live session', () => {
    show({ decisionId: null })
    expect(screen.getByText('Live session page')).toBeTruthy()
  })

  test('a decision the page cannot find says so', () => {
    show({})
    expect(screen.getByText("This decision isn't available.")).toBeTruthy()
    // Just that, not the empty chat's hint too (#79 audit).
    expect(screen.queryByText("Claude's actions will appear here as they happen.")).toBeNull()
  })

  test('sharing stopped before the decision loaded: says the host stopped', () => {
    show({ status: 'stopped' })
    // #79: as the timeline's last line.
    expect(screen.getByText(/^The host stopped sharing/)).toBeTruthy()
    expect(screen.queryByText("This decision isn't available.")).toBeNull()
  })
})

describe('the brief', () => {
  test('shows every section of a full brief', () => {
    show(withDecision(decision()))
    const heading = within(panel()).getByRole('heading', { level: 2 })
    expect(heading.textContent).toBe('One users table or a separate profiles table?')
    expect(within(heading).getByText('users').tagName).toBe('CODE')
    // #88: the role and name aren't shown; nobody was sent the brief.
    expect(screen.queryByText(/data model owner|Maya/)).toBeNull()
    expect(screen.getByText('You own the data model.')).toBeTruthy()
    expect(screen.getByRole('status').textContent).toBe('Claude is continuing other work.')

    expect(within(listItem('One table')).getByText('Simplest, no join')).toBeTruthy()
    expect(within(listItem('One table')).queryByText('Claude recommends')).toBeNull()
    expect(within(listItem('Two tables')).getByText('Claude recommends')).toBeTruthy()
    expect(within(listItem('Two tables')).getByText('Auth columns stay private.')).toBeTruthy()

    expect(screen.getByText('Hard to undo')).toBeTruthy()
    expect(screen.getByText('db/schema.sql').tagName).toBe('CODE')
    expect(screen.getByText('Add sign-up')).toBeTruthy()
    expect(listItem('Email and password only').textContent).toContain('· Jordan')
    expect(screen.getByText('Ship by Friday')).toBeTruthy()

    const evidence = screen.getByText('Proposed table').closest('details')!
    expect(evidence.open).toBe(false)
    expect(within(evidence).getByText('create table profiles (id uuid);')).toBeTruthy()

    // The live session is the page itself now: the chat sits beside the panel.
    expect(screen.getByRole('heading', { level: 1, name: 'fake-demo-app' })).toBeTruthy()
  })

  test('missing sections are left out', () => {
    show(withDecision(decision({ brief: {}, recommendation_reason: null })))
    expect(screen.getByText('Options')).toBeTruthy()
    for (const title of ['What it affects', 'Context', 'Evidence']) expect(within(panel()).queryByText(title)).toBeNull()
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
    expect(within(panel()).getByRole('heading', { level: 2 }).textContent).toBe('<script>alert(1)</script> <b>bold</b>')
    expect(document.querySelector('script, b')).toBeNull()
  })

  test("the host's note (#11): in their words, marked as theirs, as text", () => {
    const note = 'Kerry, mobile drop-off was <b>bad</b> last time'
    show(withDecision(decision({ source: 'host', brief: { ...fullBrief, host_note: note } })))
    // A speech bubble with "From Sam" above it.
    const message = screen.getByRole('figure', { name: 'Note from Sam' })
    expect(within(message).getByText('From Sam')).toBeTruthy()
    expect(message.querySelector('blockquote')?.textContent).toBe(note)
    expect(document.querySelector('b')).toBeNull()
  })

  test("the host's note without the host's name: from the host", () => {
    show({ ...withDecision(decision({ brief: { host_note: 'Keep it short' } })), session: { ...session, host_name: null } })
    const message = screen.getByRole('figure', { name: 'Note from the host' })
    expect(message.querySelector('blockquote')?.textContent).toBe('Keep it short')
  })

  test('no note, no message', () => {
    show(withDecision(decision()))
    expect(screen.queryByRole('figure')).toBeNull()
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

describe('answering (#10)', () => {
  const option = (label: string) => within(panel()).getByRole('button', { name: new RegExp(`^${label}`) })
  const send = () => screen.queryByRole('button', { name: /^Send:/ })

  test('a tap only selects; Send records the answer with the note; another tap changes the choice', async () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    show(withDecision(decision()))
    expect(option('One table').getAttribute('aria-pressed')).toBe('false')
    expect(send()).toBeNull()

    fireEvent.click(option('One table'))
    expect(option('One table').getAttribute('aria-pressed')).toBe('true')
    expect(send()?.textContent).toBe('Send: One table')
    expect(fake.calls).toEqual([])

    fireEvent.click(option('Two tables'))
    expect(option('One table').getAttribute('aria-pressed')).toBe('false')
    expect(send()?.textContent).toBe('Send: Two tables')

    fireEvent.change(screen.getByLabelText(/Note for Claude/), { target: { value: 'Keep auth apart.' } })
    fireEvent.click(send()!)
    await waitFor(() => expect(screen.getByText('Answer sent.')).toBeTruthy())
    expect(fake.calls).toEqual([
      { fn: 'answer_decision', args: { p_decision_id: DECISION_ID, p_answer: 'Two tables', p_note: 'Keep auth apart.' } },
    ])
    expect(screen.queryByLabelText('Your name')).toBeNull()
  })

  test('with options, None of these sends reject', async () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    show(withDecision(decision()))
    fireEvent.click(screen.getByRole('button', { name: 'None of these' }))
    expect(send()?.textContent).toBe('Send: None of these')
    fireEvent.click(send()!)
    await waitFor(() => expect(fake.calls.length).toBe(1))
    expect((fake.calls[0]!.args as { p_answer: string }).p_answer).toBe('reject')
  })

  test('no options: Approve and Reject buttons', async () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    show(withDecision(decision({ options: [], recommendation: 'approve' })))
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }))
    expect(send()?.textContent).toBe('Send: Approve')
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }))
    fireEvent.click(send()!)
    await waitFor(() => expect(fake.calls.length).toBe(1))
    expect((fake.calls[0]!.args as { p_answer: string }).p_answer).toBe('reject')
  })

  test('a permission prompt (#16): the whole command, Approve and Deny, and an answer goes at once', async () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    const approval = {
      kind: 'approval',
      options: [],
      recommendation: null,
      blocking: true,
      question: 'Run `git push origin main`?',
      deadline: new Date(Date.now() + 120_000).toISOString(),
      brief: { undo: 'hard', evidence: [{ title: 'Command', body: 'git push origin main --follow-tags' }] },
    }
    const { unmount } = show(withDecision(decision(approval)))
    expect(screen.getByText("The host's Claude Code is asking")).toBeTruthy()
    expect(screen.getByText('Approve or deny')).toBeTruthy()
    expect(screen.getByText('git push origin main --follow-tags').closest('details')?.open).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Deny' }))
    expect(send()?.textContent).toBe('Send: Deny')
    expect(screen.getByText('Answers are final: Claude Code acts on it right away.')).toBeTruthy()
    fireEvent.click(send()!)
    await waitFor(() => expect(fake.calls.length).toBe(1))
    expect((fake.calls[0]!.args as { p_answer: string }).p_answer).toBe('reject')
    unmount()

    // Past its deadline: the prompt is the host's, so no buttons.
    show(withDecision(decision({ ...approval, deadline: new Date(Date.now() - 1_000).toISOString() })))
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.getAllByText("Nobody answered here in time. It's with the host.").length).toBeGreaterThan(0)
  })

  test('no remembered name: asks for one, Send waits for it, then joins with it and remembers it', async () => {
    show(withDecision(decision()))
    fireEvent.click(option('One table'))
    const name = screen.getByLabelText('Your name')
    expect((send() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(name, { target: { value: '  Priya ' } })
    expect((send() as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(send()!)
    await waitFor(() => expect(fake.calls.length).toBe(2))
    expect(fake.calls[0]).toEqual({ fn: 'join_session', args: { p_token: 'fake-token', p_display_name: 'Priya' } })
    expect(fake.calls[1]?.fn).toBe('answer_decision')
    expect(localStorage.getItem('tap-in:viewer-name')).toBe('Priya')
  })

  test('someone answered first: says so', async () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    fake.error = { code: 'P0001', message: 'this decision is already answered' }
    show(withDecision(decision()))
    fireEvent.click(option('One table'))
    fireEvent.click(send()!)
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Someone already answered this decision.'))
    expect(send()).not.toBeNull()
  })

  test('nothing to answer once it is answered, cancelled or sharing stopped', () => {
    for (const state of [
      withDecision(decision({ status: 'answered', answer: 'One table', answered_by: 'Maya' })),
      withDecision(decision({ status: 'cancelled' })),
      { status: 'stopped' as const, ...withDecision(decision()) },
    ]) {
      show(state)
      expect(within(panel()).queryByRole('button', { name: /^One table/ })).toBeNull()
      expect(screen.queryByRole('button', { name: 'None of these' })).toBeNull()
      cleanup()
    }
  })

  test('once Claude has the answer, the status line says so', () => {
    show(withDecision(decision({ status: 'answered', answer: 'One table', answered_by: 'Maya', delivered_at: '2026-12-09T10:05:00Z' })))
    expect(screen.getByRole('status').textContent).toBe('Maya answered: One table. Claude has the answer.')
  })
})

describe('the live view around it (#50)', () => {
  test('closing the panel shows the session; the Decisions button opens it again', async () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    show(withDecision(decision()))
    fireEvent.click(within(panel()).getByRole('button', { name: 'Close decision' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull())
    fireEvent.click(screen.getByRole('button', { name: 'Decisions, 1 needs you' }))
    expect(panel()).toBeTruthy()
  })

  test('flips through the open decisions only; an answered one opens on its own', async () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    const answered = decision({
      id: '00000000-0000-4000-8000-0000000000d0',
      question: 'Which font?',
      status: 'answered',
      answer: 'One table',
      answered_by: 'Jordan',
      created_at: '2026-12-09T10:00:30Z',
    })
    const later = decision({ id: '00000000-0000-4000-8000-0000000000d2', question: 'Ship the migration now?', created_at: '2026-12-09T10:02:00Z' })
    let timeline = emptyTimeline
    for (const d of [answered, decision(), later]) timeline = merge(timeline, 'decisions', d)
    show({ timeline })

    const question = () => within(panel()).getByRole('heading', { level: 2 }).textContent
    expect(question()).toBe('One users table or a separate profiles table?')
    expect(within(panel()).getByText('1 of 2')).toBeTruthy()
    // At the ends the arrow is marked unavailable, not disabled, so focus stays on it.
    expect(within(panel()).getByRole('button', { name: 'Previous decision' }).getAttribute('aria-disabled')).toBe('true')
    fireEvent.click(within(panel()).getByRole('button', { name: 'Next decision' }))
    expect(within(panel()).getByText('2 of 2')).toBeTruthy()
    expect(within(panel()).getByRole('button', { name: 'Next decision' }).getAttribute('aria-disabled')).toBe('true')

    // The answered one, from its card in the chat: on its own, no flipping.
    fireEvent.click(screen.getByRole('button', { name: /Which font\?/ }))
    // The old one slides out first.
    await waitFor(() => expect(question()).toBe('Which font?'))
    expect(within(panel()).queryByRole('button', { name: 'Next decision' })).toBeNull()
  })

  test('arrow keys flip, focus stays on an arrow at the end, and the flip is read out', () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    const later = decision({ id: '00000000-0000-4000-8000-0000000000d2', question: 'Ship the `migration` now?', created_at: '2026-12-09T10:02:00Z' })
    show({ timeline: merge(merge(emptyTimeline, 'decisions', decision()), 'decisions', later) })
    const next = within(panel()).getByRole('button', { name: 'Next decision' })
    next.focus()
    fireEvent.keyDown(next, { key: 'ArrowRight' })
    expect(within(panel()).getByText('2 of 2').parentElement!.textContent).toBe('2 of 2: Ship the migration now?')
    expect(document.activeElement).toBe(next)
    fireEvent.click(next) // at the end: nothing happens
    expect(within(panel()).getByText('2 of 2')).toBeTruthy()
    fireEvent.keyDown(next, { key: 'ArrowLeft' })
    expect(within(panel()).getByText('1 of 2')).toBeTruthy()
  })

  test("a decision the session doesn't have is dropped from the address", () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    show(withDecision(decision()), '/d/fake-token?decision=00000000-0000-4000-8000-000000000bad')
    // Back to the link's own decision.
    expect(within(panel()).getByRole('heading', { level: 2 }).textContent).toBe('One users table or a separate profiles table?')
  })

  test('a name given while answering shows in the viewer menu', async () => {
    show(withDecision(decision()))
    fireEvent.click(within(panel()).getByRole('button', { name: /^One table/ }))
    fireEvent.change(within(panel()).getByLabelText('Your name'), { target: { value: 'Priya' } })
    fireEvent.click(within(panel()).getByRole('button', { name: /^Send:/ }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'You: Priya' })).toBeTruthy())
  })

  test('Escape in the note box leaves the box and keeps the draft; a second Escape closes', async () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    show(withDecision(decision()))
    fireEvent.click(within(panel()).getByRole('button', { name: /^Two tables/ }))
    const note = within(panel()).getByLabelText(/Note for Claude/)
    fireEvent.change(note, { target: { value: 'Keep auth apart.' } })
    note.focus()
    fireEvent.keyDown(note, { key: 'Escape' })
    expect(panel()).toBeTruthy()
    expect(document.activeElement).not.toBe(note)
    expect((within(panel()).getByLabelText(/Note for Claude/) as HTMLTextAreaElement).value).toBe('Keep auth apart.')
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull())
  })

  test('a decision answered while open keeps its place in the flip', () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    const later = decision({ id: '00000000-0000-4000-8000-0000000000d2', question: 'Ship the migration now?', created_at: '2026-12-09T10:02:00Z' })
    const view = show({ timeline: merge(merge(emptyTimeline, 'decisions', decision()), 'decisions', later) })
    expect(within(panel()).getByText('1 of 2')).toBeTruthy()
    liveState = {
      ...liveState,
      timeline: merge(merge(emptyTimeline, 'decisions', decision({ status: 'answered', answer: 'Two tables', answered_by: 'Maya' })), 'decisions', later),
    }
    view.rerender(
      <MemoryRouter initialEntries={['/d/fake-token']}>
        <Routes>
          <Route path="/d/:token" element={<SessionPage />} />
        </Routes>
      </MemoryRouter>,
    )
    // Answered, it stays where it was, and the open one is still a flip away
    // (Ali, Dec 10: answering doesn't reorder the flip).
    expect(within(panel()).getByText('1 of 2')).toBeTruthy()
    fireEvent.click(within(panel()).getByRole('button', { name: 'Next decision' }))
    expect(within(panel()).getByText('2 of 2')).toBeTruthy()
    // Flipping away doesn't drop it either.
    fireEvent.click(within(panel()).getByRole('button', { name: 'Previous decision' }))
    expect(within(panel()).getByText('1 of 2')).toBeTruthy()
    expect(within(panel()).getByText(/Maya answered/)).toBeTruthy()
  })

  test('Approve and Reject carry a subtle green and red outline', () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    show(withDecision(decision({ options: [], recommendation: 'approve' })))
    expect(within(panel()).getByRole('button', { name: 'Approve' }).className).toContain('border-success-outline')
    expect(within(panel()).getByRole('button', { name: 'Reject' }).className).toContain('border-danger-outline')
  })

  test('the decision in the address wins over the one the link names', () => {
    localStorage.setItem('tap-in:viewer-name', 'Maya')
    const other = decision({ id: '00000000-0000-4000-8000-0000000000d2', question: 'Ship the migration now?' })
    show({ timeline: merge(merge(emptyTimeline, 'decisions', decision()), 'decisions', other) }, `/d/fake-token?decision=${other.id}`)
    expect(within(panel()).getByRole('heading', { level: 2 }).textContent).toBe('Ship the migration now?')
  })
})
