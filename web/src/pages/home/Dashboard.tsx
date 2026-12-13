import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { DashSession, NeedsItem } from '../../lib/dashboard.ts'
import type { Database } from '../../lib/database.types.ts'
import type { Watcher } from '../../lib/presence.ts'
import { myTeams } from '../../lib/teams.ts'
import { timeAgo } from '../../lib/time.ts'
import { useDashboard } from '../../lib/useDashboard.ts'
import { Initials } from '../session/Avatar.tsx'
import Invitations from './Invitations.tsx'
import { Icon } from '../session/icons.tsx'
import { Summary } from '../session/parts.tsx'
import { useNow } from '../session/useNow.ts'
import { inlineCode } from './styles.ts'

/** A card: a soft outline, no fill (the house style, #50). */
const card = 'rounded-card border border-border'
/** An empty section: a dashed card with one next step. */
const empty = `${card} border-dashed p-5 text-pretty text-muted`
/** How many watchers show as avatars before "+N". */
const SHOWN = 3

/**
 * The signed-in dashboard (#60): team invites and what needs you on the left,
 * your live sessions with who's watching on the right (Ali, Dec 12: use the
 * page's width); one column on phones and mid widths, Needs you first. The
 * lists are kept live by useDashboard.
 */
export default function Dashboard({ client }: { client: SupabaseClient<Database> }) {
  const [state, reload] = useDashboard(client)
  const now = useNow(30_000)
  const onATeam = useOnATeam(client)
  const announcement = useNeedsAnnouncement(state.status === 'ready' ? state.needs : null)

  if (state.status === 'loading') return <p className="text-muted">Loading what needs you and your sessions…</p>
  if (state.status === 'signed-out') {
    return (
      <p className="text-pretty text-muted" role="alert">
        Your sign-in has ended.{' '}
        <Link to="/sign-in?next=/" className="font-medium text-brand-text underline">
          Sign in again
        </Link>{' '}
        to see what needs you.
      </p>
    )
  }
  if (state.status === 'failed') {
    return (
      <p className="text-pretty text-muted" role="alert">
        Couldn't load what needs you and your sessions. Check your connection, then{' '}
        <button type="button" className="font-medium text-foreground underline" onClick={reload}>
          try again
        </button>
        .
      </p>
    )
  }

  const { needs, sessions, watchers } = state
  return (
    <div className="grid grid-cols-1 gap-x-10 gap-y-10 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      {/* Read out when something new needs you, without moving focus. */}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {/* The inbox: stays in view while the sessions scroll (desktop). */}
      <div className="space-y-10 lg:sticky lg:top-24 lg:self-start">
        <Invitations client={client} />
        <section aria-labelledby="needs-heading" className="space-y-3">
          <SectionHeading id="needs-heading" title="Needs you" count={needs.length} />
          {needs.length === 0 ? (
            <p className={empty}>
              Nothing needs you right now. A decision shows here when a teammate sends it to you, or when Claude asks one
              in a session you're watching.
            </p>
          ) : (
            <ul className={`${card} divide-y divide-border`}>
              {needs.map((item) => (
                <NeedRow key={item.decisionId} item={item} now={now} />
              ))}
            </ul>
          )}
        </section>
      </div>

      <section aria-labelledby="sessions-heading" className="min-w-0 space-y-3">
        <SectionHeading id="sessions-heading" title="Live sessions" count={sessions.length} />
        {sessions.length === 0 ? (
          <div className={empty}>
            No live sessions. Share yours with <code className={inlineCode}>/tap-in:collaborate</code> in Claude Code, or
            open a link a teammate sends you.
            {onATeam === false && (
              <>
                {' '}
                To have sessions sent here by name,{' '}
                <Link to="/teams" className="font-medium text-brand-text underline">
                  make a team
                </Link>
                .
              </>
            )}
          </div>
        ) : (
          <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {/* One explicit column on phones: an implicit one grows to its content. */}
            {sessions.map((session) => (
              <SessionCard key={session.id} session={session} watching={watchers[session.id] ?? []} now={now} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

/** A section's heading, with how many it holds (none shown when empty). */
function SectionHeading({ id, title, count }: { id: string; title: string; count: number }) {
  return (
    <h2 id={id} className="flex items-baseline gap-2 text-base font-semibold">
      {title}
      {count > 0 && <span className="text-sm font-normal text-muted tabular-nums">{count}</span>}
    </h2>
  )
}

/** One open brief: the question, where it's from, and Answer. */
function NeedRow({ item, now }: { item: NeedsItem; now: number }) {
  const from = item.senderName
    ? `${item.senderName} asked you${item.teamName ? ` (with ${item.teamName})` : ''}`
    : item.hostName
      ? `In ${item.hostName}'s session`
      : 'In a session you joined'
  return (
    <li>
      <Link
        to={item.path}
        className="group flex items-start gap-3 px-4 py-4 transition-colors duration-150 first:rounded-t-card last:rounded-b-card hover:bg-brand-soft/30 sm:px-5"
      >
        <span aria-hidden className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-attention-soft text-attention-text">
          <Icon name="ask" className="size-4" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-3 font-medium break-words text-pretty">
            <Summary text={item.question} wrap="words" />
          </span>
          <span className="mt-1 block text-sm break-words text-muted">
            {from} ·{' '}
            <time dateTime={item.askedAt} className="tabular-nums">
              {timeAgo(item.askedAt, now)}
            </time>
          </span>
          {item.project && <span className="mt-0.5 block truncate font-mono text-sm text-subtle">{item.project}</span>}
        </span>
        {/* The whole row answers; the word is for screen readers, the chevron for the eye. */}
        <span className="sr-only">Answer</span>
        <Icon name="chevron" className="mt-1 size-5 shrink-0 text-brand-text transition-transform duration-150 group-hover:translate-x-0.5" />
      </Link>
    </li>
  )
}

/** One live session: project, host, last active, who's watching, and Watch. */
function SessionCard({ session, watching, now }: { session: DashSession; watching: Watcher[]; now: number }) {
  const host = session.isHost ? 'You are hosting' : session.hostName ? `Hosted by ${session.hostName}` : 'Hosted by a teammate'
  const sent = !session.joined && session.senderName
  return (
    <li className="min-w-0">
      <Link
        to={session.path}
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
          <span className="mt-0.5 block text-sm break-words text-muted">{host}</span>
          {sent && (
            <span className="mt-1 block text-sm break-words text-brand-text">
              Sent to {session.teamName ? `${session.teamName}` : 'you'} by {session.senderName}
            </span>
          )}
        </span>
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

/** Whether the account is on a team, for the empty state's next step; null until known. */
function useOnATeam(client: SupabaseClient<Database>): boolean | null {
  const [onATeam, setOnATeam] = useState<boolean | null>(null)
  useEffect(() => {
    let live = true
    void myTeams(client).then((result) => {
      if (live && result.ok) setOnATeam(result.teams.length > 0)
    })
    return () => {
      live = false
    }
  }, [client])
  return onATeam
}

/**
 * A sentence for screen readers when a new brief arrives after the first
 * load ("New: Fake: which table?"), so a live update isn't silent.
 */
function useNeedsAnnouncement(needs: NeedsItem[] | null): string {
  const seen = useRef<Set<string> | null>(null)
  const [text, setText] = useState('')
  useEffect(() => {
    if (!needs) return
    const ids = new Set(needs.map((n) => n.decisionId))
    if (seen.current) {
      const fresh = needs.filter((n) => !seen.current?.has(n.decisionId))
      if (fresh.length === 1) setText(`New, needs you: ${fresh[0].question}`)
      else if (fresh.length > 1) setText(`${fresh.length} new decisions need you`)
    }
    seen.current = ids
  }, [needs])
  return text
}
