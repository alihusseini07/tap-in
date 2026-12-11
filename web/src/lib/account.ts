// Optional accounts (#59): sign in with an email code, keeping the sessions
// this browser joined. Plain functions, tested with a fake client. Plan:
// docs/plans/2026-12-10-59-accounts.md; tables and functions:
// docs/data-model.md, "Accounts".
//
// Links work with no account: the live page signs in anonymously (#13). To
// sign in, the page sends an email holding a code (6 digits locally; the
// hosted project's length is a dashboard setting) and a link:
//
//   1. sendCode: while still anonymous, take a one-time ticket for moving
//      this browser's joins (begin_account_move), keep it in localStorage,
//      then send the email (signInWithOtp makes the account the first time);
//   2. verifyCode: sign in with the code (a new user, or the email's
//      existing one), then move the joins with the ticket
//      (finish_account_move). The link lands on the app instead, which calls
//      finishPendingMove itself.
//
// The code is the main path: it signs in the same tab, so the browser that
// joined the sessions is the one that signs in.
import type { SupabaseClient, User } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

type Client = SupabaseClient<Database>

export interface Account {
  userId: string
  email: string
  /** The account's name, or null until it sets one. */
  name: string | null
}

/** Where the move ticket waits between sending the code and signing in. */
export const MOVE_KEY = 'tap-in:account-move'
/** The server's tickets last 10 minutes. */
const MOVE_TTL_MS = 10 * 60_000

/** The longest account name (profiles.display_name). */
export const NAME_MAX = 60

export type SendFailure = 'invalid-email' | 'rate-limited' | 'failed'
export type VerifyFailure = 'wrong-code' | 'rate-limited' | 'failed'

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
/** Supabase's email codes are 6 digits by default; the hosted project's length is a setting (6 to 10). */
const CODE = /^\d{6,10}$/

type AuthError = { code?: string; status?: number } | null | undefined

function authFailure(error: AuthError): 'rate-limited' | 'invalid-email' | 'wrong-code' | 'failed' {
  if (error?.status === 429 || error?.code?.startsWith('over_')) return 'rate-limited'
  if (error?.code === 'email_address_invalid' || error?.code === 'validation_failed') return 'invalid-email'
  if (error?.code === 'otp_expired' || error?.code === 'otp_disabled') return 'wrong-code'
  return 'failed'
}

const isAccount = (user: User | null | undefined): user is User => !!user && !user.is_anonymous

function readTicket(): { ticket: string; at: number } | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(MOVE_KEY) ?? 'null')
    if (value && typeof value === 'object' && 'ticket' in value && 'at' in value) {
      const { ticket, at } = value as { ticket: unknown; at: unknown }
      if (typeof ticket === 'string' && typeof at === 'number') return { ticket, at }
    }
  } catch {
    // A malformed value is dropped below.
  }
  localStorage.removeItem(MOVE_KEY)
  return null
}

async function profileName(client: Client): Promise<string | null> {
  const { data } = await client.from('profiles').select('display_name').maybeSingle()
  return data?.display_name ?? null
}

/** The signed-in account, or null for an anonymous browser or none. */
export async function currentAccount(client: Client): Promise<Account | null> {
  const { data } = await client.auth.getSession()
  const user = data.session?.user
  if (!isAccount(user)) return null
  return { userId: user.id, email: user.email ?? '', name: await profileName(client) }
}

/**
 * Sends the sign-in email to `email`. `redirectTo` is where its link lands
 * (this app). An anonymous browser first takes a ticket for moving its joins;
 * if that fails, the email still goes and the joins stay with the browser.
 */
