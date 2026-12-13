import type { SupabaseClient } from '@supabase/supabase-js'
import type { ReactNode } from 'react'
import type { Database } from '../lib/database.types.ts'
import { getSupabase } from '../lib/supabase.ts'
import { useAccount } from '../lib/useAccount.ts'

/**
 * For the pages anyone can read (How to use, What Tap In does; #60): renders
 * `children(true)` once there's a signed-in account, so its top bar can show
 * the signed-in pages' links, and `children(false)` otherwise (signed out,
 * still loading, or no Supabase settings, as in tests).
 */
export default function SignedInAware({ children }: { children: (signedIn: boolean) => ReactNode }) {
  const client = getSupabase()
  if ('missing' in client) return children(false)
  return <WithAccount client={client}>{children}</WithAccount>
}

function WithAccount({ client, children }: { client: SupabaseClient<Database>; children: (signedIn: boolean) => ReactNode }) {
  const [account] = useAccount(client)
  return children(account.status === 'signed-in')
}
