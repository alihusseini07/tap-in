// Desktop notifications (#121, Ali, Dec 13): a system notification, as Gmail
// does, when a live session or a brief is sent to this account or its team,
// when a brief needs it, and when it's invited to a team. Plan:
// docs/plans/2026-12-13-121-notifications.md.
//
// While a Tap In tab is open (Web Push, with every tab closed, is later):
//   1. one tab leads, holding a Web Lock, so several tabs notify once;
//   2. it listens on the account's private inbox topic (#60, inbox.ts), where
//      triggers hint that something was sent, a brief needs it, or an invite
//      came (#121's two hints);
//   3. on a hint it loads what the dashboard shows (`my_sessions`,
//      `needs_me`) and `my_invitations`, with the account's switches;
//   4. it notifies about what it hasn't seen before. Its first load only
//      records what's there, and a resend keeps its key, so nothing notifies
//      twice.
//
// Nothing leaves the browser: the lists are the dashboard's own. Plain
// functions, no React, so the tests drive them with a fake client;
// useNotifier.ts wires them to the browser's Notification API.
import type { SupabaseClient } from '@supabase/supabase-js'
import { needsFrom, RELOAD_DELAY_MS, sessionsFrom, type DashSession, type NeedsItem } from './dashboard.ts'
import type { Database } from './database.types.ts'
import { listenInbox } from './inbox.ts'

type Client = SupabaseClient<Database>

/** The account's switches (notification_settings), one per kind. */
export interface NotificationSettings {
  sessionsToMe: boolean
  sessionsToTeam: boolean
  briefsToMe: boolean
  briefsToTeam: boolean
  invites: boolean
}

export type NoticeKind = keyof NotificationSettings

/** Ali, Dec 13: sent to you by name on, sent to your team off, invites on. */
export const DEFAULT_SETTINGS: NotificationSettings = {
  sessionsToMe: true,
  sessionsToTeam: false,
  briefsToMe: true,
  briefsToTeam: false,
  invites: true,
}

const COLUMNS = {
  sessionsToMe: 'sessions_to_me',
  sessionsToTeam: 'sessions_to_team',
  briefsToMe: 'briefs_to_me',
  briefsToTeam: 'briefs_to_team',
  invites: 'invites',
} as const satisfies Record<NoticeKind, string>

/** The account's row, read safely; no row (or a malformed field) is the default. */
export function settingsFrom(row: unknown): NotificationSettings {
  const settings = { ...DEFAULT_SETTINGS }
  if (row === null || typeof row !== 'object') return settings
  for (const kind of Object.keys(COLUMNS) as NoticeKind[]) {
    const value = (row as Record<string, unknown>)[COLUMNS[kind]]
    if (typeof value === 'boolean') settings[kind] = value
  }
  return settings
}

const SELECT = Object.values(COLUMNS).join(', ')

/** The account's switches for the settings page; no row is the defaults. */
export async function myNotificationSettings(
  client: Client,
): Promise<{ ok: true; settings: NotificationSettings } | { ok: false }> {
  try {
    const { data, error } = await client.from('notification_settings').select(SELECT).maybeSingle()
    return error ? { ok: false } : { ok: true, settings: settingsFrom(data) }
  } catch {
    return { ok: false }
  }
}

