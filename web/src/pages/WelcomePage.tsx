import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { Link, Navigate, useNavigate } from 'react-router'
import { agreedVersion, listDevices } from '../lib/account.ts'
import type { Database } from '../lib/database.types.ts'
import { useAccount } from '../lib/useAccount.ts'
import SetupSteps from './agree/SetupSteps.tsx'
import AuthFrame from './auth/AuthFrame.tsx'
import { signInPath } from './auth/next.ts'
import { WithSupabase } from './connection.tsx'
import { settingsPath } from './home/settingsSections.ts'
import { primaryButton } from './ui/styles.ts'

const TITLE = 'Set up Tap In'

/**
 * /welcome (#98): a new account's setup, right after signing up (SignInPage
 * sends it here; Ali, Dec 11: the first sign-in only), or opened by hand.
 * Agree, install, connect, try it; Skip goes to the Settings page, which has
 * the same steps for later.
 */
export default function WelcomePage() {
  return <WithSupabase title={TITLE}>{(client) => <Welcome client={client} />}</WithSupabase>
}

type Setup = { agreed: number | null; linked: boolean }

function Welcome({ client }: { client: SupabaseClient<Database> }) {
  const [account] = useAccount(client)
  const [setup, setSetup] = useState<Setup | null>(null)
  const navigate = useNavigate()
  const signedIn = account.status === 'signed-in'

  useEffect(() => {
    if (!signedIn) return
    let live = true
    void Promise.all([agreedVersion(client), listDevices(client)]).then(([agreed, devices]) => {
      // A failed read shows the step again: agreeing twice changes nothing.
      if (live) setSetup({ agreed: agreed.ok ? agreed.version : null, linked: (devices?.length ?? 0) > 0 })
    })
    return () => {
      live = false
    }
  }, [client, signedIn])

  if (account.status === 'signed-out') return <Navigate to={signInPath('/welcome')} replace />
  if (account.status === 'loading' || !setup) {
    return (
      // Wide already, so the page doesn't jump when the steps arrive (clean-ui review).
      <AuthFrame wide title={TITLE}>
        <p className="text-muted">Checking what's set up…</p>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame
      wide
      title={TITLE}
      subtitle="Share your Claude Code sessions live, and ask teammates for decisions. Only hosts need this: links from teammates work without it."
    >
      <SetupSteps
        client={client}
        userId={account.account.userId}
        agreed={setup.agreed}
        linked={setup.linked}
        onSkip={() => navigate(settingsPath('claude-code'))}
        finish={
          <Link to={settingsPath('claude-code')} className={`${primaryButton} inline-flex items-center`}>
            Go to Settings
          </Link>
        }
      />
    </AuthFrame>
  )
}
