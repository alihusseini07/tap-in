import { Link } from 'react-router'
import { getSupabase } from '../lib/supabase.ts'
import { useAccount } from '../lib/useAccount.ts'
import { primaryButton, secondaryButton } from './home/styles.ts'
import Layout from './Layout.tsx'

// The home page: a placeholder until its own ticket (Ali, Dec 10). Signing in
// is /sign-in, and the account /account (#59).
export default function HomePage() {
  return (
    <Layout title="Multiplayer for Claude Code">
      <p className="text-pretty">
        Open a link from a teammate to watch their Claude Code session live, steer it, or answer a decision. Links work
        without an account.
      </p>
      <AccountLink />
    </Layout>
  )
}

function AccountLink() {
  const client = getSupabase()
  if ('missing' in client) return null
  return <AccountLinkFor client={client} />
}

function AccountLinkFor({ client }: { client: Exclude<ReturnType<typeof getSupabase>, { missing: string[] }> }) {
  const [state] = useAccount(client)
  if (state.status === 'loading') return null
  return (
    <div className="pt-4">
      {state.status === 'signed-in' ? (
        <Link to="/account" className={`${secondaryButton} inline-flex items-center`}>
          Your account
        </Link>
      ) : (
        <Link to="/sign-in" className={`${primaryButton} inline-flex items-center`}>
          Sign in
        </Link>
      )}
    </div>
  )
}
