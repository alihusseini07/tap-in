import { useState } from 'react'
import { answerLabel, decisionStatus, forWhom, fromClaudeCode } from '../../lib/brief.ts'
import type { LiveState } from '../../lib/liveSession.ts'
import type { Timeline } from '../../lib/timeline.ts'

/** How a new permission prompt (#16) or question from Claude (#17) is read out. */
const NEW: Record<string, string> = { approval: 'Approval needed', question: "Claude's question" }

/**
 * What to read out when something important changes: a new decision, an
 * answer, or sharing stopping. Changes in the first load aren't announced.
 */
export function useAnnouncements(state: LiveState): string {
  // Compared with the last state seen, during render (React's pattern for
  // state that follows a changing input), not in an effect.
  const [seen, setSeen] = useState<{ decisions: Timeline['decisions']; status: LiveState['status'] } | null>(null)
  const [message, setMessage] = useState('')
  const { decisions } = state.timeline
  const loaded = state.status === 'live' || state.status === 'stopped'
  if (loaded && (seen?.decisions !== decisions || seen.status !== state.status)) {
    setSeen({ decisions, status: state.status })
    if (seen) {
      const said: string[] = []
      for (const d of decisions.values()) {
        const before = seen.decisions.get(d.id)
        const what = d.question.replaceAll('`', '')
        if (!before) said.push(NEW[d.kind] ? `${NEW[d.kind]}: ${what}` : `New decision for ${forWhom(d)}: ${what}`)
        else if (before.status === 'open' && d.status !== 'open' && d.answered_by) {
          said.push(`${d.answered_by} answered: ${answerLabel(d.answer, d.kind)}`)
        } else if (before.status === 'open' && d.status !== 'open' && fromClaudeCode(d.kind)) {
          // #16, #17: closed with no viewer's answer (the host's terminal, or
          // time). A closed approval's or question's status doesn't depend on the time.
          said.push(`${what} ${decisionStatus(d, 0).text}`)
        }
      }
      if (state.status === 'stopped' && seen.status !== 'stopped') said.push('The host stopped sharing.')
      if (said.length) setMessage(said.join(' '))
    }
  }
  return message
}
