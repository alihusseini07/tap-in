import type { SupabaseClient } from '@supabase/supabase-js'
import { Link } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import { getSupabase } from '../lib/supabase.ts'
import { useAccount } from '../lib/useAccount.ts'
import Dashboard from './home/Dashboard.tsx'
import Invitations from './home/Invitations.tsx'
import { secondaryButton } from './home/styles.ts'
import Landing from './landing/Landing.tsx'
import Layout from './Layout.tsx'

// The home page. Signed out, what Tap In is (#91, landing/).
// Signed in, the dashboard (#60): team invites (#84), what needs you, and your
// live sessions with who's watching, kept live.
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
          <p className="text-pretty text-muted">What needs you, and the live sessions you're in, as they happen.</p>
          <div className="flex gap-2">
            <Link to="/teams" className={`${secondaryButton} inline-flex items-center`}>
              Teams
            </Link>
            <Link to="/account" className={`${secondaryButton} inline-flex items-center`}>
              Account
            </Link>
          </div>
        </div>
        <div className="space-y-10 pt-4">
          <Invitations client={client} />
          <Dashboard client={client} />
        </div>
      </Layout>
    )
  }
  return <Landing showSignIn />
}
