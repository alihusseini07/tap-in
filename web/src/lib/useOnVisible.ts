import { useEffect, useRef } from 'react'

/**
 * Calls `callback` each time the tab comes back into view (#60): a laptop
 * that slept, or a tab left in the background, may have missed live events,
 * so the dashboard and its parts load again. The latest `callback` is used;
 * the listener is added once.
 */
export function useOnVisible(callback: () => void): void {
  const latest = useRef(callback)
  useEffect(() => {
    latest.current = callback
  })
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') latest.current()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
}
