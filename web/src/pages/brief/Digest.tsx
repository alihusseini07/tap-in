import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  answerLabel,
  decisionStatus,
  parseBrief,
  parseOptions,
  recommendedIndex,
  type Brief as BriefFields,
  type DecisionStatus,
  type Option,
} from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import { Folded, Summary } from '../session/parts.tsx'
import { useNow } from '../session/useNow.ts'
import AnswerForm, { type Answering } from './AnswerForm.tsx'

/**
 * A decision's digest (#9, restyled in #50), shown in the decision panel:
 * `DigestInfo` (why you, where it stands, the host's note, then the context,
 * what it affects and the evidence) scrolls, and `DecisionControls` (the
 * choice) is pinned under it, so the choice is read after what it depends on. No filled
 * boxes: sections are separated by space and soft lines, and colour marks
 * status only (Ali, Dec 9). The panel's question is its h2, so section titles
 * are h3. Everything renders as React text, never HTML.
 */

/** Everything but the choice: why you, the status, context, what it affects, evidence. */
export function DigestInfo({
  decision,
  stopped,
  hostName,
}: {
  decision: Decision
  stopped: boolean
  /** Who the host is, for their note's "From <host>" (#11). */
  hostName: string | null
}) {
  const now = useNow(30_000) // so "Answer by" turns into "has passed" on its own
  const brief = parseBrief(decision.brief)
  return (
    <div className="space-y-8">
      {/* Under the question: why it's yours (small), where it stands, then the
          host's note as a message from them (Ali, Dec 9). */}
      <div className="space-y-5">
        <div className="space-y-1.5">
          {brief.whyYou && <p className="text-sm text-subtle">{brief.whyYou}</p>}
          <StatusLine status={decisionStatus(decision, now)} note={decision.note} />
          {stopped && (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Dot tone="muted" />
              The host stopped sharing. This brief is as it was then.
            </p>
          )}
        </div>
        {brief.hostNote && <HostNote note={brief.hostNote} hostName={hostName} />}
      </div>

      <Context context={brief.context} />

      {(brief.affects.length > 0 || brief.undo) && (
        <Section title="What it affects">
          <dl className="space-y-2">
            {brief.undo && (
              <Row label="Undo">
                <span className="inline-flex items-center gap-2">
                  <Dot tone={brief.undo === 'hard' ? 'waiting' : 'done'} />
                  {brief.undo === 'hard' ? 'Hard to undo' : 'Easy to undo'}
                </span>
              </Row>
            )}
            {brief.affects.length > 0 && (
              <Row label="Touches">
                <ul className="flex flex-wrap gap-x-4 gap-y-1">
                  {brief.affects.map((item, i) => (
                    <li key={i} className="min-w-0">
                      <code className="font-mono text-sm break-all text-muted">{item}</code>
                    </li>
                  ))}
                </ul>
              </Row>
            )}
          </dl>
        </Section>
      )}

      {brief.evidence.length > 0 && (
        <Section title="Evidence">
          {brief.evidence.map((item, i) => (
            <Folded key={i} label={item.title} text={item.body} />
          ))}
        </Section>
      )}
    </div>
  )
}

/**
 * The choice: the options (or Approve and Reject) with Claude's pick, and,
 * with `answering`, tap one then confirm (#10). Once answered, the options
 * stay as the record, with the answer marked.
 */
export function DecisionControls({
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

  // #10: tap a choice, then confirm it in the form below (Ali, Dec 9).
  const [choice, setChoice] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const canAnswer = answering !== undefined && !stopped && !sent && ANSWERABLE.has(decision.status)
  const choose = canAnswer
    ? (answer: string) => {
        if (choice === null) onFormToggle?.(true)
        setChoice(answer)
      }
    : undefined
  const chosenLabel = choice === null ? '' : choiceLabel(choice, options.length > 0)

  // Collapsible, so the digest above gets the room when reading (Ali, Dec 9).
  const [shown, setShown] = useState(true)
  const title = options.length ? 'Options' : 'Approve or reject'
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
              {[options.length > 0 && `${options.length} options`, answered ? `Answered: ${choiceLabel(answered, options.length > 0)}` : pick]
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
                <ChoiceButton label="Reject" tone="reject" selected={choice === 'reject'} onClick={() => choose('reject')} />
              </>
            )}
          </div>
        )}
        {canAnswer && answering && choice !== null && (
          <AnswerForm
            answer={choice}
            label={chosenLabel}
            answering={answering}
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

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3 border-t border-border pt-6">
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      {children}
    </section>
  )
}

