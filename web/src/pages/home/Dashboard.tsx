import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import type { DashSession, LastStep, NeedsItem } from '../../lib/dashboard.ts'
import type { Database } from '../../lib/database.types.ts'
import type { Watcher } from '../../lib/presence.ts'
import { pastTense, stepIcon } from '../../lib/steps.ts'
import { summaryLine, useTeammates, watchingByUser } from '../../lib/teammates.ts'
import type { Step } from '../../lib/timeline.ts'
import { timeAgo } from '../../lib/time.ts'
import { useDashboard } from '../../lib/useDashboard.ts'
import { Initials } from '../session/Avatar.tsx'
import { Icon } from '../session/icons.tsx'
import { Summary } from '../session/parts.tsx'
import { useNow } from '../session/useNow.ts'
import Invitations from './Invitations.tsx'
import { inlineCode } from './styles.ts'
import Teammates from './Teammates.tsx'

/** A card: a soft outline, no fill (the house style, #50). */
const card = 'rounded-card border border-border'
/** An empty section: a dashed card with one next step. */
const empty = `${card} border-dashed p-5 text-pretty text-muted`
/** How many watchers show as avatars before "+N". */
const SHOWN = 3

/**
 * The signed-in dashboard (#60), across the page's whole width (Ali, Dec 12):
 * a summary line, then three columns on wide screens: team invites and what
 * needs you, your live sessions (with what Claude is doing and who's
 * watching), and your teammates. Two columns on laptops (teammates under
 * Needs you), one on phones (Needs you, sessions, teammates). The lists are
 * kept live by useDashboard.
 */
export default function Dashboard({ client }: { client: SupabaseClient<Database> }) {
  const [state, reload] = useDashboard(client)
  const now = useNow(30_000)
  const team = useTeammates(client)
  const onATeam = team.status === 'ready' ? team.onATeam : null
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
  const watching = watchingByUser(sessions, watchers)
  return (
    <div className="space-y-8">
      <p className="text-pretty text-muted">{summaryLine(needs.length, sessions.length, watching.size)}</p>
      {/* Read out when something new needs you, without moving focus. */}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      <div className="grid grid-cols-1 gap-x-8 gap-y-10 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,22rem)_minmax(0,1fr)_minmax(0,19rem)]">
        {/* One box on laptops (Needs you over Teammates); on phones and wide
            screens its parts take their own places in the grid. */}
        <div className="max-lg:contents lg:max-xl:space-y-10 xl:contents">
          <div className="space-y-10 xl:col-start-1 xl:row-start-1">
            <Invitations client={client} />
            <section aria-labelledby="needs-heading" className="space-y-3">
              <SectionHeading id="needs-heading" title="Needs you" count={needs.length} />
              {needs.length === 0 ? (
                <p className={empty}>
                  Nothing needs you right now. A decision shows here when a teammate sends it to you, or when Claude
                  asks one in a session you're watching.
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
          <Teammates state={team} watching={watching} className="max-lg:order-last xl:col-start-3 xl:row-start-1" />
        </div>

        <section aria-labelledby="sessions-heading" className="min-w-0 space-y-3 lg:col-start-2 lg:row-start-1">
          <SectionHeading id="sessions-heading" title="Live sessions" count={sessions.length} />
          {sessions.length === 0 ? (
            <div className={empty}>
              No live sessions. Share yours with <code className={inlineCode}>/tap-in:collaborate</code> in Claude Code,
              or open a link a teammate sends you.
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
            // As many columns as fit (one on phones: an implicit column would grow to its content).
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(18rem,1fr))]">
              {sessions.map((session) => (
                <SessionCard key={session.id} session={session} watching={watchers[session.id] ?? []} now={now} />
              ))}
            </ul>
          )}
        </section>
      </div>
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
        {session.lastStep && <NowLine step={session.lastStep} />}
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

/**
 * What Claude is doing now, as the live page words it (#50): the latest tool
 * step, "Running `npm test`" while it runs, "Ran `npm test` · 12 passed" once
 * done.
 */
function NowLine({ step }: { step: LastStep }) {
  const running = step.status === 'running'
  const words = running || step.status === null ? step.summary : pastTense(step.summary)
  return (
    <span className="flex min-w-0 items-start gap-2 border-t border-border pt-3 text-sm">
      <span className="relative mt-0.5 shrink-0 text-muted">
        <Icon name={stepIcon({ tool_name: step.tool } as Step)} className="size-4" />
        {running && <span aria-hidden className="absolute -top-0.5 -right-0.5 size-1.5 rounded-full bg-attention" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="sr-only">{running ? 'Claude is now: ' : 'Claude last: '}</span>
        <span className={`line-clamp-2 break-words ${running ? 'text-foreground' : 'text-muted'}`}>
          <Summary text={words} />
          {step.detail && !running && <span className="text-subtle"> · {step.detail}</span>}
        </span>
      </span>
    </span>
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
