import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { DashSession, NeedsItem } from './dashboard.ts'
import type { Database } from './database.types.ts'
import { listenInbox } from './inbox.ts'
import {
  candidates,
  connectNotifier,
  DEFAULT_SETTINGS,
  newNotices,
  settingsFrom,
  withLeaderLock,
  type InviteItem,
  type Notice,
} from './notifications.ts'

// All data is fake.
const ME = '00000000-0000-4000-8000-000000000121'
const S1 = '00000000-0000-4000-8000-000000000001'
const S2 = '00000000-0000-4000-8000-000000000002'
const D1 = '00000000-0000-4000-8000-0000000000d1'
const D2 = '00000000-0000-4000-8000-0000000000d2'
const I1 = '00000000-0000-4000-8000-0000000000a1'
const TOKEN_A = 'fakeTokenAAAAAAAAAAAAA'
const TOKEN_B = 'fakeTokenBBBBBBBBBBBBB'

const session = (over: Partial<DashSession> = {}): DashSession => ({
  id: S1,
  project: 'app-a',
  hostName: 'Ali (fake)',
  isHost: false,
  joined: false,
  path: `/s/${TOKEN_A}`,
  senderName: 'Ali (fake)',
  teamName: null,
  startedAt: '2026-12-13T10:00:00Z',
  lastActiveAt: '2026-12-13T10:05:00Z',
  ...over,
})
const need = (over: Partial<NeedsItem> = {}): NeedsItem => ({
  decisionId: D1,
  sessionId: S1,
  question: 'Fake: one page or a wizard?',
  project: 'app-a',
  hostName: 'Ali (fake)',
  path: `/d/${TOKEN_B}`,
  senderName: 'Ali (fake)',
  teamName: null,
  askedAt: '2026-12-13T10:01:00Z',
  forMe: true,
  ...over,
})
const invite = (over: Partial<InviteItem> = {}): InviteItem => ({
  id: I1,
  teamName: 'Design (fake)',
  invitedBy: 'Ali (fake)',
  role: null,
  ...over,
})
const lists = (over: Partial<{ sessions: DashSession[]; needs: NeedsItem[]; invitations: InviteItem[] }> = {}) => ({
  sessions: [],
  needs: [],
  invitations: [],
  ...over,
})

describe('settingsFrom', () => {
  test('no row is the defaults: by name on, team off, invites on', () => {
    expect(settingsFrom(null)).toEqual(DEFAULT_SETTINGS)
    expect(DEFAULT_SETTINGS).toEqual({
      sessionsToMe: true,
      sessionsToTeam: false,
      briefsToMe: true,
      briefsToTeam: false,
      invites: true,
    })
  })

  test('reads a row; a malformed field keeps its default', () => {
    expect(
      settingsFrom({ sessions_to_me: false, sessions_to_team: true, briefs_to_me: false, briefs_to_team: 'yes', invites: false }),
    ).toEqual({ sessionsToMe: false, sessionsToTeam: true, briefsToMe: false, briefsToTeam: false, invites: false })
  })
})

