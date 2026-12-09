import type { Steer } from '../../lib/timeline.ts'

/** A viewer's note to Claude (#13 shows them; the steer box is #14). */
export default function SteerItem({ steer }: { steer: Steer }) {
  return (
    <li className="rounded-lg border border-sky-200 bg-sky-50 p-3">
      <p className="text-xs font-semibold tracking-wide text-sky-800 uppercase">{steer.author_name} steered</p>
      <p className="mt-0.5 break-words whitespace-pre-wrap">{steer.body}</p>
      <p className="text-sm text-slate-500">{steer.delivered_at ? 'Sent to Claude' : "Waiting for Claude's next step"}</p>
    </li>
  )
}
