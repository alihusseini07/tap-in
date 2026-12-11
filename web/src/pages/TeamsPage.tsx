import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useLocation } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import { createTeam, myTeams, TEAM_NAME_MAX, type Team } from '../lib/teams.ts'
import { useAccount } from '../lib/useAccount.ts'
import { signInPath } from './auth/next.ts'
import { WithSupabase } from './connection.tsx'
import { inlineCode, primaryButton, secondaryButton, textInput } from './home/styles.ts'
import Layout from './Layout.tsx'
import TeamSection from './teams/TeamSection.tsx'

const TITLE = 'Teams'

/**
 * Your teams (#84): make one, invite people with its link, see who's on it,
 * leave. Teammates can send each other a live session or a decision by name
 * from Claude Code. Signed out, it sends you to sign in and back.
 */
export default function TeamsPage() {
  return <WithSupabase title={TITLE}>{(client) => <TeamsView client={client} />}</WithSupabase>
}

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; teams: Team[] }

function TeamsView({ client }: { client: SupabaseClient<Database> }) {
  const [account] = useAccount(client)
  const location = useLocation()
  const joined = (location.state as { joined?: string } | null)?.joined ?? null
  const [state, setState] = useState<State>({ status: 'loading' })
  const [loads, setLoads] = useState(0)
  const signedIn = account.status === 'signed-in'

  useEffect(() => {
    if (!signedIn) return
    let live = true
    void myTeams(client).then((result) => {
      if (live) setState(result.ok ? { status: 'ready', teams: result.teams } : { status: 'failed' })
    })
    return () => {
      live = false
    }
  }, [client, loads, signedIn])
  const reload = () => setLoads((n) => n + 1)

  if (account.status === 'loading') {
    return (
      <Layout title={TITLE}>
        <p className="text-muted">Checking whether you're signed in…</p>
      </Layout>
    )
  }
  if (account.status === 'signed-out') return <Navigate to={signInPath('/teams')} replace />

  return (
    <Layout title={TITLE}>
      <p className="text-pretty text-muted">
        Teammates can send each other a live session or a decision by name from Claude Code:{' '}
        <code className={`${inlineCode} whitespace-nowrap`}>/tap-in:collaborate &lt;name&gt;</code> or{' '}
        <code className={`${inlineCode} whitespace-nowrap`}>/tap-in:ask-teammate &lt;name&gt;</code>. It shows on their{' '}
        <Link to="/" className="font-medium text-brand-text underline">
          home page
        </Link>
        .
      </p>
      {joined && (
        <p role="status" className="font-medium">
          You joined {joined}.
        </p>
      )}
      {state.status === 'loading' && <p className="text-muted">Loading your teams…</p>}
      {state.status === 'failed' && (
        <p className="text-pretty text-muted" role="alert">
          Couldn't load your teams.{' '}
          <button type="button" className="font-medium text-foreground underline" onClick={reload}>
            Try again
          </button>
        </p>
      )}
      {state.status === 'ready' && (
        <>
          {state.teams.length === 0 ? (
            <p className="pt-2 text-pretty">
              You're not on a team yet. Make one below, or open an invite link a teammate sent you.
            </p>
          ) : (
            <div className="divide-y divide-border">
              {state.teams.map((team) => (
                <TeamSection key={team.id} client={client} team={team} onChange={reload} />
              ))}
            </div>
          )}
          <NewTeam client={client} first={state.teams.length === 0} onCreated={reload} />
        </>
      )}
      <p className="pt-4">
        <Link to="/account" className={`${secondaryButton} inline-flex items-center`}>
          Your account
        </Link>
      </p>
    </Layout>
  )
}

function NewTeam({ client, first, onCreated }: { client: SupabaseClient<Database>; first: boolean; onCreated: () => void }) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!name.trim()) {
      setError('Enter a name for the team.')
      input.current?.focus()
      return
    }
    setBusy(true)
    setError(null)
    const result = await createTeam(client, name)
    setBusy(false)
    if (!result.ok) {
      setError(result.reason === 'bad-name' ? `Use 1 to ${TEAM_NAME_MAX} characters.` : "Couldn't make the team. Check your connection and try again.")
      input.current?.focus()
      return
    }
    setName('')
    onCreated()
  }

  return (
    <section aria-labelledby="new-team-heading" className="space-y-3 border-t border-border py-8">
      <h2 id="new-team-heading" className="text-lg font-semibold text-brand-text">
        {first ? 'Make a team' : 'New team'}
      </h2>
      <form onSubmit={(e) => void submit(e)} className="space-y-3" noValidate>
        <label className="block">
          <span className="font-medium">Team name</span>
          <input
            ref={input}
            name="team-name"
            className={textInput}
            value={name}
            maxLength={TEAM_NAME_MAX}
            autoComplete="off"
            placeholder="e.g. Design"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'new-team-error' : undefined}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        {error && (
          <p id="new-team-error" role="alert" className="text-sm font-medium text-danger-text">
            {error}
          </p>
        )}
        <button type="submit" className={primaryButton} disabled={busy}>
          {busy ? 'Making the team…' : 'Create team'}
        </button>
      </form>
    </section>
  )
}
