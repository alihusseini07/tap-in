// Answering a decision from the decision panel (#10, #50). Plain functions, tested
// with a fake client. Plan: docs/plans/2026-12-09-10-one-tap-answer.md.
//
// answer_decision records the answer under the viewer's name in the session
// (join_session's display_name). A /d/ link joins without asking for a
// name (#9), so when the browser has none, the page asks at answer time and
// this joins again with it first, which sets it on the browser's viewer rows.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

/** Why an answer wasn't recorded, for the page to word. */
export type AnswerFailure =
  | 'taken' // someone answered first (P0001: the decision is closed)
  | 'stopped' // the link was revoked: the host stopped sharing (P0002)
  | 'note-too-long' // 23514
  | 'invalid' // 22023: not one of the decision's options any more
  | 'off' // TI403: the host turned off answering this kind from the page (#71)
  | 'failed' // anything else, e.g. the network

export type AnswerResult = { ok: true } | { ok: false; reason: AnswerFailure }

const REASONS: Record<string, AnswerFailure> = {
  P0001: 'taken',
  P0002: 'stopped',
  '23514': 'note-too-long',
  '22023': 'invalid',
  TI403: 'off',
}

const failure = (error: { code?: string }): AnswerResult => ({ ok: false, reason: REASONS[error.code ?? ''] ?? 'failed' })

/**
 * Records `answer` (an option's label, `approve` or `reject`) with an optional
 * note. For one of Claude's questions (#17), `answer` is the picked labels:
 * one, or for a multi-select question one or more (answer_question). `name`
 * is given only when the page asked for one: then it joins again with it
 * first, so the answer carries it.
 */
export async function sendAnswer(
  client: SupabaseClient<Database>,
  { token, decisionId, name, answer, note }: { token: string; decisionId: string; name: string | null; answer: string | string[]; note: string },
): Promise<AnswerResult> {
  try {
    if (name !== null) {
      const joined = await client.rpc('join_session', { p_token: token, p_display_name: name.trim() })
      if (joined.error) return failure(joined.error)
    }
    const trimmed = note.trim()
    const withNote = trimmed ? { p_note: trimmed } : {}
    const { error } = Array.isArray(answer)
      ? await client.rpc('answer_question', { p_decision_id: decisionId, p_picks: answer, ...withNote })
      : await client.rpc('answer_decision', { p_decision_id: decisionId, p_answer: answer, ...withNote })
    return error ? failure(error) : { ok: true }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
