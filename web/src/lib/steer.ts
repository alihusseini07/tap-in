// Sending Claude a note from the live page's note bar (#14). Plain functions,
// tested with a fake client. Plan: docs/plans/2026-12-09-14-steer-box.md.
//
// send_steer stores the note under the viewer's name in the session
// (join_session's display_name). The host's next hook leases it and prints
// it for Claude, labelled as a viewer's note, not the host's. A /d/ link
// joins without asking for a name (#9), so when the browser has none, the
// note bar asks at send time and this joins again with it first, as
// answering does (answer.ts).
//
// #78: a note can ask Claude to run one of the project's skills (`skill`),
// with or without text of its own. send_steer takes only a skill in the
// session's list.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

/** The longest note the table takes (steers.body, after trimming). */
export const STEER_MAX = 2000

/** Why a note wasn't sent, for the page to word. */
export type SteerFailure =
  | 'empty' // nothing but spaces
  | 'too-long' // over STEER_MAX (23514)
  | 'stopped' // the link was revoked: the host stopped sharing (P0002)
  | 'not-a-skill' // the skill isn't in the session's list (22023)
  | 'off' // the host turned off notes from the page (TI403, #71)
  | 'failed' // anything else, e.g. the network

export type SteerResult = { ok: true } | { ok: false; reason: SteerFailure }

const failure = (error: { code?: string }): SteerResult => ({
  ok: false,
  reason:
    error.code === 'P0002'
      ? 'stopped'
      : error.code === '23514'
        ? 'too-long'
        : error.code === '22023'
          ? 'not-a-skill'
          : error.code === 'TI403'
            ? 'off'
            : 'failed',
})

/**
 * Sends `body` as a note to Claude, or with `skill` as a request to run that
 * project skill (the note may then be empty). `name` is given only when the
 * page asked for one: then it joins again with it first, so the note carries
 * it.
 */
export async function sendSteer(
  client: SupabaseClient<Database>,
  {
    token,
    sessionId,
    name,
    body,
    skill = null,
  }: { token: string; sessionId: string; name: string | null; body: string; skill?: string | null },
): Promise<SteerResult> {
  const trimmed = body.trim()
  if (!trimmed && !skill) return { ok: false, reason: 'empty' }
  if (trimmed.length > STEER_MAX) return { ok: false, reason: 'too-long' }
  try {
    if (name !== null) {
      const joined = await client.rpc('join_session', { p_token: token, p_display_name: name.trim() })
      if (joined.error) return failure(joined.error)
    }
    const { error } = await client.rpc('send_steer', { p_session_id: sessionId, p_body: trimmed, p_skill: skill ?? undefined })
    return error ? failure(error) : { ok: true }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
