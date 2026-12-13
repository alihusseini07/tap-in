import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useContext, useEffect, useId, useRef, useState } from 'react'
import { answerLabel, awaitingAnswer, fromClaudeCode, parseOptions, recommendedIndex, type Option } from '../../lib/brief.ts'
import { offLine } from '../../lib/permissions.ts'
import type { Decision } from '../../lib/timeline.ts'
import { Summary } from '../session/parts.tsx'
import { useOtherQuestions } from '../session/questionCall.ts'
import { ViewerCanContext } from '../session/viewerCan.ts'
import { useNow } from '../session/useNow.ts'
import AnswerForm, { type Answering } from './AnswerForm.tsx'
import { Dot } from './Digest.tsx'

// The decision panel's choice (#10, #50): split out of Digest.tsx in the
// pre-PR audit to keep each file to one job.

/**
 * The choice: the options (or Approve and Reject) with Claude's pick, and,
 * with `answering`, tap one then confirm (#10). Once answered, the options
 * stay as the record, with the answer marked. One of Claude's questions
 * (#17) takes only its options: one, or for multi-select, tick one or more,
 * then confirm.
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
  // #71: why this viewer can't answer it (the host turned that off), shown
  // where Approve and Deny would be while it still waits; from the page's
  // ViewerCanContext (everything allowed outside a live page).
  const locked = offLine(decision.kind, useContext(ViewerCanContext))
  const options = parseOptions(decision.options)
  const picked = recommendedIndex(options, decision.recommendation)
  const answered = decision.status === 'answered' || decision.status === 'provisional' ? decision.answer : null
  // #16: a permission prompt is approved or denied, and only until its deadline.
  const approval = decision.kind === 'approval'
  // #17: one of Claude's questions takes only its options, also only until its deadline.
  const question = decision.kind === 'question'
  const multi = question && decision.multi_select
  // How many questions Claude asked in this call: it gets their answers all at once.
  const asked = useOtherQuestions(decision).length + 1
  const now = useNow(5_000)
  // The options' group is named by the tray's title, for screen readers.
  const titleId = useId()

  // #10: tap a choice, then confirm it in the form below (Ali, Dec 9).
  const [choice, setChoice] = useState<string | null>(null)
  // #17: a multi-select question's ticked options.
  const [ticked, setTicked] = useState<string[]>([])
  const [sent, setSent] = useState(false)
  const canAnswer =
    answering !== undefined &&
    !stopped &&
    !sent &&
    ANSWERABLE.has(decision.status) &&
    (!fromClaudeCode(decision.kind) || awaitingAnswer(decision, now))
  const choose = canAnswer
    ? (answer: string) => {
        if (multi) {
          const next = ticked.includes(answer) ? ticked.filter((t) => t !== answer) : [...ticked, answer]
          if (ticked.length === 0 || next.length === 0) onFormToggle?.(next.length > 0)
          return setTicked(next)
        }
        if (choice === null) onFormToggle?.(true)
        setChoice(answer)
      }
    : undefined
  // Ticked options in the order Claude listed them.
  const picks = options.map((o) => o.label).filter((label) => ticked.includes(label))
  const chosenLabel = multi ? picks.join(', ') : choice === null ? '' : choiceLabel(choice, options.length > 0, decision.kind)
  // Once answered, a question's picks; otherwise the answer.
  const answeredLabels = question ? (decision.picks ?? []) : answered !== null ? [answered] : []

  // Collapsible, so the digest above gets the room when reading (Ali, Dec 9).
  const [shown, setShown] = useState(true)
  const title = question
    ? multi
      ? 'Pick one or more'
      : 'Pick one'
    : options.length
      ? 'Options'
      : approval
        ? 'Approve or deny'
        : 'Approve or reject'
  const pick = decision.recommendation ? `Claude recommends ${choiceLabel(decision.recommendation, options.length > 0)}` : null

  const reduced = useReducedMotion()

  // In the tray, opening the form scrolls down to it; not for multi-select,
  // where you're likely to tick more than one (#17 review, Ali, Dec 10).
  const scroller = useRef<HTMLDivElement>(null)
  const formOpen = canAnswer && (multi ? picks.length > 0 : choice !== null)
  useEffect(() => {
    const pane = scroller.current
    if (formOpen && pane && !multi) pane.scrollTo?.({ top: pane.scrollHeight, behavior: 'smooth' })
  }, [formOpen, multi])

  // A fixed title bar with a line under it; only what's below it scrolls, so
  // the title never moves (Ali, Dec 9).
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <h3 id={titleId} className="shrink-0 border-b border-border-strong px-5 pt-4 pb-2.5 text-base font-semibold text-foreground">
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
          <ol role="group" aria-labelledby={titleId} className="space-y-2">
            {options.map((option, i) => (
              <OptionRow
                key={`${i}-${option.label}`}
                option={option}
                recommended={i === picked}
                reason={i === picked ? decision.recommendation_reason : null}
                chosen={answeredLabels.includes(option.label)}
                selected={canAnswer && (multi ? ticked.includes(option.label) : choice === option.label)}
                tick={multi && canAnswer}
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
        {choose && !question && (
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
        {locked && !stopped && ANSWERABLE.has(decision.status) && (!fromClaudeCode(decision.kind) || awaitingAnswer(decision, now)) && (
          <p className="flex items-start gap-2 text-sm text-pretty text-muted">
            <svg aria-hidden viewBox="0 0 24 24" className="mt-0.5 size-4 shrink-0 text-subtle" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="5" y="11" width="14" height="9" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            {locked}
          </p>
        )}
        {formOpen && answering && (
          <AnswerForm
            answer={question ? (multi ? picks : [choice ?? '']) : (choice ?? '')}
            label={chosenLabel}
            answering={answering}
            finePrint={
              approval
                ? 'Answers are final: Claude Code acts on it right away.'
                : question
                  ? questionFinePrint(asked)
                  : undefined
            }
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

/** #17: when Claude gets a question's answer, given how many it asked in the call. */
function questionFinePrint(asked: number): string {
  if (asked === 1) return 'Answers are final: Claude gets it right away.'
  const all = asked === 2 ? 'both' : `all ${asked}`
  return `Answers are final: Claude gets them once ${all} of its questions are answered.`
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
  tick = false,
  onSelect,
}: {
  option: Option
  recommended: boolean
  reason: string | null
  chosen: boolean
  selected: boolean
  /** A multi-select question's row (#17): a box to tick, so more than one reads as allowed. */
  tick?: boolean
  /** Set while the decision can be answered: the row is a button that selects it (#10). */
  onSelect?: () => void
}) {
  // Spans, not paragraphs: a button may hold only phrasing content.
  const body = (
    <>
      <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <span className="flex min-w-0 items-baseline gap-3 font-medium break-words">
          {tick && <TickBox ticked={selected} />}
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
        // Lined up with the label, past the tick box (#17 review).
        <span className={`mt-1 block text-sm break-words text-muted ${tick ? 'pl-7' : ''}`}>
          <Summary text={option.tradeoff} />
        </span>
      )}
      {reason && <Reason text={reason} />}
    </>
  )
  // The picked option in Pool (#89); the hover fill stays off it.
  const border = selected ? 'border-brand ring-1 ring-brand bg-brand-soft' : chosen ? 'border-border-strong' : 'border-border'
  return (
    <li>
      {onSelect ? (
        <button
          type="button"
          aria-pressed={selected}
          onClick={onSelect}
          className={`block w-full rounded-card border p-4 text-left transition-colors duration-150 ${selected ? '' : 'hover:bg-fill/60'} ${border}`}
        >
          {body}
        </button>
      ) : (
        <div className={`rounded-card border p-4 ${border}`}>{body}</div>
      )}
    </li>
  )
}

/** A checkbox look for a multi-select row (#17); the row's button carries the state (aria-pressed). */
function TickBox({ ticked }: { ticked: boolean }) {
  return (
    <span
      aria-hidden
      className={`relative top-0.5 flex size-4 shrink-0 items-center justify-center rounded-sm border transition-colors duration-150 ${
        // Empty, it's drawn in the subtle text colour: a border colour is too
        // faint for a control (WCAG 1.4.11, #17 review).
        ticked ? 'border-foreground bg-foreground text-background' : 'border-current text-subtle'
      }`}
    >
      {ticked && (
        <svg viewBox="0 0 24 24" className="size-3" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12l5 5 9-10" />
        </svg>
      )}
    </span>
  )
}

function Reason({ text }: { text: string }) {
  return (
    <span className="mt-2 block border-l-2 border-border pl-3 text-sm break-words text-muted">
      <Summary text={text} />
    </span>
  )
}
