// What teammates sent this account (#84): a host's `/tap-in:collaborate
// <name>` sends their live session's /s/ link, and `/tap-in:ask-teammate
// <name>` a decision's /d/ link. The server lists only items whose link
// still opens (sent_to_me), so a stop or the idle end takes them away.
// Opening one joins through its link, like anyone with it. Plain functions,
// tested with a fake client. Plan: docs/plans/2026-12-11-84-teams.md.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

type Client = SupabaseClient<Database>

export interface SentItem {
  id: string
  kind: 'session' | 'decision'
  /** Where it opens: /s/<token> or /d/<token>. */
  path: string
  /** The sender's account name, or null if they have none. */
  senderName: string | null
  project: string | null
  /** The decision's question, for a decision. */
  question: string | null
  /** Stage 9b: sent to this whole team, not to you by name; null otherwise. */
  teamName: string | null
  sentAt: string
}

/** Link tokens are 22 URL-safe characters (links.token). */
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/

/** Rows from sent_to_me, read safely: one with a bad kind or token drops out. */
export function itemsFrom(rows: unknown): SentItem[] {
  if (!Array.isArray(rows)) return []
  const items: SentItem[] = []
  for (const row of rows as Record<string, unknown>[]) {
    if (row === null || typeof row !== 'object') continue
    const kind = row.kind
    const token = row.token
    if ((kind !== 'session' && kind !== 'decision') || typeof token !== 'string' || !TOKEN.test(token)) continue
    if (typeof row.send_id !== 'string' || typeof row.created_at !== 'string') continue
    const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
    items.push({
      id: row.send_id,
      kind,
      path: `/${kind === 'session' ? 's' : 'd'}/${token}`,
      senderName: text(row.sender_name),
      project: text(row.project),
      question: kind === 'decision' ? text(row.question) : null,
      teamName: text(row.team_name),
      sentAt: row.created_at,
    })
  }
  return items
}

/** The account's list, newest first. */
export async function sentToMe(
  client: Client,
): Promise<{ ok: true; items: SentItem[] } | { ok: false; reason: 'signed-out' | 'failed' }> {
  try {
    const { data, error } = await client.rpc('sent_to_me')
    if (error) return { ok: false, reason: error.code === '28000' ? 'signed-out' : 'failed' }
    return { ok: true, items: itemsFrom(data) }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** Stage 9b: what was sent to a whole team, live only, for its members. */
export async function teamSends(
  client: Client,
  teamId: string,
): Promise<{ ok: true; items: SentItem[] } | { ok: false; reason: 'signed-out' | 'failed' }> {
  try {
    const { data, error } = await client.rpc('team_sends_for', { p_team_id: teamId })
    if (error) return { ok: false, reason: error.code === '28000' ? 'signed-out' : 'failed' }
    return { ok: true, items: itemsFrom(data) }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/**
 * "Ali shared this live session" or "Ali asked you about …", as the list
 * says it. `question` follows `what` (the page shows its backticks as code).
 */
export function sentLine(item: SentItem): { who: string; what: string; question: string | null } {
  const who = item.senderName ?? 'A teammate'
  if (item.kind === 'session') return { who, what: 'shared this live session', question: null }
  return item.question
    ? { who, what: 'asked you about', question: item.question }
    : { who, what: 'asked you about a decision', question: null }
}
