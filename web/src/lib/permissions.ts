// What a viewer may do on the live page (#71). The host turns each action
// off on their account page; the server copies the switches onto every
// session they share (sessions.viewers_*) and refuses what's off (TI403).
// This reads the same columns, so the page shows what's off instead of a
// control that fails. The host's own account is never limited.
// Plan: docs/plans/2026-12-13-71-viewer-permissions.md.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'
import type { SessionInfo } from './timeline.ts'

type Client = SupabaseClient<Database>

/** What the viewer may do in this session. */
export type ViewerCan = { prompts: boolean; questions: boolean; notes: boolean }

export const CAN_ALL: ViewerCan = { prompts: true, questions: true, notes: true }

/**
 * The session's switches, for this viewer: everything for the host, and
 * everything while the session hasn't loaded (the server still decides).
 */
export function viewerCan(
  session: Pick<SessionInfo, 'viewers_answer_prompts' | 'viewers_answer_questions' | 'viewers_send_notes'> | null,
  isHost: boolean,
): ViewerCan {
  if (isHost || !session) return CAN_ALL
  return {
    prompts: session.viewers_answer_prompts !== false,
    questions: session.viewers_answer_questions !== false,
    notes: session.viewers_send_notes !== false,
  }
}

/**
 * May the viewer answer an ask of this kind? A permission prompt
 * (`approval`) and one of Claude's questions (`question`) follow their
 * switches; a decision brief is always answerable.
 */
export function mayAnswer(kind: string | null | undefined, can: ViewerCan): boolean {
  if (kind === 'approval') return can.prompts
  if (kind === 'question') return can.questions
  return true
}

/** What the page says in place of an answer it won't take, or null when it takes one. */
export function offLine(kind: string | null | undefined, can: ViewerCan): string | null {
  if (mayAnswer(kind, can)) return null
  return kind === 'approval'
    ? 'The host turned off answering permission prompts from this page.'
    : "The host turned off answering Claude's questions from this page."
}

// ---------------------------------------------------------------------------
// The account page's switches: the host's defaults for every session they
// share from a linked Claude Code (Ali, Dec 13), changed at once in live ones.
// ---------------------------------------------------------------------------

/** The account's switches; everything is on until it turns something off (no row). */
export async function myViewerPermissions(client: Client): Promise<{ ok: true; can: ViewerCan } | { ok: false }> {
  try {
    const { data, error } = await client.from('viewer_permissions').select('answer_prompts, answer_questions, send_notes').maybeSingle()
    if (error) return { ok: false }
    if (!data) return { ok: true, can: CAN_ALL }
    return { ok: true, can: { prompts: data.answer_prompts, questions: data.answer_questions, notes: data.send_notes } }
  } catch {
    return { ok: false }
  }
}

/** Saves all three switches (set_viewer_permissions); `signed-out` when the account's session is gone. */
export async function setViewerPermissions(
  client: Client,
  can: ViewerCan,
): Promise<{ ok: true } | { ok: false; reason: 'signed-out' | 'failed' }> {
  try {
    const { error } = await client.rpc('set_viewer_permissions', {
      p_answer_prompts: can.prompts,
      p_answer_questions: can.questions,
      p_send_notes: can.notes,
    })
    if (!error) return { ok: true }
    return { ok: false, reason: error.code === '28000' ? 'signed-out' : 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
