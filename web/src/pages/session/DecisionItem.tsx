import { decisionStatus, forWhom } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import { Summary } from './parts.tsx'
import { useNow } from './useNow.ts'

const DOTS = { waiting: 'bg-attention', continuing: 'bg-attention', done: 'bg-success', muted: 'bg-neutral' }

/**
 * A decision, as one card where it was asked (#13, restyled in #50): who
 * it's for, the question, and its state, worded like the brief's status line
 * (#9). Answering is on the brief page (#10); the decision panel (#50,
 * Stage 3) opens from here.
 */
export default function DecisionItem({ decision }: { decision: Decision }) {
  const now = useNow(30_000) // so a deadline turns into "has passed" on its own
  const status = decisionStatus(decision, now)
  return (
    <div id={`decision-${decision.id}`} className="my-2 scroll-mt-24 rounded-card border border-border bg-surface p-4">
      <p className="text-xs text-subtle">Decision for {forWhom(decision)}</p>
      <p className="mt-1 font-medium break-words">
        <Summary text={decision.question} />
      </p>
      <p className="mt-2 flex items-baseline gap-2 text-sm text-muted">
        <span aria-hidden className={`relative -top-px inline-block size-2 shrink-0 rounded-full ${DOTS[status.tone]}`} />
        <span>
          <Summary text={status.text} />
        </span>
      </p>
      {decision.note && <p className="mt-1 pl-4 text-sm break-words text-muted">“{decision.note}”</p>}
    </div>
  )
}
