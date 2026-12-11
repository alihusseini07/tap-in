import { useState } from 'react'
import { newAsk } from '../../lib/brief.ts'
import type { LiveState } from '../../lib/liveSession.ts'
import type { Timeline } from '../../lib/timeline.ts'

/**
 * The latest new ask's id, and how many have arrived, so a dismissal holds
 * until the next one. Its id only: the page reads the ask from the live
 * timeline, which a copy kept here would fall behind.
 */
export type NewAsk = { id: string; count: number }

/**
 * #80: the latest ask (decision, approval or question) that arrived while
 * this page was open and live, for the page to bring up. What the first load
 * finds isn't new. Compared with the last decisions seen, during render
 * (React's pattern for state that follows a changing input), as
 * useAnnouncements does.
 */
export function useNewAsk(state: LiveState, now: number): NewAsk | null {
  const [seen, setSeen] = useState<Timeline['decisions'] | null>(null)
  const [latest, setLatest] = useState<NewAsk | null>(null)
  const { decisions } = state.timeline
  if (state.status === 'live' && seen !== decisions) {
    setSeen(decisions)
    const ask = newAsk(seen, decisions, now)
    if (ask) setLatest({ id: ask.id, count: (latest?.count ?? 0) + 1 })
  }
  return latest
}
