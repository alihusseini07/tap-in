import { Link } from 'react-router'
import type { DashSession } from '../../lib/dashboard.ts'
import type { Teammate, TeammatesState } from '../../lib/teammates.ts'
import { Initials } from '../session/Avatar.tsx'

/**
 * The issue's "Collaborators" (#60; Ali, Dec 12): the people on your teams,
 * and which of your live sessions each is watching now (#15's presence).
 * Watching first. Its own column on wide screens.
 */
export default function Teammates({
  state,
  watching,
  className = '',
}: {
  state: TeammatesState
  watching: Map<string, DashSession[]>
  className?: string
}) {
  const teammates = state.status === 'ready' ? state.teammates : []
  const ordered = [...teammates].sort((a, b) => Number(watching.has(b.userId)) - Number(watching.has(a.userId)))

  return (
    <section aria-labelledby="teammates-heading" className={`space-y-3 ${className}`}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="teammates-heading" className="flex items-baseline gap-2 text-base font-semibold">
          Teammates
          {teammates.length > 0 && <span className="text-sm font-normal text-muted tabular-nums">{teammates.length}</span>}
        </h2>
        <Link to="/teams" className="text-sm font-medium text-brand-text hover:underline">
          Manage teams
        </Link>
      </div>
      {state.status === 'loading' ? (
        <p className="text-sm text-muted">Loading your teammates…</p>
      ) : state.status === 'failed' ? (
        <p className="text-sm text-pretty text-muted">Couldn't load your teammates. They'll show when you come back to this tab.</p>
      ) : teammates.length === 0 ? (
        <p className="rounded-card border border-dashed border-border p-5 text-pretty text-muted">
          {state.onATeam ? 'Nobody else is on your teams yet. ' : "You're not on a team yet. "}
          <Link to="/teams" className="font-medium text-brand-text underline">
            {state.onATeam ? 'Invite a teammate' : 'Make a team'}
          </Link>{' '}
          to send them sessions and decisions by name.
        </p>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {ordered.map((teammate) => (
              <TeammateRow key={teammate.userId} teammate={teammate} sessions={watching.get(teammate.userId) ?? []} />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

/** How many team pills a row shows before "+N". */
const PILLS = 2

function TeammateRow({ teammate, sessions }: { teammate: Teammate; sessions: DashSession[] }) {
  const shown = teammate.teams.slice(0, PILLS)
  const rest = teammate.teams.slice(PILLS)
  return (
    <li className="flex items-start gap-3 py-2.5">
      <span className="relative shrink-0">
        <Initials name={teammate.name} className={sessions.length ? 'border border-brand/70' : ''} />
        {sessions.length > 0 && (
          <span aria-hidden className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full border-2 border-background bg-success" />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium" title={teammate.name}>
          {teammate.name}
        </span>
        {sessions.length > 0 && (
          <span className="block text-sm break-words text-muted">
            Watching{' '}
            {sessions.map((session, i) => (
              <span key={session.id}>
                {i > 0 && ', '}
                <Link to={session.path} className="font-mono text-brand-text hover:underline">
                  {session.project ?? 'a session'}
                </Link>
              </span>
            ))}
          </span>
        )}
        {/* A pill per team you share, with their role on it (Ali, Dec 12). */}
        <span className="mt-1.5 flex flex-wrap gap-1.5">
          {shown.map((team) => (
            <Link
              key={team.id}
              to={`/teams?team=${team.id}`}
              className="inline-flex max-w-full items-center gap-1 rounded-full border border-border px-2 py-0.5 text-xs text-muted transition-colors duration-150 hover:border-brand-border hover:text-foreground"
            >
              <span className="truncate font-medium text-foreground">{team.name}</span>
              {team.role && (
                <>
                  <span aria-hidden>·</span>
                  <span className="truncate">{team.role}</span>
                </>
              )}
            </Link>
          ))}
          {rest.length > 0 && (
            <span
              title={rest.map((t) => (t.role ? `${t.name} · ${t.role}` : t.name)).join(', ')}
              className="inline-flex items-center rounded-full bg-fill px-2 py-0.5 text-xs text-muted tabular-nums"
            >
              +{rest.length} <span className="sr-only">more: {rest.map((t) => t.name).join(', ')}</span>
            </span>
          )}
        </span>
      </span>
    </li>
  )
}
