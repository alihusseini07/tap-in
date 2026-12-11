import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import type { Database } from '../../lib/database.types.ts'
import { sentLine, sentToMe, type SentItem } from '../../lib/sends.ts'
import { answerInvitation, myInvitations, myTeams, type Invitation } from '../../lib/teams.ts'
import { timeAgo } from '../../lib/time.ts'
import { Initials } from '../session/Avatar.tsx'
import { Icon } from '../session/icons.tsx'
import { Summary } from '../session/parts.tsx'
import { useNow } from '../session/useNow.ts'
import { inlineCode, primaryButton, quietButton } from './styles.ts'

type State =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; invitations: Invitation[]; items: SentItem[]; onATeam: boolean }

/** A card: a soft outline, no fill (the house style, #50). */
const card = 'rounded-card border border-border p-5'

/**
 * The signed-in home page's cards (#84; Ali, Dec 11: a grid of cards):
 * team invitations first, with Join and Decline, then the live sessions and
 * decisions teammates sent you, each opening its link. Nothing inactive
 * shows: the server lists only live links and pending, unexpired invites. It
 * loads again when the tab comes back into view; live updates are #60's.
 */
export default function SentToYou({ client }: { client: SupabaseClient<Database> }) {
  const [state, setState] = useState<State>({ status: 'loading' })
  const [loads, setLoads] = useState(0)
  const now = useNow(60_000)
  const load = () => setLoads((n) => n + 1)

  useEffect(() => {
    let live = true
    void Promise.all([myInvitations(client), sentToMe(client), myTeams(client)]).then(([invites, sent, teams]) => {
      if (!live) return
      setState(
        invites.ok && sent.ok
          ? { status: 'ready', invitations: invites.invitations, items: sent.items, onATeam: !teams.ok || teams.teams.length > 0 }
          : { status: 'failed' },
      )
    })
    return () => {
      live = false
    }
  }, [client, loads])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setLoads((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  if (state.status === 'loading') return <p className="text-muted">Loading…</p>
  if (state.status === 'failed') {
    return (
      <p className="text-pretty text-muted" role="alert">
        Couldn't load what's waiting for you.{' '}
        <button type="button" className="font-medium text-foreground underline" onClick={load}>
          Try again
        </button>
      </p>
    )
  }

  const { invitations, items, onATeam } = state
  return (
    <div className="space-y-8">
      {invitations.length > 0 && (
        <section aria-labelledby="invitations-heading" className="space-y-3">
          <h2 id="invitations-heading" className="text-sm font-medium text-muted">
            Team invites
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2">
            {invitations.map((invitation) => (
              <InvitationCard key={invitation.id} client={client} invitation={invitation} onAnswered={load} />
            ))}
          </ul>
        </section>
      )}
      <section aria-labelledby="sent-heading" className="space-y-3">
        <h2 id="sent-heading" className="text-sm font-medium text-muted">
          Sent to you
        </h2>
        {items.length === 0 ? (
          <div className={`${card} border-dashed text-pretty text-muted`}>
            Nothing right now. When a teammate runs <code className={inlineCode}>/tap-in:collaborate</code> or{' '}
            <code className={inlineCode}>/tap-in:ask-teammate</code> with your name or role, it shows here while they're
            sharing.
            {/* A next step for someone on no team yet (clean-ui review). */}
            {!onATeam && (
              <>
                {' '}
                You're not on a team yet:{' '}
                <Link to="/teams" className="font-medium text-brand-text underline">
                  make one
                </Link>
                {invitations.length > 0 ? ', or join one above.' : ', or open an invite a teammate sent you.'}
              </>
            )}
          </div>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {items.map((item) => (
              <SentCard key={item.id} item={item} now={now} />
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

/**
 * One live session or decision sent to you or your team, opening its link.
 * `onTeamPage`: on the team's own page (Stage 9b), where "with Design" goes
 * without saying.
 */
export function SentCard({ item, now, onTeamPage = false }: { item: SentItem; now: number; onTeamPage?: boolean }) {
  const { who, question } = sentLine(item)
  const session = item.kind === 'session'
  // Stage 9b: sent to a whole team, not to you by name.
  const team = onTeamPage ? null : item.teamName
  const to = onTeamPage ? null : (team ?? 'you')
  const text = session
    ? `shared a live session${to ? ` with ${to}` : ''}`
    : `asked${to ? ` ${to}` : ''} about${question ? '' : ' a decision'}`
  return (
    <li>
      <Link
        to={item.path}
        className={`${card} group flex h-full flex-col gap-3 transition-colors duration-150 hover:border-brand-border hover:bg-brand-soft/30`}
      >
        <div className="flex items-center justify-between gap-3">
          {session ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-xs font-medium text-success-text">
              <span aria-hidden className="size-1.5 rounded-full bg-success" />
              Live session
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-attention-border bg-attention-soft px-2 py-0.5 text-xs font-medium text-attention-text">
              <Icon name="ask" className="size-3.5" />
              Decision
            </span>
          )}
          <time dateTime={item.sentAt} className="text-xs text-subtle tabular-nums">
            {timeAgo(item.sentAt, now)}
          </time>
        </div>
        <div className="flex min-w-0 flex-1 gap-3">
          <Initials name={who} />
          <p className="line-clamp-3 min-w-0 break-words text-pretty">
            <span className="font-medium">{who}</span> {text}
            {question && (
              <>
                {' '}
                <Summary text={question} />
              </>
            )}
          </p>
        </div>
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="min-w-0 truncate font-mono text-subtle">{item.project ?? ''}</span>
          <span className="inline-flex shrink-0 items-center gap-1 font-medium text-brand-text">
            {session ? 'Watch' : 'Answer'}
            <Icon name="chevron" className="size-4 transition-transform duration-150 group-hover:translate-x-0.5" />
          </span>
        </div>
      </Link>
    </li>
  )
}

function InvitationCard({
  client,
  invitation,
  onAnswered,
}: {
  client: SupabaseClient<Database>
  invitation: Invitation
  onAnswered: () => void
}) {
  const [busy, setBusy] = useState<'join' | 'decline' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()
  const members = invitation.memberCount === 1 ? '1 member' : `${invitation.memberCount} members`

  const answer = async (join: boolean) => {
    setBusy(join ? 'join' : 'decline')
    setError(null)
    const result = await answerInvitation(client, invitation.id, join)
    setBusy(null)
    if (!result.ok) {
      if (result.reason === 'gone') return onAnswered()
      setError("That didn't work. Check your connection and try again.")
      return
    }
    if (join) navigate(`/teams?team=${invitation.teamId}`, { state: { joined: invitation.teamName } })
    else onAnswered()
  }

  return (
    <li className={`${card} flex flex-col gap-4 border-brand-border`}>
      <div className="flex gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand-text">
          <Icon name="users" className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold break-words">Join {invitation.teamName}</p>
          <p className="text-sm text-pretty text-muted">
            {invitation.invitedBy ?? 'A teammate'} invited you{invitation.role ? ` as ${invitation.role}` : ''} · {members}
          </p>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger-text">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" className={`${primaryButton} flex-1`} disabled={busy !== null} onClick={() => void answer(true)}>
          {busy === 'join' ? 'Joining…' : 'Join team'}
        </button>
        <button type="button" className={quietButton} disabled={busy !== null} onClick={() => void answer(false)}>
          {busy === 'decline' ? 'Declining…' : 'Decline'}
        </button>
      </div>
    </li>
  )
}
