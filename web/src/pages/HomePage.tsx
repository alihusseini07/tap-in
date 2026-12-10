import type { SupabaseClient } from '@supabase/supabase-js'
import { useState } from 'react'
import type { Database } from '../lib/database.types.ts'
import { useAccount } from '../lib/useAccount.ts'
import { WithSupabase } from './connection.tsx'
import Account from './home/Account.tsx'
import SignIn from './home/SignIn.tsx'
import Layout from './Layout.tsx'

// The home page (#59): what Tap In is and an optional sign-in, or, signed in,
// the account. #84 adds what was sent to you; #60 makes it the dashboard.
export default function HomePage() {
  return <WithSupabase title="Multiplayer for Claude Code">{(client) => <Home client={client} />}</WithSupabase>
}

function Home({ client }: { client: SupabaseClient<Database> }) {
  const [state, refresh] = useAccount(client)
  // One line about what just happened: the joins that came along, or signing out.
  const [notice, setNotice] = useState<string | null>(null)

  if (state.status === 'loading') {
    return (
      <Layout title="Multiplayer for Claude Code">
        <p className="text-muted">Checking whether you're signed in…</p>
      </Layout>
    )
  }

  if (state.status === 'signed-in') {
    return (
      <Layout title={state.account.name ?? 'Your account'}>
        <Account
          client={client}
          account={state.account}
          notice={notice}
          onChange={refresh}
          onSignOut={() => {
            setNotice('You signed out of this browser.')
            void refresh()
          }}
        />
      </Layout>
    )
  }

  return (
    <Layout title="Multiplayer for Claude Code">
      <p role="status" className="font-medium empty:hidden">
        {notice}
      </p>
      <p className="text-pretty">
        Open a link from a teammate to watch their Claude Code session live, steer it, or answer a decision. Links work
        without an account.
      </p>
      <section aria-labelledby="sign-in-heading" className="mt-10 space-y-3 border-t border-border pt-8">
        <h2 id="sign-in-heading" className="text-lg font-semibold">
          Sign in
        </h2>
        <p className="text-pretty text-muted">
          With an account, the sessions you join follow you to any browser, and the sessions you share from Claude Code
          show as yours. New here? The same code makes your account.
        </p>
        <SignIn
          client={client}
          onSignedIn={(moved) => {
            setNotice(
              moved === 0
                ? null
                : `The ${moved === 1 ? 'session' : `${moved} sessions`} you joined in this browser ${moved === 1 ? 'is' : 'are'} now in your account.`,
            )
            void refresh()
          }}
        />
      </section>
    </Layout>
  )
}
