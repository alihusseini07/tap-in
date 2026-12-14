import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { LiveState } from '../lib/liveSession.ts'
import { emptyTimeline, merge, type Decision, type Steer, type Step, type Timeline } from '../lib/timeline.ts'
import SessionPage from './SessionPage.tsx'

// The page with useLiveSession mocked: each test sets the state it returns.
// All data is fake.
let liveState: LiveState
const joinedAs: (string | null)[] = []
vi.mock('../lib/useLiveSession.ts', () => ({
  useLiveSession: (_client: unknown, _token: string, name: string | null) => {
    joinedAs.push(name)
    return liveState
  },
}))
vi.mock('../lib/supabase.ts', () => ({ getSupabase: () => ({}) }))
// #71: what link_status says before the name form; null: it couldn't tell.
let peekResult: 'ok' | 'team-only' | 'invalid' | null = null
vi.mock('../lib/liveSession.ts', async (original) => ({
  ...(await original<typeof import('../lib/liveSession.ts')>()),
  peekLink: async () => peekResult,
}))
// Who's watching (#15): each call's session id and name.
const presenceCalls: [string | null, string][] = []
let watching: { userId: string; name: string }[] = []
vi.mock('../lib/usePresence.ts', () => ({
  usePresence: (_client: unknown, sessionId: string | null, name: string) => {
    presenceCalls.push([sessionId, name])
    return watching
  },
}))
const sent: unknown[] = []
vi.mock('../lib/answer.ts', () => ({
  sendAnswer: async (_client: unknown, args: unknown) => {
    sent.push(args)
    return { ok: true }
  },
}))

// #14: the note bar's sends, and what each returns.
const steered: unknown[] = []
let steerResult: { ok: true } | { ok: false; reason: string } = { ok: true }
vi.mock('../lib/steer.ts', () => ({
  STEER_MAX: 2000,
  sendSteer: async (_client: unknown, args: unknown) => {
    steered.push(args)
    return steerResult
  },
}))

// #59: the browser's account, and names the page gave it.
type AccountState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; account: { userId: string; email: string; name: string | null } }
let accountState: AccountState = { status: 'signed-out' }
const accountNames: string[] = []
let accountNameSaves = true
vi.mock('../lib/useAccount.ts', () => ({
  useAccount: () => [accountState, async () => {}],
  useIdentityGeneration: () => 0,
}))
vi.mock('../lib/account.ts', () => ({
  setAccountName: async (_client: unknown, name: string) => {
    accountNames.push(name)
    return accountNameSaves ? { ok: true } : { ok: false, reason: 'failed' }
  },
}))

const SESSION_ID = '00000000-0000-4000-8000-000000000001'
const session = {
  id: SESSION_ID,
  title: null,
  host_name: null,
  project: 'fake-demo-app',
  status: 'live',
  created_at: '2026-12-09T10:00:00Z',
  ended_at: null,
  skills: [],
  viewers_answer_prompts: true,
  viewers_answer_questions: true,
  viewers_send_notes: true,
}

let nextId = 1
function step(patch: Partial<Step>): Step {
  const id = nextId++
  return {
    id,
    session_id: SESSION_ID,
    kind: 'tool',
    tool_use_id: `toolu_fake_${id}`,
    tool_name: 'Bash',
    agent_id: null,
    summary: 'Running `sleep 5`',
    detail: null,
    content: null,
    status: 'running',
    prompt_id: null,
    started_at: new Date(Date.UTC(2026, 11, 9, 10, 0, id)).toISOString(),
    finished_at: null,
    duration_ms: null,
    ...patch,
  }
}

function decision(patch: Partial<Decision>): Decision {
  return {
    id: '00000000-0000-4000-8000-0000000000d1',
    session_id: SESSION_ID,
    tool_use_id: null,
    source: 'claude',
    role: 'designer',
    assignee: 'Maya',
    question: 'One-step or two-step sign-up?',
    options: [{ label: 'One-step' }, { label: 'Two-step' }],
    recommendation: 'Two-step',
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
    created_at: '2026-12-09T10:01:00Z',
    ...patch,
  }
}

function steer(patch: Partial<Steer>): Steer {
  return {
    id: 1,
    session_id: SESSION_ID,
    body: 'Use the existing button styles',
    author_name: 'Priya',
    author_user: null,
    skill: null,
    created_at: '2026-12-09T10:02:00Z',
    delivered_at: null,
    claim_id: null,
    claimed_at: null,
    ...patch,
  }
}

function withRows(rows: { steps?: Step[]; decisions?: Decision[]; steers?: Steer[] }): Timeline {
  let t = emptyTimeline
  for (const row of rows.steps ?? []) t = merge(t, 'steps', row)
  for (const row of rows.decisions ?? []) t = merge(t, 'decisions', row)
  for (const row of rows.steers ?? []) t = merge(t, 'steers', row)
  return t
}

function show(state: Partial<LiveState>, path = '/s/fake-token') {
  liveState = { status: 'live', session, timeline: emptyTimeline, decisionId: null, stoppedAt: null, isHost: false, ...state }
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/s/:token" element={<SessionPage />} />
        <Route path="/d/:token" element={<SessionPage />} />
      </Routes>
    </MemoryRouter>,
  )
}

/** The timeline entry whose text contains `text`. */
function entry(text: string): HTMLElement {
  const item = screen.getAllByRole('listitem').find((li) => li.textContent?.includes(text))
  if (!item) throw new Error(`no entry with "${text}"`)
  return item
}

