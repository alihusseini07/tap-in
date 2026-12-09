import type { Decision } from '../../lib/timeline.ts'

/**
 * A decision, as one read-only entry where it was asked (#13): the question,
 * who it's for, and its state. The full brief and answering are #9 and #10.
 */
export default function DecisionItem({ decision }: { decision: Decision }) {
  return (
    <li className="rounded-lg border border-amber-300 bg-amber-50 p-3">
      <p className="text-xs font-semibold tracking-wide text-amber-800 uppercase">Decision for {forWhom(decision)}</p>
      <p className="mt-0.5 font-medium break-words">{decision.question}</p>
      <p className="text-sm text-slate-700">{state(decision)}</p>
      {decision.note && <p className="text-sm break-words text-slate-600 italic">“{decision.note}”</p>}
    </li>
  )
}

function forWhom({ assignee, role }: Decision): string {
  if (assignee && role) return `${assignee} (${role})`
  if (assignee) return assignee
  if (role) return `the ${role}`
  return 'a teammate'
}

function answerLabel(answer: string | null): string {
  if (answer === 'approve') return 'Approve'
  if (answer === 'reject') return 'Reject'
  return answer ?? ''
}

function state(d: Decision): string {
  switch (d.status) {
    case 'answered':
      return `${d.answered_by ?? 'A teammate'} answered: ${answerLabel(d.answer)}`
    case 'provisional':
      return `No answer in time: going with Claude's pick for now (${answerLabel(d.answer ?? d.recommendation)})`
    case 'escalated':
      return 'No answer in time: passed to a backup'
    case 'cancelled':
      return 'Cancelled'
    default:
      return 'Waiting for an answer'
  }
}