describe('candidates', () => {
  test('a session sent to me by name', () => {
    expect(candidates(lists({ sessions: [session()] }))).toEqual([
      {
        key: `session:${S1}`,
        kind: 'sessionsToMe',
        title: 'Ali (fake) shared a live session with you',
        body: 'app-a',
        path: `/s/${TOKEN_A}`,
      },
    ])
  })

  test('a session sent to my team', () => {
    const [c] = candidates(lists({ sessions: [session({ teamName: 'Design (fake)' })] }))
    expect(c.kind).toBe('sessionsToTeam')
    expect(c.title).toBe('Ali (fake) shared a live session with Design (fake)')
  })

  test('never a session I host, joined myself, or that nobody sent', () => {
    const sessions = [
      session({ id: S1, isHost: true }),
      session({ id: S2, joined: true, senderName: null }),
      session({ id: '00000000-0000-4000-8000-000000000003', senderName: null }),
    ]
    expect(candidates(lists({ sessions }))).toEqual([])
  })

  test('a brief sent to me by name', () => {
    expect(candidates(lists({ needs: [need()] }))).toEqual([
      {
        key: `brief:${D1}`,
        kind: 'briefsToMe',
        title: 'Ali (fake) sent you a brief',
        body: 'Fake: one page or a wizard? · app-a',
        path: `/d/${TOKEN_B}`,
      },
    ])
  })

  test('a brief sent to my team', () => {
    const [c] = candidates(lists({ needs: [need({ forMe: false, teamName: 'Design (fake)' })] }))
    expect(c.kind).toBe('briefsToTeam')
    expect(c.title).toBe('Ali (fake) sent Design (fake) a brief')
  })

  test('a new brief in a session I joined counts as for me', () => {
    const [c] = candidates(lists({ needs: [need({ forMe: false, senderName: null, path: `/s/${TOKEN_A}?decision=${D1}` })] }))
    expect(c.kind).toBe('briefsToMe')
    expect(c.title).toBe('Ali (fake) needs a decision')
    expect(c.path).toBe(`/s/${TOKEN_A}?decision=${D1}`)
  })

  test('a team invite opens the home page', () => {
    expect(candidates(lists({ invitations: [invite({ role: 'Designer' })] }))).toEqual([
      {
        key: `invite:${I1}`,
        kind: 'invites',
        title: 'Ali (fake) invited you to Design (fake)',
        body: 'As Designer. Open Tap In to join or decline.',
        path: '/',
      },
    ])
  })

  test('missing names read as a teammate', () => {
    const titles = candidates(
      lists({
        sessions: [session({ senderName: 'x', hostName: null })].map((s) => ({ ...s, senderName: null, teamName: null })),
        needs: [need({ senderName: null, hostName: null, forMe: false, project: null })],
        invitations: [invite({ invitedBy: null })],
      }),
    ).map((c) => [c.title, c.body])
    expect(titles).toEqual([
      ['A teammate needs a decision', 'Fake: one page or a wizard?'],
      ['A teammate invited you to Design (fake)', 'Open Tap In to join or decline.'],
    ])
  })

  test('teammates’ text stays on one line and is cut', () => {
    const [c] = candidates(
      lists({ needs: [need({ senderName: `Noor\n(fake)\u202e`, question: `Fake: ${'very '.repeat(60)}long?\r\nSecond line` })] }),
    )
    expect(c.title).toBe('Noor (fake) sent you a brief')
    expect(c.body).not.toMatch(/[\n\r\u202e]/)
    expect(c.body.length).toBeLessThanOrEqual(160)
    expect(c.body.endsWith('… · app-a')).toBe(true)
  })
})

describe('newNotices', () => {
  test('the first look only records what is there', () => {
    const seen = new Set<string>()
    expect(newNotices(seen, candidates(lists({ needs: [need()] })), DEFAULT_SETTINGS, true)).toEqual([])
    expect([...seen]).toEqual([`brief:${D1}`])
  })

  test('something new notifies once; seen again (a resend), never', () => {
    const seen = new Set<string>()
    newNotices(seen, [], DEFAULT_SETTINGS, true)
    const now = candidates(lists({ needs: [need()] }))
    expect(newNotices(seen, now, DEFAULT_SETTINGS, false).map((n) => n.key)).toEqual([`brief:${D1}`])
    expect(newNotices(seen, now, DEFAULT_SETTINGS, false)).toEqual([])
  })

  test('a switch turned off keeps it quiet, and turning it on later does not bring it back', () => {
    const seen = new Set<string>()
    newNotices(seen, [], DEFAULT_SETTINGS, true)
    const teamBrief = candidates(lists({ needs: [need({ forMe: false, teamName: 'Design (fake)' })] }))
    expect(newNotices(seen, teamBrief, DEFAULT_SETTINGS, false)).toEqual([])
    expect(newNotices(seen, teamBrief, { ...DEFAULT_SETTINGS, briefsToTeam: true }, false)).toEqual([])
    const second = candidates(lists({ needs: [need({ decisionId: D2, forMe: false, teamName: 'Design (fake)' })] }))
    expect(newNotices(seen, second, { ...DEFAULT_SETTINGS, briefsToTeam: true }, false).map((n) => n.key)).toEqual([
      `brief:${D2}`,
    ])
  })
})

