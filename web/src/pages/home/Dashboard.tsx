import type { SupabaseClient } from '@supabase/supabase-js'
import { useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import { Link } from 'react-router'
import type { DashSession, NeedsItem } from '../../lib/dashboard.ts'
import type { Database } from '../../lib/database.types.ts'
import type { Watcher } from '../../lib/presence.ts'
import { useTeammates, watchingByUser } from '../../lib/teammates.ts'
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
/** The brief ring round Needs you when its tile is clicked; it fades as it's removed. */
const ring = 'ring-2 ring-attention ring-offset-2 ring-offset-background'
/** How many watchers show as avatars before "+N". */
const SHOWN = 3

/**
 * The signed-in dashboard (#60; Ali, Dec 12): three stat tiles, then two
 * columns from 1024 px, split by a rule: a rail with team invites, what needs
 * you and your teammates, and your live sessions in the rest. One column on
 * phones (Needs you, sessions, teammates). The lists are kept live by
 * useDashboard.
 */
export default function Dashboard({ client }: { client: SupabaseClient<Database> }) {
  const [state, reload] = useDashboard(client)
  const now = useNow(30_000)
  const team = useTeammates(client)
  const onATeam = team.status === 'ready' ? team.onATeam : null
  const announcement = useNeedsAnnouncement(state.status === 'ready' ? state.needs : null)
  const [flashing, flash] = useFlash()
  const reduced = useReducedMotion()

  // The Need you tile brings the list into view, moves focus to it, and rings
  // it briefly (Ali, Dec 12).
  const showNeeds = (event: MouseEvent) => {
    event.preventDefault()
    const section = document.getElementById('needs-section')
    section?.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'start' })
    document.getElementById('needs-heading')?.focus({ preventScroll: true })
    flash()
  }

  if (state.status === 'loading') return <DashboardSkeleton />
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
  // Per session: briefs sent to you by name ("needs you"), and the rest ("needs input").
  const needsBySession = new Map<string, { you: number; input: number }>()
  for (const item of needs) {
    const counts = needsBySession.get(item.sessionId) ?? { you: 0, input: 0 }
    if (item.forMe) counts.you++
    else counts.input++
    needsBySession.set(item.sessionId, counts)
  }
  return (
    <div className="space-y-8">
      {/* Read out when something new needs you, without moving focus. */}
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>

      {/* Two tiles (Ali, Dec 12: a "Watching now" count only repeated the cards' watchers). */}
      <ul aria-label="At a glance" className="grid grid-cols-2 gap-3 sm:gap-4">
        <StatTile
          href="#needs-heading"
          label={needs.length === 1 ? 'Needs you' : 'Need you'}
          value={needs.length}
          tone="attention"
          icon="ask"
          highlight={needs.length > 0}
          onClick={showNeeds}
        />
        <StatTile href="#sessions-heading" label={sessions.length === 1 ? 'Live session' : 'Live sessions'} value={sessions.length} tone="success" />
      </ul>

      <div className="grid grid-cols-1 gap-y-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        {/* The rail: a rule to its right on desktop (Ali, Dec 12). On phones
            its parts take their own places, so sessions come before teammates. */}
        <div className="max-lg:contents lg:space-y-10 lg:border-r lg:border-border lg:pr-8">
          <div className="space-y-10">
            <Invitations client={client} />
            <section id="needs-section" aria-labelledby="needs-heading" className="scroll-mt-24 space-y-3">
              <SectionHeading id="needs-heading" title="Needs you" count={needs.length} />
              {needs.length === 0 ? (
                <p className={`${empty} transition-shadow duration-700 ease-out ${flashing ? ring : ''}`}>
                  Nothing needs you right now. A decision shows here when a teammate sends it to you, or when Claude
                  asks one in a session you're watching.
                </p>
              ) : (
                <ul
                  className={`${card} divide-y divide-border transition-shadow duration-700 ease-out ${flashing ? ring : ''}`}
                >
                  {needs.map((item) => (
                    <NeedRow key={item.decisionId} item={item} now={now} />
                  ))}
                </ul>
              )}
            </section>
          </div>
          <Teammates state={team} watching={watching} className="scroll-mt-24 max-lg:order-last" />
        </div>

        <section aria-labelledby="sessions-heading" className="min-w-0 scroll-mt-24 space-y-3 lg:pl-8">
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
            // As many columns as fit, but never more than 3 (Ali, Dec 12): each
            // column is at least 18rem and at least a third of the row. One on
            // phones (an implicit column would grow to its content).
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(max(18rem,calc((100%-2rem)/3)),1fr))]">
              {sessions.map((session) => (
                <SessionCard
                  key={session.id}
                  session={session}
                  watching={watchers[session.id] ?? []}
                  needs={needsBySession.get(session.id) ?? { you: 0, input: 0 }}
                  now={now}
                />
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  )
}

const TONES = {
  attention: 'bg-attention-soft text-attention-text',
  success: 'bg-success-soft text-success-text',
} as const

/**
 * A count at a glance: a label, the number, and an icon in its tone (status
 * is never colour alone). It jumps to its section.
 */
function StatTile({
  href,
  label,
  value,
  tone,
  icon,
  highlight = false,
  onClick,
}: {
  href: string
  label: string
  value: number
  tone: keyof typeof TONES
  icon?: 'ask'
  /** Something waits on you: an outline in the attention colour (Ali, Dec 12). */
  highlight?: boolean
  onClick?: (event: MouseEvent) => void
}) {
  return (
    <li className="min-w-0">
      <a
        href={href}
        onClick={onClick}
        className={`flex h-full flex-col gap-2 rounded-card border p-3 transition-colors duration-150 sm:flex-row sm:items-center sm:gap-3 sm:p-4 ${
          highlight
            ? 'border-attention bg-attention-soft/40 hover:bg-attention-soft/70'
            : 'border-border hover:border-brand-border hover:bg-brand-soft/30'
        }`}
      >
        <span aria-hidden className={`flex size-9 shrink-0 items-center justify-center rounded-full ${TONES[tone]}`}>
          {icon ? <Icon name={icon} className="size-4" /> : <span className="size-2 rounded-full bg-success" />}
        </span>
        <span className="min-w-0">
          <span className="block text-2xl/7 font-semibold tabular-nums">{value}</span>
          <span className="block text-sm/5 text-balance text-muted">{label}</span>
        </span>
      </a>
    </li>
  )
}

/** A section's heading, with how many it holds (none shown when empty). */
function SectionHeading({ id, title, count }: { id: string; title: string; count: number }) {
  return (
    // Focusable from code only (the Need you tile moves focus here); the
    // global focus ring shows when that came from the keyboard. The scroll
    // margin keeps it clear of the sticky top bar when a tile jumps to it.
    <h2 id={id} tabIndex={-1} className="flex scroll-mt-24 items-baseline gap-2 rounded-control text-base font-semibold">
      {title}
      {count > 0 && <span className="text-sm font-normal text-muted tabular-nums">{count}</span>}
    </h2>
  )
}

/**
 * One open brief (Ali, Dec 12): the question with its amber mark, then the
 * project and when. One sent to you by name has a faint amber wash and "For
 * you" at the top right. The whole row opens it.
 */
function NeedRow({ item, now }: { item: NeedsItem; now: number }) {
  return (
    <li>
      <Link
        to={item.path}
        className={`group flex items-start gap-3 py-3.5 pr-3 pl-4 transition-colors duration-150 first:rounded-t-card last:rounded-b-card hover:bg-attention-soft/40 ${
          item.forMe ? 'bg-attention-soft/25' : ''
        }`}
      >
        <span aria-hidden className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-attention-soft text-attention-text">
          <Icon name="ask" className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="line-clamp-3 font-medium break-words text-pretty">
            <Summary text={item.question} wrap="words" />
          </span>
          <span className="mt-1 flex min-w-0 items-center gap-2 text-sm text-muted">
            {item.project && <span className="min-w-0 truncate font-mono">{item.project}</span>}
            <time dateTime={item.askedAt} className="shrink-0 text-subtle tabular-nums">
              {timeAgo(item.askedAt, now)}
            </time>
          </span>
        </span>
        <span className={`flex shrink-0 flex-col items-end gap-2 self-stretch ${item.forMe ? 'justify-between' : 'justify-center'}`}>
          {item.forMe && (
            <span className="rounded-full border border-attention bg-attention-soft px-2 py-0.5 text-xs font-semibold text-attention-text">For you</span>
          )}
          <Icon name="chevron" className="size-5 text-muted transition-[color,translate] duration-150 group-hover:translate-x-0.5 group-hover:text-attention-text" />
        </span>
        <span className="sr-only">
          {item.senderName ? `, asked by ${item.senderName}` : item.hostName ? `, in ${item.hostName}'s session` : ''}. Answer
        </span>
      </Link>
    </li>
  )
}

/** One live session: project, host, last active, who's watching, and Watch. */
function SessionCard({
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

/** True for a moment after `flash()`, then false again (the fade is the CSS transition). */
function useFlash(): [boolean, () => void] {
  const [on, setOn] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current)
  }, [])
  const flash = () => {
    if (timer.current) clearTimeout(timer.current)
    setOn(true)
    timer.current = setTimeout(() => setOn(false), 900)
  }
  return [on, flash]
}

/** The first load: the page's shape, quietly, so nothing jumps when it arrives. */
function DashboardSkeleton() {
  const block = 'rounded-card border border-border motion-safe:animate-pulse'
  return (
    <div aria-busy="true" className="space-y-8">
      <p className="sr-only" role="status">
        Loading what needs you and your sessions…
      </p>
      <div aria-hidden className="grid grid-cols-2 gap-3 sm:gap-4">
        <div className={`${block} h-19`} />
        <div className={`${block} h-19`} />
      </div>
      <div aria-hidden className="grid grid-cols-1 gap-y-10 lg:grid-cols-[minmax(0,26rem)_minmax(0,1fr)]">
        <div className="space-y-3 lg:border-r lg:border-border lg:pr-8">
          <div className="h-5 w-24 rounded-md bg-fill" />
          <div className={`${block} h-40`} />
        </div>
        <div className="space-y-3 lg:pl-8">
          <div className="h-5 w-28 rounded-md bg-fill" />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-[repeat(auto-fill,minmax(max(18rem,calc((100%-2rem)/3)),1fr))]">
            <div className={`${block} h-40`} />
            <div className={`${block} h-40`} />
          </div>
        </div>
      </div>
    </div>
  )
}
