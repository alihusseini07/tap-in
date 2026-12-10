import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { answerLabel, awaitingAnswer, parseOptions, recommendedIndex, type Option } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import { Summary } from '../session/parts.tsx'
import { useNow } from '../session/useNow.ts'
import AnswerForm, { type Answering } from './AnswerForm.tsx'
import { Dot } from './Digest.tsx'

// The decision panel's choice (#10, #50): split out of Digest.tsx in the
// pre-PR audit to keep each file to one job.

/**
 * The choice: the options (or Approve and Reject) with Claude's pick, and,
 * with `answering`, tap one then confirm (#10). Once answered, the options
 * stay as the record, with the answer marked.
 */
export default function DecisionControls({
  decision,
  stopped,
  answering,
  onFormToggle,
}: {
  decision: Decision
  stopped: boolean
  answering?: Answering
  /**
   * Called just before the answer form opens (true) and when it closes or the
   * options fold (false), so the panel can hold its height steady (#50).
   */
  onFormToggle?: (opening: boolean) => void
}) {
  const options = parseOptions(decision.options)
  const picked = recommendedIndex(options, decision.recommendation)
  const answered = decision.status === 'answered' || decision.status === 'provisional' ? decision.answer : null
  // #16: a permission prompt is approved or denied, and only until its deadline.
  const approval = decision.kind === 'approval'
  const now = useNow(5_000)

  // #10: tap a choice, then confirm it in the form below (Ali, Dec 9).
  const [choice, setChoice] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const canAnswer =
    answering !== undefined && !stopped && !sent && ANSWERABLE.has(decision.status) && (!approval || awaitingAnswer(decision, now))
  const choose = canAnswer
    ? (answer: string) => {
        if (choice === null) onFormToggle?.(true)
        setChoice(answer)
      }
    : undefined
  const chosenLabel = choice === null ? '' : choiceLabel(choice, options.length > 0, decision.kind)

  // Collapsible, so the digest above gets the room when reading (Ali, Dec 9).
  const [shown, setShown] = useState(true)
  const title = options.length ? 'Options' : approval ? 'Approve or deny' : 'Approve or reject'
  const pick = decision.recommendation ? `Claude recommends ${choiceLabel(decision.recommendation, options.length > 0)}` : null

  const reduced = useReducedMotion()

  // In the tray, opening the form scrolls down to it.
  const scroller = useRef<HTMLDivElement>(null)
  const formOpen = canAnswer && choice !== null
  useEffect(() => {
    const pane = scroller.current
    if (formOpen && pane) pane.scrollTo?.({ top: pane.scrollHeight, behavior: 'smooth' })
  }, [formOpen])

  // A fixed title bar with a line under it; only what's below it scrolls, so
  // the title never moves (Ali, Dec 9).
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h3 className="shrink-0 border-b border-border-strong px-5 pt-4 pb-2.5 text-base font-semibold text-foreground">
        <button
          type="button"
          aria-expanded={shown}
          onClick={() => {
            onFormToggle?.(false)
            setShown((s) => !s)
          }}
          className="-mx-1 inline-flex items-center gap-1.5 rounded-control px-1 transition-colors duration-150 hover:text-muted"
        >
          {title}
          <svg
            aria-hidden
            viewBox="0 0 24 24"
            className={`size-4 text-subtle transition-transform duration-150 ${shown ? 'rotate-90' : ''}`}
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M9 6l6 6-6 6" />
          </svg>
        </button>
      </h3>
      <div
        ref={scroller}
        className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]"
      >
        <AnimatePresence initial={false}>
          {!shown && (
            <motion.p
              key="summary"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: reduced ? 0 : 0.2, ease: 'easeOut' }}
              className="overflow-hidden text-sm text-muted"
            >
              {[options.length > 0 && `${options.length} options`, answered ? `Answered: ${choiceLabel(answered, options.length > 0, decision.kind)}` : pick]
                .filter(Boolean)
                .join(' · ')}
            </motion.p>
          )}
        </AnimatePresence>
        {/* Folded, not removed, so a half-written note survives collapsing; inert while folded. */}
        <motion.div
          initial={false}
          animate={shown ? { height: 'auto', opacity: 1 } : { height: 0, opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.25, ease: 'easeOut' }}
          inert={!shown}
          // The padding keeps focus rings and the selected option's ring from being clipped.
          className="-m-1 overflow-hidden p-1"
        >
          {controlsBody()}
        </motion.div>
      </div>
    </div>
  )

  function controlsBody() {
    return (
      <div className="space-y-3">
        {options.length > 0 && (
          <ol className="space-y-2">
            {options.map((option, i) => (
              <OptionRow
                key={`${i}-${option.label}`}
                option={option}
                recommended={i === picked}
                reason={i === picked ? decision.recommendation_reason : null}
                chosen={answered !== null && answered === option.label}
                selected={canAnswer && choice === option.label}
                onSelect={choose && (() => choose(option.label))}
              />
            ))}
          </ol>
        )}
        {picked === -1 && decision.recommendation && (
          <div className="rounded-card border border-border p-4">
            <p className="font-medium break-words">
              Claude recommends: <Summary text={answerLabel(decision.recommendation)} />
            </p>
            {decision.recommendation_reason && <Reason text={decision.recommendation_reason} />}
          </div>
        )}
        {choose && (
          <div className="flex flex-wrap gap-2">
            {options.length > 0 ? (
              <ChoiceButton label="None of these" selected={choice === 'reject'} onClick={() => choose('reject')} />
            ) : (
              <>
                <ChoiceButton label="Approve" tone="approve" selected={choice === 'approve'} onClick={() => choose('approve')} />
                <ChoiceButton label={approval ? 'Deny' : 'Reject'} tone="reject" selected={choice === 'reject'} onClick={() => choose('reject')} />
              </>
            )}
          </div>
        )}
        {canAnswer && answering && choice !== null && (
          <AnswerForm
            answer={choice}
            label={chosenLabel}
            answering={answering}
            finePrint={approval ? 'Answers are final: Claude Code acts on it right away.' : undefined}
            onSent={() => {
              onFormToggle?.(false)
              setSent(true)
            }}
          />
        )}
        {sent && decision.status !== 'answered' && (
          <p className="flex items-center gap-2 text-sm font-medium text-success-text">
            <Dot tone="done" />
            Answer sent.
          </p>
        )}
      </div>
    )
  }
}

