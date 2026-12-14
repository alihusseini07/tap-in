import type { Steer } from '../../lib/timeline.ts'

/**
 * A viewer's note to Claude, as a bubble on the right like the host's prompts
 * (#13, #50; the box is #14). A request to run one of the project's skills
 * (#78) names the skill above its note, if any.
 *
 * #87 (Ali, Dec 13: too much around each note): only the viewer's name sits
 * above it, as "Sam [host]" does over the host's prompts; the Pool bubble
 * already says it's a viewer's note. "Sent to Claude" is gone. While Claude
 * hasn't read it yet, a small clock sits beside the name, as chat apps mark
 * a message still on its way. A note still waiting when sharing stops says
 * so under it: it reaches Claude only if the host shares again.
 */
export default function SteerItem({ steer, stopped }: { steer: Steer; stopped: boolean }) {
  const waiting = !steer.delivered_at
  return (
    <div className="flex flex-col items-end gap-1 pt-2">
      {/* While Claude hasn't read it, a small clock beside the name (#87, Ali, Dec 13). */}
      <p className="flex items-center gap-1 px-1 text-xs text-subtle">
        {steer.author_name}
        {waiting && !stopped && (
          // A word with it, so it reads without hovering (#87 review); the rest is on hover and for screen readers.
          <span title="Waiting for Claude to read it" className="flex items-center gap-0.5">
            <ClockIcon />
            <span aria-hidden>waiting</span>
            <span className="sr-only">, waiting for Claude to read it</span>
          </span>
        )}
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
      {waiting && stopped && <p className="px-1 text-xs text-subtle">Not sent: the host stopped sharing</p>}
    </div>
  )
}

function ClockIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  )
}
