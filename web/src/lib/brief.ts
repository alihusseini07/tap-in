// A decision, for the decision panel (#9, #50) and the live page's decision entries.
// Pure functions, no React.
//
// `brief` and `options` are JSON that Claude writes through ask_teammate
// (#8), later filled out by #20 and #21, so the page can't trust their shape:
// each field is kept only if it has the type docs/data-model.md documents,
// and anything else drops out rather than breaking the page.
import type { Json } from './database.types.ts'
import type { Decision } from './timeline.ts'

export interface Option {
  /** Kept exactly: an answer must match it (#10). */
  label: string
  tradeoff: string | null
}

export interface Brief {
  whyYou: string | null
  affects: string[]
  undo: 'easy' | 'hard' | null
  context: {
    /** A context written as plain text rather than the documented object. */
    text: string | null
    goal: string | null
    decisionsSoFar: { what: string; by: string | null }[]
    constraints: string[]
  }
  evidence: { title: string; body: string }[]
  /** The host's own words from /ask-teammate (#11), not Claude's: shown apart, marked as theirs. */
  hostNote: string | null
  /** A question's short header from Claude's AskUserQuestion call (#17), e.g. "Sign-up". */
  header: string | null
  /** An approval's "What it does" (#80): Claude's own description of a Bash command, so Claude's claim. */
  does: string | null
  /** An approval's "Why" (#105): why Claude runs the Bash command now, from the end of its description. Claude's claim. */
  why: string | null
}

type JsonObject = { [key: string]: Json | undefined }

const isObject = (value: unknown): value is JsonObject =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** A non-blank string, trimmed; otherwise null. */
function text(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed || null
}

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

const texts = (value: unknown): string[] => list(value).flatMap((item) => text(item) ?? [])

/** Like `text`, but keeps indentation: only blank lines at the ends go. */
function block(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null
  return value.replace(/^\s*\n/, '').trimEnd()
}

export function parseBrief(brief: unknown): Brief {
  const b = isObject(brief) ? brief : {}
  const context = isObject(b.context) ? b.context : {}
  const undo = text(b.undo)?.toLowerCase()
  return {
    whyYou: text(b.why_you),
    affects: texts(b.affects),
    undo: undo === 'easy' || undo === 'hard' ? undo : null,
    context: {
      text: text(b.context),
      goal: text(context.goal),
      decisionsSoFar: list(context.decisions_so_far).flatMap((item) => {
        const what = isObject(item) ? text(item.what) : null
        return what && isObject(item) ? [{ what, by: text(item.by) }] : []
      }),
      constraints: texts(context.constraints),
    },
    evidence: list(b.evidence).flatMap((item) => {
      const body = isObject(item) ? block(item.body) : null
      return body && isObject(item) ? [{ title: text(item.title) ?? 'Evidence', body }] : []
    }),
    hostNote: text(b.host_note),
    header: text(b.header),
    does: text(b.does),
    why: text(b.why),
  }
}

/**
 * The first part of a long text, for a "…" that shows the rest (#80: an
 * approval's "What it does", Ali, Dec 11; #105: its "Why"). Cut at the last space within
 * `max`, unless that would drop over a fifth of it: then mid-word.
 */
export function firstPart(text: string, max: number): { shown: string; more: boolean } {
  if (text.length <= max) return { shown: text, more: false }
  const space = text.lastIndexOf(' ', max)
  const end = space >= max * 0.8 ? space : max
  return { shown: text.slice(0, end).trimEnd(), more: true }
}

export function parseOptions(options: unknown): Option[] {
  return list(options).flatMap((item) => {
    if (!isObject(item) || typeof item.label !== 'string' || !item.label.trim()) return []
    return [{ label: item.label, tradeoff: text(item.tradeoff) }]
  })
}

/** The option Claude recommends, matched by label (case and outer spaces ignored); -1 if none. */
export function recommendedIndex(options: Option[], recommendation: string | null): number {
  const wanted = text(recommendation)?.toLowerCase()
  if (!wanted) return -1
  return options.findIndex((option) => option.label.trim().toLowerCase() === wanted)
}

type StatusFields = Pick<
  Decision,
  'status' | 'blocking' | 'deadline' | 'answer' | 'answered_by' | 'recommendation' | 'delivered_at'
> &
  Partial<Pick<Decision, 'kind' | 'closed_reason'>>

/**
 * Asked by the host's Claude Code and waited on by its hook: a permission
 * prompt (#16) or one of Claude's questions (#17). Past its deadline the hook
 * has given up, and it's the host's.
 */