/** Statuses answer_decision accepts. */
const ANSWERABLE = new Set(['open', 'provisional', 'escalated'])

/** What the Send button names: an option's label, or Approve, Reject (Deny for an approval), None of these. */
function choiceLabel(choice: string, withOptions: boolean, kind?: string): string {
  if (choice === 'reject' && withOptions) return 'None of these'
  return answerLabel(choice, kind)
}

// Approve and Reject carry only a subtle green or red outline (Ali, Dec 9):
// the text stays neutral, and choosing one firms up the outline.
const TONE = {
  neutral: { rest: 'border-border text-muted hover:border-border-strong hover:text-foreground', on: 'border-foreground bg-fill text-foreground' },
  approve: { rest: 'border-success-outline text-muted hover:text-foreground', on: 'border-success bg-fill text-foreground' },
  reject: { rest: 'border-danger-outline text-muted hover:text-foreground', on: 'border-danger bg-fill text-foreground' },
}

function ChoiceButton({
  label,
  selected,
  onClick,
  tone = 'neutral',
}: {
  label: string
  selected: boolean
  onClick: () => void
  tone?: keyof typeof TONE
}) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`min-h-11 rounded-control border px-4 py-2 font-medium transition-colors duration-150 ${TONE[tone][selected ? 'on' : 'rest']}`}
    >
      {label}
    </button>
  )
}

function OptionRow({
  option,
  recommended,
  reason,
  chosen,
  selected,
  onSelect,
}: {
  option: Option
  recommended: boolean
  reason: string | null
  chosen: boolean
  selected: boolean
  /** Set while the decision can be answered: the row is a button that selects it (#10). */
  onSelect?: () => void
}) {
  // Spans, not paragraphs: a button may hold only phrasing content.
  const body = (
    <>
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="font-medium break-words">
          <Summary text={option.label} />
        </span>
        {(recommended || chosen) && (
          <span className="flex gap-3 text-xs font-medium text-muted">
            {recommended && (
              <span className="inline-flex items-center gap-1 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-success-text">
                <span aria-hidden>✓</span>
                Claude recommends
              </span>
            )}
            {chosen && (
              <span className="inline-flex items-center gap-1.5">
                <Dot tone="done" />
                The answer
              </span>
            )}
          </span>
        )}
      </span>
      {option.tradeoff && (
        <span className="mt-1 block text-sm break-words text-muted">
          <Summary text={option.tradeoff} />
        </span>
      )}
      {reason && <Reason text={reason} />}
    </>
  )
  const border = selected ? 'border-foreground ring-1 ring-foreground' : chosen ? 'border-border-strong' : 'border-border'
  return (
    <li>
      {onSelect ? (
        <button
          type="button"
          aria-pressed={selected}
          onClick={onSelect}
          className={`block w-full rounded-card border p-4 text-left transition-colors duration-150 hover:bg-fill/60 ${border}`}
        >
          {body}
        </button>
      ) : (
        <div className={`rounded-card border p-4 ${border}`}>{body}</div>
      )}
    </li>
  )
}

function Reason({ text }: { text: string }) {
  return (
    <span className="mt-2 block border-l-2 border-border pl-3 text-sm break-words text-muted">
      <Summary text={text} />
    </span>
  )
}
