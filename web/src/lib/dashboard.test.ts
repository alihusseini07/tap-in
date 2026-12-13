import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
  connectDashboard,
  needsFrom,
  PRESENCE_MAX,
  RELOAD_DELAY_MS,
  sessionsFrom,
  STOP_TOPICS_MAX,
  type DashboardState,
} from './dashboard.ts'
import type { Database } from './database.types.ts'

// All data is fake.
const ME = '00000000-0000-4000-8000-0000000000e2'
const S1 = '00000000-0000-4000-8000-000000000001'
const S2 = '00000000-0000-4000-8000-000000000002'
const D1 = '00000000-0000-4000-8000-0000000000d1'
const TOKEN_A = 'fakeTokenAAAAAAAAAAAAA'
const TOKEN_B = 'fakeTokenBBBBBBBBBBBBB'

const sessionRow = (over: Record<string, unknown> = {}) => ({
  session_id: S1,
  project: 'app-a',
  host_name: 'Ali (fake)',
  is_host: false,
  joined: true,
  token: TOKEN_A,
  link_kind: 'session',
  sender_name: null,
  team_name: null,
  started_at: '2026-12-12T10:00:00Z',
  last_active_at: '2026-12-12T10:05:00Z',
  ...over,
})
const needRow = (over: Record<string, unknown> = {}) => ({
  decision_id: D1,
  session_id: S1,
  question: 'Fake: one page or a wizard?',
  project: 'app-a',
  host_name: 'Ali (fake)',
  token: TOKEN_A,
  link_kind: 'session',
  own_link: false,
  sender_name: null,
  team_name: null,
  asked_at: '2026-12-12T10:01:00Z',
  ...over,
})

describe('sessionsFrom', () => {
  test('reads a row', () => {
    expect(sessionsFrom([sessionRow({ sender_name: 'Ali (fake)', team_name: 'Design (fake)', joined: false })])).toEqual([
      {
        id: S1,
        project: 'app-a',
        hostName: 'Ali (fake)',
        isHost: false,
        joined: false,
        path: `/s/${TOKEN_A}`,
        senderName: 'Ali (fake)',
        teamName: 'Design (fake)',
        startedAt: '2026-12-12T10:00:00Z',
        lastActiveAt: '2026-12-12T10:05:00Z',
        lastStep: null,
      },
    ])
  })

  test('reads what Claude is doing now, and drops a malformed step', () => {
    const [s] = sessionsFrom([
      sessionRow({ last_step_id: 7, last_step_tool: 'Bash', last_step_summary: 'Running `npm test`', last_step_detail: null, last_step_status: 'running' }),
    ])
    expect(s.lastStep).toEqual({ id: 7, tool: 'Bash', summary: 'Running `npm test`', detail: null, status: 'running' })
    expect(sessionsFrom([sessionRow({ last_step_id: '7', last_step_summary: 'x' })])[0].lastStep).toBeNull()
    expect(sessionsFrom([sessionRow({ last_step_id: 7, last_step_summary: '  ' })])[0].lastStep).toBeNull()
  })

  test('a /d/ link, and last active falling back to the start', () => {
    const [s] = sessionsFrom([sessionRow({ link_kind: 'decision', last_active_at: null })])
    expect(s.path).toBe(`/d/${TOKEN_A}`)
    expect(s.lastActiveAt).toBe('2026-12-12T10:00:00Z')
  })

  test('drops rows with a bad id, link or time', () => {
    expect(
      sessionsFrom([
        sessionRow({ session_id: 'nope' }),
        sessionRow({ token: '../../evil' }),
        sessionRow({ link_kind: 'other' }),
        sessionRow({ started_at: 'yesterday' }),
        null,
        'junk',
      ]),
    ).toEqual([])
    expect(sessionsFrom(null)).toEqual([])
  })
})

describe('needsFrom', () => {
  test('a brief in a joined session opens its session link on the decision', () => {
    expect(needsFrom([needRow()])[0].path).toBe(`/s/${TOKEN_A}?decision=${D1}`)
  })

  test('a brief sent by its /d/ link opens it as is', () => {
    const [n] = needsFrom([needRow({ token: TOKEN_B, link_kind: 'decision', own_link: true, sender_name: 'Ali (fake)' })])
    expect(n).toMatchObject({ path: `/d/${TOKEN_B}`, senderName: 'Ali (fake)', decisionId: D1 })
  })

  test('another decision\'s /d/ link still adds ?decision=', () => {
    expect(needsFrom([needRow({ token: TOKEN_B, link_kind: 'decision', own_link: false })])[0].path).toBe(
      `/d/${TOKEN_B}?decision=${D1}`,
    )
  })

  test('drops rows with a bad id, link, question or time', () => {
    expect(
      needsFrom([
        needRow({ decision_id: 'x' }),
        needRow({ session_id: null }),
        needRow({ token: 'short' }),
        needRow({ question: '  ' }),
        needRow({ asked_at: 5 }),
      ]),
    ).toEqual([])
  })
})

