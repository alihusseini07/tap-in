import type { SupabaseClient } from '@supabase/supabase-js'
import { Navigate, useLocation, useNavigate } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import { useAccount } from '../lib/useAccount.ts'
import { signInPath } from './auth/next.ts'
import { WithSupabase } from './connection.tsx'
import Account from './home/Account.tsx'
import Layout from './Layout.tsx'

/**
 * Settings (#59, renamed from Account in #117): the account's name, its
 * linked Claude Code, what viewers can do, Claude Code's settings, teams,
 * and signing out. Signed out, it sends you to sign in and back.
 */
export default function AccountPage() {
  return <WithSupabase title="Settings">{(client) => <AccountView client={client} />}</WithSupabase>
}

/**
 * #117: /account was this page until it became /settings. Old links and
 * bookmarks land here; the query, hash and router state (sign-in's `moved`)
 * come along.
 */
export function AccountRedirect() {
  const location = useLocation()
  return <Navigate to={{ pathname: '/settings', search: location.search, hash: location.hash }} state={location.state} replace />
}

function AccountView({ client }: { client: SupabaseClient<Database> }) {
  const [state, refresh] = useAccount(client)
  const navigate = useNavigate()
  // A one-time line from signing in: how many of this browser's joins came along.
  const location = useLocation()
  const moved = (location.state as { moved?: number } | null)?.moved ?? 0
  const notice =
    moved > 0
      ? `The ${moved === 1 ? 'session' : `${moved} sessions`} you joined in this browser ${moved === 1 ? 'is' : 'are'} now in your account.`
      : null

  if (state.status === 'loading') {
    return (
      <Layout title="Settings" nav>
        <p className="text-muted">Checking whether you're signed in…</p>
      </Layout>
    )
  }
  if (state.status === 'signed-out') return <Navigate to={signInPath('/settings')} replace />

  return (
    // The page's own title sits with its categories (#87), so the layout adds none.
    <Layout title="Settings" nav wide bare>
      <Account
        client={client}
        account={state.account}
        notice={notice}
        onChange={refresh}
        onSignOut={() => navigate('/sign-in', { replace: true, state: { signedOut: true } })}
      />
    </Layout>
  )
}
