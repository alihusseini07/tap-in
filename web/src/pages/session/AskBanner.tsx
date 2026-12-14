import { motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useRef } from 'react'
import { decisionStatus, formatClock, kindName } from '../../lib/brief.ts'
import { codeSpans, type Decision } from '../../lib/timeline.ts'
import { Dot } from '../brief/Digest.tsx'
import { accentFill } from '../ui/styles.ts'
import { NOTE_BOX_ID } from './NoteBar.tsx'
import { useOtherQuestions } from './questionCall.ts'
import { useNow } from './useNow.ts'

/**
 * #80: a new ask (an approval, a decision or Claude's question) shows here,
 * above the note bar, at every width; nothing opens by itself (Ali, Dec 11):
 * what it is, when to answer by and how many more wait, then the question on
 * one line; the whole banner opens the panel on it (#87), and a close button. Nothing takes focus when it comes; screen readers hear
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

  // One short line above the question (#87, Ali, Dec 13: three lines of
  // small text looked cluttered): the kind, when to answer by, and how many
  // more wait. The dot keeps the status's tone; the full wording is in the panel.
  const by = decision.deadline ? `answer by ${formatClock(decision.deadline, now)}` : status.tone === 'waiting' ? 'Claude is waiting' : null
  const plain = decision.question.replaceAll('`', '')
  // The short line describes the button, so screen readers hear it too (#87 review).
  const detailsId = useId()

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
      <div className="flex items-center gap-1 rounded-card border border-brand-border bg-surface p-1.5">
        {/* The whole banner opens the panel (#87, Ali, Dec 13), not only its button; Answer is centred in it. */}
        <button
          type="button"
          onClick={onAnswer}
          aria-label={`Answer: ${plain}`}
          aria-describedby={detailsId}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-control py-1.5 pr-1.5 pl-2.5 text-left transition-colors duration-150 hover:bg-brand-soft/50"
        >
          <span className="min-w-0 flex-1">
            <span id={detailsId} className="flex items-center gap-1.5 text-xs text-muted">
              <Dot tone={status.tone} />
              <span className="truncate">
                <span className="font-medium text-brand-text">{what}</span>
                {by && <> · {by}</>}
                {more > 0 && <> · {more} more waiting</>}
              </span>
            </span>
            {/* Commands in mono, without the code chips: quieter in one line. */}
            <span className="mt-0.5 block truncate text-sm font-medium">
              {codeSpans(decision.question).map((span, i) =>
                span.code ? (
                  <code key={i} translate="no" className="font-mono text-[0.9em]">
                    {span.text}
                  </code>
                ) : (
                  <span key={i}>{span.text}</span>
                ),
              )}
            </span>
          </span>
          <span aria-hidden className={`flex min-h-10 shrink-0 items-center rounded-control px-4 text-sm font-medium ${accentFill}`}>
            Answer
          </span>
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
    </motion.section>
  )
}
