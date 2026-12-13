// A card for a live session or decision sent to you or your team (#84), on
// a team's page ("Sent to this team"). The home page's own list became the
// dashboard (#60, Dashboard.tsx).
import { Link } from 'react-router'
import { sentLine, type SentItem } from '../../lib/sends.ts'
import { timeAgo } from '../../lib/time.ts'
import { Initials } from '../session/Avatar.tsx'
import { Icon } from '../session/icons.tsx'
import { Summary } from '../session/parts.tsx'

/** A card: a soft outline, no fill (the house style, #50). */
const card = 'rounded-card border border-border p-5'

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
