// What the live page (#13, which /d/ links open too since #50) needs around
// its connection: the Supabase settings check, and the messages for connecting,
// a link that doesn't work, and errors.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { ReactNode } from 'react'
import type { Database } from '../lib/database.types.ts'
import type { LiveState } from '../lib/liveSession.ts'
import { getSupabase } from '../lib/supabase.ts'
import Layout from './Layout.tsx'

/** The viewer's name, remembered in this browser (#13). */
export const NAME_KEY = 'tap-in:viewer-name'

/** Renders `children` with the client, or says which settings are missing. */
export function WithSupabase({
  title,
  children,
}: {
  title: string
  children: (client: SupabaseClient<Database>) => ReactNode
}) {
  const supabase = getSupabase()
  if ('missing' in supabase) {
    return (
      <Layout title={title}>
        <p>This page isn't set up yet: {supabase.missing.join(' and ')} missing.</p>
      </Layout>
    )
  }
  return children(supabase)
}

/** The message for connecting, a link that doesn't work, or an error; null otherwise. */
export function ConnectionMessage({ state }: { state: LiveState }) {
  switch (state.status) {
    case 'connecting':
      return <p className="text-muted">Connecting…</p>
    case 'invalid-link':
      return <p>This link doesn't work. It may have been turned off.</p>
    case 'error':
      return (
        <p>
          Something went wrong: {state.error}.{' '}
          <button type="button" className="underline" onClick={() => window.location.reload()}>
            Try again
          </button>
        </p>
      )
    default:
      return null
  }
}