// --- connectNotifier, with a fake client --------------------------------------

type Handler = { type: string; filter: Record<string, string>; callback: (payload: unknown) => void }

class FakeChannel {
  handlers: Handler[] = []
  status?: (status: string) => void
  removed = false
  readonly name: string
  constructor(name: string) {
    this.name = name
  }
  on(type: string, filter: Record<string, string>, callback: (payload: unknown) => void) {
    this.handlers.push({ type, filter, callback })
    return this
  }
  subscribe(callback?: (status: string) => void) {
    this.status = callback
    return this
  }
  broadcast(event: string) {
    for (const h of this.handlers) if (h.type === 'broadcast' && h.filter.event === event) h.callback({ event })
  }
}

function fakeClient(opts: { anonymous?: boolean; signedIn?: boolean } = {}) {
  const data = {
    sessions: [] as unknown[],
    needs: [] as unknown[],
    invitations: [] as unknown[],
    settings: null as Record<string, unknown> | null,
    error: null as { code: string } | null,
  }
  const calls = { loads: 0 }
  const channels: FakeChannel[] = []
  const client = {
    auth: {
      getSession: async () => ({
        data: {
          session:
            opts.signedIn === false ? null : { access_token: 'fake', user: { id: ME, is_anonymous: opts.anonymous === true } },
        },
        error: null,
      }),
    },
    realtime: { setAuth: async () => {} },
    rpc: async (fn: string) => {
      if (fn === 'my_sessions') calls.loads++
      if (data.error) return { data: null, error: data.error }
      const rows = fn === 'my_sessions' ? data.sessions : fn === 'needs_me' ? data.needs : data.invitations
      return { data: [...rows], error: null }
    },
    from: () => ({ select: () => ({ maybeSingle: async () => ({ data: data.settings, error: null }) }) }),
    channel: (name: string) => {
      const existing = channels.find((c) => c.name === name && !c.removed)
      if (existing) return existing
      const channel = new FakeChannel(name)
      channels.push(channel)
      return channel
    },
    removeChannel: async (channel: FakeChannel) => {
      channel.removed = true
    },
  }
  const inbox = () => channels.find((c) => c.name === `inbox:${ME}` && !c.removed)
  return { client: client as unknown as SupabaseClient<Database>, data, calls, inbox }
}

const sentRow = (over: Record<string, unknown> = {}) => ({
  decision_id: D1,
  session_id: S1,
  question: 'Fake: one page or a wizard?',
  project: 'app-a',
  host_name: 'Ali (fake)',
  token: TOKEN_B,
  link_kind: 'decision',
  own_link: true,
  sender_name: 'Ali (fake)',
  team_name: null,
  asked_at: '2026-12-13T10:01:00Z',
  for_me: true,
  ...over,
})