// A fake client: just the calls connectDashboard makes.
type Handler = { type: string; filter: Record<string, string>; callback: (payload: unknown) => void }

class FakeChannel {
  handlers: Handler[] = []
  status?: (status: string) => void
  removed = false
  tracked = 0
  state: Record<string, unknown[]> = {}
  readonly name: string
  readonly opts?: { config?: { private?: boolean; presence?: { key?: string } } }
  constructor(name: string, opts?: FakeChannel['opts']) {
    this.name = name
    this.opts = opts
  }
  on(type: string, filter: Record<string, string>, callback: (payload: unknown) => void) {
    this.handlers.push({ type, filter, callback })
    return this
  }
  subscribe(callback?: (status: string) => void) {
    this.status = callback
    return this
  }
  track() {
    this.tracked++
  }
  presenceState() {
    return this.state
  }
  change(table: string, eventType: string, row: unknown, old: unknown = {}) {
    for (const h of this.handlers) {
      if (h.type !== 'postgres_changes' || h.filter.table !== table) continue
      if (h.filter.event !== '*' && h.filter.event !== eventType) continue
      h.callback({ eventType, new: row, old })
    }
  }
  broadcast(event: string) {
    for (const h of this.handlers) if (h.type === 'broadcast' && h.filter.event === event) h.callback({ event })
  }
  sync() {
    for (const h of this.handlers) if (h.type === 'presence') h.callback({})
  }
}

function fakeClient(opts: { signedIn?: boolean } = {}) {
  const data: { sessions: unknown[]; needs: unknown[]; error: { code: string; message: string } | null } = {
    sessions: [sessionRow()],
    needs: [needRow()],
    error: null,
  }
  const calls = { loads: 0 }
  const channels: FakeChannel[] = []
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: opts.signedIn === false ? null : { access_token: 'fake', user: { id: ME } } },
        error: null,
      }),
    },
    realtime: { setAuth: async () => {} },
    rpc: async (fn: string) => {
      if (fn === 'my_sessions') calls.loads++
      if (data.error) return { data: null, error: data.error }
      return { data: fn === 'my_sessions' ? [...data.sessions] : [...data.needs], error: null }
    },
    channel: (name: string, o?: FakeChannel['opts']) => {
      const channel = new FakeChannel(name, o)
      channels.push(channel)
      return channel
    },
    removeChannel: async (channel: FakeChannel) => {
      channel.removed = true
    },
  }
  const open = (name: string) => channels.filter((c) => c.name === name && !c.removed)
  const one = (name: string) => {
    const found = open(name)
    if (found.length !== 1) throw new Error(`${found.length} open channels named ${name}`)
    return found[0]
  }
  return { client: client as unknown as SupabaseClient<Database>, data, calls, channels, open, one }
}

