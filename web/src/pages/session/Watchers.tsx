import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import type { Watcher } from '../../lib/presence.ts'
import { useMediaQuery } from '../../lib/useMediaQuery.ts'
import { Initials } from './Avatar.tsx'

/** How many other viewers show as avatars before "+N" (Ali, Dec 9). */
const SHOWN_DESKTOP = 3
const SHOWN_PHONE = 1

/**
 * The other viewers watching now (#15), as small avatars beside your own in
 * the top bar: up to 3, then "+N" for the rest; on phones one, with "+N" as a
 * badge on it. One button: it opens your menu, which lists everyone, so the
 * names are a tap away on phones too. Each avatar has a thin Pool edge
 * (#89), and its name shows on hover. Nothing when nobody else is here, or
 * once sharing stops.
 */
export default function Watchers({ others, open, onToggle }: { others: Watcher[]; open: boolean; onToggle: () => void }) {
  const wide = useMediaQuery('(min-width: 640px)')
  const reduced = useReducedMotion()
  if (others.length === 0) return null

  const shown = others.slice(0, wide ? SHOWN_DESKTOP : SHOWN_PHONE)
  const rest = others.slice(shown.length)
  const fade = {
    initial: { opacity: 0, scale: 0.8 },
    animate: { opacity: 1, scale: 1 },
    exit: { opacity: 0, scale: 0.8 },
    transition: { duration: reduced ? 0 : 0.15, ease: 'easeOut' as const },
  }
  const label = `Also watching: ${others.map((w) => w.name).join(', ')}`

  return (
    <button
      type="button"
      aria-haspopup="true"
      aria-expanded={open}
      aria-label={label}
      onClick={onToggle}
      // On phones the tap area grows to 44 px without changing the look.
      className="relative flex items-center rounded-full max-sm:after:absolute max-sm:after:-inset-2"
    >
      {/* Overlapping, as Claude's artifacts show viewers (Ali, Dec 10); each
          avatar's cut-out ring in the bar's tint keeps them apart. */}
      <span className={`flex items-center ${wide ? '-space-x-2' : ''}`}>
        <AnimatePresence initial={false}>
          {shown.map((watcher, i) => (
            <motion.span key={watcher.userId} title={watcher.name} className="relative" {...fade}>
              <Initials name={watcher.name} small className="border border-brand/70 ring-2 ring-brand-wash-bar" />
              {/* Phones: the rest as a small badge on the one avatar's corner (Ali, Dec 9). */}
              {!wide && i === 0 && rest.length > 0 && (
                <span
                  aria-hidden
                  className="absolute -right-2.5 -bottom-2 flex h-4 min-w-4 items-center justify-center rounded-full bg-fill-strong px-0.5 text-[10px]/4 font-semibold text-foreground tabular-nums ring-2 ring-brand-wash-bar"
                >
                  +{rest.length}
                </span>
              )}
            </motion.span>
          ))}
          {wide && rest.length > 0 && (
            <motion.span key="more" title={rest.map((w) => w.name).join(', ')} {...fade}>
              <span
                aria-hidden
                className="flex size-7 items-center justify-center rounded-full bg-fill text-xs font-medium text-muted tabular-nums ring-2 ring-brand-wash-bar"
              >
                +{rest.length}
              </span>
            </motion.span>
          )}
        </AnimatePresence>
      </span>
    </button>
  )
}
