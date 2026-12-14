import { motion, useReducedMotion } from 'motion/react'
import { Link } from 'react-router'
import { SETTINGS_SECTIONS, type SettingsSection } from './settingsSections.ts'

/**
 * The categories (#87): a list beside the page from 1024 px, and tabs
 * above it on smaller screens, wrapping onto a second row if they must. Each is a
 * link (`?section=`), so Back, a new tab and a shared link all work.
 */
export default function SectionList({ current, marked }: { current: SettingsSection; marked: SettingsSection | null }) {
  return (
    // Phones: the tabs wrap onto a second row, so none is cut off (#87 review).
    <nav aria-label="Settings sections" className="mt-4 lg:mt-6">
      <ul className="flex flex-wrap gap-1 lg:flex-col">
        {SETTINGS_SECTIONS.map(({ id, label }) => {
          const here = id === current
          return (
            <li key={id}>
              <Link
                to={{ search: `?section=${id}` }}
                aria-current={here ? 'page' : undefined}
                className={`relative flex min-h-11 items-center gap-2 rounded-control border px-3 text-sm whitespace-nowrap transition-colors duration-150 lg:min-h-10 ${
                  here
                    ? 'border-brand-border bg-brand-selection font-semibold text-foreground'
                    : 'border-transparent font-medium text-muted hover:border-brand-border hover:text-foreground'
                }`}
              >
                {/* Something waits for you there: the agreement (#87, Ali, Dec 13: a dot on the left, pulsing). */}
                {id === marked && <PulseDot />}
                {label}
                {id === marked && <span className="sr-only">, needs you</span>}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/**
 * An amber dot with a ring that grows and fades every few seconds (Ali,
 * Dec 13), so a waiting agreement catches the eye without nagging. Still
 * under reduced motion.
 */
function PulseDot() {
  const reduced = useReducedMotion()
  return (
    <span aria-hidden className="relative flex size-2 shrink-0">
      {!reduced && (
        <motion.span
          className="absolute inset-0 rounded-full bg-attention"
          initial={{ scale: 1, opacity: 0.7 }}
          animate={{ scale: 2.6, opacity: 0 }}
          transition={{ duration: 1.2, ease: 'easeOut', repeat: Infinity, repeatDelay: 2.4 }}
        />
      )}
      {/* A darker amber edge: the dot alone is 2.1:1 on the light page (#87 review, WCAG 1.4.11). */}
      <span className="relative size-2 rounded-full bg-attention ring-1 ring-attention-text" />
    </span>
  )
}
