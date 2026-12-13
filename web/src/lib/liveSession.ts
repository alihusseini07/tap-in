// Connects a browser to one shared session (#13), following the Realtime
// rules in docs/data-model.md:
//
//   1. sign in anonymously (once per browser; a refresh reuses the user);
//   2. join with the link's token: RLS and Realtime then show this session;
//   3. subscribe to the session's rows (#100: and its file changes' `files`
//      rows, never their text), and to its `session:<id>` Broadcast
//      topic, where a trigger pushes `ended` when sharing stops;
//   4. on every SUBSCRIBED (the first and after a reconnect), and on every
//      `ended` push, load the rows.
//   5. #71: a session sent to a team or a person opens only for them and the
//      host. join_session refuses anyone else (TI401: `team-only`), and a
//      send pushes `access` on the same topic: the page loads again, and
//      when its session row is gone, joins again to tell "cut off" (TI401)
//      from "sharing stopped" (the link revoked).
//      Events that arrive during a load are held and merged after it.
//
// Plain functions, no React, so the tests can drive them with a fake client.
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'
import { FILE_COLUMNS } from './files.ts'
import {
  emptyTimeline,
  merge,
  remove,
  SESSION_COLUMNS,
  type SessionInfo,
  type Table,
  type Timeline,
} from './timeline.ts'

type Client = SupabaseClient<Database>

export type LiveStatus = 'connecting' | 'live' | 'invalid-link' | 'team-only' | 'stopped' | 'error'

export interface LiveState {
  status: LiveStatus
  session: SessionInfo | null
  timeline: Timeline
  /** The decision a `/d/` link opens (#9); null for an `/s/` link. */
  decisionId: string | null
  /**
   * When this page heard that sharing stopped (ms), for its stop line (#79):
   * the session can't be read after a stop, so its own stop step never
   * arrives. Null until then; set once.
   */
  stoppedAt: number | null
  /**
   * #71: this browser is the session's host (their own account, signed in),
   * so the viewer switches don't limit it. From join_session.
   */
  isHost: boolean
  /** For `error`: a short message. */
  error?: string
}

export const initialState: LiveState = {
  status: 'connecting',
  session: null,
  timeline: emptyTimeline,
  decisionId: null,
  stoppedAt: null,
  isHost: false,
}

// One sign-in per client at a time, so two pages at once (or React's
// StrictMode running an effect twice) don't use two of the anonymous sign-ins
// Supabase allows per IP (docs/data-model.md).
const signingIn = new WeakMap<Client, Promise<void>>()

function ensureSignedIn(client: Client): Promise<void> {
  let pending = signingIn.get(client)
  if (!pending) {
    pending = (async () => {
      const { data } = await client.auth.getSession()
      if (data.session) return
      const { error } = await client.auth.signInAnonymously()
      if (error) throw error
    })().finally(() => signingIn.delete(client))
    signingIn.set(client, pending)
  }
  return pending
}

/**
 * #71: whether this browser may use the link, before the page asks for a
 * name: 'ok', 'team-only' (sent to people this browser isn't) or 'invalid'.
 * link_status writes nothing, unlike join_session. Null if it couldn't tell.
 */
export async function peekLink(client: Client, token: string): Promise<'ok' | 'team-only' | 'invalid' | null> {
  try {
    await ensureSignedIn(client)
    const { data, error } = await client.rpc('link_status', { p_token: token })
    return !error && (data === 'ok' || data === 'team-only' || data === 'invalid') ? data : null
  } catch {
    return null
  }
}

type Change = { table: Table | 'sessions'; eventType: string; row: Record<string, unknown>; oldId: unknown }

/**
 * Watches the session behind `token`, joining as `name` (blank: "Guest").
 * Calls `onChange` with each new state; returns a function that stops.
 */
