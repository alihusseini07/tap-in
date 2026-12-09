import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import type { Database } from './database.types.ts'
import { connectLiveSession, initialState, type LiveState } from './liveSession.ts'

/**
 * The live session behind `token`, joined as `name`. Nothing connects until
 * there's a name (`null`: the viewer hasn't given one yet).
 */
export function useLiveSession(client: SupabaseClient<Database>, token: string, name: string | null): LiveState {
  // Each state is tagged with the token and name it came from, so a new one
  // starts from `connecting` rather than showing the old session.
  const key = name === null ? null : JSON.stringify([token, name])
  const [latest, setLatest] = useState<{ key: string; state: LiveState } | null>(null)

  useEffect(() => {
    if (name === null) return
    const mine = JSON.stringify([token, name])
    return connectLiveSession(client, token, name, (state) => setLatest({ key: mine, state }))
  }, [client, token, name])

  return latest && latest.key === key ? latest.state : initialState
}
