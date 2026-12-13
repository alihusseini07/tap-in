import type { SupabaseClient } from '@supabase/supabase-js'
import type { ReactNode } from 'react'
import type { Database } from '../lib/database.types.ts'
import { getSupabase } from '../lib/supabase.ts'
import { useAccount } from '../lib/useAccount.ts'

/**
 * For the pages anyone can read (How to use, What Tap In does; #60): renders
 * `children(true)` once there's a signed-in account, so its top bar can show
 * the signed-in pages' links, `children(false)` signed out (or with no
 * Supabase settings, as in tests), and `children(null)` while it's not known
 * yet, so the bar doesn't change under the reader (the review).
 */
export default function SignedInAware({ children }: { children: (signedIn: boolean | null) => ReactNode }) {
  const client = getSupabase()
  if ('missing' in client) return children(false)
  return <WithAccount client={client}>{children}</WithAccount>
}

function WithAccount({ client, children }: { client: SupabaseClient<Database>; children: (signedIn: boolean | null) => ReactNode }) {
  const [account] = useAccount(client)
  return children(account.status === 'loading' ? null : account.status === 'signed-in')
}
