// The signed-in dashboard's data (#60): the live sessions this account can
// open (`my_sessions`), the open decision briefs waiting on it (`needs_me`),
// and who's watching each live session it joined. Plan:
// docs/plans/2026-12-12-60-dashboard.md; the rules in docs/data-model.md.
//
// One connection keeps it current:
//   1. subscribe to `sessions`, `decisions` and `steps` (unfiltered: RLS sends
//      only the rows of sessions this account joined), and to its private
//      `inbox:<user id>` topic, where triggers push a hint when something is
//      sent to it or a brief sent to it closes (what RLS can't carry);
//   2. load both lists at once, and again on every SUBSCRIBED (the first and
//      after a reconnect);
//   3. reload (debounced) on a hint, a change to a session or decision, and
//      on each listed session's `session:<id>` topic, where #13's trigger
//      pushes `ended` (a stop reaches no table subscriber);
//   4. a step only moves its session's "last active" and, for one of Claude's
//      own tool steps, what it's doing now, without a reload;
//   5. after each load, join the presence channel of each live session it
//      joined (up to 20), listening only: it never tracks, so it never shows
//      as watching.
//
// Plain functions, no React, so the tests can drive them with a fake client.
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'
import { othersFrom, type Watcher } from './presence.ts'

type Client = SupabaseClient<Database>

export interface DashSession {
  id: string
  project: string | null
  /** The host's account name, or null. */
  hostName: string | null
  isHost: boolean
  joined: boolean
  /** Where it opens: /s/<token> or /d/<token>. */
  path: string
  /** Who sent it, for one not opened yet. */
  senderName: string | null
  /** Sent to this team, for one not opened yet. */
  teamName: string | null
  startedAt: string
  lastActiveAt: string
  /** What Claude is doing now: its latest tool step, in a session this account joined. */
  lastStep: LastStep | null
}

export interface LastStep {
  id: number
  tool: string | null
  summary: string
  detail: string | null
  status: 'running' | 'done' | 'failed' | null
}

export interface NeedsItem {
  decisionId: string
  sessionId: string
  question: string
  project: string | null
  hostName: string | null
  /** Where it opens: the brief's /d/ link, or a link of the session with ?decision=. */
  path: string
  senderName: string | null
  teamName: string | null
  askedAt: string
}

/** Link tokens are 22 URL-safe characters (links.token), as in sends.ts. */
const TOKEN = /^[A-Za-z0-9_-]{16,64}$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v : null)
const time = (v: unknown) => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : null)
const status = (v: unknown) => (v === 'running' || v === 'done' || v === 'failed' ? v : null)

/** A step's fields (from my_sessions' `last_step_*`, or a Realtime row), read safely. */
export function lastStepFrom(id: unknown, tool: unknown, summary: unknown, detail: unknown, state: unknown): LastStep | null {
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || typeof summary !== 'string' || !summary.trim()) return null
  return { id, tool: text(tool), summary, detail: text(detail), status: status(state) }
}

const linkPath = (kind: unknown, token: unknown) =>
  (kind === 'session' || kind === 'decision') && typeof token === 'string' && TOKEN.test(token)
    ? `/${kind === 'session' ? 's' : 'd'}/${token}`
    : null

/** Rows from my_sessions, read safely: one with a bad id, link or time drops out. */
export function sessionsFrom(rows: unknown): DashSession[] {
  if (!Array.isArray(rows)) return []
  const sessions: DashSession[] = []
  for (const row of rows as Record<string, unknown>[]) {
    if (row === null || typeof row !== 'object') continue
    const path = linkPath(row.link_kind, row.token)
    const startedAt = time(row.started_at)
    const lastActiveAt = time(row.last_active_at) ?? startedAt
    if (typeof row.session_id !== 'string' || !UUID.test(row.session_id) || !path || !startedAt || !lastActiveAt) continue
    sessions.push({
      id: row.session_id,
      project: text(row.project),
      hostName: text(row.host_name),
      isHost: row.is_host === true,
      joined: row.joined === true,
      path,
      senderName: text(row.sender_name),
      teamName: text(row.team_name),
      startedAt,
      lastActiveAt,
      lastStep: lastStepFrom(row.last_step_id, row.last_step_tool, row.last_step_summary, row.last_step_detail, row.last_step_status),
    })
  }
  return sessions
}

