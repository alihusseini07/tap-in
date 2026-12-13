import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, test, vi } from 'vitest'
import type { Database } from './database.types.ts'
import { connectLiveSession, type LiveState } from './liveSession.ts'

// A fake Supabase client: just the calls connectLiveSession makes. Loads wait
// until the test releases them, so it can send events mid-load. All data is
// fake.
const SESSION_ID = '00000000-0000-4000-8000-000000000001'
const session = { id: SESSION_ID, title: null, host_name: null, project: 'demo-app', status: 'live', created_at: '2026-12-09T10:00:00Z', ended_at: null, skills: [] }
const running = { id: 1, session_id: SESSION_ID, kind: 'tool', tool_use_id: 'toolu_fake_1', tool_name: 'Bash', agent_id: null, summary: 'Running `sleep 5`', detail: null, content: null, status: 'running', prompt_id: null, started_at: '2026-12-09T10:00:01Z', finished_at: null, duration_ms: null }
const done = { ...running, status: 'done', detail: '0 lines', finished_at: '2026-12-09T10:00:06Z', duration_ms: 5000 }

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
  /** A postgres_changes event for one table. */
  change(table: string, eventType: string, row: unknown, old: unknown = {}) {
    for (const h of this.handlers) {
      if (h.type === 'postgres_changes' && h.filter.table === table) h.callback({ eventType, new: row, old })
    }
  }
  broadcast(event: string) {
    for (const h of this.handlers) if (h.type === 'broadcast' && h.filter.event === event) h.callback({ event })
  }
}

function fakeClient(
  opts: { signedIn?: boolean; joinError?: { code: string; message: string }; decisionId?: string; isHost?: boolean } = {},
) {
  let signedIn = opts.signedIn ?? false
  const calls = { signIn: 0, join: [] as unknown[], loads: 0 }
  const channels: FakeChannel[] = []
  const rows: Record<string, unknown[]> = { sessions: [session], steps: [], decisions: [], steers: [], files: [] }
  let release: (() => void)[] = []

  const query = (table: string) => {
    const result = () =>
      new Promise((resolve) => {
        release.push(() =>
          resolve({ data: table === 'sessions' ? (rows.sessions[0] ?? null) : [...rows[table]], error: null }),
        )
      })
    const builder = {
      select: () => builder,
      eq: () => builder,
      order: () => builder,
      maybeSingle: result,
      then: (resolve: (v: unknown) => void, reject: (e: unknown) => void) => result().then(resolve, reject),
    }
    return builder
  }

  const client = {
    auth: {
      getSession: async () => ({ data: { session: signedIn ? { access_token: 'fake' } : null }, error: null }),
      signInAnonymously: async () => {
        calls.signIn++
        signedIn = true
        return { data: {}, error: null }
      },
    },
    realtime: { setAuth: async () => {} },
    rpc: async (_fn: string, args: unknown) => {
      calls.join.push(args)
      return opts.joinError
        ? { data: null, error: opts.joinError }
        : { data: [{ session_id: SESSION_ID, decision_id: opts.decisionId ?? null, is_host: opts.isHost ?? false }], error: null }
    },
    channel: (name: string) => {
      const channel = new FakeChannel(name)
      channels.push(channel)
      return channel
    },
    removeChannel: async (channel: FakeChannel) => {
      channel.removed = true
    },
    from: (table: string) => {
      if (table === 'sessions') calls.loads++
      return query(table)
    },
  }

  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  return {
    client: client as unknown as SupabaseClient<Database>,
    calls,
    channels,
    rows,
    flush,
    /** Lets every pending load finish. */
    async releaseLoads() {
      await flush()
      const pending = release
      release = []
      for (const r of pending) r()
      await flush()
    },
    live: () => channels.find((c) => c.name === `live:${SESSION_ID}`)!,
    topic: () => channels.find((c) => c.name === `session:${SESSION_ID}`)!,
  }
}

function watch(client: SupabaseClient<Database>, name = 'Maya') {
  const states: LiveState[] = []
  const stop = connectLiveSession(client, 'fake-token', name, (s) => states.push(s))
  return { states, last: () => states.at(-1)!, stop }
}