describe('connectNotifier', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const start = async (fake: ReturnType<typeof fakeClient>) => {
    const shown: Notice[] = []
    const notifier = connectNotifier(fake.client, (n) => shown.push(n))
    await vi.runAllTimersAsync()
    return { shown, notifier }
  }
  const hint = async (fake: ReturnType<typeof fakeClient>) => {
    fake.inbox()!.broadcast('sent')
    await vi.runAllTimersAsync()
  }

  test('listens on the inbox, and the first load notifies nothing', async () => {
    const fake = fakeClient()
    fake.data.needs = [sentRow()]
    const { shown } = await start(fake)
    expect(fake.inbox()).toBeDefined()
    expect(fake.calls.loads).toBe(1)
    expect(shown).toEqual([])
  })

  test('a brief sent after that notifies once, and a resend never', async () => {
    const fake = fakeClient()
    const { shown } = await start(fake)
    fake.data.needs = [sentRow()]
    await hint(fake)
    expect(shown.map((n) => n.title)).toEqual(['Ali (fake) sent you a brief'])
    await hint(fake)
    expect(shown).toHaveLength(1)
  })

  test('the account’s switches filter what shows', async () => {
    const fake = fakeClient()
    fake.data.settings = { sessions_to_me: true, sessions_to_team: false, briefs_to_me: false, briefs_to_team: false, invites: true }
    const { shown } = await start(fake)
    fake.data.needs = [sentRow()]
    fake.data.invitations = [{ invitation_id: I1, team_id: S2, team_name: 'Design (fake)', role: null, invited_by_name: 'Ali (fake)' }]
    await hint(fake)
    expect(shown.map((n) => n.key)).toEqual([`invite:${I1}`])
  })

  test('hints arriving together load once', async () => {
    const fake = fakeClient()
    await start(fake)
    fake.inbox()!.broadcast('sent')
    fake.inbox()!.broadcast('sent')
    fake.inbox()!.broadcast('sent')
    await vi.runAllTimersAsync()
    expect(fake.calls.loads).toBe(2)
  })

  test('a failed load notifies nothing and records nothing', async () => {
    const fake = fakeClient()
    const { shown } = await start(fake)
    fake.data.error = { code: 'XX000' }
    fake.data.needs = [sentRow()]
    await hint(fake)
    fake.data.error = null
    await hint(fake)
    expect(shown.map((n) => n.key)).toEqual([`brief:${D1}`])
  })

  test('nothing for an anonymous browser or a signed-out one', async () => {
    for (const fake of [fakeClient({ anonymous: true }), fakeClient({ signedIn: false })]) {
      await start(fake)
      expect(fake.inbox()).toBeUndefined()
      expect(fake.calls.loads).toBe(0)
    }
  })

  test('stop leaves the inbox, and a hint after it does nothing', async () => {
    const fake = fakeClient()
    const { notifier } = await start(fake)
    const channel = fake.inbox()!
    notifier.stop()
    expect(channel.removed).toBe(true)
    channel.broadcast('sent')
    await vi.runAllTimersAsync()
    expect(fake.calls.loads).toBe(1)
  })

  test('shares the inbox with the dashboard: stopping one keeps the other', async () => {
    const fake = fakeClient()
    const dashboardHints: number[] = []
    const leave = listenInbox(fake.client, ME, () => dashboardHints.push(1))
    const { notifier } = await start(fake)
    notifier.stop()
    expect(fake.inbox()?.removed).toBe(false)
    fake.inbox()!.broadcast('sent')
    expect(dashboardHints).toHaveLength(1)
    leave()
    expect(fake.inbox()).toBeUndefined()
  })
})

describe('withLeaderLock', () => {
  test('runs only while holding the lock, and lets go on stop', async () => {
    let release: (() => void) | undefined
    const order: string[] = []
    const locks = {
      request: (_name: string, _opts: { signal: AbortSignal }, run: () => Promise<void>) => {
        order.push('requested')
        return run().then(() => {
          order.push('released')
          release = undefined
        })
      },
    }
    const stop = withLeaderLock(locks, () => {
      order.push('running')
      release = () => order.push('stopped')
      return () => release?.()
    })
    await Promise.resolve()
    expect(order).toEqual(['requested', 'running'])
    stop()
    await new Promise((r) => setTimeout(r, 0))
    expect(order).toEqual(['requested', 'running', 'stopped', 'released'])
  })

  test('stopped while waiting for the lock, it never runs', async () => {
    let signal: AbortSignal | undefined
    const locks = {
      request: (_name: string, opts: { signal: AbortSignal }) => {
        signal = opts.signal
        return new Promise<void>((_resolve, reject) => opts.signal.addEventListener('abort', () => reject(new Error('aborted'))))
      },
    }
    const run = vi.fn(() => () => {})
    const stop = withLeaderLock(locks, run)
    stop()
    await new Promise((r) => setTimeout(r, 0))
    expect(signal?.aborted).toBe(true)
    expect(run).not.toHaveBeenCalled()
  })

  test('without Web Locks, it just runs', () => {
    const stopped = vi.fn()
    const stop = withLeaderLock(undefined, () => stopped)
    stop()
    expect(stopped).toHaveBeenCalledOnce()
  })
})
