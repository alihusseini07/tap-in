import type { Steer } from '../../lib/timeline.ts'

/** A viewer's note to Claude (#13 shows them; the steer box is #14). */
export default function SteerItem({ steer }: { steer: Steer }) {
  return (
    <li className="rounded-card border border-accent-border bg-accent-soft p-3">
      <p className="text-xs font-semibold tracking-wide text-accent-text uppercase">{steer.author_name} steered</p>
      <p className="mt-0.5 break-words whitespace-pre-wrap">{steer.body}</p>
      <p className="text-sm text-muted">{steer.delivered_at ? 'Sent to Claude' : "Waiting for Claude's next step"}</p>
    </li>
  )
}
