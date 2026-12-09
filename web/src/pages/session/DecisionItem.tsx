import { decisionStatus, forWhom } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import { useNow } from './useNow.ts'

/**
 * A decision, as one read-only entry where it was asked (#13): the question,
 * who it's for, and its state, worded like the brief's status line (#9).
 * Answering is on the brief page (#10).
 */
export default function DecisionItem({ decision }: { decision: Decision }) {
  const now = useNow(30_000) // so a deadline turns into "has passed" on its own
  return (
    <li className="rounded-lg border border-amber-300 bg-amber-50 p-3">
      <p className="text-xs font-semibold tracking-wide text-amber-800 uppercase">Decision for {forWhom(decision)}</p>
      <p className="mt-0.5 font-medium break-words">{decision.question}</p>
      <p className="text-sm text-slate-700">{decisionStatus(decision, now).text}</p>
      {decision.note && <p className="text-sm break-words text-slate-600 italic">“{decision.note}”</p>}
    </li>
  )
}
