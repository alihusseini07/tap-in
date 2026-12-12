import type { SupabaseClient } from '@supabase/supabase-js'
import { Link } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import { getSupabase } from '../lib/supabase.ts'
import { useAccount } from '../lib/useAccount.ts'
import SentToYou from './home/SentToYou.tsx'
import { secondaryButton } from './home/styles.ts'
import Landing from './landing/Landing.tsx'
import Layout from './Layout.tsx'

// The home page. Signed out, what Tap In is (#91, landing/).
// Signed in, team invites and what teammates sent you (#84), until #60 makes it the dashboard.
export default function HomePage() {
  const client = getSupabase()
  if ('missing' in client) return <Landing showSignIn={false} />
  return <HomeFor client={client} />
}

function HomeFor({ client }: { client: SupabaseClient<Database> }) {
  const [state] = useAccount(client)
  if (state.status === 'loading') {
    return (
      <Layout title="Tap In">
        <p className="text-muted">Loading…</p>
      </Layout>
    )
  }
  if (state.status === 'signed-in') {
    return (
      <Layout title="Home">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-pretty text-muted">Team invites, and what teammates sent you while they're sharing.</p>
          <div className="flex gap-2">
            <Link to="/teams" className={`${secondaryButton} inline-flex items-center`}>
              Teams
            </Link>
            <Link to="/account" className={`${secondaryButton} inline-flex items-center`}>
              Account
            </Link>
          </div>
        </div>
        <div className="pt-4">
          <SentToYou client={client} />
        </div>
      </Layout>
    )
  }
  return <Landing showSignIn />
}