async function connect(fake: ReturnType<typeof fakeClient>) {
  let state: DashboardState | undefined
  const dashboard = connectDashboard(fake.client, (s) => (state = s))
  await vi.advanceTimersByTimeAsync(0)
  return { dashboard, get: () => state as DashboardState }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('connectDashboard', () => {
  test('loads both lists at once, and subscribes to the tables and the private inbox', async () => {
    const fake = fakeClient()
    const { get } = await connect(fake)
    expect(get().status).toBe('ready')
    expect(get().sessions.map((s) => s.id)).toEqual([S1])
    expect(get().needs.map((n) => n.decisionId)).toEqual([D1])
    const live = fake.one(`dashboard:${ME}`)
    expect(live.handlers.map((h) => h.filter.table)).toEqual(['sessions', 'decisions', 'steps'])
    expect(live.handlers.every((h) => !('filter' in h.filter))).toBe(true)
    expect(fake.one(`inbox:${ME}`).opts?.config?.private).toBe(true)
  })

  test('loads again on every SUBSCRIBED (a reconnect)', async () => {
    const fake = fakeClient()
    await connect(fake)
    const before = fake.calls.loads
    fake.one(`dashboard:${ME}`).status?.('SUBSCRIBED')
    await vi.advanceTimersByTimeAsync(0)
    fake.one(`dashboard:${ME}`).status?.('SUBSCRIBED')
    await vi.advanceTimersByTimeAsync(0)
    expect(fake.calls.loads).toBe(before + 2)
  })

  test('signed out: says so, and connects nothing', async () => {
    const fake = fakeClient({ signedIn: false })
    const { get } = await connect(fake)
    expect(get().status).toBe('signed-out')
    expect(fake.channels).toEqual([])
  })

  test('an anonymous browser (28000) is signed out; another error fails the first load', async () => {
    const anonymous = fakeClient()
    anonymous.data.error = { code: '28000', message: 'sign in' }
    expect((await connect(anonymous)).get().status).toBe('signed-out')

    const broken = fakeClient()
    broken.data.error = { code: 'XX000', message: 'boom' }
    expect((await connect(broken)).get().status).toBe('failed')
  })

  test('a failed reload keeps what it showed', async () => {
    const fake = fakeClient()
    const { dashboard, get } = await connect(fake)
    fake.data.error = { code: 'XX000', message: 'boom' }
    dashboard.reload()
    await vi.advanceTimersByTimeAsync(0)
    expect(get().status).toBe('ready')
    expect(get().sessions).toHaveLength(1)
  })

  test('an inbox hint reloads once, after a short delay, however many arrive', async () => {
    const fake = fakeClient()
    const { get } = await connect(fake)
    const before = fake.calls.loads
    fake.data.sessions = [sessionRow(), sessionRow({ session_id: S2, joined: false, token: TOKEN_B, sender_name: 'Ali (fake)' })]
    const inbox = fake.one(`inbox:${ME}`)
    inbox.broadcast('sent')
    inbox.broadcast('sent')
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS - 1)
    expect(fake.calls.loads).toBe(before)
    await vi.advanceTimersByTimeAsync(1)
    expect(fake.calls.loads).toBe(before + 1)
    expect(get().sessions.map((s) => s.id)).toEqual([S1, S2])
  })

  test('a change to a session or a decision reloads', async () => {
    const fake = fakeClient()
    await connect(fake)
    const live = fake.one(`dashboard:${ME}`)
    const before = fake.calls.loads
    live.change('decisions', 'UPDATE', { id: D1, status: 'answered' })
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS)
    live.change('sessions', 'INSERT', { id: S2 })
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS)
    expect(fake.calls.loads).toBe(before + 2)
  })

  test('a delete reloads only for an id the page holds', async () => {
    const fake = fakeClient()
    await connect(fake)
    const live = fake.one(`dashboard:${ME}`)
    const before = fake.calls.loads
    live.change('decisions', 'DELETE', null, { id: '00000000-0000-4000-8000-0000000000ff' })
    live.change('sessions', 'DELETE', null, { id: S2 })
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS)
    expect(fake.calls.loads).toBe(before)
    live.change('decisions', 'DELETE', null, { id: D1 })
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS)
    expect(fake.calls.loads).toBe(before + 1)
  })

  test('a new step moves its session\'s last active without a reload', async () => {
    const fake = fakeClient()
    const { get } = await connect(fake)
    const live = fake.one(`dashboard:${ME}`)
    const before = fake.calls.loads
    live.change('steps', 'INSERT', { id: 9, session_id: S1, started_at: '2026-12-12T10:09:00Z' })
    expect(get().sessions[0].lastActiveAt).toBe('2026-12-12T10:09:00Z')
    live.change('steps', 'INSERT', { id: 8, session_id: S1, started_at: '2026-12-12T10:02:00Z' })
    expect(get().sessions[0].lastActiveAt).toBe('2026-12-12T10:09:00Z')
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS)
    expect(fake.calls.loads).toBe(before)

    // A reload with an older server time keeps the step's.
    fake.data.sessions = [sessionRow()]
    live.change('decisions', 'UPDATE', { id: D1 })
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS)
    expect(get().sessions[0].lastActiveAt).toBe('2026-12-12T10:09:00Z')
  })

  test('Claude\'s own tool steps say what it\'s doing now, and finishing updates it', async () => {
    const fake = fakeClient()
    const { get } = await connect(fake)
    const live = fake.one(`dashboard:${ME}`)
    const running = { id: 20, session_id: S1, kind: 'tool', agent_id: null, tool_name: 'Bash', summary: 'Running `npm test`', detail: null, status: 'running', started_at: '2026-12-12T10:10:00Z', finished_at: null }
    live.change('steps', 'INSERT', running)
    expect(get().sessions[0].lastStep).toMatchObject({ id: 20, summary: 'Running `npm test`', status: 'running' })
    live.change('steps', 'UPDATE', { ...running, status: 'done', detail: '12 passed', finished_at: '2026-12-12T10:10:30Z' })
    expect(get().sessions[0].lastStep).toMatchObject({ id: 20, status: 'done', detail: '12 passed' })
    expect(get().sessions[0].lastActiveAt).toBe('2026-12-12T10:10:30Z')

    // A subagent's step, a reply, or an older step don't replace it.
    live.change('steps', 'INSERT', { ...running, id: 21, agent_id: 'agent_fake', summary: 'Reading `x.ts`' })
    live.change('steps', 'INSERT', { id: 22, session_id: S1, kind: 'reply', summary: 'Done', started_at: '2026-12-12T10:11:00Z' })
    live.change('steps', 'UPDATE', { ...running, id: 19, summary: 'Reading `old.ts`', status: 'done' })
    expect(get().sessions[0].lastStep).toMatchObject({ id: 20 })
  })

  test('a step in a session not listed yet reloads', async () => {
    const fake = fakeClient()
    await connect(fake)
    const before = fake.calls.loads
    fake.one(`dashboard:${ME}`).change('steps', 'INSERT', { id: 1, session_id: S2, started_at: '2026-12-12T10:09:00Z' })
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS)
    expect(fake.calls.loads).toBe(before + 1)
  })

  test('listens for each listed session\'s stop, reloads on it, and leaves a session that drops off', async () => {
    const fake = fakeClient()
    fake.data.sessions = [sessionRow(), sessionRow({ session_id: S2, joined: false, token: TOKEN_B })]
    const { get } = await connect(fake)
    const stop1 = fake.one(`session:${S1}`)
    fake.one(`session:${S2}`)

    fake.data.sessions = [sessionRow({ session_id: S2, joined: false, token: TOKEN_B })]
    fake.data.needs = []
    const before = fake.calls.loads
    stop1.broadcast('ended')
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS)
    expect(fake.calls.loads).toBe(before + 1)
    expect(get().sessions.map((s) => s.id)).toEqual([S2])
    expect(get().needs).toEqual([])
    expect(stop1.removed).toBe(true)
    expect(fake.open(`session:${S2}`)).toHaveLength(1)
  })

  test('watches presence of joined sessions only, listening without tracking', async () => {
    const fake = fakeClient()
    fake.data.sessions = [sessionRow(), sessionRow({ session_id: S2, joined: false, token: TOKEN_B })]
    const { get } = await connect(fake)
    const watching = fake.one(`presence:${S1}`)
    expect(fake.open(`presence:${S2}`)).toEqual([])
    expect(watching.opts?.config).toEqual({ private: true, presence: { key: ME } })
    expect(watching.handlers.some((h) => h.type === 'presence')).toBe(true)

    watching.state = { [ME]: [{ name: 'Me' }], 'user-omar': [{ name: 'Omar (fake)' }] }
    watching.sync()
    expect(get().watchers[S1]).toEqual([{ userId: 'user-omar', name: 'Omar (fake)' }])
    watching.status?.('SUBSCRIBED')
    expect(watching.tracked).toBe(0)

    // The session stops: its presence channel and watchers go.
    fake.data.sessions = [sessionRow({ session_id: S2, joined: false, token: TOKEN_B })]
    fake.one(`session:${S1}`).broadcast('ended')
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS)
    expect(watching.removed).toBe(true)
    expect(get().watchers).toEqual({})
  })

  test(`joins presence for at most ${PRESENCE_MAX} sessions`, async () => {
    const fake = fakeClient()
    fake.data.sessions = Array.from({ length: PRESENCE_MAX + 3 }, (_, i) =>
      sessionRow({ session_id: `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}` }),
    )
    await connect(fake)
    expect(fake.channels.filter((c) => c.name.startsWith('presence:'))).toHaveLength(PRESENCE_MAX)
  })

  test(`listens for at most ${STOP_TOPICS_MAX} sessions' stops`, async () => {
    const fake = fakeClient()
    fake.data.sessions = Array.from({ length: STOP_TOPICS_MAX + 5 }, (_, i) =>
      sessionRow({ session_id: `00000000-0000-4000-8000-${String(100 + i).padStart(12, '0')}`, joined: false }),
    )
    await connect(fake)
    expect(fake.channels.filter((c) => c.name.startsWith('session:'))).toHaveLength(STOP_TOPICS_MAX)
  })

  test('stop leaves every channel and ignores later events', async () => {
    const fake = fakeClient()
    const { dashboard } = await connect(fake)
    const inbox = fake.one(`inbox:${ME}`)
    dashboard.stop()
    expect(fake.channels.every((c) => c.removed)).toBe(true)
    const before = fake.calls.loads
    inbox.broadcast('sent')
    await vi.advanceTimersByTimeAsync(RELOAD_DELAY_MS)
    expect(fake.calls.loads).toBe(before)
  })
})