export function fromClaudeCode(kind: string | undefined): boolean {
  return kind === 'approval' || kind === 'question'
}

/**
 * What a decision the host's Claude Code waits on is called (#16, #17): on
 * its card and read out while it waits (`waiting`), and atop the panel
 * (`title`). Null for a decision brief, which is named for whom it's for.
 */
export function kindName(kind: string | undefined): { waiting: string; title: string } | null {
  if (kind === 'approval') return { waiting: 'Approval needed', title: 'Approval' }
  if (kind === 'question') return { waiting: "Claude's question", title: "Claude's question" }
  return null
}

/**
 * Still waiting for an answer from the page: open, and for an approval (#16)
 * or a question (#17) before its deadline. Past it, the hook has given up
 * and it's the host's, so it no longer counts as open.
 */
export function awaitingAnswer(d: Pick<Decision, 'status' | 'deadline'> & Partial<Pick<Decision, 'kind'>>, now: number): boolean {
  if (d.status !== 'open') return false
  return !fromClaudeCode(d.kind) || !d.deadline || Date.parse(d.deadline) > now
}

/** An answer as words: "approve" and "reject" capitalised ("Deny" for an approval, #16), an option label as it is. */
export function answerLabel(answer: string | null, kind?: string): string {
  if (answer === 'approve') return 'Approve'
  if (answer === 'reject') return kind === 'approval' ? 'Deny' : 'Reject'
  return answer ?? ''
}