beforeEach(() => {
  localStorage.setItem('tap-in:viewer-name', 'Maya')
  joinedAs.length = 0
  steered.length = 0
  steerResult = { ok: true }
  presenceCalls.length = 0
  watching = []
  accountState = { status: 'signed-out' }
  peekResult = null
  accountNames.length = 0
  accountNameSaves = true
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('the session page', () => {
  test('asks for a name first when this browser has none (#71: once the link checks out)', async () => {
    localStorage.clear()
    show({})
    expect(screen.getByText('Connecting…')).toBeTruthy()
    expect(await screen.findByLabelText('Your name')).toBeTruthy()
  })

  test('#59: a signed-in account joins under its name, with no name form, and its menu leads to Settings', () => {
    localStorage.clear()
    accountState = { status: 'signed-in', account: { userId: 'u1', email: 'noor@example.com', name: 'Noor' } }
    show({})
    expect(screen.queryByLabelText('Your name')).toBeNull()
    expect(joinedAs.at(-1)).toBe('Noor')
    fireEvent.click(screen.getByRole('button', { name: 'You: Noor' }))
    expect(screen.getByRole('link', { name: 'Settings' }).getAttribute('href')).toBe('/settings')
  })

  test('#60: signed in, the menu has no Change name, and leads to the dashboard, teams and settings in this tab', () => {
    accountState = { status: 'signed-in', account: { userId: 'u1', email: 'noor@example.com', name: 'Noor' } }
    show({})
    fireEvent.click(screen.getByRole('button', { name: 'You: Noor' }))
    expect(screen.queryByRole('button', { name: 'Change name' })).toBeNull()
    const links = ['Dashboard', 'Teams', 'Settings'].map((name) => screen.getByRole('link', { name }))
    expect(links.map((l) => [l.getAttribute('href'), l.getAttribute('target')])).toEqual([
      ['/', null],
      ['/teams', null],
      ['/settings', null],
    ])
    expect(screen.queryByRole('link', { name: /^Sign in/ })).toBeNull()
  })

  test('#60 review: Escape closes the menu and gives focus back to the avatar', async () => {
    show({})
    const avatar = screen.getByRole('button', { name: 'You: Maya' })
    fireEvent.click(avatar)
    expect(screen.getByText(/Watching as/)).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(document.activeElement).toBe(avatar)
    // It fades out (AnimatePresence) before it leaves the page.
    await waitFor(() => expect(screen.queryByText(/Watching as/)).toBeNull())
  })

  test('#59: an account wins over a name this browser remembered', () => {
    accountState = { status: 'signed-in', account: { userId: 'u1', email: 'noor@example.com', name: 'Noor' } }
    show({})
    expect(joinedAs.at(-1)).toBe('Noor')
    expect(joinedAs).not.toContain('Maya')
  })

  test('#59: while the account loads, the page waits rather than joining twice', () => {
    accountState = { status: 'loading' }
    show({})
    expect(joinedAs.every((name) => name === null)).toBe(true)
    expect(screen.getByText('Connecting…')).toBeTruthy()
  })

  test('#59: a signed-in account with no name names itself here, and the account takes it', async () => {
    // #60: the menu has no Change name when signed in; an account with no
    // name yet still gets the name form, which saves to the account.
    localStorage.clear()
    accountState = { status: 'signed-in', account: { userId: 'u1', email: 'noor@example.com', name: null } }
    show({})
    fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: 'Noor K' } })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(accountNames).toEqual(['Noor K']))
  })

  test('#59: a name the account could not save is still used on this page', async () => {
    localStorage.clear()
    accountState = { status: 'signed-in', account: { userId: 'u1', email: 'noor@example.com', name: null } }
    accountNameSaves = false
    show({})
    fireEvent.change(await screen.findByLabelText('Your name'), { target: { value: 'Noor K' } })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    await waitFor(() => expect(joinedAs.at(-1)).toBe('Noor K'))
  })

  test('#59: a viewer with no account is offered Sign in', () => {
    show({})
    fireEvent.click(screen.getByRole('button', { name: 'You: Maya' }))
    expect(screen.getByRole('link', { name: /^Sign in\s*\(opens in a new tab\)$/ }).getAttribute('href')).toMatch(/^\/sign-in\?next=%2Fs%2F/)
  })

  test('a blank name joins as Guest, so the header and the server agree', () => {
    // join_session keeps a browser's earlier name when given a blank one, so
    // "Maya" clearing her name must send "Guest", not "".
    show({})
    fireEvent.click(screen.getByRole('button', { name: 'You: Maya' }))
    fireEvent.click(screen.getByRole('button', { name: 'Change name' }))
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: '  ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Join' }))
    expect(joinedAs.at(-1)).toBe('Guest')
    expect(localStorage.getItem('tap-in:viewer-name')).toBe('Guest')
    fireEvent.click(screen.getByRole('button', { name: 'You: Guest' }))
    expect(screen.getByText(/Watching as/).textContent).toBe('Watching as Guest')
  })

  test('the header shows the project and that the session is live', () => {
    show({})
    expect(screen.getByRole('heading', { name: 'fake-demo-app' })).toBeTruthy()
    expect(screen.getByText('Live')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'You: Maya' }))
    expect(screen.getByText(/Watching as/).textContent).toBe('Watching as Maya')
  })

  test('a running step shows as running, with its command as code', () => {
    show({ timeline: withRows({ steps: [step({})] }) })
    const item = entry('Running sleep 5')
    expect(within(item).getByLabelText('Running')).toBeTruthy()
    expect(within(item).getByText('sleep 5').tagName).toBe('CODE')
  })

  test('a done step shows its result and duration', () => {
    show({ timeline: withRows({ steps: [step({ status: 'done', detail: '0 lines', duration_ms: 5012 })] }) })
    const item = entry('Ran sleep 5')
    expect(within(item).getByLabelText('Done')).toBeTruthy()
    expect(item.textContent).toContain('0 lines')
    expect(item.textContent).toContain('5.0 s')
  })

  test("a failed step shows why, and one that never finished says so", () => {
    show({
      timeline: withRows({
        steps: [
          step({ summary: 'Running `ls missing`', status: 'failed', detail: 'Failed (exit 1)', content: 'ls: missing: No such file' }),
          step({ summary: 'Writing `a.ts`', tool_name: 'Write', status: 'failed', detail: "Didn't finish" }),
        ],
      }),
    })
    const failed = entry('ls missing')
    expect(within(failed).getByLabelText('Failed')).toBeTruthy()
    expect(failed.textContent).toContain('Failed (exit 1)')
    expect(entry('Writing a.ts').textContent).toContain("Didn't finish")
  })

  test("a file change's added and removed lines are coloured", () => {
    show({ timeline: withRows({ steps: [step({ summary: 'Editing `a.ts`', tool_name: 'Edit', status: 'done', detail: '+24 −6', duration_ms: 150 })] }) })
    const item = entry('Edited a.ts')
    expect(within(item).getByText('+24').className).toContain('text-success-text')
    expect(within(item).getByText('−6').className).toContain('text-danger-text')
    expect(item.textContent).toContain('+24 −6 · 0.1 s')
  })

  test('content starts folded, with its line breaks kept', () => {
    show({ timeline: withRows({ steps: [step({ status: 'done', content: 'line one\nline two' })] }) })
    const details = entry('Ran sleep 5').querySelector('details')!
    expect(details.open).toBe(false)
    expect(details.querySelector('pre')?.textContent).toBe('line one\nline two')
  })

  test('markup in a summary or content is shown as text', () => {
    show({
      timeline: withRows({
        steps: [step({ summary: 'Running `<script>alert(1)</script>`', status: 'done', content: '<b>bold</b>' })],
      }),
    })
    const item = entry('<script>alert(1)</script>')
    expect(item.querySelector('script')).toBeNull()
    expect(item.querySelector('b')).toBeNull()
  })

  test("a subagent's step is tagged", () => {
    show({ timeline: withRows({ steps: [step({ summary: 'Reading `src/a.ts`', agent_id: 'agent_fake_1' })] }) })
    expect(within(entry('Reading src/a.ts')).getByText('Subagent')).toBeTruthy()
  })

  test("the host's prompt and Claude's reply show who said them; a notice is a plain line", () => {
    show({
      timeline: withRows({
        steps: [
          step({ kind: 'prompt', status: null, summary: 'Add a sign-up page', content: 'Add a sign-up page' }),
          step({ kind: 'notice', status: null, summary: 'A background task finished' }),
          step({ kind: 'reply', status: null, summary: 'Done: the page is added.', content: 'Done: the page is added.\n\nDetails…' }),
        ],
      }),
    })
    expect(within(entry('Add a sign-up page')).getByText('Host')).toBeTruthy()
    expect(within(entry('Done: the page is added.')).getByText('Claude')).toBeTruthy()
    expect(entry('A background task finished')).toBeTruthy()
  })

  test('a decision shows as a decision, then the answer and who made it', () => {
    const { unmount } = show({ timeline: withRows({ decisions: [decision({})] }) })
    let item = entry('One-step or two-step sign-up?')
    // #88: not who it's for: Claude picked the role, and nobody was sent it.
    expect(item.textContent).toContain('Decision')
    expect(item.textContent).not.toContain('designer')
    expect(item.textContent).not.toContain('Maya')
    // Worded like the brief's status line (decisionStatus in brief.ts).
    expect(item.textContent).toContain('Claude is continuing other work.')
    unmount()

    const blocking = show({ timeline: withRows({ decisions: [decision({ blocking: true })] }) })
    expect(entry('One-step or two-step sign-up?').textContent).toContain('Claude is waiting on this.')
    blocking.unmount()

    show({
      timeline: withRows({
        decisions: [decision({ status: 'answered', answer: 'Two-step', answered_by: 'Maya', note: 'Matches the mockups' })],
      }),
    })
    item = entry('One-step or two-step sign-up?')
    expect(item.textContent).toContain('Maya answered: Two-step')
    expect(item.textContent).toContain('Matches the mockups')
  })

  test('a permission prompt (#16) reads "Approval needed" while it waits, and stops counting once its time is up', () => {
    const approval = (patch: Partial<Decision>) =>
      decision({ kind: 'approval', options: [], recommendation: null, blocking: true, question: 'Run `git push origin main`?', ...patch })
    const soon = new Date(Date.now() + 120_000).toISOString()
    const gone = new Date(Date.now() - 1_000).toISOString()
    const { unmount } = show({ timeline: withRows({ decisions: [approval({ deadline: soon })] }) })
    let item = entry('Run git push origin main?')
    expect(item.textContent).toContain('Approval needed')
    expect(item.textContent).toContain('Claude is waiting.')
    expect(item.textContent).toContain('or it stays with the host')
    expect(screen.getByRole('button', { name: 'Decisions, 1 needs you' })).toBeTruthy()
    unmount()

    show({ timeline: withRows({ decisions: [approval({ deadline: gone })] }) })
    // Closed: a quiet row, not a card.
    item = entry('Run git push origin main?')
    expect(item.textContent).not.toContain('Approval needed')
    expect(item.textContent).toContain("Nobody answered here in time. It's with the host.")
    expect(screen.getByRole('button', { name: 'Decisions' })).toBeTruthy()
  })

  test('a closed approval folds out in place, with a button to open it in the panel, which has no choice left', async () => {
    show({
      timeline: withRows({
        decisions: [
          decision({
            kind: 'approval',
            options: [],
            recommendation: null,
            question: 'Run `rm -rf build`?',
            status: 'answered',
            answer: 'reject',
            answered_by: 'Noor',
            note: 'We still need it.',
            brief: { evidence: [{ title: 'Command', body: 'rm -rf build' }] },
          }),
        ],
      }),
    })
    const toggle = screen.getByRole('button', { name: /rm -rf build/, expanded: false })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('We still need it.', { exact: false })).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText("Noor's note")).toBeTruthy()
    expect(screen.getByText('“We still need it.”')).toBeTruthy()
    expect(screen.getAllByText('rm -rf build').length).toBeGreaterThan(0)
    expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Open in panel' }))
    const panel = screen.getByRole('region', { name: 'Decision' })
    expect(within(panel).getByText('Denied by Noor.')).toBeTruthy()
    expect(within(panel).queryByText('Approve or deny')).toBeNull()
  })

  test("a steer shows who sent it, and whether it has reached Claude", () => {
    const { unmount } = show({ timeline: withRows({ steers: [steer({})] }) })
    let item = entry('Use the existing button styles')
    expect(item.textContent).toContain('Priya')
    // #87: just the name above; a waiting note has a clock beside it, read out as waiting.
    expect(item.textContent).not.toContain('note to Claude')
    expect(item.textContent).toContain(', waiting for Claude to read it')
    unmount()

    const second = show({ timeline: withRows({ steers: [steer({ delivered_at: '2026-12-09T10:02:05Z' })] }) })
    item = entry('Use the existing button styles')
    // Read: no clock, and no "Sent to Claude" line (#87).
    expect(item.textContent).not.toContain('Waiting for Claude')
    expect(item.textContent).not.toContain('Sent to Claude')
    second.unmount()

    // #14: once sharing stops, an undelivered note won't reach Claude unless the host shares again.
    show({ status: 'stopped', timeline: withRows({ steers: [steer({})] }) })
    item = entry('Use the existing button styles')
    expect(item.textContent).toContain('Not sent: the host stopped sharing')
  })

  test('the timeline is in time order across steps, decisions and steers', () => {
    show({
      timeline: withRows({
        steps: [step({ summary: 'First step', started_at: '2026-12-09T10:00:00Z' }), step({ summary: 'Last step', started_at: '2026-12-09T10:03:00Z' })],
        decisions: [decision({})],
        steers: [steer({})],
      }),
    })
    const texts = screen.getAllByRole('listitem').map((li) => li.textContent ?? '')
    expect(texts.map((t) => ['First step', 'One-step or two-step', 'Use the existing', 'Last step'].findIndex((s) => t.includes(s)))).toEqual([0, 1, 2, 3])
  })

  test('a step still running when sharing stopped stops spinning and says so', () => {
    // The viewer gets no more updates after a stop, so its spinner would run forever.
    show({ status: 'stopped', timeline: withRows({ steps: [step({})] }) })
    const item = entry('Running sleep 5')
    expect(within(item).queryByLabelText('Running')).toBeNull()
    expect(within(item).getByLabelText('Unknown')).toBeTruthy()
    expect(item.textContent).toContain('Still running when sharing stopped')
  })

  test('an empty live session says what will appear', () => {
    show({})
    expect(screen.getByText(/Claude's actions will appear here/)).toBeTruthy()
  })

  test('the decision panel opens from a card and from the Decisions button, and closes', async () => {
    show({ timeline: withRows({ decisions: [decision({})] }) })
    expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: /One-step or two-step sign-up\?/ }))
    const panel = screen.getByRole('region', { name: 'Decision' })
    expect(within(panel).getByRole('heading', { name: 'One-step or two-step sign-up?' })).toBeTruthy()
    expect(within(panel).getByText('Options')).toBeTruthy()

    fireEvent.click(within(panel).getByRole('button', { name: 'Close decision' }))
    // It slides out first.
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull())

    fireEvent.click(screen.getByRole('button', { name: 'Decisions, 1 needs you' }))
    expect(screen.getByRole('region', { name: 'Decision' })).toBeTruthy()
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull())
  })

  test('opening the panel moves focus to its question, and closing returns it', async () => {
    show({ timeline: withRows({ decisions: [decision({})] }) })
    const button = screen.getByRole('button', { name: 'Decisions, 1 needs you' })
    button.focus()
    fireEvent.click(button)
    const panel = screen.getByRole('region', { name: 'Decision' })
    expect(document.activeElement).toBe(within(panel).getByRole('heading', { level: 2 }))
    // Its sections sit one level under the question.
    expect(within(panel).getByRole('heading', { level: 3, name: /Options/ })).toBeTruthy()
    fireEvent.click(within(panel).getByRole('button', { name: 'Close decision' }))
    expect(document.activeElement).toBe(button)
  })

  test('#87: Decisions clicked again closes the panel', async () => {
    show({ timeline: withRows({ decisions: [decision({})] }) })
    const button = screen.getByRole('button', { name: 'Decisions, 1 needs you' })
    fireEvent.click(button)
    expect(screen.getByRole('region', { name: 'Decision' })).toBeTruthy()
    expect(button.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button)
    // The panel slides out, so it goes a moment later.
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull())
    expect(button.getAttribute('aria-pressed')).toBe('false')
  })

  test('#87: Files clicked again closes the file panel', async () => {
    const timeline = merge(emptyTimeline, 'files', {
      id: 1,
      session_id: SESSION_ID,
      step_id: null,
      decision_id: null,
      path: 'src/fake.ts',
      created: true,
      too_big: false,
      created_at: '2026-12-09T10:01:00.000Z',
    })
    show({ timeline })
    const button = screen.getByRole('button', { name: 'Files, 1 changed' })
    fireEvent.click(button)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(button)
    await waitFor(() => expect(button.getAttribute('aria-pressed')).toBe('false'))
  })

  test('Escape with the viewer menu open closes only the menu', async () => {
    show({ timeline: withRows({ decisions: [decision({})] }) })
    fireEvent.click(screen.getByRole('button', { name: 'Decisions, 1 needs you' }))
    fireEvent.click(screen.getByRole('button', { name: 'You: Maya' }))
    fireEvent.keyDown(window, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByText(/Watching as/)).toBeNull())
    expect(screen.getByRole('region', { name: 'Decision' })).toBeTruthy()
  })

  test('a new decision and an answer are announced, but not the first load', () => {
    const view = show({ timeline: withRows({ steps: [step({ status: 'done' })] }) })
    const live = () => document.querySelector('[aria-live="polite"]')!.textContent
    expect(live()).toBe('')
    const rerender = (state: Partial<LiveState>) => {
      liveState = { ...liveState, ...state }
      view.rerender(
        <MemoryRouter initialEntries={['/s/fake-token']}>
          <Routes>
            <Route path="/s/:token" element={<SessionPage />} />
          </Routes>
        </MemoryRouter>,
      )
    }
    rerender({ timeline: withRows({ decisions: [decision({})] }) })
    // #88: never who it's for; Claude picked the role and nobody was sent it.
    expect(live()).toBe('New decision: One-step or two-step sign-up?')
    rerender({ timeline: withRows({ decisions: [decision({ status: 'answered', answer: 'Two-step', answered_by: 'Maya' })] }) })
    expect(live()).toBe('Maya answered: Two-step')

    // #16: an approval that closes with no viewer's answer is announced too.
    const approval = decision({ id: '00000000-0000-4000-8000-0000000000d2', kind: 'approval', options: [], question: 'Run `npm publish`?' })
    rerender({ timeline: withRows({ decisions: [approval] }) })
    expect(live()).toBe('Approval needed: Run npm publish?')
    rerender({ timeline: withRows({ decisions: [{ ...approval, status: 'cancelled', closed_reason: 'terminal' }] }) })
    expect(live()).toBe('Run npm publish? The host stopped it in their terminal.')
  })

  /** Show the page, and a way to change its live state in place, as Realtime does. */
  function showLive(state: Partial<LiveState>) {
    const view = show(state)
    return (next: Partial<LiveState>) => {
      liveState = { ...liveState, ...next }
      view.rerender(
        <MemoryRouter initialEntries={['/s/fake-token']}>
          <Routes>
            <Route path="/s/:token" element={<SessionPage />} />
          </Routes>
        </MemoryRouter>,
      )
    }
  }
  const second = () => decision({ id: '00000000-0000-4000-8000-0000000000d3', kind: 'approval', options: [], question: 'Run `git push`?' })

  const banner = () => screen.queryByRole('region', { name: 'New ask' })

  test('#80: a new ask shows in a banner, and opens nothing by itself; the first load shows none; answered, it goes', async () => {
    const update = showLive({ timeline: withRows({ decisions: [decision({})] }) })
    expect(banner()).toBeNull()
    const box = screen.getByRole('textbox', { name: /note/i })
    box.focus()
    update({ timeline: withRows({ decisions: [decision({}), second()] }) })
    expect(within(banner()!).getByText('Approval needed')).toBeTruthy()
    expect(banner()!.textContent).toContain('git push')
    // #80 review: how many more wait (the first decision is still open), and the ask's status.
    expect(banner()!.textContent).toContain('1 more waiting')
    // #87: one short line: when to answer by.
    expect(banner()!.textContent).toMatch(/answer by|Claude is waiting/)
    expect(screen.queryByRole('region', { name: 'Decision' })).toBeNull()
    expect(document.activeElement).toBe(box)
    update({ timeline: withRows({ decisions: [decision({}), { ...second(), status: 'answered', answer: 'approve', answered_by: 'Noor' }] }) })
    await waitFor(() => expect(banner()).toBeNull())
  })

  test('#80: Answer opens the panel on the ask; dismissed, the banner stays gone until the next ask', async () => {
    const update = showLive({ timeline: withRows({ decisions: [] }) })
    update({ timeline: withRows({ decisions: [decision({})] }) })
    const dismiss = within(banner()!).getByRole('button', { name: 'Dismiss new ask' })
    dismiss.focus()
    fireEvent.click(dismiss)
    await waitFor(() => expect(banner()).toBeNull())
    // #80 review: focus goes to the note box, not the top of the page.
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: /note/i }))
    update({ timeline: withRows({ decisions: [decision({ note: 'an update to the same ask' })] }) })
    expect(banner()).toBeNull()
    update({ timeline: withRows({ decisions: [decision({}), second()] }) })
    fireEvent.click(within(banner()!).getByRole('button', { name: /^Answer: / }))
    const panel = screen.getByRole('region', { name: 'Decision' })
    expect(within(panel).getByRole('heading', { level: 2 }).textContent).toContain('git push')
  })

  test('#80: with the panel open there is no banner, and the panel stays on what the viewer is reading', () => {
    const update = showLive({ timeline: withRows({ decisions: [decision({})] }) })
    fireEvent.click(screen.getByRole('button', { name: 'Decisions, 1 needs you' }))
    update({ timeline: withRows({ decisions: [decision({}), second()] }) })
    expect(banner()).toBeNull()
    expect(within(screen.getByRole('region', { name: 'Decision' })).getByRole('heading', { level: 2 }).textContent).toContain('One-step')
  })

  test('#80, phones: the same banner; Answer opens the full-screen panel', () => {
    const matchMedia = window.matchMedia
    window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as never
    try {
      const update = showLive({ timeline: withRows({ decisions: [] }) })
      update({ timeline: withRows({ decisions: [second()] }) })
      expect(screen.queryByRole('dialog', { name: 'Decision' })).toBeNull()
      fireEvent.click(within(banner()!).getByRole('button', { name: /^Answer: / }))
      expect(screen.getByRole('dialog', { name: 'Decision' })).toBeTruthy()
    } finally {
      window.matchMedia = matchMedia
    }
  })

  test('answering from the panel sends under the joined name', async () => {
    sent.length = 0
    show({ timeline: withRows({ decisions: [decision({})] }) })
    fireEvent.click(screen.getByRole('button', { name: 'Decisions, 1 needs you' }))
    const panel = screen.getByRole('region', { name: 'Decision' })
    fireEvent.click(within(panel).getByRole('button', { name: /^Two-step/ }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Send: Two-step' }))
    expect(await within(panel).findByText('Answer sent.')).toBeTruthy()
    expect(sent).toEqual([{ token: 'fake-token', decisionId: decision({}).id, name: null, answer: 'Two-step', note: '' }])
  })

  test('after an answer, the panel moves on to the next ask that needs one; the answered one stays in the flip (Ali, Dec 12)', async () => {
    sent.length = 0
    const second = decision({ id: '00000000-0000-4000-8000-0000000000d2', question: 'Which table for profiles?', created_at: '2026-12-09T10:05:00.000Z' })
    show({ timeline: withRows({ decisions: [decision({}), second] }) })
    fireEvent.click(screen.getByRole('button', { name: 'Decisions, 2 need you' }))
    const panel = screen.getByRole('region', { name: 'Decision' })
    expect(within(panel).getByText(/1 of 2/)).toBeTruthy()
    fireEvent.click(within(panel).getByRole('button', { name: /^Two-step/ }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Send: Two-step' }))
    expect(await within(panel).findByText('Answer sent.')).toBeTruthy()
    expect(await within(panel).findByText(/2 of 2/, undefined, { timeout: 3000 })).toBeTruthy()
    expect(within(panel).getByRole('heading', { name: /Which table for profiles\?/ })).toBeTruthy()
  })

  test("#17: Claude's question reads as such, with its header, and counts while it waits", () => {
    const soon = new Date(Date.now() + 240_000).toISOString()
    show({
      timeline: withRows({
        decisions: [
          decision({
            kind: 'question',
            call_id: 'toolu_fake_q',
            part: 0,
            recommendation: null,
            blocking: true,
            deadline: soon,
            brief: { header: 'Sign-up' },
          }),
        ],
      }),
    })
    const item = entry('One-step or two-step sign-up?')
    expect(item.textContent).toContain("Claude's question · Sign-up")
    expect(item.textContent).toContain('or it stays with the host')
    expect(screen.getByRole('button', { name: 'Decisions, 1 needs you' })).toBeTruthy()
  })

  test("#17: a multi-select question is answered by ticking options, sent in Claude's order", async () => {
    sent.length = 0
    const question = decision({
      kind: 'question',
      call_id: 'toolu_fake_q',
      part: 1,
      question: 'Which fields do we ask for?',
      options: [{ label: 'Name' }, { label: 'Phone' }, { label: 'Company' }],
      multi_select: true,
      recommendation: null,
      blocking: true,
      deadline: new Date(Date.now() + 240_000).toISOString(),
    })
    show({ timeline: withRows({ decisions: [question] }) })
    fireEvent.click(screen.getByRole('button', { name: 'Decisions, 1 needs you' }))
    const panel = screen.getByRole('region', { name: 'Decision' })
    expect(within(panel).getByText('Pick one or more')).toBeTruthy()
    expect(within(panel).queryByRole('button', { name: 'None of these' })).toBeNull()
    fireEvent.click(within(panel).getByRole('button', { name: /^Company/ }))
    fireEvent.click(within(panel).getByRole('button', { name: /^Name/ }))
    fireEvent.click(within(panel).getByRole('button', { name: /^Phone/ }))
    fireEvent.click(within(panel).getByRole('button', { name: /^Phone/ }))
    fireEvent.click(within(panel).getByRole('button', { name: 'Send: Name, Company' }))
    expect(await within(panel).findByText('Answer sent.')).toBeTruthy()
    expect(sent).toEqual([{ token: 'fake-token', decisionId: question.id, name: null, answer: ['Name', 'Company'], note: '' }])
  })

  test('the Decisions button drops its count once nothing is open', () => {
    show({ timeline: withRows({ decisions: [decision({ status: 'answered', answer: 'Two-step', answered_by: 'Maya' })] }) })
    expect(screen.queryByRole('button', { name: /needs? you/ })).toBeNull()
    expect(screen.getByRole('button', { name: 'Decisions' })).toBeTruthy()
  })

  test("shows this viewer to the others while live, under the joined name, and leaves when sharing stops", () => {
    const { unmount } = show({})
    expect(presenceCalls.at(-1)).toEqual([SESSION_ID, 'Maya'])
    unmount()

    show({ status: 'stopped' })
    expect(presenceCalls.at(-1)).toEqual([null, 'Maya'])
  })

  test('the other viewers show beside your avatar, three at most, then +N', () => {
    watching = ['Ana', 'Ben Cole', 'Chloé', 'Dev', 'Eli'].map((name, i) => ({ userId: `fake-user-${i}`, name }))
    show({})
    const bar = screen.getByRole('button', { name: 'Also watching: Ana, Ben Cole, Chloé, Dev, Eli' })
    expect(bar.textContent).toBe('ABCC+2')
    expect([...bar.querySelectorAll('[title]')].map((el) => el.getAttribute('title'))).toEqual([
      'Ana',
      'Ben Cole',
      'Chloé',
      'Dev, Eli',
    ])
  })

  test('the avatars open your menu, which lists everyone else watching', () => {
    watching = ['Ana', 'Ben Cole', 'Chloé', 'Dev', 'Eli'].map((name, i) => ({ userId: `fake-user-${i}`, name }))
    show({})
    fireEvent.click(screen.getByRole('button', { name: /^Also watching/ }))
    expect(screen.getByText(/Watching as/).textContent).toBe('Watching as Maya')
    const list = screen.getByRole('list', { name: 'Also watching' })
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'AAna',
      'BCBen Cole',
      'CChloé',
      'DDev',
      'EEli',
    ])
  })

  test('nobody else watching: no avatars or list, just your own', () => {
    show({})
    expect(screen.queryByRole('button', { name: /^Also watching/ })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'You: Maya' }))
    expect(screen.queryByText('Also watching')).toBeNull()
  })

  test('stopped sharing, an invalid link and an error each say so', () => {
    const { unmount } = show({ status: 'stopped', stoppedAt: Date.parse('2026-12-09T10:30:00Z') })
    // #79: in the timeline, not above it; the badge stays.
    expect(entry('The host stopped sharing')).toBeTruthy()
    expect(screen.queryByText('The host stopped sharing.')).toBeNull()
    expect(screen.getByText('Sharing stopped')).toBeTruthy()
    unmount()

    const second = show({ status: 'invalid-link', session: null })
    expect(screen.getByText("This link doesn't work. It may have been turned off.")).toBeTruthy()
    // Just the message: no empty chat or note bar under it.
    expect(screen.queryByLabelText('Note to Claude')).toBeNull()
    second.unmount()

    show({ status: 'error', session: null, error: 'connection failure' })
    expect(screen.getByText(/Something went wrong: connection failure/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })
})

