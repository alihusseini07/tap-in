import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { Database } from '../../lib/database.types.ts'
import { leaveTeam, myTeams, type Team } from '../../lib/teams.ts'
import { Icon } from '../session/icons.tsx'
import ConfirmDialog from '../ui/ConfirmDialog.tsx'
import { dangerButton, quietButton, secondaryButton } from '../ui/styles.ts'

/**
 * The account page's Teams (#84; Ali, Dec 11): your teams as small cards,
 * each opening its tab on /teams, with Leave after a confirm. Deleting a
 * team stays on /teams, for its owner.
 */
export default function AccountTeams({ client }: { client: SupabaseClient<Database> }) {
  const [teams, setTeams] = useState<Team[] | null | 'failed'>(null)
  const [loads, setLoads] = useState(0)
  const [leaving, setLeaving] = useState<Team | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void myTeams(client).then((result) => {
      if (live) setTeams(result.ok ? result.teams : 'failed')
    })
    return () => {
      live = false
    }
  }, [client, loads])

  const leave = async () => {
    if (!leaving) return
    setBusy(true)
    setError(null)
    const result = await leaveTeam(client, leaving.id)
    setBusy(false)
    if (!result.ok) return setError("Couldn't leave the team. Check your connection and try again.")
    setLeaving(null)
    setLoads((n) => n + 1)
  }

  return (
    <section aria-labelledby="teams-heading" className="space-y-4 py-8">
      <div className="flex items-center justify-between gap-3">
        <h2 id="teams-heading" className="text-lg font-semibold text-brand-text">
          Teams
        </h2>
        <Link to="/teams" className={`${secondaryButton} inline-flex items-center`}>
          Manage teams
        </Link>
      </div>
      <p className="text-pretty text-muted">
        Teammates can send each other live sessions and decisions from Claude Code, by name or to a whole team.
      </p>
      {teams === null ? (
        <p className="text-muted">Loading your teams…</p>
      ) : teams === 'failed' ? (
        <p className="text-muted" role="alert">
          Couldn't load your teams.{' '}
          <button type="button" className="font-medium text-foreground underline" onClick={() => setLoads((n) => n + 1)}>
            Try again
          </button>
        </p>
      ) : teams.length === 0 ? (
        <p className="text-pretty text-muted">
          You're not on a team yet.{' '}
          <Link to="/teams" className="font-medium text-brand-text underline">
            Make one
          </Link>
          , or open an invite a teammate sent you.
        </p>
      ) : (
        // Full-width rows, as the linked Claude Code are (#87).
        <ul className="divide-y divide-border border-y border-border">
          {teams.map((team) => {
            const me = team.members.find((m) => m.isMe)
            const members = team.members.length === 1 ? '1 member' : `${team.members.length} members`
            const details = [members, me?.role, team.mine ? 'Owner' : null].filter(Boolean).join(' · ')
            return (
              <li key={team.id} className="flex items-center gap-3 py-3">
                <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand-text">
                  <Icon name="users" className="size-4" />
                </span>
                <Link to={`/teams?team=${team.id}`} className="min-w-0 flex-1 rounded-control">
                  <span className="block truncate font-medium">{team.name}</span>
                  <span className="block truncate text-sm text-muted">{details}</span>
                </Link>
                {/* Manage on /teams, and Leave beside it, which asks first (#87, Ali, Dec 13). */}
                <Link
                  to={`/teams?team=${team.id}`}
                  className={`${quietButton} inline-flex shrink-0 items-center`}
                  aria-label={`Manage ${team.name}`}
                >
                  Manage
                </Link>
                <button
                  type="button"
                  className={`${dangerButton} shrink-0 px-3 text-sm`}
                  aria-label={`Leave ${team.name}`}
                  onClick={() => setLeaving(team)}
                >
                  Leave
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <ConfirmDialog
        open={!!leaving}
        title={leaving ? `Leave ${leaving.name}?` : 'Leave?'}
        confirmLabel={busy ? 'Leaving…' : 'Leave team'}
        cancelLabel="Stay"
        busy={busy}
        error={error}
        onCancel={() => {
          setLeaving(null)
          setError(null)
        }}
        onConfirm={() => void leave()}
      >
        <p className="text-pretty">
          {leaving?.members.length === 1
            ? 'You’re its last member, so the team is deleted.'
            : 'You stop seeing its members, and they can’t send you sessions or decisions by name. You can join again with an invite.'}
        </p>
      </ConfirmDialog>
    </section>
  )
}
