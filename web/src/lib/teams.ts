// Teams (#84): accounts make teams and invite each other by link only (Ali,
// Dec 10: no invite emails). Teammates can then send each other a live
// session or a decision by name from Claude Code. Plain functions, tested
// with a fake client. Tables and functions: docs/data-model.md, "teams".
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

type Client = SupabaseClient<Database>

export interface Member {
  userId: string
  /** The account's name, or null if it never set one. */
  name: string | null
  /** Their role on this team ("Designer"), or null (#84, Stage 6). */
  role: string | null
  isOwner: boolean
  isMe: boolean
  joinedAt: string
}

export interface Team {
  id: string
  name: string
  /** Is the caller the owner (who can remove members)? */
  mine: boolean
  members: Member[]
}

/** The longest team name (teams.name). */
export const TEAM_NAME_MAX = 60
/** The longest role (team_members.role). */
export const ROLE_MAX = 40

export type TeamFailure = 'signed-out' | 'gone' | 'not-owner' | 'bad-name' | 'bad-email' | 'already-member' | 'failed'

/** An error from a team function, as a reason the page can say. */
function failure(error: { code?: string } | null | undefined): TeamFailure {
  if (error?.code === '28000') return 'signed-out'
  if (error?.code === 'P0002') return 'gone'
  if (error?.code === '42501') return 'not-owner'
  if (error?.code === '23514') return 'bad-name'
  return 'failed'
}

type Result<T> = { ok: true } & T | { ok: false; reason: TeamFailure }

/** my_teams' rows (one per member), grouped into teams, oldest team first. */
export function teamsFrom(rows: unknown): Team[] {
  if (!Array.isArray(rows)) return []
  const teams = new Map<string, Team>()
  for (const row of rows as Record<string, unknown>[]) {
    if (row === null || typeof row !== 'object') continue
    const { team_id, team_name, user_id, joined_at } = row
    if (typeof team_id !== 'string' || typeof team_name !== 'string' || typeof user_id !== 'string') continue
    let team = teams.get(team_id)
    if (!team) {
      team = { id: team_id, name: team_name, mine: false, members: [] }
      teams.set(team_id, team)
    }
    const member: Member = {
      userId: user_id,
      name: typeof row.display_name === 'string' && row.display_name.trim() ? row.display_name : null,
      role: typeof row.role === 'string' && row.role.trim() ? row.role : null,
      isOwner: row.is_owner === true,
      isMe: row.is_me === true,
      joinedAt: typeof joined_at === 'string' ? joined_at : '',
    }
    if (member.isMe && member.isOwner) team.mine = true
    team.members.push(member)
  }
  return [...teams.values()]
}

