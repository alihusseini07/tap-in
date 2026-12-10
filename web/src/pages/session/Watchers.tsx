import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { Watcher } from '../../lib/presence.ts'
import { useMediaQuery } from '../../lib/useMediaQuery.ts'
import { Initials } from './Avatar.tsx'

/** How many other viewers show as avatars before "+N" (Ali, Dec 9). */
const SHOWN_DESKTOP = 3
const SHOWN_PHONE = 1

/**
 * The other viewers watching now (#15), as small overlapping avatars beside
 * your own in the top bar: up to 3, then "+N" for the rest; on phones one,
 * with "+N" as a badge on it.
 * Each name shows on hover and is read out ("Also watching: …"). Nothing when
 * nobody else is here, or once sharing stops.
 */
export default function Watchers({ others }: { others: Watcher[] }) {
  const wide = useMediaQuery('(min-width: 640px)')
  const reduced = useReducedMotion()
  if (others.length === 0) return null

  const limit = wide ? SHOWN_DESKTOP : SHOWN_PHONE
  const shown = others.slice(0, limit)
  const rest = others.slice(limit)
  const fade = {
    initial: { opacity: 0, scale: 0.8 },
    animate: { opacity: 1, scale: 1 },
    exit: { opacity: 0, scale: 0.8 },
    transition: { duration: reduced ? 0 : 0.15, ease: 'easeOut' as const },
  }

  const restNames = rest.map((w) => w.name).join(', ')

  // Phones: the one avatar carries the rest as a small "+N" badge on its
  // bottom-right corner (Ali, Dec 9).
  if (!wide) {
    const [first] = shown
    return (
      <ul aria-label="Also watching" className="flex items-center">
        <AnimatePresence initial={false}>
          <motion.li key={first.userId} title={rest.length ? `${first.name}, ${restNames}` : first.name} className="relative" {...fade}>
            <Initials name={first.name} small />
            <span className="sr-only">{first.name}</span>
            {rest.length > 0 && (
              <>
                <span
                  aria-hidden
                  className="absolute -right-2.5 -bottom-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-fill-strong px-0.5 text-[10px]/4 font-semibold text-foreground tabular-nums ring-2 ring-background"
                >
                  +{rest.length}
                </span>
                <span className="sr-only">and {restNames}</span>
              </>
            )}
          </motion.li>
        </AnimatePresence>
      </ul>
    )
  }

  return (
    <ul aria-label="Also watching" className="flex items-center -space-x-0.5">
      <AnimatePresence initial={false}>
        {shown.map((watcher) => (
          <motion.li key={watcher.userId} title={watcher.name} {...fade}>
            <Initials name={watcher.name} small />
            <span className="sr-only">{watcher.name}</span>
          </motion.li>
        ))}
        {rest.length > 0 && (
          <motion.li key="more" title={restNames} {...fade}>
            <span
              aria-hidden
              className="flex size-7 items-center justify-center rounded-full bg-fill text-xs font-medium text-muted tabular-nums ring-2 ring-background"
            >
              +{rest.length}
            </span>
            <span className="sr-only">and {restNames}</span>
          </motion.li>
        )}
      </AnimatePresence>
    </ul>
  )
}
