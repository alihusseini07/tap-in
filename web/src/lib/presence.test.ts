import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, test } from 'vitest'
import type { Database } from './database.types.ts'
import { connectPresence, othersFrom, type Watcher } from './presence.ts'

// A fake Supabase client: just the calls connectPresence makes. All data is
// fake.
const SESSION_ID = '00000000-0000-4000-8000-000000000001'
const ME = '00000000-0000-4000-8000-0000000000aa'
const MAYA = '00000000-0000-4000-8000-0000000000a1'
const PRIYA = '00000000-0000-4000-8000-0000000000a2'

class FakeChannel {
  readonly topic: string
  readonly options: unknown
  sync?: () => void
  status?: (status: string) => void
  state: Record<string, unknown[]> = {}
  tracked: unknown[] = []
  removed = false
  constructor(topic: string, options: unknown) {
    this.topic = topic
    this.options = options
  }
  on(type: string, filter: { event: string }, callback: () => void) {
    if (type === 'presence' && filter.event === 'sync') this.sync = callback
    return this
  }
  subscribe(callback?: (status: string) => void) {
    // A presence listener must be set before subscribing, or Realtime joins
    // with presence off and refuses the private channel (#15, Stage 1).
    if (!this.sync) throw new Error('subscribed without a presence listener')
    this.status = callback
    return this
  }
  async track(payload: unknown) {
    this.tracked.push(payload)
    return 'ok'
  }
  presenceState() {
    return this.state
  }
  /** Realtime's presence state changes, then it syncs. */
  set(state: Record<string, unknown[]>) {
    this.state = state
    this.sync?.()
  }
}

