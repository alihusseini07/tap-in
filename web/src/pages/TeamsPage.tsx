import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Link, Navigate, useLocation, useSearchParams } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import { createTeam, myTeams, TEAM_NAME_MAX, type Team } from '../lib/teams.ts'
import { useAccount } from '../lib/useAccount.ts'
import { signInPath } from './auth/next.ts'
import { WithSupabase } from './connection.tsx'
import { inlineCode, primaryButton, quietButton, textInput } from './ui/styles.ts'
import Layout from './Layout.tsx'
import { Icon } from './session/icons.tsx'
import Modal from './ui/Modal.tsx'
import TeamSection from './teams/TeamSection.tsx'

const TITLE = 'Teams'

/**
 * Your teams (#84; Ali, Dec 11: team tabs, then the open team's members):
 * a team is a group of people, like a project team, each with a role.
 * Teammates send each other live sessions and decisions from Claude Code, by
 * name or to a whole team (#71 removed roles from sending). `?team=<id>` keeps the open tab. Signed out, it sends you to
 * sign in and back.
 */
export default function TeamsPage() {
  return <WithSupabase title={TITLE}>{(client) => <TeamsView client={client} />}</WithSupabase>
}

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; teams: Team[] }

function TeamsView({ client }: { client: SupabaseClient<Database> }) {
  const [account] = useAccount(client)
  const location = useLocation()
  const joined = (location.state as { joined?: string } | null)?.joined ?? null
  const [params, setParams] = useSearchParams()
  const [state, setState] = useState<State>({ status: 'loading' })
  const [loads, setLoads] = useState(0)
  const [creating, setCreating] = useState(false)
  const signedIn = account.status === 'signed-in'
  const tabs = useRef<(HTMLButtonElement | null)[]>([])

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
      <Layout title={TITLE} nav medium>
        <p className="text-muted">Loading your teams…</p>
      </Layout>
    )
  }
  if (account.status === 'signed-out') return <Navigate to={signInPath('/teams')} replace />

  const teams = state.status === 'ready' ? state.teams : []
  const openId = teams.some((t) => t.id === params.get('team')) ? params.get('team') : (teams[0]?.id ?? null)
  const open = teams.find((t) => t.id === openId) ?? null
  const select = (id: string) => setParams({ team: id }, { replace: true })

  // Arrow keys move between tabs (the tabs pattern).
  const onTabKey = (event: KeyboardEvent, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step || teams.length < 2) return
    event.preventDefault()
    const next = (index + step + teams.length) % teams.length
    select(teams[next]!.id)
    tabs.current[next]?.focus()
  }

  return (
    <Layout title={TITLE} nav medium>
      {/* By a teammate's or a team's name, never a role (#71; reworded in #87). */}
      <p className="text-pretty text-muted">
        Send your live session or a decision from Claude Code to a teammate or a whole team, by name:{' '}
        <code className={`${inlineCode} whitespace-nowrap`}>/tap-in:collaborate &lt;name&gt;</code> or{' '}
        <code className={`${inlineCode} whitespace-nowrap`}>/tap-in:ask-teammate Design</code>. It shows on their{' '}
        <Link to="/" className="font-medium text-brand-text underline">
          dashboard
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
      {state.status === 'ready' && teams.length === 0 && (
        <div className="mt-6 flex flex-col items-start gap-3 border-y border-border py-8">
          <span aria-hidden className="flex size-10 items-center justify-center rounded-control bg-brand-soft text-brand-text">
            <Icon name="users" className="size-5" />
          </span>
          <h2 className="text-lg font-semibold">Make your first team</h2>
          <p className="text-pretty text-muted">
            A team is the people you work with, like a project's designer, lead dev and developers. Or open an invite a
            teammate sent you.
          </p>
          <button type="button" className={primaryButton} onClick={() => setCreating(true)}>
            Create a team
          </button>
        </div>
      )}
      {state.status === 'ready' && teams.length > 0 && (
        <>
          <div className="mt-4 flex flex-col border-b border-border sm:flex-row sm:items-end sm:gap-2">
            {/* On phones the tabs wrap, so none hides past the edge (clean-ui review). */}
            <div role="tablist" aria-label="Your teams" className="-mb-px flex min-w-0 flex-1 flex-wrap gap-1 sm:flex-nowrap sm:overflow-x-auto">
              {teams.map((team, index) => {
                const selected = team.id === openId
                return (
                  <button
                    key={team.id}
                    ref={(el) => {
                      tabs.current[index] = el
                    }}
                    type="button"
                    role="tab"
                    id={`tab-${team.id}`}
                    aria-selected={selected}
                    aria-controls={`panel-${team.id}`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => select(team.id)}
                    onKeyDown={(e) => onTabKey(e, index)}
                    className={`min-h-11 shrink-0 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors duration-150 ${
                      selected ? 'border-brand text-foreground' : 'border-transparent text-muted hover:text-foreground'
                    }`}
                  >
                    {team.name}
                  </button>
                )
              })}
            </div>
            {/* On phones it sits above the tabs, so they keep the full width. */}
            <button
              type="button"
              className={`${quietButton} order-first mb-0.5 inline-flex shrink-0 items-center gap-1.5 self-end text-sm sm:order-none sm:self-auto`}
              onClick={() => setCreating(true)}
            >
              <Icon name="plus" className="size-4" />
              New team
            </button>
          </div>
          {open && (
            <div role="tabpanel" id={`panel-${open.id}`} aria-labelledby={`tab-${open.id}`} className="pt-6">
              <TeamSection key={open.id} client={client} team={open} onChange={reload} />
            </div>
          )}
        </>
      )}
      <NewTeamDialog
        client={client}
        open={creating}
        onClose={() => setCreating(false)}
        onCreated={(id) => {
          setCreating(false)
          select(id)
          reload()
        }}
      />
    </Layout>
  )
}

function NewTeamDialog({
  client,
  open,
  onClose,
  onCreated,
}: {
  client: SupabaseClient<Database>
  open: boolean
  onClose: () => void
  onCreated: (teamId: string) => void
}) {
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const inputId = useId()

  const close = () => {
    setName('')
    setError(null)
    onClose()
  }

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
    onCreated(result.teamId)
  }

  return (
    <Modal open={open} title="New team" description="You'll be its owner, and can invite people once it's made." onClose={close} busy={busy}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
        <div>
          <label htmlFor={inputId} className="text-sm font-medium">
            Team name
          </label>
          <input
            ref={input}
            id={inputId}
            name="team-name"
            autoComplete="off"
            maxLength={TEAM_NAME_MAX}
            className={textInput}
            value={name}
            aria-invalid={error ? true : undefined}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium text-danger-text">
            {error}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={quietButton} onClick={close} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={primaryButton} disabled={busy}>
            {busy ? 'Making the team…' : 'Create team'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
