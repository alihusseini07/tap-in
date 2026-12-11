import type { Steer } from '../../lib/timeline.ts'

/**
 * A viewer's note to Claude, as a bubble on the right like the host's prompts
 * (#13, #50; the box is #14). A note still waiting when sharing stops says
 * so: it reaches Claude only if the host shares again. A request to run one
 * of the project's skills (#78) names the skill above its note, if any.
 */
export default function SteerItem({ steer, stopped }: { steer: Steer; stopped: boolean }) {
  return (
    <div className="flex flex-col items-end gap-1 pt-2">
      <p className="px-1 text-xs text-subtle">
        {steer.author_name} · {steer.skill ? 'asked Claude to run a skill' : 'note to Claude'}
      </p>
      {/* A viewer's words, in soft Pool (#89); the host's prompts stay grey. */}
      <div className="max-w-[85%] rounded-card border border-brand-border bg-brand-soft px-4 py-2.5 break-words whitespace-pre-wrap sm:max-w-[75%]">
        {steer.skill && (
          <p className="text-sm text-muted">
            Run <code className="rounded-md bg-fill px-1.5 py-0.5 font-mono text-foreground">{steer.skill}</code>
          </p>
        )}
        {steer.body && <p className={steer.skill ? 'mt-1.5' : undefined}>{steer.body}</p>}
      </div>
      <p className="px-1 text-xs text-subtle">{steer.delivered_at ? 'Sent to Claude' : stopped ? 'Not sent: the host stopped sharing' : 'Waiting for Claude'}</p>
    </div>
  )
}