/** Saves all five switches (set_notification_settings); `signed-out` when the account's session is gone. */
export async function setNotificationSettings(
  client: Client,
  settings: NotificationSettings,
): Promise<{ ok: true } | { ok: false; reason: 'signed-out' | 'failed' }> {
  try {
    const { error } = await client.rpc('set_notification_settings', {
      p_sessions_to_me: settings.sessionsToMe,
      p_sessions_to_team: settings.sessionsToTeam,
      p_briefs_to_me: settings.briefsToMe,
      p_briefs_to_team: settings.briefsToTeam,
      p_invites: settings.invites,
    })
    if (!error) return { ok: true }
    return { ok: false, reason: error.code === '28000' ? 'signed-out' : 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** A pending team invite, as far as a notification needs it. */
export interface InviteItem {
  id: string
  teamName: string
  invitedBy: string | null
  role: string | null
}

export interface Notice {
  /** Never notified twice: `session:<id>`, `brief:<decision id>` or `invite:<id>`. */
  key: string
  kind: NoticeKind
  title: string
  body: string
  /** Where a click opens it, on this site. */
  path: string
}

/** Names and other teammates' text cut to one line, without control or bidi characters. */
function oneLine(value: string, max: number): string {
  // eslint-disable-next-line no-control-regex -- control characters are exactly what this strips
  const flat = value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/\s+/g, ' ').trim()
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat
}

const name = (value: string | null) => (value ? oneLine(value, 60) : 'A teammate')
const withProject = (text: string, project: string | null) =>
  project ? `${text} · ${oneLine(project, 30)}` : text

/** Everything in the lists that could notify, with its words and where it opens. */
export function candidates(lists: { sessions: DashSession[]; needs: NeedsItem[]; invitations: InviteItem[] }): Notice[] {
  const out: Notice[] = []
  for (const s of lists.sessions) {
    // Only one sent to you and not opened yet: never your own, never one you joined.
    if (s.isHost || s.joined || !s.senderName) continue
    const team = s.teamName ? oneLine(s.teamName, 60) : null
    out.push({
      key: `session:${s.id}`,
      kind: team ? 'sessionsToTeam' : 'sessionsToMe',
      title: `${name(s.senderName)} shared a live session with ${team ?? 'you'}`,
      body: s.project ? oneLine(s.project, 60) : 'A Claude Code session',
      path: s.path,
    })
  }
  for (const n of lists.needs) {
    const team = !n.forMe && n.senderName && n.teamName ? oneLine(n.teamName, 60) : null
    const title = team
      ? `${name(n.senderName)} sent ${team} a brief`
      : n.senderName
        ? `${name(n.senderName)} sent you a brief`
        : `${name(n.hostName)} needs a decision`
    out.push({
      key: `brief:${n.decisionId}`,
      kind: team ? 'briefsToTeam' : 'briefsToMe',
      title,
      body: withProject(oneLine(n.question, 120), n.project),
      path: n.path,
    })
  }
  for (const i of lists.invitations) {
    out.push({
      key: `invite:${i.id}`,
      kind: 'invites',
      title: `${name(i.invitedBy)} invited you to ${oneLine(i.teamName, 60)}`,
      body: `${i.role ? `As ${oneLine(i.role, 40)}. ` : ''}Open Tap In to join or decline.`,
      path: '/',
    })
  }
  return out
}

/**
 * What to show now: candidates not seen before whose switch is on. Records
 * every candidate as seen, shown or not, so a switch turned on later doesn't
 * bring old ones back. On the first look it only records.
 */
export function newNotices(seen: Set<string>, now: Notice[], settings: NotificationSettings, first: boolean): Notice[] {
  const fresh = now.filter((n) => !seen.has(n.key))
  for (const n of now) seen.add(n.key)
  return first ? [] : fresh.filter((n) => settings[n.kind])
}

function invitationsFrom(rows: unknown): InviteItem[] {
  if (!Array.isArray(rows)) return []
  return (rows as Record<string, unknown>[]).flatMap((row) =>
    row && typeof row.invitation_id === 'string' && typeof row.team_name === 'string' && row.team_name.trim()
      ? [
          {
            id: row.invitation_id,
            teamName: row.team_name,
            invitedBy: typeof row.invited_by_name === 'string' && row.invited_by_name.trim() ? row.invited_by_name : null,
            role: typeof row.role === 'string' && row.role.trim() ? row.role : null,
          },
        ]
      : [],
  )
}

export interface Notifier {
  /** Loads again now (the tab came back into view). */
  reload: () => void
  /** Leaves the inbox. */
  stop: () => void
}

/** Listens for this account and calls `show` for each new notice. Nothing for an anonymous browser. */
export function connectNotifier(client: Client, show: (notice: Notice) => void): Notifier {
  let closed = false
  let first = true
  let loading = false
  let again = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let leave: (() => void) | null = null
  const seen = new Set<string>()

  const load = async () => {
    if (closed) return
    if (loading) {
      again = true
      return
    }
    loading = true
    try {
      const [sessions, needs, invitations, settings] = await Promise.all([
        client.rpc('my_sessions'),
        client.rpc('needs_me'),
        client.rpc('my_invitations'),
        client.from('notification_settings').select(SELECT).maybeSingle(),
      ])
      if (closed || sessions.error || needs.error || invitations.error) return
      const now = candidates({
        sessions: sessionsFrom(sessions.data),
        needs: needsFrom(needs.data),
        invitations: invitationsFrom(invitations.data),
      })
      // Settings that fail to load fall back to the defaults, as with no row.
      const fresh = newNotices(seen, now, settingsFrom(settings.error ? null : settings.data), first)
      first = false
      for (const notice of fresh) show(notice)
    } catch {
      // Best effort: the next hint loads again.
    } finally {
      loading = false
      if (again && !closed) {
        again = false
        void load()
      }
    }
  }

  const reloadSoon = () => {
    if (closed || timer) return
    timer = setTimeout(() => {
      timer = null
      void load()
    }, RELOAD_DELAY_MS)
  }

  void (async () => {
    try {
      const { data } = await client.auth.getSession()
      const user = data.session?.user
      if (closed || !user || user.is_anonymous) return
      await client.realtime.setAuth()
      if (closed) return
      // Loaded now too, so the first look doesn't wait for Realtime.
      void load()
      leave = listenInbox(client, user.id, reloadSoon, () => void load())
    } catch {
      // No notifications this time; the page itself still works.
    }
  })()

  return {
    reload: () => void load(),
    stop: () => {
      closed = true
      if (timer) clearTimeout(timer)
      leave?.()
    },
  }
}

/** The part of `navigator.locks` this needs. */
export interface LockManagerLike {
  request: (name: string, options: { signal: AbortSignal }, run: () => Promise<void>) => Promise<unknown>
}

/** The lock the leading tab holds while it notifies. */
export const LEADER_LOCK = 'tap-in-notifier'

/**
 * Runs `start` only while this tab holds the leader lock, so one open tab
 * notifies; when that tab closes or stops, another takes over. Without Web
 * Locks it just runs. Returns the way to stop (and let go of the lock).
 */
export function withLeaderLock(locks: LockManagerLike | undefined, start: () => () => void): () => void {
  if (!locks) {
    const stop = start()
    return stop
  }
  const waiting = new AbortController()
  let release: (() => void) | null = null
  let stopped = false
  locks
    .request(LEADER_LOCK, { signal: waiting.signal }, () => {
      if (stopped) return Promise.resolve()
      const stop = start()
      return new Promise<void>((resolve) => {
        release = () => {
          stop()
          resolve()
        }
      })
    })
    .catch(() => {
      // Aborted while waiting: this tab never led.
    })
  return () => {
    if (stopped) return
    stopped = true
    if (release) release()
    else waiting.abort()
  }
}
