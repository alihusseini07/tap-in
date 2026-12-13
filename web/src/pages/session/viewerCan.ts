import { createContext, useContext } from 'react'
import { CAN_ALL, mayAnswer, type ViewerCan } from '../../lib/permissions.ts'
import type { Decision } from '../../lib/timeline.ts'

/**
 * What this viewer may do in the session (#71), for the parts that word an
 * ask: the live page provides it from the session's switches. Everything is
 * allowed where nothing provides it (the brief alone, the homepage's drawing).
 */
export const ViewerCanContext = createContext<ViewerCan>(CAN_ALL)

/** The host turned off answering this kind of ask from the page, so only the host answers it. */
export function useHostOnly(decision: Pick<Decision, 'kind'>): boolean {
  return !mayAnswer(decision.kind, useContext(ViewerCanContext))
}