describe('starting and stopping sharing in the timeline (#79)', () => {
  const started = (at = '2026-12-09T10:00:00Z') =>
    step({ kind: 'sharing', summary: 'The host started sharing', tool_use_id: null, tool_name: null, status: null, started_at: at })
  const lines = () => screen.getAllByRole('listitem').map((li) => li.textContent ?? '')

  test('a start step is a line with its time, first in the timeline', () => {
    const start = started()
    show({ timeline: withRows({ steps: [start, step({ status: 'done', summary: 'Reading `src/fake.ts`', tool_name: 'Read' })] }) })
    const line = entry('The host started sharing')
    expect(lines()[0]).toBe(line.textContent)
    const time = line.querySelector('time')
    expect(time?.getAttribute('dateTime')).toBe(start.started_at)
    expect(time?.textContent).toBeTruthy()
  })

  test('with only the start step, the empty hint shows under it', () => {
    show({ timeline: withRows({ steps: [started()] }) })
    expect(entry('The host started sharing')).toBeTruthy()
    expect(screen.getByText("Claude's actions will appear here as they happen.")).toBeTruthy()
  })

  test('a stop and a start again show where they happened', () => {
    show({
      timeline: withRows({
        steps: [
          started('2026-12-09T10:00:00Z'),
          step({ kind: 'sharing', summary: 'The host stopped sharing', tool_use_id: null, tool_name: null, status: null, started_at: '2026-12-09T10:10:00Z' }),
          started('2026-12-09T10:20:00Z'),
        ],
      }),
    })
    expect(lines()).toEqual([
      expect.stringContaining('The host started sharing'),
      expect.stringContaining('The host stopped sharing'),
      expect.stringContaining('The host started sharing'),
    ])
  })

  test('once sharing stops, the open page ends with its own stop line, timed when it heard', () => {
    const heard = Date.parse('2026-12-09T10:30:00Z')
    show({ status: 'stopped', stoppedAt: heard, timeline: withRows({ steps: [started(), step({ status: 'done' })] }) })
    const last = screen.getAllByRole('listitem').at(-1)!
    expect(last.textContent).toContain('The host stopped sharing')
    expect(last.querySelector('time')?.getAttribute('dateTime')).toBe(new Date(heard).toISOString())
    // Nothing more is coming, so no empty hint.
    expect(screen.queryByText("Claude's actions will appear here as they happen.")).toBeNull()
  })
})