export function connectLiveSession(
  client: Client,
  token: string,
  name: string,
  onChange: (state: LiveState) => void,
): () => void {
  let closed = false
  let state = initialState
  const channels: RealtimeChannel[] = []

  const set = (patch: Partial<LiveState>) => {
    if (closed) return
    // Stopped is final: a load that raced the `ended` push can't undo it.
    if (state.status === 'stopped' && patch.status && patch.status !== 'stopped') patch = { ...patch, status: 'stopped' }
    if (state.status !== 'stopped' && patch.status === 'stopped') patch = { ...patch, stoppedAt: Date.now() }
    state = { ...state, ...patch }
    onChange(state)
  }

  const applyTo = (timeline: Timeline, change: Change): Timeline => {
    if (change.table === 'sessions') return timeline
    // `as never`: Realtime payloads are untyped, and `table` is a union here,
    // so TypeScript can't pair it with that table's row or id type. The
    // listener for each table only ever passes that table's rows.
    if (change.eventType === 'DELETE') return remove(timeline, change.table, change.oldId as never)
    return merge(timeline, change.table, change.row as never)
  }

  let joined = '' // this session's id, once joined

  const applySession = (change: Change) => {
    // Delete events skip RLS (docs/data-model.md): act only on this session's.
    if (change.eventType === 'DELETE') return change.oldId === joined ? set({ status: 'stopped' }) : undefined
    const row = change.row as SessionInfo
    set({ session: row, ...(row.status === 'ended' ? { status: 'stopped' as const } : {}) })
  }

  let held: Change[] | null = null // events that arrived during a load
  let loads = 0

  const onEvent = (change: Change) => {
    if (held) held.push(change)
    else if (change.table === 'sessions') applySession(change)
    else set({ timeline: applyTo(state.timeline, change) })
  }

  async function load(sessionId: string) {
    const mine = ++loads
    held ??= []
    const [session, steps, decisions, steers, files] = await Promise.all([
      client.from('sessions').select(SESSION_COLUMNS).eq('id', sessionId).maybeSingle(),
      client.from('steps').select('*').eq('session_id', sessionId).order('id'),
      client.from('decisions').select('*').eq('session_id', sessionId),
      client.from('steers').select('*').eq('session_id', sessionId),
      // #100: what changed, never the text (fetched when a file opens).
      client.from('files').select(FILE_COLUMNS).eq('session_id', sessionId),
    ])
    if (closed || mine !== loads) return // a newer load is on its way
    const pending = held ?? []
    held = null

    const failed = session.error ?? steps.error ?? decisions.error ?? steers.error ?? files.error
    if (failed) return set({ status: 'error', error: failed.message })

    let timeline = state.timeline
    for (const row of steps.data ?? []) timeline = merge(timeline, 'steps', row)
    for (const row of decisions.data ?? []) timeline = merge(timeline, 'decisions', row)
    for (const row of steers.data ?? []) timeline = merge(timeline, 'steers', row)
    for (const row of files.data ?? []) timeline = merge(timeline, 'files', row)
    for (const change of pending) if (change.table !== 'sessions') timeline = applyTo(timeline, change)

    // No row: this browser's link was revoked, so the host stopped sharing;
    // or (#71) the session was sent to a team or a person this browser isn't.
    const info = session.data as SessionInfo | null
    if (!info) {
      const again = await client.rpc('join_session', { p_token: token, p_display_name: name })
      if (closed || mine !== loads) return
      if (again.error?.code === 'TI401') return set({ status: 'team-only' })
    }
    set({ session: info ?? state.session, timeline, status: !info || info.status === 'ended' ? 'stopped' : 'live' })
    for (const change of pending) if (change.table === 'sessions') applySession(change)
  }

  void (async () => {
    try {
      await ensureSignedIn(client)
      // supabase-js passes token changes to Realtime on its own, from an auth
      // event; this makes sure it's done before the channels join.
      await client.realtime.setAuth()
      if (closed) return
      const { data, error } = await client.rpc('join_session', { p_token: token, p_display_name: name })
      if (closed) return
      if (error?.code === 'P0002' || (!error && !data?.[0])) return set({ status: 'invalid-link' })
      // #71: sent to a team or a person this browser isn't signed in as.
      if (error?.code === 'TI401') return set({ status: 'team-only' })
      if (error) return set({ status: 'error', error: error.message })
      const sessionId = data[0].session_id
      joined = sessionId
      set({ decisionId: data[0].decision_id, isHost: data[0].is_host === true })

      const live = client.channel(`live:${sessionId}`)
      for (const table of ['sessions', 'steps', 'decisions', 'steers', 'files'] as const) {
        const filter = table === 'sessions' ? `id=eq.${sessionId}` : `session_id=eq.${sessionId}`
        live.on('postgres_changes', { event: '*', schema: 'public', table, filter }, (payload) =>
          onEvent({
            table,
            eventType: payload.eventType,
            row: payload.new as Record<string, unknown>,
            oldId: (payload.old as { id?: unknown }).id,
          }),
        )
      }
      const reload = () => void load(sessionId).catch((e: unknown) => set({ status: 'error', error: String(e) }))
      live.subscribe((status) => {
        if (status === 'SUBSCRIBED') reload()
      })

      // The push is only a hint: the topic is public, so anyone who knows the
      // session id can send `ended`. Reloading checks it: the session row is
      // gone (links revoked) or `ended` only if sharing really stopped.
      const topic = client.channel(`session:${sessionId}`)
      topic.on('broadcast', { event: 'ended' }, reload)
      // #71: a send may have cut this browser off; reloading checks (step 5).
      topic.on('broadcast', { event: 'access' }, reload)
      topic.subscribe()
      channels.push(live, topic)
    } catch (e) {
      set({ status: 'error', error: e instanceof Error ? e.message : String(e) })
    }
  })()

  return () => {
    closed = true
    for (const channel of channels) void client.removeChannel(channel)
  }
}
