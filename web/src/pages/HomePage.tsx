import type { SupabaseClient } from '@supabase/supabase-js'
import { Link } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import { getSupabase } from '../lib/supabase.ts'
import { useAccount } from '../lib/useAccount.ts'
import SentToYou from './home/SentToYou.tsx'
import { primaryButton, secondaryButton } from './home/styles.ts'
import Layout from './Layout.tsx'

// The home page. Signed out, a placeholder until its own ticket (#91).
// Signed in, team invites and what teammates sent you (#84), until #60 makes it the dashboard.
export default function HomePage() {
  const client = getSupabase()
  if ('missing' in client) return <SignedOut showSignIn={false} />
  return <HomeFor client={client} />
}

function HomeFor({ client }: { client: SupabaseClient<Database> }) {
  const [state] = useAccount(client)
  if (state.status === 'loading') {
    return (
      <Layout title="Tap In">
        <p className="text-muted">Checking whether you're signed in…</p>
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
  return <SignedOut showSignIn />
}

function SignedOut({ showSignIn }: { showSignIn: boolean }) {
  return (
    <Layout title="Multiplayer for Claude Code">
      <p className="text-pretty">
        Open a link from a teammate to watch their Claude Code session live, steer it, or answer a decision. Links work
        without an account.
      </p>
      {showSignIn && (
        <div className="pt-4">
          <Link to="/sign-in" className={`${primaryButton} inline-flex items-center`}>
            Sign in
          </Link>
        </div>
      )}
    </Layout>
  )
}
