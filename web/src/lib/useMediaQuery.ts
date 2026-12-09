import { useSyncExternalStore } from 'react'

/**
 * Whether a media query matches, kept up to date. Where matchMedia is missing
 * (jsdom in tests) it counts as matching, so tests see the desktop layout.
 */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      const list = window.matchMedia?.(query)
      list?.addEventListener('change', onChange)
      return () => list?.removeEventListener('change', onChange)
    },
    () => window.matchMedia?.(query).matches ?? true,
  )
}
