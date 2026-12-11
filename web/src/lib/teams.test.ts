import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, test } from 'vitest'
import type { Database } from './database.types.ts'
import { createTeam, inviteInfo, inviteLink, joinTeam, leaveTeam, myTeams, removeMember, teamsFrom } from './teams.ts'

// teams.ts with a fake client (#84): rpc results by name. All data is fake.
const TEAM = '00000000-0000-4000-8000-0000000084d1'
const ALI = '00000000-0000-4000-8000-0000000084b1'
const NOOR = '00000000-0000-4000-8000-0000000084b2'
const ROWS = [
  { team_id: TEAM, team_name: 'Design (fake)', team_created_at: '2026-12-11T10:00:00Z', user_id: ALI, display_name: 'Ali (fake)', joined_at: '2026-12-11T10:00:00Z', is_owner: true, is_me: true },
  { team_id: TEAM, team_name: 'Design (fake)', team_created_at: '2026-12-11T10:00:00Z', user_id: NOOR, display_name: null, joined_at: '2026-12-11T11:00:00Z', is_owner: false, is_me: false },
]

type Err = { code?: string; message: string }
function fakeClient(results: Record<string, { data?: unknown; error?: Err } | 'throw'> = {}) {
  const calls: { fn: string; args?: unknown }[] = []
  const client = {
    rpc: async (fn: string, args?: unknown) => {
      calls.push({ fn, args })
      const r = results[fn] ?? {}
      if (r === 'throw') throw new Error('network')
      return { data: r.data ?? null, error: r.error ?? null }
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, calls }
}

describe('teamsFrom', () => {
  test('groups members into teams; the owner who is me makes it mine; no name is null', () => {
    const [team] = teamsFrom(ROWS)
    expect(team).toMatchObject({ id: TEAM, name: 'Design (fake)', mine: true })
    expect(team?.members.map((m) => [m.name, m.isOwner, m.isMe])).toEqual([
      ['Ali (fake)', true, true],
      [null, false, false],
    ])
  })

  test('bad rows drop out', () => {
    expect(teamsFrom([{ team_id: 7 }, null, 'x'])).toEqual([])
    expect(teamsFrom(null)).toEqual([])
  })
})

test('myTeams: lists, and maps errors', async () => {
  expect(await myTeams(fakeClient({ my_teams: { data: ROWS } }).client)).toMatchObject({ ok: true, teams: [{ id: TEAM }] })
  expect(await myTeams(fakeClient({ my_teams: { error: { code: '28000', message: 'x' } } }).client)).toEqual({ ok: false, reason: 'signed-out' })
  expect(await myTeams(fakeClient({ my_teams: 'throw' }).client)).toEqual({ ok: false, reason: 'failed' })
})

test('createTeam: trims the name, refuses a blank or long one without a call', async () => {
  const { client, calls } = fakeClient({ create_team: { data: [{ team_id: TEAM, token: 'fakeInviteToken8400001' }] } })
  expect(await createTeam(client, '  Design (fake) ')).toEqual({ ok: true, teamId: TEAM })
  expect(calls).toEqual([{ fn: 'create_team', args: { p_name: 'Design (fake)' } }])
  expect(await createTeam(client, '   ')).toEqual({ ok: false, reason: 'bad-name' })
  expect(await createTeam(client, 'x'.repeat(61))).toEqual({ ok: false, reason: 'bad-name' })
  expect(calls).toHaveLength(1)
})

test('inviteLink: the path for the live token, or a new one with reset', async () => {
  const { client, calls } = fakeClient({
    team_invite: { data: 'fakeInviteToken8400001' },
    reset_team_invite: { data: 'fakeInviteToken8400002' },
  })
  expect(await inviteLink(client, TEAM)).toEqual({ ok: true, path: '/join/fakeInviteToken8400001' })
  expect(await inviteLink(client, TEAM, true)).toEqual({ ok: true, path: '/join/fakeInviteToken8400002' })
  expect(calls.map((c) => c.fn)).toEqual(['team_invite', 'reset_team_invite'])
  expect(await inviteLink(fakeClient({ team_invite: { data: '../x' } }).client, TEAM)).toEqual({ ok: false, reason: 'failed' })
  expect(await inviteLink(fakeClient({ team_invite: { error: { code: 'P0002', message: 'x' } } }).client, TEAM)).toEqual({ ok: false, reason: 'gone' })
})

test('inviteInfo: reads the row; unknown or reset is gone', async () => {
  const row = { team_id: TEAM, team_name: 'Design (fake)', owner_name: 'Ali (fake)', member_count: 2, already_member: false }
  expect(await inviteInfo(fakeClient({ team_invite_info: { data: [row] } }).client, 'tok')).toEqual({
    ok: true,
    invite: { teamId: TEAM, teamName: 'Design (fake)', ownerName: 'Ali (fake)', memberCount: 2, alreadyMember: false },
  })
  expect(await inviteInfo(fakeClient({ team_invite_info: { error: { code: 'P0002', message: 'x' } } }).client, 'tok')).toEqual({ ok: false, reason: 'gone' })
  expect(await inviteInfo(fakeClient({ team_invite_info: { data: [] } }).client, 'tok')).toEqual({ ok: false, reason: 'gone' })
})

test('joinTeam, leaveTeam, removeMember: their calls and errors', async () => {
  const { client, calls } = fakeClient({ join_team: { data: TEAM } })
  expect(await joinTeam(client, 'tok')).toEqual({ ok: true, teamId: TEAM })
  expect(await leaveTeam(client, TEAM)).toEqual({ ok: true })
  expect(await removeMember(client, TEAM, NOOR)).toEqual({ ok: true })
  expect(calls).toEqual([
    { fn: 'join_team', args: { p_token: 'tok' } },
    { fn: 'leave_team', args: { p_team_id: TEAM } },
    { fn: 'remove_member', args: { p_team_id: TEAM, p_user_id: NOOR } },
  ])
  expect(await removeMember(fakeClient({ remove_member: { error: { code: '42501', message: 'x' } } }).client, TEAM, NOOR)).toEqual({
    ok: false,
    reason: 'not-owner',
  })
  expect(await joinTeam(fakeClient({ join_team: { error: { code: 'P0002', message: 'x' } } }).client, 'tok')).toEqual({ ok: false, reason: 'gone' })
})
