import { useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import AnswerForm, { type Answering } from './AnswerForm.tsx'
import HostNote from './HostNote.tsx'
import {
  answerLabel,
  decisionStatus,
  forWhom,
  parseBrief,
  parseOptions,
  recommendedIndex,
  type Brief as BriefFields,
  type DecisionStatus,
  type Option,
} from '../../lib/brief.ts'
import type { Decision, SessionInfo } from '../../lib/timeline.ts'
import { Folded, Summary } from '../session/parts.tsx'
import { useNow } from '../session/useNow.ts'

/**
 * A decision brief (#9), in docs/plan.md's order: the ask and why you, the
 * options with Claude's pick, what it affects, the context, the evidence, and
 * a way into the live session. The status line sits under the ask, so where
 * things stand is read first. Takes plain props, so the live page could show
 * it too. Everything renders as React text, never HTML.
 */
export default function Brief({
  decision,
  session,
  stopped,
  liveHref,
  answering,
}: {
  decision: Decision
  session: SessionInfo | null
  stopped: boolean
  liveHref: string
  /** How to answer (#10); without it the brief is read-only. */
  answering?: Answering
}) {
  const now = useNow(30_000) // so "Answer by" turns into "has passed" on its own
  const brief = parseBrief(decision.brief)
  const options = parseOptions(decision.options)
  const picked = recommendedIndex(options, decision.recommendation)
  const answered = decision.status === 'answered' || decision.status === 'provisional' ? decision.answer : null

  // #10: tap a choice, then confirm it in the form below (Ali, Dec 9).
  const [choice, setChoice] = useState<string | null>(null)
  const [sent, setSent] = useState(false)
  const canAnswer = answering !== undefined && !stopped && !sent && ANSWERABLE.has(decision.status)
  const choose = canAnswer ? (answer: string) => setChoice(answer) : undefined
  const chosenLabel = choice === null ? '' : choiceLabel(choice, options.length > 0)

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <p className="text-sm font-medium text-slate-500">For {forWhom(decision)}</p>
        {brief.hostNote && <HostNote note={brief.hostNote} hostName={session?.host_name ?? null} />}
        {brief.whyYou && <p>{brief.whyYou}</p>}
        <StatusLine status={decisionStatus(decision, now)} note={decision.note} />
        {stopped && (
          <p className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-medium text-slate-700">
            The host stopped sharing. This brief is as it was then.
          </p>
        )}
      </div>

      <Section title={options.length ? 'Options' : 'Approve or reject'}>
        {options.length > 0 && (
          <ol className="space-y-2">
            {options.map((option, i) => (
              <OptionCard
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
          <div className="rounded-lg border border-indigo-300 bg-indigo-50 p-3">
            <p className="font-semibold">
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
                <ChoiceButton label="Approve" selected={choice === 'approve'} onClick={() => choose('approve')} />
                <ChoiceButton label="Reject" selected={choice === 'reject'} onClick={() => choose('reject')} />
              </>
            )}
          </div>
        )}
        {canAnswer && answering && choice !== null && (
          <AnswerForm answer={choice} label={chosenLabel} answering={answering} onSent={() => setSent(true)} />
        )}
        {sent && decision.status !== 'answered' && <p className="text-sm font-medium text-emerald-700">Answer sent.</p>}
      </Section>

      {(brief.affects.length > 0 || brief.undo) && (
        <Section title="What it affects">
          {brief.undo && <UndoBadge undo={brief.undo} />}
          {brief.affects.length > 0 && (
            <ul className="flex flex-wrap gap-1.5">
              {brief.affects.map((item, i) => (
                <li key={i} className="max-w-full">
                  <code className="block rounded bg-slate-100 px-1.5 py-0.5 font-mono text-sm break-all text-slate-800">
                    {item}
                  </code>
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}

      <Context context={brief.context} />

      {brief.evidence.length > 0 && (
        <Section title="Evidence">
          {brief.evidence.map((item, i) => (
            <Folded key={i} label={item.title} text={item.body} />
          ))}
        </Section>
      )}

      <div className="border-t border-slate-200 pt-4 text-sm">
        <Link to={liveHref} className="font-semibold text-indigo-600 underline">
          Open the live session
        </Link>
        <p className="text-slate-500">
          See what Claude is doing{session?.host_name ? ` in ${session.host_name}'s session` : ''}
          {session?.project ? ` (${session.project})` : ''}, and steer it.
        </p>
      </div>
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-xs font-semibold tracking-wide text-slate-500 uppercase">{title}</h2>
      {children}
    </section>
  )
}

const TONES: Record<DecisionStatus['tone'], string> = {
  waiting: 'bg-amber-100 text-amber-900',
  continuing: 'bg-sky-50 text-sky-900',
  done: 'bg-emerald-50 text-emerald-900',
  muted: 'bg-slate-100 text-slate-700',
}

function StatusLine({ status, note }: { status: DecisionStatus; note: string | null }) {
  return (
    <div role="status" className={`rounded-lg px-3 py-2 text-sm font-medium ${TONES[status.tone]}`}>
      <p className="break-words">
        <Summary text={status.text} />
      </p>
      {note && <p className="font-normal break-words italic">“{note}”</p>}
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

function ChoiceButton({ label, selected, onClick }: { label: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={onClick}
      className={`rounded-md border px-4 py-2 font-semibold ${selected ? 'border-indigo-600 bg-indigo-600 text-white' : 'border-slate-300 bg-white text-slate-800'}`}
    >
      {label}
    </button>
  )
}

function OptionCard({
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
  /** Set while the decision can be answered: the card is a button that selects it (#10). */
  onSelect?: () => void
}) {
  const border = selected
    ? 'border-indigo-600 ring-2 ring-indigo-600 bg-indigo-50'
    : chosen
      ? 'border-emerald-400 bg-emerald-50'
      : recommended
        ? 'border-indigo-300 bg-indigo-50'
        : 'border-slate-200'
  // Spans, not paragraphs: a button may hold only phrasing content.
  const body = (
    <>
      <span className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-semibold break-words">
          <Summary text={option.label} />
        </span>
        {(recommended || chosen) && (
          <span className="flex gap-2 text-xs font-semibold">
            {recommended && <span className="text-indigo-700">Claude recommends</span>}
            {chosen && <span className="text-emerald-700">The answer</span>}
          </span>
        )}
      </span>
      {option.tradeoff && (
        <span className="block text-sm break-words text-slate-600">
          <Summary text={option.tradeoff} />
        </span>
      )}
      {reason && <Reason text={reason} />}
    </>
  )
  return (
    <li>
      {onSelect ? (
        <button
          type="button"
          aria-pressed={selected}
          onClick={onSelect}
          className={`block w-full rounded-lg border p-3 text-left ${border}`}
        >
          {body}
        </button>
      ) : (
        <div className={`rounded-lg border p-3 ${border}`}>{body}</div>
      )}
    </li>
  )
}

function Reason({ text }: { text: string }) {
  return (
    <span className="mt-1 block text-sm break-words text-indigo-900">
      <span className="font-semibold">Why: </span>
      <Summary text={text} />
    </span>
  )
}

function UndoBadge({ undo }: { undo: 'easy' | 'hard' }) {
  return undo === 'hard' ? (
    <p className="inline-block rounded-full bg-rose-50 px-2 py-0.5 text-sm font-medium text-rose-700">Hard to undo</p>
  ) : (
    <p className="inline-block rounded-full bg-emerald-50 px-2 py-0.5 text-sm font-medium text-emerald-700">Easy to undo</p>
  )
}

function Context({ context }: { context: BriefFields['context'] }) {
  const { text, goal, decisionsSoFar, constraints } = context
  if (!text && !goal && decisionsSoFar.length === 0 && constraints.length === 0) return null
  return (
    <Section title="Context">
      {text && <p className="break-words whitespace-pre-line">{text}</p>}
      {goal && (
        <p className="break-words">
          <span className="font-semibold">Goal: </span>
          <Summary text={goal} />
        </p>
      )}
      {decisionsSoFar.length > 0 && (
        <div>
          <p className="font-semibold">Decided so far</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {decisionsSoFar.map((d, i) => (
              <li key={i} className="break-words">
                <Summary text={d.what} />
                {d.by && <span className="text-slate-500"> ({d.by})</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
      {constraints.length > 0 && (
        <div>
          <p className="font-semibold">Constraints</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {constraints.map((c, i) => (
              <li key={i} className="break-words">
                <Summary text={c} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </Section>
  )
}
