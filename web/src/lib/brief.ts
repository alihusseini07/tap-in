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
  }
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
>

/** Who a decision is for: "Maya (designer)", "Maya", "the designer", "a teammate". */
export function forWhom({ assignee, role }: Pick<Decision, 'assignee' | 'role'>): string {
  if (assignee && role) return `${assignee} (${role})`
  if (assignee) return assignee
  if (role) return `the ${role}`
  return 'a teammate'
}

/** An answer as words: "approve" and "reject" capitalised, an option label as it is. */
export function answerLabel(answer: string | null): string {
  if (answer === 'approve') return 'Approve'
  if (answer === 'reject') return 'Reject'
  return answer ?? ''
}

/** A deadline in the viewer's time: "3:30 PM" today, "Thu 9:00 AM" on another day. */
export function formatDeadline(deadline: string, now: number): string {
  const at = new Date(deadline)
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

/** The brief's status line (docs/plan.md, "The decision brief", 7). */
export function decisionStatus(d: StatusFields, now: number): DecisionStatus {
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
  const when = formatDeadline(d.deadline, now)
  const tail = Date.parse(d.deadline) > now ? `Answer by ${when}.` : `The deadline (${when}) has passed.`
  return { tone: d.blocking ? 'waiting' : 'continuing', text: `${head} ${tail}` }
}

/**
 * Decisions in the panel's order (#50, Ali, Dec 9): open ones first, oldest
 * first, then the rest (answered, provisional, escalated…), oldest first.
 * The panel flips through the open ones (plus one answered while it was
 * open); the rest only open on their own, from their card.
 */
export function decisionOrder<D extends Pick<Decision, 'id' | 'status' | 'created_at'>>(decisions: Iterable<D>): D[] {
  const byAge = (a: D, b: D) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id)
  const all = [...decisions]
  return [...all.filter((d) => d.status === 'open').sort(byAge), ...all.filter((d) => d.status !== 'open').sort(byAge)]
}
