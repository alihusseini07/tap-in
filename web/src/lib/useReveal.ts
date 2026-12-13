import { useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'

/** How long a revealed thing stays flagged (ms); the ring fades out as the flag goes. */
export const REVEAL_MS = 900

export interface RevealTarget {
  /** What to bring into view. */
  scroll: HTMLElement | null
  /** What gets focus (often `scroll` itself, or its heading). */
  focus?: HTMLElement | null
  block?: ScrollLogicalPosition
}

/**
 * Jump, focus and ring briefly (#60, Ali, Dec 12): the dashboard's Need you
 * tile and How to use's fields. `reveal(value, target)` brings the target into
 * view (instantly under reduced motion), moves focus without scrolling again,
 * and returns `value` as revealed for REVEAL_MS, so the caller can ring it.
 */
export function useReveal<T>(): [T | null, (value: T, target: RevealTarget) => void] {
  const [revealed, setRevealed] = useState<T | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reduced = useReducedMotion()
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )
  const reveal = (value: T, { scroll, focus = scroll, block = 'start' }: RevealTarget) => {
    scroll?.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block })
    focus?.focus({ preventScroll: true })
    if (timer.current) clearTimeout(timer.current)
    setRevealed(value)
    timer.current = setTimeout(() => setRevealed(null), REVEAL_MS)
  }
  return [revealed, reveal]
}
