import { useRef, useState, type ReactNode } from 'react'
import { decisionStatus, firstPart, parseBrief, type Brief as BriefFields, type DecisionStatus } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import { useFileLinks } from '../session/filesContext.ts'
import { Folded, Summary } from '../session/parts.tsx'
import { useNow } from '../session/useNow.ts'
import { useOtherQuestions } from '../session/questionCall.ts'
import { useHostOnly } from '../session/viewerCan.ts'

/**
 * A decision's digest (#9, restyled in #50), shown in the decision panel:
 * `DigestInfo` (why you, where it stands, the host's note, then why Claude
 * asks, the context, what it does, what it affects and the evidence) scrolls, and `DecisionControls` (the
 * choice, in DecisionControls.tsx) is pinned under it, so the choice is read after what it depends on. No filled
 * boxes: sections are separated by space and soft lines, and colour marks
 * status only (Ali, Dec 9). The panel's question is its h2, so section titles
 * are h3. Everything renders as React text, never HTML.
 */

/** Everything but the choice: why you, the status, why (#105), context, what it does (#80), what it affects, evidence. */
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
  const others = useOtherQuestions(decision) // #17: the rest of a question's call
  const hostOnly = useHostOnly(decision) // #71: the host turned off answering this kind here
  const brief = parseBrief(decision.brief)
  // #112: an approval's why_you and undo are Tap In's reason the host (and so
  // a viewer) is asked: they lead its Why (ApprovalWhy), said once, so the rest
  // of the card shows neither (no small line here, no Undo row). Keyed by kind,
  // so approvals from older plugins read the same way.
  const approval = decision.kind === 'approval'
  const rest = approval ? { ...brief, whyYou: null, undo: null } : brief
  return (
    <div className="space-y-8">
      {/* Under the question: why it's yours (small), where it stands, then the
          host's note as a message from them (Ali, Dec 9). */}
      <div className="space-y-5">
        <div className="space-y-1.5">
          {rest.whyYou && (
            <p className="text-sm text-subtle">
              <Summary text={rest.whyYou} />
            </p>
          )}
          <StatusLine status={decisionStatus(decision, now, others, hostOnly)} note={decision.note} />
          {stopped && (
            <p className="flex items-center gap-2 text-sm text-muted">
              <Dot tone="muted" />
              The host stopped sharing. This brief is as it was then.
            </p>
          )}
        </div>
        {brief.hostNote && <HostNote note={brief.hostNote} hostName={hostName} />}
      </div>

      {/* #105: an approval's why, read first (Ali, Dec 12). #112: led by Tap
          In's reason, then Claude's own words, marked as Claude's (Ali,
          Dec 13). Only approvals carry a why. */}
      {approval && <ApprovalWhy key={decision.id} brief={brief} />}

      <Context context={brief.context} />

      {/* #80: an approval's command in Claude's own words (its Bash
          description); the command itself stays open under Evidence. */}
      {brief.does && (
        <Section title="What it does">
          <Claim key={decision.id} text={brief.does} more="Show the full description" />
        </Section>
      )}

      {(rest.affects.length > 0 || rest.undo) && (
        <Section title="What it affects">
          <dl className="space-y-2">
            {rest.undo && (
              <Row label="Undo">
                <span className="inline-flex items-center gap-2">
                  <Dot tone={rest.undo === 'hard' ? 'waiting' : 'done'} />
                  {rest.undo === 'hard' ? 'Hard to undo' : 'Easy to undo'}
                </span>
              </Row>
            )}
            {brief.affects.length > 0 && (
              <Row label="Touches">
                <ul className="flex flex-wrap gap-x-4 gap-y-1">
                  {brief.affects.map((item, i) => (
                    <li key={i} className="min-w-0">
                      <Affected decisionId={decision.id} item={item} />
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
            // A permission prompt's command is what's being approved (#16): shown open.
            <Folded key={i} label={item.title} text={item.body} open={decision.kind === 'approval'} />
          ))}
        </Section>
      )}
    </div>
  )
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
 * An approval's Why (#112): why it's asked, in Tap In's words (hard to undo,
 * and which list or setting asked), then why Claude runs it, in Claude's.
 */
function ApprovalWhy({ brief }: { brief: BriefFields }) {
  const hard = brief.undo === 'hard'
  if (!brief.whyYou && !hard && !brief.why) return null
  return (
    <Section title="Why">
      <dl className="space-y-3">
        {(brief.whyYou || hard) && (
          <Row label="Why it’s asked">
            {hard && (
              <span className="flex items-center gap-2 font-medium">
                <Dot tone="waiting" />
                Hard to undo
              </span>
            )}
            {brief.whyYou && (
              <p className="text-pretty">
                <Summary text={brief.whyYou} />
              </p>
            )}
          </Row>
        )}
        {brief.why && (
          <Row label="Claude says">
            <Claim text={sentence(brief.why)} more="Show the whole reason" />
          </Row>
        )}
      </dl>
    </Section>
  )
}

/** Claude's why as a sentence: its first letter capitalised (Ali's real test, #112). */
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Longest part of "Why" or "What it does" shown before its "…" (#80). */
const CLAIM_SHOWN = 300

/**
 * Claude's own words on an ask: "What it does" (#80) or "Why" (#105). A long
 * one shows its first part, and its "…" (`more` names what it shows) shows
 * the rest (Ali, Dec 11). The "…" goes once pressed, so it hands keyboard
 * focus to the text (#105 review). Keyed by the decision, so another card
 * starts short again.
 */
export function Claim({ text, more: moreLabel }: { text: string; more: string }) {
  const [whole, setWhole] = useState(false)
  const textRef = useRef<HTMLParagraphElement>(null)
  const { shown, more } = firstPart(text, CLAIM_SHOWN)
  return (
    <p ref={textRef} tabIndex={-1} className="break-words text-pretty">
      <Summary text={whole ? text : shown} />
      {more && !whole && (
        <button
          type="button"
          onClick={() => {
            setWhole(true)
            textRef.current?.focus()
          }}
          aria-label={moreLabel}
          className="ml-0.5 rounded-md px-1 text-brand-text transition-colors duration-150 hover:bg-brand-soft"
        >
          …
        </button>
      )}
    </p>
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
      {/* In soft Pool, as the host's words to a teammate (#89, Ali). */}
      <div className="relative mt-1.5 ml-1.5 rounded-card border border-brand-border bg-brand-soft px-4 py-3">
        {/* The bubble's pointer, on its left like a chat bubble's: a small rounded
            square turned 45°, half over the bubble's edge. Its two outer sides
            carry the outline on; its fill hides the bubble's edge behind it.
            Its 3px radius is a deliberate exception to the house radii: the
            pointer is too small for rounded-control. */}
        <span
          aria-hidden
          className="absolute top-3.5 -left-[7px] size-3 rotate-45 rounded-[3px] border-b border-l border-brand-border bg-brand-soft"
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

/**
 * An item the decision affects (#100, Stage 4): a file the brief attached
 * opens in the file panel; anything else stays plain text.
 */
function Affected({ decisionId, item }: { decisionId: string; item: string }) {
  const files = useFileLinks()
  const path = files?.attached(decisionId, item) ?? null
  if (!path || !files) return <code className="font-mono text-sm break-all text-muted">{item}</code>
  return (
    <button
      type="button"
      onClick={() => files.open(path)}
      aria-label={`Open ${path}`}
      className="rounded-md text-left font-mono text-sm break-all text-brand-text decoration-brand-text/50 underline-offset-2 hover:underline"
    >
      {item}
    </button>
  )
}
