// Who else is watching (#15): Realtime Presence on the session's private
// channel `presence:<session id>` (docs/data-model.md, Realtime).
//
// - Only browsers that can view the session may join: two policies on
//   realtime.messages check `can_view_session`, as every table does.
// - Each browser tracks `{ name }` under its anonymous user id, so one person
//   with several tabs counts once.
// - A join is checked once and cached until the token changes, so the page
//   stops this when sharing stops.
//
// The live page connects this once it has joined the session (it signs in and
// sets Realtime's token first). Plain functions, no React, so the tests can
// drive them with a fake client, as liveSession.ts does.
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

/** Another viewer watching now. */
export interface Watcher {
  userId: string
  name: string
}

/** As `join_session` cuts names. */
const NAME_MAX = 60

const clean = (name: unknown): string => (typeof name === 'string' ? name.trim().slice(0, NAME_MAX).trim() : '') || 'Guest'

/**
 * Everyone in Realtime's presence state but `me`, by name. The payloads come
 * from other browsers, so nothing in them is trusted: a key with no object
 * payload is dropped, a name that isn't text is "Guest", and a key's latest
 * payload wins (one per tab).
 */
export function othersFrom(state: Record<string, unknown[]>, me: string): Watcher[] {
  const others: Watcher[] = []
  for (const [userId, payloads] of Object.entries(state)) {
    if (userId === me || !Array.isArray(payloads)) continue
    const latest = payloads.findLast((p): p is Record<string, unknown> => typeof p === 'object' && p !== null)
    if (latest) others.push({ userId, name: clean(latest.name) })
  }
  return others.sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId))
}

export interface Presence {
  /** Tracks a new name on the open channel, without reconnecting. */
  setName: (name: string) => void
  /** Leaves the channel. */
  stop: () => void
}

/**
 * Joins `sessionId`'s presence channel as `name` (blank: "Guest") and calls
 * `onChange` with the other viewers on every change.
 */
export function connectPresence(
  client: SupabaseClient<Database>,
  sessionId: string,
  name: string,
  onChange: (others: Watcher[]) => void,
): Presence {
  let closed = false
  let current = clean(name)
  let channel: RealtimeChannel | null = null
  let subscribed = false

  const track = () => {
    if (channel && subscribed && !closed) void channel.track({ name: current })
  }

  void (async () => {
    const { data } = await client.auth.getSession()
    const me = data.session?.user.id
    if (closed || !me) return
    const opened = client.channel(`presence:${sessionId}`, { config: { private: true, presence: { key: me } } })
    channel = opened
    // Set before subscribing: without a presence listener, supabase-js joins
    // with presence off and Realtime refuses the private channel.
    opened.on('presence', { event: 'sync' }, () => {
      if (!closed) onChange(othersFrom(opened.presenceState(), me))
    })
    opened.subscribe((status) => {
      // Tracked again after every (re)join: Realtime forgets it with the socket.
      subscribed = status === 'SUBSCRIBED'
      track()
    })
  })().catch(() => {
    // Who's watching is extra: if it can't connect, the page works without it.
  })

  return {
    setName: (next) => {
      const cleaned = clean(next)
      if (cleaned === current) return
      current = cleaned
      track()
    },
    stop: () => {
      closed = true
      if (channel) void client.removeChannel(channel)
    },
  }
}
