import { formatClock } from '../../lib/brief.ts'
import { useNow } from './useNow.ts'

/**
 * When the host started or stopped sharing (#79): a quiet line across the
 * chat, with the time in the viewer's clock. `at` is an ISO time.
 */
export default function SharingLine({ text, at }: { text: string; at: string }) {
  // Today's lines show just the time; so one left open overnight gains its day.
  const now = useNow(60_000)
  return (
    <div className="flex items-center gap-3 py-3 text-xs text-subtle">
      <span aria-hidden className="h-px min-w-4 flex-1 bg-border" />
      <p className="text-center text-pretty">
        {text}
        <span aria-hidden> · </span>
        <span className="sr-only"> at </span>
        <time dateTime={at} className="tabular-nums">
          {formatClock(at, now)}
        </time>
      </p>
      <span aria-hidden className="h-px min-w-4 flex-1 bg-border" />
    </div>
  )
}
