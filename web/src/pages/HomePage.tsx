import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '../lib/database.types.ts'
import { getSupabase } from '../lib/supabase.ts'
import { useAccount } from '../lib/useAccount.ts'
import Dashboard from './home/Dashboard.tsx'
import { useNow } from './session/useNow.ts'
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
  const now = useNow(60_000)
  if (state.status === 'loading') {
    return (
      <Layout title="Tap In">
        <p className="text-muted">Loading…</p>
      </Layout>
    )
  }
  if (state.status === 'signed-in') {
    return (
      // Teams and Account are in the top bar (Ali, Dec 12).
      <Layout title={greeting(state.account.name, new Date(now))} nav wide large>
        <Dashboard client={client} />
      </Layout>
    )
  }
  return <Landing showSignIn />
}

/** "Good evening, Noor": the dashboard's heading (Ali, Dec 12), by the viewer's clock and first name. */
function greeting(name: string | null, now: Date): string {
  const hour = now.getHours()
  const part = hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'
  const first = name?.trim().split(/\s+/)[0]
  return first ? `Good ${part}, ${first}` : `Good ${part}`
}
