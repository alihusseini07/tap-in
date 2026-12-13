// The account's private inbox topic, `inbox:<user id>` (#60), shared by
// everything in this tab that listens to it: the dashboard and the desktop
// notifier (#121).
//
// supabase-js keeps one channel per topic per client: `client.channel(name)`
// returns the one already open, and subscribing it a second time throws. So
// the first listener opens the channel and the last one to leave removes it;
// each hint goes to every listener.
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

type Client = SupabaseClient<Database>

interface Shared {
  channel: RealtimeChannel
  hints: Set<() => void>
  subscribed: Set<() => void>
  /** Whether the channel has joined at least once (a late listener hears it at once). */
  joined: boolean
}

const open = new WeakMap<Client, Map<string, Shared>>()

/**
 * Listens on the account's inbox: `onHint` for each hint, `onSubscribed` on
 * each SUBSCRIBED (the first, and after a reconnect; at once if already
 * joined). The caller sets Realtime's auth first. Returns the way to stop.
 */
export function listenInbox(client: Client, userId: string, onHint: () => void, onSubscribed?: () => void): () => void {
  let byUser = open.get(client)
  if (!byUser) {
    byUser = new Map()
    open.set(client, byUser)
  }
  let shared = byUser.get(userId)
  if (!shared) {
    const entry: Shared = {
      // Private: only this account may listen (the inbox policy).
      channel: client.channel(`inbox:${userId}`, { config: { private: true } }),
      hints: new Set(),
      subscribed: new Set(),
      joined: false,
    }
    entry.channel.on('broadcast', { event: 'sent' }, () => {
      for (const hint of [...entry.hints]) hint()
    })
    entry.channel.subscribe((status) => {
      if (status !== 'SUBSCRIBED') return
      entry.joined = true
      for (const callback of [...entry.subscribed]) callback()
    })
    byUser.set(userId, entry)
    shared = entry
  }
  const entry = shared
  // Wrapped, so the same function given twice is still two listeners.
  const hint = () => onHint()
  const subscribed = () => onSubscribed?.()
  entry.hints.add(hint)
  entry.subscribed.add(subscribed)
  if (entry.joined) subscribed()

  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    entry.hints.delete(hint)
    entry.subscribed.delete(subscribed)
    if (entry.hints.size > 0) return
    byUser.delete(userId)
    void client.removeChannel(entry.channel)
  }
}
