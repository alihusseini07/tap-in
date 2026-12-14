import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState, type RefCallback } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import { inviteInfo, joinTeam, type Invite } from '../lib/teams.ts'
import { useAccount } from '../lib/useAccount.ts'
import { signInPath } from './auth/next.ts'
import { WithSupabase } from './connection.tsx'
import { primaryButton, secondaryButton } from './ui/styles.ts'
import Layout from './Layout.tsx'

const TITLE = 'Join a team'

/** Moves focus to a message that replaced the button that was pressed, so it isn't lost. */
const focusOnMount: RefCallback<HTMLElement> = (element) => element?.focus()

/**
 * A team's invite link (#84): sign in if needed, then "Join <team>?". Links
 * are the only invites (Ali, Dec 10). Joining goes to /teams.
 */
export default function JoinTeamPage() {
  return <WithSupabase title={TITLE}>{(client) => <JoinView client={client} />}</WithSupabase>
}

type State = { status: 'loading' } | { status: 'gone' } | { status: 'failed' } | { status: 'ready'; invite: Invite }

function JoinView({ client }: { client: SupabaseClient<Database> }) {
  const { token = '' } = useParams()
  const [account] = useAccount(client)
  const navigate = useNavigate()
  const [state, setState] = useState<State>({ status: 'loading' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const signedIn = account.status === 'signed-in'
  // The signed-in top bar once the account is known (#87); signed out, it redirects to sign in.
  const nav = signedIn ? true : null

  useEffect(() => {
    if (!signedIn) return
    let live = true
    void inviteInfo(client, token).then((result) => {
      if (!live) return
      if (result.ok) setState({ status: 'ready', invite: result.invite })
      else setState({ status: result.reason === 'gone' ? 'gone' : 'failed' })
    })
    return () => {
      live = false
    }
  }, [client, token, signedIn])

  if (account.status === 'signed-out') return <Navigate to={signInPath(`/join/${token}`)} replace />
  if (account.status === 'loading' || state.status === 'loading') {
    return (
      <Layout nav={nav} title={TITLE}>
        <p className="text-muted">Checking the invite…</p>
      </Layout>
    )
  }
  if (state.status === 'gone') {
    return (
      <Layout nav={nav} title="This invite link doesn't work">
        <p className="text-pretty">It was reset, or its team no longer exists. Ask a teammate for the team's new link.</p>
        <p className="pt-2">
          <Link to="/teams" className={`${secondaryButton} inline-flex items-center`}>
            Go to Teams
          </Link>
        </p>
      </Layout>
    )
  }
  if (state.status === 'failed') {
    return (
      <Layout nav={nav} title={TITLE}>
        <p className="text-pretty" role="alert">
          Couldn't check the invite. Check your connection and reload the page.
        </p>
      </Layout>
    )
  }

  const { invite } = state
  if (invite.alreadyMember) {
    return (
      <Layout nav={nav} title={`You're on ${invite.teamName}`}>
        <p className="text-pretty">This invite is for a team you're already on.</p>
        <p className="pt-2">
          <Link to="/teams" className={`${primaryButton} inline-flex items-center`}>
            Go to Teams
          </Link>
        </p>
      </Layout>
    )
  }

  const join = async () => {
    setBusy(true)
    setError(null)
    const result = await joinTeam(client, token)
    setBusy(false)
    if (result.ok) return navigate('/teams', { replace: true, state: { joined: invite.teamName } })
    if (result.reason === 'gone') return setState({ status: 'gone' })
    setError("Couldn't join. Check your connection and try again.")
  }

  const others = invite.memberCount === 1 ? '1 member' : `${invite.memberCount} members`
  return (
    <Layout nav={nav} title={`Join ${invite.teamName}?`}>
      <p className="text-pretty">
        {invite.ownerName ? `${invite.ownerName}'s team, ${others}.` : `A team of ${others}.`} Teammates see each
        other's names and can send each other live sessions and decisions from Claude Code by name.
      </p>
      <p className="text-pretty text-muted">
        Join only if you know who sent you this link. You can leave the team at any time.
      </p>
      {error && (
        <p ref={focusOnMount} tabIndex={-1} role="alert" className="text-sm font-medium text-danger-text outline-none">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-3 pt-2">
        <button type="button" className={primaryButton} disabled={busy} onClick={() => void join()}>
          {busy ? 'Joining…' : `Join ${invite.teamName}`}
        </button>
        <Link to="/" className={`${secondaryButton} inline-flex items-center`}>
          Not now
        </Link>
      </div>
    </Layout>
  )
}