/**
 * The host's own words on a brief (#11), as a speech bubble pointing left,
 * with "From Sam" above it (Ali, Dec 9). React text, never HTML.
 */
function HostNote({ note, hostName }: { note: string; hostName: string | null }) {
  const who = hostName ?? 'the host'
  return (
    <figure aria-label={`Note from ${who}`}>
      <figcaption className="text-sm text-muted">From {who}</figcaption>
      <div className="relative mt-1.5 ml-1.5 rounded-card border border-border-strong bg-fill px-4 py-3">
        {/* The bubble's pointer, on its left like a chat bubble's: a small rounded
            square turned 45°, half over the bubble's edge. Its two outer sides
            carry the outline on; its fill hides the bubble's edge behind it.
            Its 3px radius is a deliberate exception to the house radii: the
            pointer is too small for rounded-control. */}
        <span
          aria-hidden
          className="absolute top-3.5 -left-[7px] size-3 rotate-45 rounded-[3px] border-b border-l border-border-strong bg-fill"
        />
        <blockquote className="relative break-words whitespace-pre-line text-foreground">{note}</blockquote>
      </div>
    </figure>
  )
}

/** A label and its value: side by side on wide screens, stacked on phones. */
function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-x-6 gap-y-0.5 sm:grid-cols-[9rem_1fr]">
      <dt className="text-sm text-muted sm:pt-0.5">{label}</dt>
      <dd className="min-w-0 break-words">{children}</dd>
    </div>
  )
}

const DOTS: Record<DecisionStatus['tone'], string> = {
  waiting: 'bg-attention',
  continuing: 'bg-attention',
  done: 'bg-success',
  muted: 'bg-neutral',
}

/** A status dot, always beside words that say the status. Also used by the chat's decision cards. */
export function Dot({ tone }: { tone: DecisionStatus['tone'] }) {
  return <span aria-hidden className={`inline-block size-2 shrink-0 rounded-full ${DOTS[tone]}`} />
}

function StatusLine({ status, note }: { status: DecisionStatus; note: string | null }) {
  return (
    <div role="status" className="text-sm">
      <p className="flex items-baseline gap-2 font-medium break-words">
        <span className="relative -top-px">
          <Dot tone={status.tone} />
        </span>
        <span>
          <Summary text={status.text} />
        </span>
      </p>
      {note && <p className="mt-1 pl-4 break-words text-muted">“{note}”</p>}
    </div>
  )
}

/** Statuses answer_decision accepts. */
const ANSWERABLE = new Set(['open', 'provisional', 'escalated'])

/** What the Send button names: an option's label, or Approve, Reject, None of these. */
function choiceLabel(choice: string, withOptions: boolean): string {
  if (choice === 'reject' && withOptions) return 'None of these'
  return answerLabel(choice)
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

function Context({ context }: { context: BriefFields['context'] }) {
  const { text, goal, decisionsSoFar, constraints } = context
  if (!text && !goal && decisionsSoFar.length === 0 && constraints.length === 0) return null
  return (
    <Section title="Context">
      {text && <p className="break-words whitespace-pre-line">{text}</p>}
      {(goal || decisionsSoFar.length > 0 || constraints.length > 0) && (
        <dl className="space-y-3">
          {goal && (
            <Row label="Goal">
              <Summary text={goal} />
            </Row>
          )}
          {decisionsSoFar.length > 0 && (
            <Row label="Decided so far">
              <ul className="space-y-1">
                {decisionsSoFar.map((d, i) => (
                  <li key={i}>
                    <Summary text={d.what} />
                    {d.by && <span className="text-subtle"> · {d.by}</span>}
                  </li>
                ))}
              </ul>
            </Row>
          )}
          {constraints.length > 0 && (
            <Row label="Constraints">
              <ul className="space-y-1">
                {constraints.map((c, i) => (
                  <li key={i}>
                    <Summary text={c} />
                  </li>
                ))}
              </ul>
            </Row>
          )}
        </dl>
      )}
    </Section>
  )
}