function fakeClient(opts: { userId?: string | null } = {}) {
  const channels: FakeChannel[] = []
  const userId = opts.userId === undefined ? ME : opts.userId
  const client = {
    auth: {
      getSession: async () => ({ data: { session: userId ? { user: { id: userId } } : null }, error: null }),
    },
    channel: (topic: string, options: unknown) => {
      const channel = new FakeChannel(topic, options)
      channels.push(channel)
      return channel
    },
    removeChannel: async (channel: FakeChannel) => {
      channel.removed = true
      return 'ok'
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, channels }
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function connect(name = 'Me', opts: { userId?: string | null } = {}) {
  const fake = fakeClient(opts)
  const seen: Watcher[][] = []
  const presence = connectPresence(fake.client, SESSION_ID, name, (others) => seen.push(others))
  return { ...fake, seen, presence }
}

describe('othersFrom', () => {
  test('lists everyone but me, by name', () => {
    expect(
      othersFrom({ [PRIYA]: [{ name: 'Priya' }], [ME]: [{ name: 'Me' }], [MAYA]: [{ name: 'Maya' }] }, ME),
    ).toEqual([
      { userId: MAYA, name: 'Maya' },
      { userId: PRIYA, name: 'Priya' },
    ])
  })

  test('one person with several tabs counts once, with their latest name', () => {
    expect(othersFrom({ [MAYA]: [{ name: 'Maya' }, { name: 'Maya B.' }] }, ME)).toEqual([{ userId: MAYA, name: 'Maya B.' }])
  })

  test('a blank or missing name shows as Guest', () => {
    expect(othersFrom({ [MAYA]: [{ name: '   ' }], [PRIYA]: [{}] }, ME)).toEqual([
      { userId: MAYA, name: 'Guest' },
      { userId: PRIYA, name: 'Guest' },
    ])
  })

  test('drops what a browser sent that is malformed', () => {
    expect(
      othersFrom(
        { [MAYA]: [], [PRIYA]: [null, 'Priya', 42] as unknown[], other: [{ name: { first: 'Omar' } }] },
        ME,
      ),
    ).toEqual([{ userId: 'other', name: 'Guest' }])
  })

  test('trims names and cuts long ones to 60 characters', () => {
    const [watcher] = othersFrom({ [MAYA]: [{ name: `  ${'x'.repeat(80)}  ` }] }, ME)
    expect(watcher.name).toBe('x'.repeat(60))
  })

  test('nobody else watching', () => {
    expect(othersFrom({ [ME]: [{ name: 'Me' }] }, ME)).toEqual([])
    expect(othersFrom({}, ME)).toEqual([])
  })
})

describe('connectPresence', () => {
  test('joins the private presence channel, keyed by my user id, and tracks my name once subscribed', async () => {
    const { channels } = connect('Maya')
    await tick()
    expect(channels).toHaveLength(1)
    const [channel] = channels
    expect(channel.topic).toBe(`presence:${SESSION_ID}`)
    expect(channel.options).toEqual({ config: { private: true, presence: { key: ME } } })
    expect(channel.tracked).toEqual([])
    channel.status?.('SUBSCRIBED')
    expect(channel.tracked).toEqual([{ name: 'Maya' }])
  })

  test('reports the others on every sync', async () => {
    const { channels, seen } = connect()
    await tick()
    channels[0].set({ [ME]: [{ name: 'Me' }], [MAYA]: [{ name: 'Maya' }] })
    channels[0].set({ [ME]: [{ name: 'Me' }] })
    expect(seen).toEqual([[{ userId: MAYA, name: 'Maya' }], []])
  })

  test('tracks again after a reconnect', async () => {
    const { channels } = connect('Maya')
    await tick()
    channels[0].status?.('SUBSCRIBED')
    channels[0].status?.('CHANNEL_ERROR')
    channels[0].status?.('SUBSCRIBED')
    expect(channels[0].tracked).toEqual([{ name: 'Maya' }, { name: 'Maya' }])
  })

  test('a new name is tracked on the open channel, without reconnecting', async () => {
    const { channels, presence } = connect('')
    await tick()
    channels[0].status?.('SUBSCRIBED')
    presence.setName('Priya')
    presence.setName('Priya') // the same name again sends nothing
    expect(channels).toHaveLength(1)
    expect(channels[0].tracked).toEqual([{ name: 'Guest' }, { name: 'Priya' }])
  })

  test('a name given before the channel is up is the one tracked', async () => {
    const { channels, presence } = connect('')
    presence.setName('Priya')
    await tick()
    channels[0].status?.('SUBSCRIBED')
    expect(channels[0].tracked).toEqual([{ name: 'Priya' }])
  })

  test('the name sent is trimmed and cut to 60 characters', async () => {
    const { channels } = connect(`  ${'y'.repeat(70)} `)
    await tick()
    channels[0].status?.('SUBSCRIBED')
    expect(channels[0].tracked).toEqual([{ name: 'y'.repeat(60) }])
  })

  test('stop leaves the channel and reports nothing more', async () => {
    const { channels, seen, presence } = connect()
    await tick()
    presence.stop()
    expect(channels[0].removed).toBe(true)
    channels[0].set({ [MAYA]: [{ name: 'Maya' }] })
    channels[0].status?.('SUBSCRIBED')
    presence.setName('Late')
    expect(seen).toEqual([])
    expect(channels[0].tracked).toEqual([])
  })

  test('stopped before the channel opens: no channel at all', async () => {
    const { channels, presence } = connect()
    presence.stop()
    await tick()
    expect(channels).toEqual([])
  })

  test('a failure to connect is quiet: the page works without presence', async () => {
    const client = { auth: { getSession: async () => Promise.reject(new Error('offline')) } }
    const seen: Watcher[][] = []
    connectPresence(client as unknown as SupabaseClient<Database>, SESSION_ID, 'Me', (others) => seen.push(others))
    await tick()
    expect(seen).toEqual([]) // and no unhandled rejection fails the run
  })

  test('not signed in: no channel (the live page signs in first)', async () => {
    const { channels } = connect('Me', { userId: null })
    await tick()
    expect(channels).toEqual([])
  })
})
