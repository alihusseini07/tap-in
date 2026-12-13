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
  if (state.status === 'loading') return null
  const teammates = state.status === 'ready' ? state.teammates : []
  const ordered = [...teammates].sort((a, b) => Number(watching.has(b.userId)) - Number(watching.has(a.userId)))
  const here = teammates.filter((t) => watching.has(t.userId)).length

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
      {state.status === 'failed' ? (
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
          <p className="text-sm text-muted">{here === 0 ? 'Nobody is watching right now.' : `${here} watching now.`}</p>
          <ul className="space-y-1">
            {ordered.map((teammate) => (
              <TeammateRow key={teammate.userId} teammate={teammate} sessions={watching.get(teammate.userId) ?? []} />
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function TeammateRow({ teammate, sessions }: { teammate: Teammate; sessions: DashSession[] }) {
  const about = [teammate.role, teammate.teams.join(', ')].filter(Boolean).join(' · ')
  return (
    <li className="flex items-start gap-3 py-2">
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
        {about && <span className="block truncate text-sm text-muted">{about}</span>}
        {sessions.length > 0 && (
          <span className="mt-0.5 block text-sm break-words text-success-text">
            Watching{' '}
            {sessions.map((session, i) => (
              <span key={session.id}>
                {i > 0 && ', '}
                <Link to={session.path} className="font-mono hover:underline">
                  {session.project ?? 'a session'}
                </Link>
              </span>
            ))}
          </span>
        )}
      </span>
    </li>
  )
}
