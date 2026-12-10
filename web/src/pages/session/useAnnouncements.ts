import { useState } from 'react'
import { answerLabel, forWhom } from '../../lib/brief.ts'
import type { LiveState } from '../../lib/liveSession.ts'
import type { Timeline } from '../../lib/timeline.ts'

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
        if (!before) said.push(d.kind === 'approval' ? `Approval needed: ${what}` : `New decision for ${forWhom(d)}: ${what}`)
        else if (before.status === 'open' && d.status !== 'open' && d.answered_by) {
          said.push(`${d.answered_by} answered: ${answerLabel(d.answer, d.kind)}`)
        }
      }
      if (state.status === 'stopped' && seen.status !== 'stopped') said.push('The host stopped sharing.')
      if (said.length) setMessage(said.join(' '))
    }
  }
  return message
}
