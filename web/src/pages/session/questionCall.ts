import { createContext, useContext } from 'react'
import type { Decision } from '../../lib/timeline.ts'

/**
 * Every decision in the session, so one of Claude's questions (#17) can see
 * the rest of its AskUserQuestion call: Claude gets the call's answers all at
 * once, or none. The live page provides it.
 */
export const DecisionsContext = createContext<ReadonlyMap<string, Decision>>(new Map())

/** The other questions of a question's call (#17); none for any other kind of decision. */
export function useOtherQuestions(decision: Decision): Decision[] {
  const all = useContext(DecisionsContext)
  if (decision.kind !== 'question' || !decision.call_id) return []
  return [...all.values()].filter((d) => d.call_id === decision.call_id && d.id !== decision.id)
}
