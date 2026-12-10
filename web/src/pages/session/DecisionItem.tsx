import { awaitingAnswer, decisionStatus, forWhom } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import { Dot } from '../brief/Digest.tsx'
import { Icon } from './icons.tsx'
import { Summary } from './parts.tsx'
import { useNow } from './useNow.ts'

/**
 * A decision, as one card where it was asked (#13, restyled in #50): who
 * it's for, the question, and its state, worded like the brief's status line
 * (#9). Clicking it opens the decision panel (#50), where it can be answered
 * (#10). A permission prompt (#16) reads "Approval needed" while it waits.
 * Spans, not paragraphs: a button may hold only phrasing content.
 */
export default function DecisionItem({
  decision,
  selected = false,
  onOpen,
}: {
  decision: Decision
  selected?: boolean
  onOpen?: () => void
}) {
  const now = useNow(30_000) // so a deadline turns into "has passed" on its own
  const status = decisionStatus(decision, now)
  const open = awaitingAnswer(decision, now)
  const approval = decision.kind === 'approval'
  const label = approval ? 'Approval needed' : `Decision for ${forWhom(decision)}`
  // A closed approval is a quiet row, about an action row's height, so it
  // doesn't pull the eye; an open one stays a full card (Ali, Dec 9).
  if (approval && !open) {
    return (
      <button
        type="button"
        id={`decision-${decision.id}`}
        onClick={onOpen}
        aria-pressed={selected}
        className={`my-1 flex w-full scroll-mt-4 items-start gap-3 rounded-control border bg-surface px-2 py-1.5 text-left transition-colors duration-150 hover:border-border-strong ${
          selected ? 'border-foreground ring-1 ring-foreground' : 'border-border'
        }`}
      >
        <span className="mt-px flex size-6 shrink-0 items-center justify-center text-subtle">
          <Icon name="shield" />
        </span>
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="min-w-0 text-sm/6 break-words text-muted">
            <Summary text={decision.question} />
          </span>
          <span className="flex shrink-0 items-center gap-2 self-center text-xs text-subtle">
            <Dot tone={status.tone} />
            <Summary text={status.text} />
          </span>
        </span>
        <Icon name="chevron" className="mt-1.5 size-3.5 shrink-0 text-subtle" />
      </button>
    )
  }
  return (
    <button
      type="button"
      id={`decision-${decision.id}`}
      onClick={onOpen}
      aria-pressed={selected}
      className={`my-2 block w-full scroll-mt-4 rounded-card border bg-surface p-4 text-left transition-colors duration-150 hover:border-border-strong ${
        selected ? 'border-foreground ring-1 ring-foreground' : 'border-border'
      }`}
    >
      <span className="flex items-baseline justify-between gap-3">
        <span className="text-xs text-subtle">{label}</span>
        <span className="shrink-0 text-xs font-medium text-muted">{open ? 'Answer ›' : 'View ›'}</span>
      </span>
      <span className="mt-1 block font-medium break-words">
        <Summary text={decision.question} />
      </span>
      <span className="mt-2 flex items-baseline gap-2 text-sm text-muted">
        <span className="relative -top-px">
          <Dot tone={status.tone} />
        </span>
        <span>
          <Summary text={status.text} />
        </span>
      </span>
      {decision.note && <span className="mt-1 block pl-4 text-sm break-words text-muted">“{decision.note}”</span>}
    </button>
  )
}
