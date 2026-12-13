import { Link } from 'react-router'
import type { NeedsItem } from '../../lib/dashboard.ts'
import { timeAgo } from '../../lib/time.ts'
import { Icon } from '../session/icons.tsx'
import { Summary } from '../session/parts.tsx'

/**
 * One open brief (Ali, Dec 12): the question with its amber mark, then the
 * project and when. One sent to you by name has a faint amber wash and "For
 * you" at the top right. The whole row opens it.
 */
export default function NeedRow({ item, now }: { item: NeedsItem; now: number }) {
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
