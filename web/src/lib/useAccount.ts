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