describe('the note bar (#14)', () => {
  const box = () => screen.getByLabelText('Note to Claude') as HTMLTextAreaElement
  const sendButton = () => screen.getByRole('button', { name: 'Send note' }) as HTMLButtonElement

  test('sends a note under the joined name, then clears the box', async () => {
    show({})
    expect(sendButton().disabled).toBe(true)
    fireEvent.change(box(), { target: { value: '  Use the existing button styles ' } })
    fireEvent.click(sendButton())
    await waitFor(() => expect(box().value).toBe(''))
    expect(steered).toEqual([{ token: 'fake-token', sessionId: SESSION_ID, name: null, body: '  Use the existing button styles ', skill: null }])
  })

  test('Enter sends; Shift+Enter starts a new line', async () => {
    show({})
    fireEvent.change(box(), { target: { value: 'Fake note' } })
    fireEvent.keyDown(box(), { key: 'Enter', shiftKey: true })
    expect(steered).toEqual([])
    fireEvent.keyDown(box(), { key: 'Enter' })
    await waitFor(() => expect(steered).toHaveLength(1))
  })

  test('a blank note can\'t be sent', () => {
    show({})
    fireEvent.change(box(), { target: { value: '   ' } })
    expect(sendButton().disabled).toBe(true)
    fireEvent.keyDown(box(), { key: 'Enter' })
    expect(steered).toEqual([])
  })

  test('from a /d/ link with no name: asks for one in the bar, and sends with it', async () => {
    localStorage.clear()
    show({ decisionId: decision({}).id, timeline: withRows({ decisions: [decision({})] }) }, '/d/fake-token')
    const bar = screen.getByRole('form', { name: 'Send Claude a note' })
    fireEvent.change(box(), { target: { value: 'Fake note' } })
    expect(sendButton().disabled).toBe(true)
    // #87: it says why, where the hint was.
    expect(within(bar).getByText('Add your name above to send it.')).toBeTruthy()
    fireEvent.change(within(bar).getByLabelText('Your name'), { target: { value: ' Noor ' } })
    fireEvent.click(sendButton())
    await waitFor(() => expect(steered).toHaveLength(1))
    expect(steered[0]).toMatchObject({ name: ' Noor ', body: 'Fake note' })
    expect(localStorage.getItem('tap-in:viewer-name')).toBe('Noor')
    // Remembered: the next note needs no name.
    await waitFor(() => expect(within(bar).queryByLabelText('Your name')).toBeNull())
  })

  test('a failed send keeps the note and says why', async () => {
    steerResult = { ok: false, reason: 'failed' }
    show({})
    fireEvent.change(box(), { target: { value: 'Fake note' } })
    fireEvent.click(sendButton())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/couldn't send/i)
    expect(box().value).toBe('Fake note')
    // The box is described by whatever shows under it: the error, while there is one.
    expect(document.getElementById(box().getAttribute('aria-describedby') ?? '')).toBe(alert)
  })

  test('a note over the limit shows the count and can\'t be sent', () => {
    show({})
    fireEvent.change(box(), { target: { value: 'x'.repeat(2001) } })
    expect(screen.getByText('2,001 / 2,000')).toBeTruthy()
    expect(sendButton().disabled).toBe(true)
    expect(screen.getByText('Shorten it to 2,000 characters to send it.')).toBeTruthy()
  })

  test('once the host stops sharing, the box is off and says why', () => {
    show({ status: 'stopped' })
    expect(box().disabled).toBe(true)
    expect(screen.getByText(/can't send notes once the host stops sharing/i)).toBeTruthy()
  })
})

describe('project skills in the note bar (#78)', () => {
  const withSkills = {
    ...session,
    skills: [
      { name: 'pre-pr-audit', description: 'Fake: run the audit before a PR' },
      { name: 'clean-ui', description: null },
    ],
  }
  const box = () => screen.getByRole('textbox', { name: /note/i }) as HTMLTextAreaElement
  const skillButton = () => screen.queryByRole('button', { name: 'Ask Claude to run a project skill' })

  test('no skills: no skill button', () => {
    show({})
    expect(skillButton()).toBeNull()
  })

  test('the / button lists them; a pick needs no note, and sends as a skill request', async () => {
    show({ session: withSkills })
    fireEvent.click(skillButton()!)
    expect(screen.getByText('Fake: run the audit before a PR')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /pre-pr-audit/ }))
    const send = screen.getByRole('button', { name: 'Ask Claude to run pre-pr-audit' }) as HTMLButtonElement
    expect(send.disabled).toBe(false)
    expect(box().getAttribute('aria-label')).toBe('Note with pre-pr-audit (optional)')
    fireEvent.click(send)
    await waitFor(() => expect(steered).toHaveLength(1))
    expect(steered[0]).toMatchObject({ body: '', skill: 'pre-pr-audit' })
    // Cleared after the send.
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send note' })).toBeTruthy())
  })

  test('a lone "/" in an empty box opens the list; picking takes the "/" away', async () => {
    show({ session: withSkills })
    fireEvent.change(box(), { target: { value: '/' } })
    expect(skillButton()!.getAttribute('aria-expanded')).toBe('true')
    expect((screen.getByRole('button', { name: 'Send note' }) as HTMLButtonElement).disabled).toBe(true)
    expect(skillButton()!.hasAttribute('aria-haspopup')).toBe(false)
    fireEvent.click(screen.getByRole('button', { name: /pre-pr-audit/ }))
    expect(box().value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'Ask Claude to run pre-pr-audit' }))
    await waitFor(() => expect(steered).toHaveLength(1))
    expect(steered[0]).toMatchObject({ body: '', skill: 'pre-pr-audit' })
  })

  test('typing on past the "/" closes the list', () => {
    show({ session: withSkills })
    fireEvent.change(box(), { target: { value: '/' } })
    fireEvent.change(box(), { target: { value: '/cl' } })
    expect(skillButton()!.getAttribute('aria-expanded')).toBe('false')
  })

  test('the picked skill comes off with its button', () => {
    show({ session: withSkills })
    fireEvent.click(skillButton()!)
    fireEvent.click(screen.getByRole('button', { name: /clean-ui/ }))
    fireEvent.click(screen.getByRole('button', { name: "Don't run clean-ui" }))
    expect(screen.getByRole('button', { name: 'Send note' })).toBeTruthy()
  })

  test('typing /name of a project skill sends it, with the rest as its note', async () => {
    show({ session: withSkills })
    fireEvent.change(box(), { target: { value: '/clean-ui check the form too' } })
    fireEvent.click(screen.getByRole('button', { name: 'Ask Claude to run clean-ui' }))
    await waitFor(() => expect(steered).toHaveLength(1))
    expect(steered[0]).toMatchObject({ body: 'check the form too', skill: 'clean-ui' })
  })

  test("Claude Code's commands and Tap In's can't be sent, and the page says only the host runs them", () => {
    show({ session: withSkills })
    for (const command of ['/clear', '/tap-in:stop-sharing now', '/pr-architecture-review']) {
      fireEvent.change(box(), { target: { value: command } })
      expect((screen.getByRole('button', { name: 'Send note' }) as HTMLButtonElement).disabled).toBe(true)
      expect(screen.getByText(/Only the host can run/).textContent).toContain(command.split(' ')[0])
      fireEvent.keyDown(box(), { key: 'Enter' })
    }
    expect(steered).toEqual([])
    // A path isn't a command, and nor is a note that only starts with a slash word.
    for (const note of ['/api/users is slow', '/tmp is full again']) {
      fireEvent.change(box(), { target: { value: note } })
      expect((screen.getByRole('button', { name: 'Send note' }) as HTMLButtonElement).disabled).toBe(false)
    }
    // A built-in with words after it is still the host's.
    fireEvent.change(box(), { target: { value: '/clear the context please' } })
    expect((screen.getByRole('button', { name: 'Send note' }) as HTMLButtonElement).disabled).toBe(true)
  })

  test('a skill request shows in the timeline with its skill and note', () => {
    show({ timeline: withRows({ steers: [steer({ skill: 'pre-pr-audit', body: 'Fake: before the PR' })] }) })
    expect(screen.getByText('pre-pr-audit')).toBeTruthy()
    expect(screen.getByText('Fake: before the PR')).toBeTruthy()
  })
})

