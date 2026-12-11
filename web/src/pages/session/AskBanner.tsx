import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef } from 'react'
import { decisionStatus, kindName } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import { Dot } from '../brief/Digest.tsx'
import { NOTE_BOX_ID } from './NoteBar.tsx'
import { Summary } from './parts.tsx'
import { useOtherQuestions } from './questionCall.ts'
import { useNow } from './useNow.ts'

/**
 * #80: a new ask (an approval, a decision or Claude's question) shows here,
 * above the note bar, at every width; nothing opens by itself (Ali, Dec 11):
 * what it is (and how many more wait), the question on one line, its status
 * (an approval's or question's time limit), "Answer" (opens the panel on it)
 * and a close button. Nothing takes focus when it comes; screen readers hear
 * the ask through useAnnouncements. If it goes while it has focus (dismissed,
 * or answered elsewhere), focus moves to the note box, not the page's top.
 */
export default function AskBanner({
  decision,
  more,
  onAnswer,
  onDismiss,
}: {
  decision: Decision
  /** Other asks also waiting for an answer. */
  more: number
  onAnswer: () => void
  onDismiss: () => void
}) {
  const reduced = useReducedMotion()
  const now = useNow(5_000) // so "Answer by" turns into "has passed" on its own
  const status = decisionStatus(decision, now, useOtherQuestions(decision))
  const what = kindName(decision.kind)?.waiting ?? 'Decision'

  // Focus is in the banner (its buttons) until it moves elsewhere, e.g. into
  // the panel Answer opens. Removed with focus still in it, hand it on.
  const focused = useRef(false)
  useEffect(
    () => () => {
      if (focused.current) document.getElementById(NOTE_BOX_ID)?.focus()
    },
    [],
  )

  return (
    <motion.section
      aria-label="New ask"
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={{ duration: reduced ? 0 : 0.2, ease: 'easeOut' }}
      onFocus={() => (focused.current = true)}
      onBlur={() => (focused.current = false)}
      className="shrink-0 px-4 pt-2 sm:px-6 lg:px-10"
    >
      <div className="rounded-card border border-brand-border bg-surface py-2 pr-2 pl-4">
        <div className="flex items-center gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-xs text-brand-text">
              {what}
              {more > 0 && <span className="text-muted"> · {more} more waiting</span>}
            </p>
            <p className="truncate text-sm font-medium">
              <Summary text={decision.question} />
            </p>
          </div>
          <button
            type="button"
            onClick={onAnswer}
            className="min-h-11 shrink-0 rounded-control bg-accent px-4 text-sm font-medium text-accent-foreground transition-colors duration-150 hover:bg-accent-hover"
          >
            Answer
          </button>
          <button
            type="button"
            aria-label="Dismiss new ask"
            onClick={onDismiss}
            className="flex size-11 shrink-0 items-center justify-center rounded-control text-muted transition-colors duration-150 hover:bg-fill hover:text-foreground"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>
        {/* Under the whole row, so it has the width: an approval's time limit fits on a phone. */}
        <p className="mt-0.5 flex items-baseline gap-1.5 pr-2 text-xs text-muted">
          <span className="relative -top-px">
            <Dot tone={status.tone} />
          </span>
          <span className="min-w-0">
            <Summary text={status.text} />
          </span>
        </p>
      </div>
    </motion.section>
  )
}