/** A time in the viewer's clock: "3:30 PM" today, "Thu 9:00 AM" on another day (a deadline; #79, when sharing started or stopped). */
export function formatClock(time: string, now: number): string {
  const at = new Date(time)
  if (at.toDateString() === new Date(now).toDateString()) {
    return at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  }
  return at.toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

export interface DecisionStatus {
  /** waiting: Claude is blocked; continuing: open, Claude carries on; done: settled; muted: out of play. */
  tone: 'waiting' | 'continuing' | 'done' | 'muted'
  text: string
}

/**
 * The brief's status line (docs/plan.md, "The decision brief", 7). For one of
 * Claude's questions (#17), `others` are the other questions of the same
 * call: Claude gets the call's answers all at once, or none.
 */
export function decisionStatus(d: StatusFields, now: number, others: StatusFields[] = [], hostOnly = false): DecisionStatus {
  if (d.kind === 'approval') return approvalStatus(d, now, hostOnly)
  if (d.kind === 'question') return questionStatus(d, now, others, hostOnly)
  switch (d.status) {
    case 'answered': {
      const text = `${d.answered_by ?? 'A teammate'} answered: ${answerLabel(d.answer)}`
      // #10: set once the host's hook has handed the answer to Claude.
      return { tone: 'done', text: d.delivered_at ? `${text}. Claude has the answer.` : text }
    }
    case 'provisional':
      return { tone: 'done', text: `No answer in time: going with Claude's pick for now (${answerLabel(d.answer ?? d.recommendation)}).` }
    case 'escalated':
      return { tone: 'muted', text: 'No answer in time: passed to a backup.' }
    case 'cancelled':
      return { tone: 'muted', text: 'Cancelled.' }
  }
  const head = d.blocking ? 'Claude is waiting on this.' : 'Claude is continuing other work.'
  if (!d.deadline) return { tone: d.blocking ? 'waiting' : 'continuing', text: head }
  const when = formatClock(d.deadline, now)
  const tail = Date.parse(d.deadline) > now ? `Answer by ${when}.` : `The deadline (${when}) has passed.`
  return { tone: d.blocking ? 'waiting' : 'continuing', text: `${head} ${tail}` }
}

const WITH_THE_HOST: DecisionStatus = { tone: 'muted', text: "Nobody answered here in time. It's with the host." }

/**
 * A permission prompt's status line (#16): who answered it, here or in the
 * host's terminal, or how long the page has left.
 */
function approvalStatus(d: StatusFields, now: number, hostOnly: boolean): DecisionStatus {
  if (d.status === 'answered') {
    if (d.closed_reason === 'terminal') return { tone: 'done', text: 'The host approved it in their terminal.' }
    const by = d.answered_by ?? 'a viewer'
    return d.answer === 'approve' ? { tone: 'done', text: `Approved by ${by}.` } : { tone: 'muted', text: `Denied by ${by}.` }
  }
  if (d.status === 'cancelled' && d.closed_reason === 'terminal') return { tone: 'muted', text: 'The host stopped it in their terminal.' }
  if (d.status !== 'open' || !awaitingAnswer(d, now)) return WITH_THE_HOST
  return waitingOnPage(d, now, hostOnly)
}

/**
 * "Claude is waiting. Answer by 3:05 PM, or it stays with the host." With
 * `hostOnly` (#71: the host turned off answering this kind from the page),
 * it says the host answers it instead.
 */
function waitingOnPage(d: StatusFields, now: number, hostOnly = false): DecisionStatus {
  if (hostOnly) return { tone: 'waiting', text: 'Claude is waiting for the host to answer it in their terminal.' }
  const by = d.deadline ? ` Answer by ${formatClock(d.deadline, now)}, or it stays with the host.` : ''
  return { tone: 'waiting', text: `Claude is waiting.${by}` }
}

/**
 * One of Claude's questions (#17): who answered it, here or in the host's
 * terminal, or how long the page has left. A viewer's answer reaches Claude
 * only with the rest of its call's (`others`): until then it says so, and if
 * time ran out on another one, that Claude never got it.
 */
function questionStatus(d: StatusFields, now: number, others: StatusFields[], hostOnly: boolean): DecisionStatus {
  if (d.status === 'answered') {
    if (d.closed_reason === 'terminal') {
      return { tone: 'done', text: d.answer ? `The host answered in their terminal: ${d.answer}.` : 'The host answered in their terminal.' }
    }
    const text = `${d.answered_by ?? 'A viewer'} answered: ${d.answer ?? ''}.`
    if (d.delivered_at) return { tone: 'done', text: `${text} Claude has the answer.` }
    if (others.some((o) => o.status !== 'open' && o.status !== 'answered')) {
      return { tone: 'muted', text: `${text} Time ran out on another question, so it went to the host and Claude didn't get this.` }
    }
    const waiting = others.filter((o) => awaitingAnswer(o, now)).length
    if (waiting === 1) return { tone: 'done', text: `${text} Claude gets it once the other question is answered.` }
    if (waiting > 1) return { tone: 'done', text: `${text} Claude gets it once the other questions are answered.` }
    return { tone: 'done', text }
  }
  if (d.status === 'cancelled' && d.closed_reason === 'terminal') return { tone: 'muted', text: 'The host declined it in their terminal.' }
  if (d.status !== 'open' || !awaitingAnswer(d, now)) return WITH_THE_HOST
  return waitingOnPage(d, now, hostOnly)
}

/**
 * Decisions in the panel's order (#50, Ali, Dec 9): open ones (awaitingAnswer) first, oldest
 * first, then the rest (answered, provisional, escalated…), oldest first.
 * The panel flips through the open ones (plus one answered while it was
 * open); the rest only open on their own, from their card.
 */
export function decisionOrder<
  D extends Pick<Decision, 'id' | 'status' | 'created_at'> & Partial<Pick<Decision, 'kind' | 'deadline' | 'part'>>,
>(decisions: Iterable<D>, now = Date.now()): D[] {
  const all = [...decisions]
  const waiting = (d: D) => awaitingAnswer({ ...d, deadline: d.deadline ?? null }, now)
  return [...all.filter(waiting).sort(byAsked), ...all.filter((d) => !waiting(d)).sort(byAsked)]
}

/**
 * Oldest first; a call's questions (#17), made at the same moment, in the
 * order Claude asked them; then by id.
 */
export function byAsked(a: Pick<Decision, 'id' | 'created_at'> & Partial<Pick<Decision, 'part'>>, b: typeof a): number {
  return Date.parse(a.created_at) - Date.parse(b.created_at) || (a.part ?? 0) - (b.part ?? 0) || a.id.localeCompare(b.id)
}

/**
 * #80: the ask that just arrived, for the page to bring up: a decision in
 * `after` that `before` didn't have and that still awaits an answer. For
 * several at once (a call's questions, #17), the first one asked. Null on
 * the first load (`before` null): what was there before the page opened
 * isn't new.
 */
export function newAsk<
  D extends Pick<Decision, 'id' | 'status' | 'created_at'> & Partial<Pick<Decision, 'kind' | 'deadline' | 'part'>>,
>(before: ReadonlyMap<string, unknown> | null, after: ReadonlyMap<string, D>, now: number): D | null {
  if (!before) return null
  const arrived = [...after.values()].filter((d) => !before.has(d.id) && awaitingAnswer({ ...d, deadline: d.deadline ?? null }, now))
  return arrived.sort(byAsked)[0] ?? null
}
