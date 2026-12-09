import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'
import type { Database } from './database.types.ts'
import { connectPresence, type Presence, type Watcher } from './presence.ts'

const nobody: Watcher[] = []

/**
 * The other viewers watching `sessionId` now (#15), with this browser shown to
 * them as `name`. Nothing connects without a session id (`null`: not joined
 * yet, or sharing stopped, which leaves the channel). A new name is tracked on
 * the open channel, without reconnecting.
 */
export function usePresence(client: SupabaseClient<Database>, sessionId: string | null, name: string): Watcher[] {
  // Tagged with the session they came from, as in useLiveSession, so a new
  // session (or none) never shows the old one's viewers.
  const [latest, setLatest] = useState<{ sessionId: string; others: Watcher[] } | null>(null)
  const presence = useRef<Presence | null>(null)
  const nameRef = useRef(name)

  useEffect(() => {
    nameRef.current = name
    presence.current?.setName(name)
  }, [name])

  useEffect(() => {
    if (!sessionId) return
    const connected = connectPresence(client, sessionId, nameRef.current, (others) => setLatest({ sessionId, others }))
    presence.current = connected
    return () => {
      connected.stop()
      presence.current = null
    }
  }, [client, sessionId])

  return latest && latest.sessionId === sessionId ? latest.others : nobody
}
