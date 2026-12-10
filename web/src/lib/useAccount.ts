// The signed-in account for React (#59): loads it, follows sign-ins and
// sign-outs (in this tab or another), and finishes a move a sign-in link left
// waiting. account.ts holds the logic; this only wires it to state.
import type { SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useState } from 'react'
import { currentAccount, finishPendingMove, type Account } from './account.ts'
import type { Database } from './database.types.ts'

export type AccountState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'signed-in'; account: Account }

export function useAccount(client: SupabaseClient<Database>): [AccountState, () => Promise<void>] {
  const [state, setState] = useState<AccountState>({ status: 'loading' })

  const refresh = useCallback(async () => {
    // A sign-in link lands here signed in, with the move ticket still waiting.
    await finishPendingMove(client)
    const account = await currentAccount(client)
    setState(account ? { status: 'signed-in', account } : { status: 'signed-out' })
  }, [client])

  useEffect(() => {
    let live = true
    const load = () => {
      void refresh().catch(() => live && setState({ status: 'signed-out' }))
    }
    load()
    // Supabase calls this inside its auth lock: load after it returns.
    const { data } = client.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT' || event === 'USER_UPDATED') setTimeout(load, 0)
    })
    return () => {
      live = false
      data.subscription.unsubscribe()
    }
  }, [client, refresh])

  return [state, refresh]
}

/**
 * Goes up by one whenever the browser's user changes from one to another, or
 * signs out (in this tab or another), but not on its first sign-in. The live
 * page keys its connection on it, so it connects again as the new user.
 */
export function useIdentityGeneration(client: SupabaseClient<Database>): number {
  const [generation, setGeneration] = useState(0)
  useEffect(() => {
    let current: string | null | undefined
    void client.auth.getSession().then(({ data }) => {
      current ??= data.session?.user.id ?? null
    })
    const { data } = client.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? null
      if (current && next !== current) setGeneration((g) => g + 1)
      current = next
    })
    return () => data.subscription.unsubscribe()
  }, [client])
  return generation
}