describe('what the host lets viewers do (#71)', () => {
  const soon = () => new Date(Date.now() + 120_000).toISOString()
  const approval = () =>
    decision({
      id: '00000000-0000-4000-8000-0000000000e1',
      kind: 'approval',
      options: [],
      recommendation: null,
      blocking: true,
      question: 'Run `git push origin main`?',
      deadline: soon(),
    })
  const promptsOff = { ...session, viewers_answer_prompts: false }

  test('notes off: the note bar says so, with no box to type in', () => {
    show({ session: { ...session, viewers_send_notes: false } })
    expect(screen.getByText('The host turned off notes to Claude from this page.')).toBeTruthy()
    expect(screen.queryByRole('textbox', { name: /note/i })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Send note' })).toBeNull()
  })

  test('notes turned off while a viewer writes: said out loud, and the unsent note stays to copy', () => {
    const view = show({})
    fireEvent.change(screen.getByRole('textbox', { name: /note/i }), { target: { value: 'Fake unsent note' } })
    liveState = { ...liveState, session: { ...session, viewers_send_notes: false } }
    view.rerender(
      <MemoryRouter initialEntries={['/s/fake-token']}>
        <Routes>
          <Route path="/s/:token" element={<SessionPage />} />
        </Routes>
      </MemoryRouter>,
    )
    expect(screen.getAllByRole('status').some((s) => s.textContent?.includes('turned off notes'))).toBe(true)
    expect(screen.getByText('Fake unsent note')).toBeTruthy()
  })

  test('prompts off: the approval says the host answers it, with no Approve or Deny, and nothing counts as needing you', () => {
    show({ session: promptsOff, decisionId: approval().id, timeline: withRows({ decisions: [approval()] }) }, '/d/fake-token')
    const panel = screen.getByRole('region', { name: 'Decision' })
    expect(within(panel).getByText(/The host turned off answering permission prompts from this page/)).toBeTruthy()
    // Its waiting line names the host, not a deadline for the viewer; the card in the timeline too.
    expect(within(panel).getByText('Claude is waiting for the host to answer it in their terminal.')).toBeTruthy()
    expect(within(panel).queryByText(/Answer by/)).toBeNull()
    expect(entry('Run git push origin main?').textContent).toContain('View ›')
    expect(within(panel).queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(within(panel).queryByRole('button', { name: 'Deny' })).toBeNull()
    expect(screen.queryByRole('button', { name: /needs you/ })).toBeNull()
  })

  test('a session sent to a team: signed out, it says so and offers sign-in, back to this link', () => {
    show({ status: 'team-only' })
    expect(screen.getByRole('heading', { name: 'Only the people the host sent this to can watch it' })).toBeTruthy()
    const signIn = screen.getByRole('link', { name: 'Sign in to watch' })
    expect(signIn.getAttribute('href')).toBe(`/sign-in?next=${encodeURIComponent('/s/fake-token')}`)
    expect(screen.queryByRole('textbox', { name: /note/i })).toBeNull()
  })

  test('a visitor with no name the host did not send it to is refused before the name form', async () => {
    localStorage.clear()
    peekResult = 'team-only'
    show({ status: 'connecting', session: null })
    expect(await screen.findByRole('heading', { name: 'Only the people the host sent this to can watch it' })).toBeTruthy()
    expect(screen.queryByLabelText('Your name')).toBeNull()
  })

  test('a watching page that gets cut off moves focus to the heading, so it is read out', () => {
    show({ status: 'team-only' })
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Only the people the host sent this to can watch it' }))
  })

  test("a session sent to a team: signed in as someone else, it names the account, says to ask the host, and offers another account", () => {
    accountState = { status: 'signed-in', account: { userId: 'u1', email: 'kai@example.com', name: 'Kai' } }
    show({ status: 'team-only' })
    expect(screen.getByText(/kai@example.com/)).toBeTruthy()
    expect(screen.getByText(/Ask them to send it to you/)).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Sign in to watch' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Sign in with another account' })).toBeTruthy()
  })

  test("prompts off doesn't touch a decision brief: its options still answer", () => {
    show({ session: promptsOff, decisionId: decision({}).id, timeline: withRows({ decisions: [decision({})] }) }, '/d/fake-token')
    const panel = screen.getByRole('region', { name: 'Decision' })
    expect(within(panel).queryByText(/turned off/)).toBeNull()
    expect(within(panel).getByRole('button', { name: /Two-step/ })).toBeTruthy()
  })

  test("the host's own account keeps every control", () => {
    show(
      { session: { ...promptsOff, viewers_send_notes: false }, isHost: true, decisionId: approval().id, timeline: withRows({ decisions: [approval()] }) },
      '/d/fake-token',
    )
    const panel = screen.getByRole('region', { name: 'Decision' })
    expect(within(panel).getByRole('button', { name: 'Approve' })).toBeTruthy()
    expect(screen.getByRole('textbox', { name: /note/i })).toBeTruthy()
  })

  test('prompts off: a new approval brings up no banner, but a new brief still does', () => {
    const view = show({ session: promptsOff, timeline: withRows({ decisions: [] }) })
    const arrive = (decisions: Decision[]) => {
      liveState = { ...liveState, timeline: withRows({ decisions }) }
      view.rerender(
        <MemoryRouter initialEntries={['/s/fake-token']}>
          <Routes>
            <Route path="/s/:token" element={<SessionPage />} />
          </Routes>
        </MemoryRouter>,
      )
    }
    arrive([approval()])
    expect(screen.queryByRole('region', { name: 'New ask' })).toBeNull()
    arrive([approval(), decision({})])
    expect(screen.getByRole('region', { name: 'New ask' })).toBeTruthy()
  })
})
