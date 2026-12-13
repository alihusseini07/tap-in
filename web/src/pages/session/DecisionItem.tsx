import { awaitingAnswer, decisionStatus, fromClaudeCode, kindName, parseBrief } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import { Dot } from '../brief/Digest.tsx'
import ClosedApproval from './ClosedApproval.tsx'
import { Summary } from './parts.tsx'
import { useOtherQuestions } from './questionCall.ts'
import { useHostOnly } from './viewerCan.ts'
import { useNow } from './useNow.ts'

/**
 * A decision, as one card where it was asked (#13, restyled in #50): who
 * it's for, the question, and its state, worded like the brief's status line
 * (#9). Clicking it opens the decision panel (#50), where it can be answered
 * (#10). A permission prompt (#16) reads "Approval needed" while it waits,
 * and one of Claude's questions (#17) "Claude's question", with its header.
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
  const hostOnly = useHostOnly(decision)
  const status = decisionStatus(decision, now, useOtherQuestions(decision), hostOnly)
  const open = awaitingAnswer(decision, now)
  const header = parseBrief(decision.brief).header
  const named = kindName(decision.kind)?.waiting
  // A brief's role isn't shown: Claude picked it, and nobody was sent the
  // brief; the host passes its link on (#88). Accounts bring roles back (#84).
  const label = named ? `${named}${header ? ` · ${header}` : ''}` : 'Decision'
  // A closed approval or question is a quiet row that folds out in place; an
  // open one stays a full card, to draw the eye (Ali, Dec 9).
  if (fromClaudeCode(decision.kind) && !open) return <ClosedApproval decision={decision} status={status} selected={selected} onOpen={onOpen} />
  return (
    <button
      type="button"
      id={`decision-${decision.id}`}
      onClick={onOpen}
      aria-pressed={selected}
      className={`my-2 block w-full scroll-mt-4 rounded-card border bg-surface p-4 text-left transition-colors duration-150 hover:bg-brand-soft/30 ${
        // The one open in the panel is outlined in Pool (#89, Ali); hover leaves its edge alone.
        selected ? 'border-brand ring-1 ring-brand' : 'border-border hover:border-brand-border'
      }`}
    >
      <span className="flex items-baseline justify-between gap-3">
        <span className="text-xs text-subtle">{label}</span>
        <span className={`shrink-0 text-xs font-medium ${open ? 'text-brand-text' : 'text-muted'}`}>{open && !hostOnly ? 'Answer ›' : 'View ›'}</span>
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