export async function myTeams(client: Client): Promise<Result<{ teams: Team[] }>> {
  try {
    const { data, error } = await client.rpc('my_teams')
    if (error) return { ok: false, reason: failure(error) }
    return { ok: true, teams: teamsFrom(data) }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** Makes a team; the caller is its owner and first member. */
export async function createTeam(client: Client, name: string): Promise<Result<{ teamId: string }>> {
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > TEAM_NAME_MAX) return { ok: false, reason: 'bad-name' }
  try {
    const { data, error } = await client.rpc('create_team', { p_name: trimmed })
    if (error) return { ok: false, reason: failure(error) }
    const row = Array.isArray(data) ? data[0] : data
    return typeof row?.team_id === 'string' ? { ok: true, teamId: row.team_id } : { ok: false, reason: 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** The team's invite link, as a path (/join/<token>). `reset` makes a new one, and the old stops working. */
export async function inviteLink(client: Client, teamId: string, reset = false): Promise<Result<{ path: string }>> {
  try {
    const { data, error } = reset
      ? await client.rpc('reset_team_invite', { p_team_id: teamId })
      : await client.rpc('team_invite', { p_team_id: teamId })
    if (error) return { ok: false, reason: failure(error) }
    return typeof data === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(data)
      ? { ok: true, path: `/join/${data}` }
      : { ok: false, reason: 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

export interface Invite {
  teamId: string
  teamName: string
  ownerName: string | null
  memberCount: number
  alreadyMember: boolean
}

/** What an invite is for, for the join page. 'gone': unknown, or reset since. */
export async function inviteInfo(client: Client, token: string): Promise<Result<{ invite: Invite }>> {
  try {
    const { data, error } = await client.rpc('team_invite_info', { p_token: token })
    if (error) return { ok: false, reason: failure(error) }
    const row = Array.isArray(data) ? data[0] : data
    if (!row || typeof row.team_id !== 'string' || typeof row.team_name !== 'string') return { ok: false, reason: 'gone' }
    return {
      ok: true,
      invite: {
        teamId: row.team_id,
        teamName: row.team_name,
        ownerName: typeof row.owner_name === 'string' && row.owner_name.trim() ? row.owner_name : null,
        memberCount: typeof row.member_count === 'number' ? row.member_count : 0,
        alreadyMember: row.already_member === true,
      },
    }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

export async function joinTeam(client: Client, token: string): Promise<Result<{ teamId: string }>> {
  try {
    const { data, error } = await client.rpc('join_team', { p_token: token })
    if (error) return { ok: false, reason: failure(error) }
    return typeof data === 'string' ? { ok: true, teamId: data } : { ok: false, reason: 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

export async function leaveTeam(client: Client, teamId: string): Promise<Result<object>> {
  try {
    const { error } = await client.rpc('leave_team', { p_team_id: teamId })
    return error ? { ok: false, reason: failure(error) } : { ok: true }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** The owner deletes the team: its members, links and invites go with it. */
export async function deleteTeam(client: Client, teamId: string): Promise<Result<object>> {
  try {
    const { error } = await client.rpc('delete_team', { p_team_id: teamId })
    return error ? { ok: false, reason: failure(error) } : { ok: true }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** The owner removes a member. */
export async function removeMember(client: Client, teamId: string, userId: string): Promise<Result<object>> {
  try {
    const { error } = await client.rpc('remove_member', { p_team_id: teamId, p_user_id: userId })
    return error ? { ok: false, reason: failure(error) } : { ok: true }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** Sets a member's role: your own, or anyone's as the owner. Blank clears it. */
export async function setMemberRole(client: Client, teamId: string, userId: string, role: string): Promise<Result<object>> {
  if (role.trim().length > ROLE_MAX) return { ok: false, reason: 'bad-name' }
  try {
    const { error } = await client.rpc('set_member_role', { p_team_id: teamId, p_user_id: userId, p_role: role.trim() })
    return error ? { ok: false, reason: failure(error) } : { ok: true }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/**
 * Invites an address to the team, with an optional role (#84, Stage 7),
 * through the `invite` Edge Function: it makes the invite as this account,
 * and emails an address with no account yet. An account sees it on its home
 * page. The reply is the same either way.
 */
export async function inviteByEmail(client: Client, teamId: string, email: string, role: string): Promise<Result<object>> {
  const address = email.trim()
  if (!EMAIL.test(address) || address.length > 320) return { ok: false, reason: 'bad-email' }
  if (role.trim().length > ROLE_MAX) return { ok: false, reason: 'bad-name' }
  try {
    const { error } = await client.functions.invoke('invite', {
      body: { team_id: teamId, email: address, role: role.trim() || null },
    })
    if (!error) return { ok: true }
    const status = (error as { context?: { status?: number } }).context?.status
    if (status === 400) return { ok: false, reason: 'bad-email' }
    if (status === 401) return { ok: false, reason: 'signed-out' }
    if (status === 404) return { ok: false, reason: 'gone' }
    if (status === 409) return { ok: false, reason: 'already-member' }
    return { ok: false, reason: 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

export interface PendingInvite {
  id: string
  email: string
  role: string | null
  invitedBy: string | null
  expiresAt: string
}

/** The team's pending email invites, for its members. */
export async function pendingInvites(client: Client, teamId: string): Promise<Result<{ invites: PendingInvite[] }>> {
  try {
    const { data, error } = await client.rpc('team_invitations_for', { p_team_id: teamId })
    if (error) return { ok: false, reason: failure(error) }
    const invites = (Array.isArray(data) ? data : []).flatMap((row) =>
      typeof row?.invitation_id === 'string' && typeof row.email === 'string'
        ? [{ id: row.invitation_id, email: row.email, role: row.role ?? null, invitedBy: row.invited_by_name ?? null, expiresAt: row.expires_at }]
        : [],
    )
    return { ok: true, invites }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

export async function cancelInvite(client: Client, invitationId: string): Promise<Result<object>> {
  try {
    const { error } = await client.rpc('cancel_invitation', { p_invitation_id: invitationId })
    return error ? { ok: false, reason: failure(error) } : { ok: true }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

export interface Invitation {
  id: string
  teamId: string
  teamName: string
  role: string | null
  invitedBy: string | null
  memberCount: number
  createdAt: string
  expiresAt: string
}

/** This account's pending invites (only live ones: not expired, answered or cancelled). */
export async function myInvitations(client: Client): Promise<Result<{ invitations: Invitation[] }>> {
  try {
    const { data, error } = await client.rpc('my_invitations')
    if (error) return { ok: false, reason: failure(error) }
    const invitations = (Array.isArray(data) ? data : []).flatMap((row) =>
      typeof row?.invitation_id === 'string' && typeof row.team_name === 'string'
        ? [
            {
              id: row.invitation_id,
              teamId: row.team_id,
              teamName: row.team_name,
              role: row.role ?? null,
              invitedBy: row.invited_by_name ?? null,
              memberCount: typeof row.member_count === 'number' ? row.member_count : 0,
              createdAt: row.created_at,
              expiresAt: row.expires_at,
            },
          ]
        : [],
    )
    return { ok: true, invitations }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** Join with an invite (accept), or decline it. */
export async function answerInvitation(client: Client, invitationId: string, join: boolean): Promise<Result<object>> {
  try {
    const { error } = join
      ? await client.rpc('accept_invitation', { p_invitation_id: invitationId })
      : await client.rpc('decline_invitation', { p_invitation_id: invitationId })
    return error ? { ok: false, reason: failure(error) } : { ok: true }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
