// Reads a decision's `brief` and `options` (#9). Both are JSON that Claude
// writes through ask_teammate (#8), later filled out by #20 and #21, so the
// page can't trust their shape: each field is kept only if it has the type
// docs/data-model.md documents, and anything else drops out rather than
// breaking the page. Pure functions, no React.
import type { Json } from './database.types.ts'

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