describe('connectLiveSession', () => {
  test('signs in only when the browser has no session, then joins with the name', async () => {
    const fresh = fakeClient()
    watch(fresh.client)
    await fresh.flush()
    expect(fresh.calls.signIn).toBe(1)
    expect(fresh.calls.join).toEqual([{ p_token: 'fake-token', p_display_name: 'Maya' }])

    const returning = fakeClient({ signedIn: true })
    watch(returning.client)
    await returning.flush()
    expect(returning.calls.signIn).toBe(0)
  })

  test('two pages at once on one client sign in once (StrictMode runs effects twice)', async () => {
    const f = fakeClient()
    watch(f.client).stop()
    watch(f.client)
    await f.flush()
    expect(f.calls.signIn).toBe(1)
  })

  test('an invalid or revoked link says so, and subscribes to nothing', async () => {
    const f = fakeClient({ joinError: { code: 'P0002', message: 'this link is invalid or has been turned off' } })
    const w = watch(f.client)
    await f.flush()
    expect(w.last().status).toBe('invalid-link')
    expect(f.channels).toEqual([])
  })

  test('keeps the decision a /d/ link opens (#9), and null for a session link', async () => {
    const decisionLink = fakeClient({ decisionId: '00000000-0000-4000-8000-0000000000d1' })
    const d = watch(decisionLink.client)
    await decisionLink.flush()
    decisionLink.live().status?.('SUBSCRIBED')
    await decisionLink.releaseLoads()
    expect(d.last().status).toBe('live')
    expect(d.last().decisionId).toBe('00000000-0000-4000-8000-0000000000d1')

    const sessionLink = fakeClient()
    const s = watch(sessionLink.client)
    await sessionLink.flush()
    expect(s.last().decisionId).toBeNull()
  })

  test("#71: keeps whether this browser is the session's host, from join_session", async () => {
    const host = fakeClient({ isHost: true })
    const h = watch(host.client)
    await host.flush()
    expect(h.last().isHost).toBe(true)

    const viewer = fakeClient()
    const v = watch(viewer.client)
    await viewer.flush()
    expect(v.last().isHost).toBe(false)
  })

  test('another join error is an error', async () => {
    const f = fakeClient({ joinError: { code: '08006', message: 'connection failure' } })
    const w = watch(f.client)
    await f.flush()
    expect(w.last().status).toBe('error')
  })

  test('subscribes first, then loads, then shows the rows live', async () => {
    const f = fakeClient()
    f.rows.steps = [running]
    const w = watch(f.client)
    await f.flush()
    expect(f.calls.loads).toBe(0)
    const filters = f.live().handlers.map((h) => `${h.filter.table} ${h.filter.filter}`)
    expect(filters).toEqual([
      `sessions id=eq.${SESSION_ID}`,
      `steps session_id=eq.${SESSION_ID}`,
      `decisions session_id=eq.${SESSION_ID}`,
      `steers session_id=eq.${SESSION_ID}`,
      `files session_id=eq.${SESSION_ID}`,
    ])

    f.live().status?.('SUBSCRIBED')
    expect(f.calls.loads).toBe(1)
    await f.releaseLoads()
    expect(w.last().status).toBe('live')
    expect(w.last().session?.project).toBe('demo-app')
    expect([...w.last().timeline.steps.values()]).toEqual([running])
  })

  test('an event during the load is kept, and the load does not undo it', async () => {
    const f = fakeClient()
    f.rows.steps = [running] // the load's snapshot is older than the event
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    f.live().change('steps', 'UPDATE', done)
    await f.releaseLoads()
    expect(w.last().timeline.steps.get(1)?.status).toBe('done')
  })

  test('events after the load are applied as they come', async () => {
    const f = fakeClient()
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    f.live().change('steps', 'INSERT', running)
    expect(w.last().timeline.steps.get(1)?.status).toBe('running')
    f.live().change('steps', 'UPDATE', done)
    expect(w.last().timeline.steps.get(1)?.status).toBe('done')
    f.live().change('steps', 'DELETE', {}, { id: 99 })
    expect(w.last().timeline.steps.size).toBe(1)
  })

  test("#100: loads the session's file changes and merges new ones live", async () => {
    const f = fakeClient()
    const edit = { id: 7, session_id: SESSION_ID, step_id: 1, decision_id: null, path: 'src/app.ts', created: false, too_big: false, created_at: '2026-12-11T10:00:00.000Z' }
    f.rows.files = [edit]
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    expect([...w.last().timeline.files.values()]).toEqual([edit])
    f.live().change('files', 'INSERT', { ...edit, id: 8, path: 'src/new.ts', created: true })
    expect(w.last().timeline.files.get(8)?.path).toBe('src/new.ts')
  })

  test('a reconnect loads the rows again', async () => {
    const f = fakeClient()
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    f.rows.steps = [done] // written while the page was disconnected
    f.live().status?.('CHANNEL_ERROR')
    f.live().status?.('SUBSCRIBED')
    expect(f.calls.loads).toBe(2)
    await f.releaseLoads()
    expect(w.last().timeline.steps.get(1)?.status).toBe('done')
  })

  test('#71: a session sent to a team this browser is not on says so, and subscribes to nothing', async () => {
    const f = fakeClient({ joinError: { code: 'TI401', message: 'this session is shared with a team' } })
    const w = watch(f.client)
    await f.flush()
    expect(w.last().status).toBe('team-only')
    expect(f.channels).toEqual([])
  })

  test('#71: an access hint, then the row gone and joining refused (TI401): cut off, not stopped', async () => {
    const opts: { joinError?: { code: string; message: string } } = {}
    const f = fakeClient(opts)
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    expect(w.last().status).toBe('live')
    // The host sent the session to a team: RLS hides it, and joining again is refused.
    f.rows.sessions = []
    opts.joinError = { code: 'TI401', message: 'this session is shared with a team' }
    f.topic().broadcast('access')
    await f.releaseLoads()
    await f.flush()
    expect(w.last().status).toBe('team-only')
    expect(w.last().stoppedAt).toBeNull()
  })

  test('#71: an access hint with the session still there changes nothing (anyone can send one)', async () => {
    const f = fakeClient()
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    f.topic().broadcast('access')
    expect(f.calls.loads).toBe(2)
    await f.releaseLoads()
    expect(w.last().status).toBe('live')
  })

  test('an ended broadcast with the session still live changes nothing (anyone can send one)', async () => {
    const f = fakeClient()
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    f.topic().broadcast('ended') // a viewer faking the push on the public topic
    expect(f.calls.loads).toBe(2) // the push only makes the page check
    await f.releaseLoads()
    expect(w.last().status).toBe('live')
  })

  test('an ended broadcast with the session gone (links revoked) shows that sharing stopped', async () => {
    const f = fakeClient()
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    f.rows.sessions = [] // stop_sharing revoked this browser's link
    f.topic().broadcast('ended')
    await f.releaseLoads()
    expect(w.last().status).toBe('stopped')
    // Stopped is final: a later load can't bring the page back.
    f.rows.sessions = [session]
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    expect(w.last().status).toBe('stopped')
  })

  test('when sharing stops, the page keeps the time it heard (#79), and a later load does not move it', async () => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-10T15:00:00Z'))
    try {
      const f = fakeClient()
      const w = watch(f.client)
      await f.flush()
      f.live().status?.('SUBSCRIBED')
      await f.releaseLoads()
      expect(w.last().stoppedAt).toBeNull()
      clock.mockReturnValue(Date.parse('2026-12-10T15:04:00Z'))
      f.rows.sessions = []
      f.topic().broadcast('ended')
      await f.releaseLoads()
      expect(w.last().stoppedAt).toBe(Date.parse('2026-12-10T15:04:00Z'))
      clock.mockReturnValue(Date.parse('2026-12-10T15:09:00Z'))
      f.live().status?.('SUBSCRIBED')
      await f.releaseLoads()
      f.live().change('sessions', 'DELETE', {}, { id: SESSION_ID })
      expect(w.last().stoppedAt).toBe(Date.parse('2026-12-10T15:04:00Z'))
    } finally {
      clock.mockRestore()
    }
  })

  test('a delete for this session also sets the time sharing stopped (#79)', async () => {
    const f = fakeClient()
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    const before = Date.now()
    f.live().change('sessions', 'DELETE', {}, { id: SESSION_ID })
    expect(w.last().stoppedAt).toBeGreaterThanOrEqual(before)
  })

  test('no session row on a load (the link was revoked) means sharing stopped', async () => {
    const f = fakeClient()
    f.rows.sessions = []
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    expect(w.last().status).toBe('stopped')
  })

  test("a delete for another session's id is ignored; one for this session means stopped", async () => {
    const f = fakeClient()
    const w = watch(f.client)
    await f.flush()
    f.live().status?.('SUBSCRIBED')
    await f.releaseLoads()
    f.live().change('sessions', 'DELETE', {}, { id: '00000000-0000-4000-8000-0000000000ff' })
    expect(w.last().status).toBe('live')
    f.live().change('sessions', 'DELETE', {}, { id: SESSION_ID })
    expect(w.last().status).toBe('stopped')
  })

  test('closing the page removes both channels', async () => {
    const f = fakeClient()
    const w = watch(f.client)
    await f.flush()
    w.stop()
    expect(f.channels.map((c) => c.removed)).toEqual([true, true])
  })

  test('closing before the join finishes opens no channel and reports nothing more', async () => {
    const f = fakeClient()
    const w = watch(f.client)
    w.stop()
    await f.flush()
    expect(f.channels).toEqual([])
    expect(w.states.every((s) => s.status === 'connecting')).toBe(true)
  })
})