export async function sendCode(
  client: Client,
  email: string,
  redirectTo: string,
): Promise<{ ok: true } | { ok: false; reason: SendFailure }> {
  const address = email.trim().toLowerCase()
  if (!EMAIL.test(address)) return { ok: false, reason: 'invalid-email' }
  try {
    const { data } = await client.auth.getSession()
    if (data.session?.user.is_anonymous) {
      const { data: ticket, error } = await client.rpc('begin_account_move')
      if (!error && typeof ticket === 'string') {
        localStorage.setItem(MOVE_KEY, JSON.stringify({ ticket, at: Date.now() }))
      }
    }
    const { error } = await client.auth.signInWithOtp({
      email: address,
      options: { emailRedirectTo: redirectTo, shouldCreateUser: true },
    })
    if (!error) return { ok: true }
    const reason = authFailure(error)
    return { ok: false, reason: reason === 'wrong-code' ? 'failed' : reason }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/**
 * Moves this browser's joins to the signed-in account, if a ticket is
 * waiting. Returns how many joins moved. A spent, expired or refused ticket
 * is dropped: signing in still worked, the joins just stay behind. An
 * anonymous browser keeps its ticket until it signs in.
 */
export async function finishPendingMove(client: Client): Promise<number> {
  // The account first, then the ticket read and removed with no await in
  // between: two callers at once (the code check and a reload) can't both
  // take it, so the one that does reports the move (pre-PR audit).
  const { data } = await client.auth.getSession()
  if (!isAccount(data.session?.user)) return 0
  const pending = readTicket()
  if (!pending) return 0
  localStorage.removeItem(MOVE_KEY)
  if (Date.now() - pending.at > MOVE_TTL_MS) return 0
  try {
    const { data: rows, error } = await client.rpc('finish_account_move', { p_ticket: pending.ticket })
    return error ? 0 : (rows?.[0]?.moved ?? 0)
  } catch {
    return 0
  }
}

/** Signs in with the emailed code, then moves this browser's joins. */
export async function verifyCode(
  client: Client,
  email: string,
  code: string,
): Promise<{ ok: true; account: Account; moved: number } | { ok: false; reason: VerifyFailure }> {
  const token = code.replace(/\s+/g, '')
  if (!CODE.test(token)) return { ok: false, reason: 'wrong-code' }
  try {
    const { data, error } = await client.auth.verifyOtp({ email: email.trim().toLowerCase(), token, type: 'email' })
    if (error || !isAccount(data.user)) {
      const reason = authFailure(error)
      return { ok: false, reason: reason === 'invalid-email' ? 'wrong-code' : reason }
    }
    const moved = await finishPendingMove(client)
    return {
      ok: true,
      account: { userId: data.user.id, email: data.user.email ?? '', name: await profileName(client) },
      moved,
    }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** Sets the account's name; it becomes its name in every session it joined. */
export async function setAccountName(
  client: Client,
  name: string,
): Promise<{ ok: true } | { ok: false; reason: 'invalid' | 'signed-out' | 'failed' }> {
  const trimmed = name.trim()
  if (!trimmed || trimmed.length > NAME_MAX) return { ok: false, reason: 'invalid' }
  try {
    const { error } = await client.rpc('set_profile_name', { p_name: trimmed })
    if (!error) return { ok: true }
    return { ok: false, reason: error.code === '28000' ? 'signed-out' : error.code === '23514' ? 'invalid' : 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/**
 * Signs out of this browser only (supabase-js's default is every browser). It
 * then has no user: the next link it opens signs in anonymously again,
 * without the account's sessions.
 */
export async function signOut(client: Client): Promise<void> {
  localStorage.removeItem(MOVE_KEY)
  await client.auth.signOut({ scope: 'local' })
}

/** A Claude Code linked to the account (#59, Stage 2), as the account page lists it. */
export interface Device {
  id: string
  platform: string
  createdAt: string
  lastUsedAt: string | null
}

/** The account's linked Claude Code, newest first; disconnected ones are left out. */
export async function listDevices(client: Client): Promise<Device[] | null> {
  try {
    const { data, error } = await client
      .from('devices')
      .select('id, platform, created_at, last_used_at, revoked_at')
      .is('revoked_at', null)
      .order('created_at', { ascending: false })
    if (error || !data) return null
    return data.map((d) => ({ id: d.id, platform: d.platform, createdAt: d.created_at, lastUsedAt: d.last_used_at }))
  } catch {
    return null
  }
}

/** Disconnects one of the account's Claude Code: its key stops working at once. */
export async function disconnectDevice(client: Client, id: string): Promise<boolean> {
  try {
    const { error } = await client.rpc('revoke_device', { p_device_id: id })
    return !error
  } catch {
    return false
  }
}

/** A pending /tap-in:connect link, as the approve page shows it (#59). */
export interface DeviceLink {
  code: string
  platform: string
  expiresAt: string
}

export type LinkFailure = 'gone' | 'signed-out' | 'failed'

const linkFailure = (error: { code?: string }): LinkFailure =>
  error.code === 'P0002' ? 'gone' : error.code === '28000' ? 'signed-out' : 'failed'

/** The code a pending link should show, for the approve page to compare with the terminal. */
export async function deviceLinkInfo(
  client: Client,
  token: string,
): Promise<{ ok: true; link: DeviceLink } | { ok: false; reason: LinkFailure }> {
  try {
    const { data, error } = await client.rpc('device_link_info', { p_token: token })
    if (error) return { ok: false, reason: linkFailure(error) }
    const row = data?.[0]
    if (!row) return { ok: false, reason: 'gone' }
    return { ok: true, link: { code: row.code, platform: row.platform, expiresAt: row.expires_at } }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** Links the pending Claude Code to the signed-in account. */
export async function approveDeviceLink(
  client: Client,
  token: string,
): Promise<{ ok: true } | { ok: false; reason: LinkFailure }> {
  try {
    const { error } = await client.rpc('approve_device_link', { p_token: token })
    return error ? { ok: false, reason: linkFailure(error) } : { ok: true }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

/** A one-time code for /tap-in:connect <code> (#59, Stage 5), and when it stops working. */
export async function createDeviceCode(
  client: Client,
): Promise<{ ok: true; code: string; expiresAt: string } | { ok: false; reason: 'signed-out' | 'failed' }> {
  try {
    const { data, error } = await client.rpc('create_device_code')
    if (error) return { ok: false, reason: error.code === '28000' ? 'signed-out' : 'failed' }
    const row = data?.[0]
    return row ? { ok: true, code: row.code, expiresAt: row.expires_at } : { ok: false, reason: 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}

// Agreeing to "What Tap In does" (#98): the account records which version of
// the Agree page it agreed to (`agreements`, `agree_to_terms`). The page's
// version is whatTapInDoes.ts's; the pages ask again when theirs is newer.

/** The version of the Agree page the account agreed to, or null if it never did. */
export async function agreedVersion(client: Client): Promise<{ ok: true; version: number | null } | { ok: false }> {
  try {
    const { data, error } = await client.from('agreements').select('terms_version').maybeSingle()
    if (error) return { ok: false }
    return { ok: true, version: data?.terms_version ?? null }
  } catch {
    return { ok: false }
  }
}

/**
 * Agrees to `version` of the Agree page. Returns the version now stored: the
 * server keeps the highest one agreed, so a stale tab can't lower it.
 */
export async function agreeToTerms(
  client: Client,
  version: number,
): Promise<{ ok: true; version: number } | { ok: false; reason: 'signed-out' | 'failed' }> {
  try {
    const { data, error } = await client.rpc('agree_to_terms', { p_version: version })
    if (error) return { ok: false, reason: error.code === '28000' ? 'signed-out' : 'failed' }
    return typeof data?.terms_version === 'number' ? { ok: true, version: data.terms_version } : { ok: false, reason: 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