/** Rows from needs_me, read safely, in the server's order (oldest first). */
export function needsFrom(rows: unknown): NeedsItem[] {
  if (!Array.isArray(rows)) return []
  const items: NeedsItem[] = []
  for (const row of rows as Record<string, unknown>[]) {
    if (row === null || typeof row !== 'object') continue
    const base = linkPath(row.link_kind, row.token)
    const askedAt = time(row.asked_at)
    const question = text(row.question)
    const ids = [row.decision_id, row.session_id]
    if (!base || !askedAt || !question || !ids.every((id) => typeof id === 'string' && UUID.test(id))) continue
    const decisionId = row.decision_id as string
    items.push({
      decisionId,
      sessionId: row.session_id as string,
      question,
      project: text(row.project),
      hostName: text(row.host_name),
      path: row.own_link === true ? base : `${base}?decision=${decisionId}`,
      senderName: text(row.sender_name),
      teamName: text(row.team_name),
      askedAt,
    })
  }
  return items
}

export type DashboardStatus = 'loading' | 'ready' | 'failed' | 'signed-out'

export interface DashboardState {
  status: DashboardStatus
  sessions: DashSession[]
  needs: NeedsItem[]
  /** Who's watching each live session this account joined, by session id. */
  watchers: Record<string, Watcher[]>
}

export const initialDashboard: DashboardState = { status: 'loading', sessions: [], needs: [], watchers: {} }

/** How long to gather changes before one reload (ms). */
export const RELOAD_DELAY_MS = 800
/** The most live sessions whose presence the dashboard joins at once. */
export const PRESENCE_MAX = 20
/**
 * The most sessions whose stop topic it listens to. Realtime caps channels
 * per connection, so the dashboard keeps its own under 2 + 60 + 20. A session
 * past these still updates on the other reloads.
 */
export const STOP_TOPICS_MAX = 60

export interface Dashboard {
  /** Loads both lists again now (the tab came back into view, or Try again). */
  reload: () => void
  /** Leaves every channel. */
  stop: () => void
}

