import { Link } from 'react-router'
import type { DashSession } from '../../lib/dashboard.ts'
import type { Watcher } from '../../lib/presence.ts'
import { timeAgo } from '../../lib/time.ts'
import { Initials } from '../session/Avatar.tsx'
import { Icon } from '../session/icons.tsx'
import { card } from '../ui/styles.ts'

/** How many watchers show as avatars before "+N". */
const SHOWN = 3

/** One live session: project, host, last active, who's watching, and Watch. */
export default function SessionCard({
  session,
  watching,
  needs,
  now,
}: {
  session: DashSession
  watching: Watcher[]
  /** Your Needs you briefs in it: sent to you by name, and the rest. */
  needs: { you: number; input: number }
  now: number
}) {
  const host = session.isHost ? 'You are hosting' : session.hostName ? `Hosted by ${session.hostName}` : 'Hosted by a teammate'
  // A short name for screen readers, not the whole card read out.
  const asks = [
    needs.you > 0 ? `${needs.you} ${needs.you === 1 ? 'needs' : 'need'} you` : '',
    needs.input > 0 ? `${needs.input} ${needs.input === 1 ? 'needs' : 'need'} input` : '',
  ].filter(Boolean)
  const label = [session.project ?? 'A shared session', host.charAt(0).toLowerCase() + host.slice(1), ...asks].join(', ') + `. ${session.isHost ? 'Open' : 'Watch'}`
  return (
    <li className="min-w-0">
      <Link
        to={session.path}
        aria-label={label}
        className={`${card} group flex h-full flex-col gap-3 p-5 transition-colors duration-150 hover:border-brand-border hover:bg-brand-soft/30`}
      >
        <span className="flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-xs font-medium text-success-text">
            <span aria-hidden className="size-1.5 rounded-full bg-success" />
            Live
          </span>
          <time dateTime={session.lastActiveAt} className="text-xs text-subtle tabular-nums">
            active {timeAgo(session.lastActiveAt, now)}
          </time>
        </span>
        <span className="min-w-0">
          <span className="block truncate font-mono font-semibold">{session.project ?? 'A shared session'}</span>
          <span className="mt-1.5 flex min-w-0 items-center gap-2 text-sm text-muted">
            {/* Your own sessions carry your account's name too, so you see your own initials. */}
            <Initials name={session.hostName ?? (session.isHost ? 'You' : '?')} small />
            <span className="min-w-0">
              <span className="block truncate">{host}</span>
              <span className="block text-xs text-subtle tabular-nums">Started {timeAgo(session.startedAt, now)}</span>
            </span>
          </span>
        </span>
        {/* "Needs you" only for a brief sent to you by name; otherwise it's
            open to whoever is watching (Ali, Dec 12). */}
        {(needs.you > 0 || needs.input > 0) && (
          <span className="flex flex-wrap gap-1.5">
            {needs.you > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-attention bg-attention-soft px-2 py-0.5 text-xs font-semibold text-attention-text">
                <Icon name="ask" className="size-3.5" />
                {needs.you} {needs.you === 1 ? 'needs' : 'need'} you
              </span>
            )}
            {needs.input > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full border border-attention-border bg-attention-soft px-2 py-0.5 text-xs font-medium text-attention-text">
                <Icon name="ask" className="size-3.5" />
                {needs.input} {needs.input === 1 ? 'needs' : 'need'} input
              </span>
            )}
          </span>
        )}
        <span className="mt-auto flex items-center justify-between gap-3 text-sm">
          <WatchingNow watching={watching} joined={session.joined} />
          <span className="inline-flex shrink-0 items-center gap-1 font-medium text-brand-text">
            {session.isHost ? 'Open' : 'Watch'}
            <Icon name="chevron" className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
          </span>
        </span>
      </Link>
    </li>
  )
}

/** Who has the live page open now (#15), as avatars and a short line. */
function WatchingNow({ watching, joined }: { watching: Watcher[]; joined: boolean }) {
  // A session not opened yet can't be watched from here: presence needs a link.
  if (!joined) return <span className="text-subtle">Not opened yet</span>
  if (watching.length === 0) return <span className="text-subtle">Nobody watching</span>
  const shown = watching.slice(0, SHOWN)
  const rest = watching.length - shown.length
  const names = watching.map((w) => w.name)
  // One name fits; for more, a count, with every name on hover and for screen readers.
  const line = names.length === 1 ? `${names[0]} watching` : `${names.length} watching`
  return (
    <span className="flex min-w-0 items-center gap-2" title={names.join(', ')}>
      <span className="sr-only">Watching now: {names.join(', ')}.</span>
      <span aria-hidden className="flex shrink-0 items-center -space-x-2">
        {shown.map((w) => (
          <Initials key={w.userId} name={w.name} small className="border border-brand/70 ring-2 ring-background" />
        ))}
        {rest > 0 && (
          <span className="flex size-7 items-center justify-center rounded-full bg-fill text-xs font-medium text-muted tabular-nums ring-2 ring-background">
            +{rest}
          </span>
        )}
      </span>
      <span aria-hidden className="min-w-0 truncate text-muted">
        {line}
      </span>
    </span>
  )
}
