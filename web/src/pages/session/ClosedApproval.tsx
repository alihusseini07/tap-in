import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'
import { parseBrief, type DecisionStatus } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import { Dot } from '../brief/Digest.tsx'
import { Icon } from './icons.tsx'
import { Summary } from './parts.tsx'

/**
 * A permission prompt (#16) or one of Claude's questions (#17) that's closed,
 * as a quiet row about an action row's height, so it doesn't pull the eye
 * (Ali, Dec 9). Clicking it folds out a short view right there: the viewer's
 * note, the command, and a button that opens the decision panel for the
 * whole of it.
 */
export default function ClosedApproval({
  decision,
  status,
  selected,
  onOpen,
}: {
  decision: Decision
  status: DecisionStatus
  selected: boolean
  onOpen?: () => void
}) {
  const [shown, setShown] = useState(false)
  const reduced = useReducedMotion()
  const command = parseBrief(decision.brief).evidence.find((e) => e.title === 'Command')?.body ?? null
  const details = `approval-${decision.id}`
  return (
    <div
      id={`decision-${decision.id}`}
      className={`my-1 scroll-mt-4 rounded-control border bg-surface transition-colors duration-150 hover:bg-brand-soft/30 ${
        // The one open in the panel is outlined in Pool (#89, Ali); hover leaves its edge alone.
        selected ? 'border-brand ring-1 ring-brand' : 'border-border hover:border-brand-border'
      }`}
    >
      <button
        type="button"
        aria-expanded={shown}
        aria-controls={details}
        onClick={() => setShown((s) => !s)}
        // 44 px tall on phones, the minimum for a tap target.
        className="flex w-full items-start gap-3 rounded-control px-2 py-1.5 text-left max-sm:py-2.5"
      >
        <span className="mt-px flex size-6 shrink-0 items-center justify-center text-subtle">
          <Icon name={decision.kind === 'question' ? 'ask' : 'shield'} />
        </span>
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="min-w-0 text-sm/6 break-words text-muted">
            <Summary text={decision.question} />
          </span>
          <span className="flex shrink-0 items-center gap-2 self-center text-xs text-subtle">
            <Dot tone={status.tone} />
            <Summary text={status.text} />
          </span>
        </span>
        <Icon
          name="chevron"
          className={`mt-1.5 size-3.5 shrink-0 text-subtle transition-transform duration-150 ${shown ? 'rotate-90' : ''}`}
        />
      </button>
      <AnimatePresence initial={false}>
        {shown && (
          <motion.div
            id={details}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.2, ease: 'easeOut' }}
            className="overflow-hidden"
          >
            <div className="space-y-3 pr-3 pb-3 pl-11">
              {decision.note && (
                // Labelled, so it reads as the viewer's note, not a status (Ali, Dec 9).
                <div>
                  <p className="text-xs text-subtle">{decision.answered_by ? `${decision.answered_by}'s note` : 'Their note'}</p>
                  <p className="mt-0.5 text-sm break-words text-muted">“{decision.note}”</p>
                </div>
              )}
              {command && (
                <pre className="max-h-40 overflow-auto rounded-control border border-border bg-inset p-3 font-mono text-xs/5 whitespace-pre-wrap break-words text-foreground">
                  {command}
                </pre>
              )}
              <button
                type="button"
                onClick={onOpen}
                className="inline-flex min-h-9 items-center gap-1 rounded-control border border-border px-3 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-fill"
              >
                Open in panel
                <Icon name="chevron" className="size-3.5 text-subtle" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