export function connectDashboard(client: Client, onChange: (state: DashboardState) => void): Dashboard {
  let state = initialDashboard
  let closed = false
  let me: string | null = null
  let loading = false
  let again = false
  let timer: ReturnType<typeof setTimeout> | null = null
  const channels: RealtimeChannel[] = []
  const stopTopics = new Map<string, RealtimeChannel>()
  const presence = new Map<string, RealtimeChannel>()

  const set = (next: Partial<DashboardState>) => {
    if (closed) return
    state = { ...state, ...next }
    onChange(state)
  }

  const load = async () => {
    if (closed) return
    if (loading) {
      again = true
      return
    }
    loading = true
    try {
      const [sessions, needs] = await Promise.all([client.rpc('my_sessions'), client.rpc('needs_me')])
      if (closed) return
      const error = sessions.error ?? needs.error
      if (error) {
        set({ status: error.code === '28000' ? 'signed-out' : state.status === 'ready' ? 'ready' : 'failed' })
        return
      }
      // "Last active" and the latest step only move forward: keep a step
      // heard during the load.
      const held = new Map(state.sessions.map((s) => [s.id, s]))
      const loaded = sessionsFrom(sessions.data).map((s) => {
        const before = held.get(s.id)
        if (!before) return s
        const lastActiveAt = before.lastActiveAt > s.lastActiveAt ? before.lastActiveAt : s.lastActiveAt
        const lastStep = before.lastStep && (!s.lastStep || before.lastStep.id > s.lastStep.id) ? before.lastStep : s.lastStep
        return { ...s, lastActiveAt, lastStep }
      })
      set({ status: 'ready', sessions: loaded, needs: needsFrom(needs.data) })
      syncTopics()
    } catch {
      if (!closed && state.status !== 'ready') set({ status: 'failed' })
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

  // Each listed session's stop topic, and presence for the live ones joined.
  const syncTopics = () => {
    const listed = new Set(state.sessions.slice(0, STOP_TOPICS_MAX).map((s) => s.id))
    for (const [id, channel] of stopTopics) {
      if (listed.has(id)) continue
      stopTopics.delete(id)
      void client.removeChannel(channel)
    }
    for (const id of listed) {
      if (stopTopics.has(id)) continue
      const topic = client.channel(`session:${id}`)
      topic.on('broadcast', { event: 'ended' }, reloadSoon)
      topic.subscribe()
      stopTopics.set(id, topic)
    }

    const watched = new Set(state.sessions.filter((s) => s.joined).slice(0, PRESENCE_MAX).map((s) => s.id))
    let watchers = state.watchers
    for (const [id, channel] of presence) {
      if (watched.has(id)) continue
      presence.delete(id)
      void client.removeChannel(channel)
      watchers = { ...watchers }
      delete watchers[id]
    }
    if (watchers !== state.watchers) set({ watchers })
    if (!me) return
    const self = me
    for (const id of watched) {
      if (presence.has(id)) continue
      const channel = client.channel(`presence:${id}`, { config: { private: true, presence: { key: self } } })
      // Set before subscribing: without a presence listener, supabase-js
      // joins with presence off and Realtime refuses the private channel.
      // Listening only: no track(), so this page never shows as watching.
      channel.on('presence', { event: 'sync' }, () => {
        if (presence.get(id) === channel) set({ watchers: { ...state.watchers, [id]: othersFrom(channel.presenceState(), self) } })
      })
      channel.subscribe()
      presence.set(id, channel)
    }
  }

  const onStep = (row: Record<string, unknown>) => {
    const at = [time(row.finished_at), time(row.started_at)].filter((t) => t !== null).sort().pop()
    if (!at || typeof row.session_id !== 'string') return
    const index = state.sessions.findIndex((s) => s.id === row.session_id)
    if (index < 0) return reloadSoon() // a session this page doesn't list yet
    const session = state.sessions[index]
    let next = session
    if (at > session.lastActiveAt) next = { ...next, lastActiveAt: at }
    // Claude's own tool steps (not a subagent's): a newer one, or the same one finishing.
    const step = row.kind === 'tool' && row.agent_id == null ? lastStepFrom(row.id, row.tool_name, row.summary, row.detail, row.status) : null
    if (step && (!session.lastStep || step.id >= session.lastStep.id)) next = { ...next, lastStep: step }
    if (next === session) return
    const sessions = [...state.sessions]
    sessions[index] = next
    set({ sessions })
  }

  // Deletes skip RLS and carry only an id (docs/data-model.md): act only on
  // one this page holds.
  const holds = (table: string, id: unknown) =>
    table === 'sessions' ? state.sessions.some((s) => s.id === id) : state.needs.some((n) => n.decisionId === id)

  void (async () => {
    try {
      const { data } = await client.auth.getSession()
      me = data.session?.user.id ?? null
      if (closed) return
      if (!me) return set({ status: 'signed-out' })
      await client.realtime.setAuth()
      if (closed) return

      const live = client.channel(`dashboard:${me}`)
      for (const table of ['sessions', 'decisions'] as const) {
        live.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
          if (payload.eventType === 'DELETE' && !holds(table, (payload.old as { id?: unknown }).id)) return
          reloadSoon()
        })
      }
      live.on('postgres_changes', { event: '*', schema: 'public', table: 'steps' }, (payload) => {
        if (payload.eventType !== 'DELETE') onStep(payload.new as Record<string, unknown>)
      })
      // Loaded now too, so the lists show even if Realtime is slow to join.
      void load()
      live.subscribe((status) => {
        if (status === 'SUBSCRIBED') void load()
      })

      // Private: only this account may listen (the inbox policy). A hint, so
      // it only reloads.
      const inbox = client.channel(`inbox:${me}`, { config: { private: true } })
      inbox.on('broadcast', { event: 'sent' }, reloadSoon)
      inbox.subscribe()
      channels.push(live, inbox)
    } catch {
      set({ status: 'failed' })
    }
  })()

  return {
    reload: () => void load(),
    stop: () => {
      closed = true
      if (timer) clearTimeout(timer)
      for (const channel of [...channels, ...stopTopics.values(), ...presence.values()]) void client.removeChannel(channel)
    },
  }
}
