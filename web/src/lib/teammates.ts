// The dashboard's teammates (#60; Ali, Dec 12): the people on this account's
// teams, each once, and which listed sessions each is watching now (#15's
// presence). Pure functions and a hook; Teammates.tsx draws them.
import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import type { DashSession } from './dashboard.ts'
import type { Database } from './database.types.ts'
import type { Watcher } from './presence.ts'
import { myTeams, type Team } from './teams.ts'

/** Someone on one of your teams, once, with where they're watching now. */
export interface Teammate {
  userId: string
  name: string
  /** Their role on the first team that gives one ("Designer"). */
  role: string | null
  teams: string[]
}

/** Your teammates across all your teams, each once, by name (you left out). */
export function teammatesFrom(teams: Team[]): Teammate[] {
  const byId = new Map<string, Teammate>()
  for (const team of teams) {
    for (const member of team.members) {
      if (member.isMe) continue
      const known = byId.get(member.userId)
      if (known) {
        known.teams.push(team.name)
        known.role ??= member.role
      } else {
        byId.set(member.userId, { userId: member.userId, name: member.name ?? 'A teammate', role: member.role, teams: [team.name] })
      }
    }
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name) || a.userId.localeCompare(b.userId))
}

export type TeammatesState = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; teammates: Teammate[]; onATeam: boolean }

/** The account's teammates, loaded once and again when the tab comes back into view. */
export function useTeammates(client: SupabaseClient<Database>): TeammatesState {
  const [state, setState] = useState<TeammatesState>({ status: 'loading' })
  const [loads, setLoads] = useState(0)
  useEffect(() => {
    let live = true
    void myTeams(client).then((result) => {
      if (!live) return
      setState(result.ok ? { status: 'ready', teammates: teammatesFrom(result.teams), onATeam: result.teams.length > 0 } : { status: 'failed' })
    })
    return () => {
      live = false
    }
  }, [client, loads])
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setLoads((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])
  return state
}

/** Which listed sessions each person is watching now, by user id. */
export function watchingByUser(sessions: DashSession[], watchers: Record<string, Watcher[]>): Map<string, DashSession[]> {
  const map = new Map<string, DashSession[]>()
  for (const session of sessions) {
    for (const watcher of watchers[session.id] ?? []) map.set(watcher.userId, [...(map.get(watcher.userId) ?? []), session])
  }
  return map
}


/** "2 decisions need you · 4 live sessions · 3 people watching". */
export function summaryLine(needs: number, sessions: number, watching: number): string {
  const n = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`
  const parts = [
    needs === 0 ? 'Nothing needs you' : `${n(needs, 'decision needs', 'decisions need')} you`,
    sessions === 0 ? 'no live sessions' : n(sessions, 'live session', 'live sessions'),
  ]
  if (watching > 0) parts.push(`${n(watching, 'person', 'people')} watching`)
  return parts.join(' · ')
}
