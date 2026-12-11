import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, test } from 'vitest'
import type { Database } from './database.types.ts'
import {
  agreedVersion,
  agreeToTerms,
  approveDeviceLink,
  createDeviceCode,
  currentAccount,
  deviceLinkInfo,
  disconnectDevice,
  finishPendingMove,
  listDevices,
  MOVE_KEY,
  sendCode,
  setAccountName,
  signOut,
  verifyCode,
} from './account.ts'

// account.ts with a fake client: a fake auth that records calls, and rpc
// results by name. All data is fake.
const ACCOUNT = { id: '00000000-0000-4000-8000-0000000000b1', email: 'noor@example.com', is_anonymous: false }
const ANON = { id: '00000000-0000-4000-8000-0000000000b2', is_anonymous: true }

type Err = { code?: string; message: string; status?: number }
interface Fake {
  user?: Record<string, unknown> | null
  otpError?: Err
  verifyError?: Err
  rpc?: Record<string, { data?: unknown; error?: Err }>
  profile?: { display_name: string } | null
  agreement?: { terms_version: number } | null
  agreementError?: Err
}

function fakeClient(fake: Fake = {}) {
  const calls: { fn: string; args?: unknown }[] = []
  let user = fake.user ?? null
  const client = {
    auth: {
      getSession: async () => ({ data: { session: user ? { user } : null }, error: null }),
      signInWithOtp: async (args: unknown) => {
        calls.push({ fn: 'signInWithOtp', args })
        return { data: {}, error: fake.otpError ?? null }
      },
      verifyOtp: async (args: unknown) => {
        calls.push({ fn: 'verifyOtp', args })
        if (fake.verifyError) return { data: { session: null, user: null }, error: fake.verifyError }
        user = ACCOUNT
        return { data: { session: { user }, user }, error: null }
      },
      signOut: async (args?: unknown) => {
        calls.push({ fn: 'signOut', args })
        user = null
        return { error: null }
      },
    },
    rpc: async (fn: string, args?: unknown) => {
      calls.push({ fn, args })
      const r = fake.rpc?.[fn] ?? {}
      return { data: r.data ?? null, error: r.error ?? null }
    },
    from: (table: string) => ({
      select: () => ({
        maybeSingle: async () => {
          calls.push({ fn: `select ${table}` })
          if (table === 'agreements') return { data: fake.agreement ?? null, error: fake.agreementError ?? null }
          return { data: fake.profile ?? null, error: null }
        },
      }),
    }),
  }
  return { client: client as unknown as SupabaseClient<Database>, calls }
}

beforeEach(() => localStorage.clear())

describe('sendCode', () => {
  test('an anonymous browser keeps a move ticket, then the email is sent', async () => {
    const { client, calls } = fakeClient({ user: ANON, rpc: { begin_account_move: { data: 'fake-ticket' } } })
    expect(await sendCode(client, '  Noor@Example.com ', 'http://localhost:5173/')).toEqual({ ok: true })
    expect(calls.map((c) => c.fn)).toEqual(['begin_account_move', 'signInWithOtp'])
    expect(calls[1]?.args).toEqual({
      email: 'noor@example.com',
      options: { emailRedirectTo: 'http://localhost:5173/', shouldCreateUser: true },
    })
    expect(JSON.parse(localStorage.getItem(MOVE_KEY) ?? '{}').ticket).toBe('fake-ticket')
  })

  test('a browser that never joined anything has nothing to move', async () => {
    const { client, calls } = fakeClient({ user: null })
    expect(await sendCode(client, 'noor@example.com', 'http://localhost:5173/')).toEqual({ ok: true })
    expect(calls.map((c) => c.fn)).toEqual(['signInWithOtp'])
    expect(localStorage.getItem(MOVE_KEY)).toBeNull()
  })

  test('a malformed email is refused before anything is sent', async () => {
    const { client, calls } = fakeClient({ user: ANON })
    expect(await sendCode(client, 'noor', 'http://localhost:5173/')).toEqual({ ok: false, reason: 'invalid-email' })
    expect(calls).toEqual([])
  })

  test('each sending error becomes a reason the page can word', async () => {
    const cases: [Err, string][] = [
      [{ code: 'over_email_send_rate_limit', message: 'rate', status: 429 }, 'rate-limited'],
      [{ message: 'too many', status: 429 }, 'rate-limited'],
      [{ code: 'email_address_invalid', message: 'invalid', status: 400 }, 'invalid-email'],
      [{ message: 'network', status: 0 }, 'failed'],
    ]
    for (const [otpError, reason] of cases) {
      const { client } = fakeClient({ user: null, otpError })
      expect(await sendCode(client, 'noor@example.com', 'http://localhost:5173/')).toEqual({ ok: false, reason })
    }
  })

  test('a failed ticket still sends the email: the joins just stay with the browser', async () => {
    const { client, calls } = fakeClient({ user: ANON, rpc: { begin_account_move: { error: { code: '08006', message: 'down' } } } })
    expect(await sendCode(client, 'noor@example.com', 'http://localhost:5173/')).toEqual({ ok: true })
    expect(calls.map((c) => c.fn)).toEqual(['begin_account_move', 'signInWithOtp'])
    expect(localStorage.getItem(MOVE_KEY)).toBeNull()
  })
})

describe('verifyCode', () => {
  test('signs in, moves the browser\'s joins with its ticket, and returns the account', async () => {
    localStorage.setItem(MOVE_KEY, JSON.stringify({ ticket: 'fake-ticket', at: Date.now() }))
    const { client, calls } = fakeClient({
      user: ANON,
      rpc: { finish_account_move: { data: [{ moved: 2, display_name: 'Noor' }] } },
      profile: { display_name: 'Noor' },
    })
    expect(await verifyCode(client, ' noor@example.com', ' 123 456 ')).toEqual({
      ok: true,
      account: { userId: ACCOUNT.id, email: 'noor@example.com', name: 'Noor' },
      moved: 2,
    })
    expect(calls[0]).toEqual({ fn: 'verifyOtp', args: { email: 'noor@example.com', token: '123456', type: 'email' } })
    expect(calls[1]).toEqual({ fn: 'finish_account_move', args: { p_ticket: 'fake-ticket' } })
    expect(localStorage.getItem(MOVE_KEY)).toBeNull()
  })

  test('a code that is not 6 to 10 digits is refused before anything is sent', async () => {
    const { client, calls } = fakeClient({ user: ANON })
    expect(await verifyCode(client, 'noor@example.com', '12ab')).toEqual({ ok: false, reason: 'wrong-code' })
    expect(calls).toEqual([])
  })

  test('a wrong or expired code says so, and keeps the ticket for another try', async () => {
    localStorage.setItem(MOVE_KEY, JSON.stringify({ ticket: 'fake-ticket', at: Date.now() }))
    const { client } = fakeClient({ user: ANON, verifyError: { code: 'otp_expired', message: 'Token has expired or is invalid', status: 403 } })
    expect(await verifyCode(client, 'noor@example.com', '123456')).toEqual({ ok: false, reason: 'wrong-code' })
    expect(localStorage.getItem(MOVE_KEY)).not.toBeNull()
  })

  test('with no ticket, signs in and reads the account\'s name', async () => {
    const { client, calls } = fakeClient({ user: null, profile: { display_name: 'Noor' } })
    expect(await verifyCode(client, 'noor@example.com', '123456')).toEqual({
      ok: true,
      account: { userId: ACCOUNT.id, email: 'noor@example.com', name: 'Noor' },
      moved: 0,
    })
    expect(calls.map((c) => c.fn)).toEqual(['verifyOtp', 'select profiles'])
  })
})

describe('finishPendingMove', () => {
  test('a spent or expired ticket is dropped; signing in still worked', async () => {
    localStorage.setItem(MOVE_KEY, JSON.stringify({ ticket: 'fake-ticket', at: Date.now() }))
    const { client } = fakeClient({ user: ACCOUNT, rpc: { finish_account_move: { error: { code: 'P0002', message: 'expired' } } } })
    expect(await finishPendingMove(client)).toBe(0)
    expect(localStorage.getItem(MOVE_KEY)).toBeNull()
  })

  test('two callers at once: only one takes the ticket and reports the move', async () => {
    localStorage.setItem(MOVE_KEY, JSON.stringify({ ticket: 'fake-ticket', at: Date.now() }))
    const { client, calls } = fakeClient({ user: ACCOUNT, rpc: { finish_account_move: { data: [{ moved: 2 }] } } })
    expect((await Promise.all([finishPendingMove(client), finishPendingMove(client)])).sort()).toEqual([0, 2])
    expect(calls.filter((c) => c.fn === 'finish_account_move')).toHaveLength(1)
  })

  test('a ticket older than 10 minutes is dropped without a call', async () => {
    localStorage.setItem(MOVE_KEY, JSON.stringify({ ticket: 'fake-ticket', at: Date.now() - 11 * 60_000 }))
    const { client, calls } = fakeClient({ user: ACCOUNT })
    expect(await finishPendingMove(client)).toBe(0)
    expect(calls).toEqual([])
    expect(localStorage.getItem(MOVE_KEY)).toBeNull()
  })

  test('an anonymous browser keeps its ticket until it signs in', async () => {
    localStorage.setItem(MOVE_KEY, JSON.stringify({ ticket: 'fake-ticket', at: Date.now() }))
    const { client, calls } = fakeClient({ user: ANON })
    expect(await finishPendingMove(client)).toBe(0)
    expect(calls).toEqual([])
    expect(localStorage.getItem(MOVE_KEY)).not.toBeNull()
  })
})

describe('currentAccount', () => {
  test('an account: its id, email and name', async () => {
    const { client } = fakeClient({ user: ACCOUNT, profile: { display_name: 'Noor' } })
    expect(await currentAccount(client)).toEqual({ userId: ACCOUNT.id, email: 'noor@example.com', name: 'Noor' })
  })

  test('an anonymous browser, or none, is not an account', async () => {
    expect(await currentAccount(fakeClient({ user: ANON }).client)).toBeNull()
    expect(await currentAccount(fakeClient({ user: null }).client)).toBeNull()
  })
})

describe('setAccountName and signOut', () => {
  test('a name is trimmed and checked before it is sent', async () => {
    const { client, calls } = fakeClient({ user: ACCOUNT })
    expect(await setAccountName(client, '   ')).toEqual({ ok: false, reason: 'invalid' })
    expect(await setAccountName(client, 'x'.repeat(61))).toEqual({ ok: false, reason: 'invalid' })
    expect(await setAccountName(client, '  Noor ')).toEqual({ ok: true })
    expect(calls).toEqual([{ fn: 'set_profile_name', args: { p_name: 'Noor' } }])
  })

  test('a refused name says why', async () => {
    const { client } = fakeClient({ user: ANON, rpc: { set_profile_name: { error: { code: '28000', message: 'sign in' } } } })
    expect(await setAccountName(client, 'Noor')).toEqual({ ok: false, reason: 'signed-out' })
  })

  test('signing out drops any waiting ticket', async () => {
    localStorage.setItem(MOVE_KEY, JSON.stringify({ ticket: 'fake-ticket', at: Date.now() }))
    const { client, calls } = fakeClient({ user: ACCOUNT })
    await signOut(client)
    expect(calls).toEqual([{ fn: 'signOut', args: { scope: 'local' } }])
    expect(localStorage.getItem(MOVE_KEY)).toBeNull()
  })
})

describe('listDevices and disconnectDevice', () => {
  function devicesClient(rows: unknown[] | null, revokeError?: Err) {
    const calls: { fn: string; args?: unknown }[] = []
    const query = {
      select: (cols: string) => (calls.push({ fn: 'select', args: cols }), query),
      is: (col: string, value: unknown) => (calls.push({ fn: 'is', args: [col, value] }), query),
      order: async () => ({ data: rows, error: rows ? null : { message: 'down' } }),
    }
    const client = {
      from: () => query,
      rpc: async (fn: string, args: unknown) => (calls.push({ fn, args }), { error: revokeError ?? null }),
    }
    return { client: client as unknown as SupabaseClient<Database>, calls }
  }

  test('lists linked devices, never asking for key hashes, and leaves disconnected ones out', async () => {
    const { client, calls } = devicesClient([
      { id: 'd1', platform: 'macos', created_at: '2026-12-10T10:00:00Z', last_used_at: null, revoked_at: null },
    ])
    expect(await listDevices(client)).toEqual([{ id: 'd1', platform: 'macos', createdAt: '2026-12-10T10:00:00Z', lastUsedAt: null }])
    expect(String(calls[0]?.args)).not.toContain('key_hash')
    expect(calls[1]).toEqual({ fn: 'is', args: ['revoked_at', null] })
  })

  test('a failed load is null, so the page can say so', async () => {
    expect(await listDevices(devicesClient(null).client)).toBeNull()
  })

  test('disconnecting calls revoke_device and reports whether it worked', async () => {
    const ok = devicesClient([])
    expect(await disconnectDevice(ok.client, 'd1')).toBe(true)
    expect(ok.calls).toEqual([{ fn: 'revoke_device', args: { p_device_id: 'd1' } }])
    expect(await disconnectDevice(devicesClient([], { code: 'P0002', message: 'no such device' }).client, 'd1')).toBe(false)
  })
})

describe('deviceLinkInfo and approveDeviceLink', () => {
  test('a pending link gives its code to compare', async () => {
    const { client, calls } = fakeClient({
      user: ACCOUNT,
      rpc: { device_link_info: { data: [{ code: 'KQ7M-4TXD', platform: 'macos', expires_at: '2026-12-10T12:10:00Z' }] } },
    })
    expect(await deviceLinkInfo(client, 'fake-token')).toEqual({
      ok: true,
      link: { code: 'KQ7M-4TXD', platform: 'macos', expiresAt: '2026-12-10T12:10:00Z' },
    })
    expect(calls).toEqual([{ fn: 'device_link_info', args: { p_token: 'fake-token' } }])
  })

  test('each error becomes a reason the page can word', async () => {
    const cases: [Err, string][] = [
      [{ code: 'P0002', message: 'expired' }, 'gone'],
      [{ code: '28000', message: 'sign in' }, 'signed-out'],
      [{ code: '08006', message: 'down' }, 'failed'],
    ]
    for (const [error, reason] of cases) {
      const { client } = fakeClient({ user: ACCOUNT, rpc: { device_link_info: { error }, approve_device_link: { error } } })
      expect(await deviceLinkInfo(client, 'fake-token')).toEqual({ ok: false, reason })
      expect(await approveDeviceLink(client, 'fake-token')).toEqual({ ok: false, reason })
    }
  })

  test('approving calls approve_device_link with the token', async () => {
    const { client, calls } = fakeClient({ user: ACCOUNT, rpc: { approve_device_link: { data: [{ device_id: 'd1' }] } } })
    expect(await approveDeviceLink(client, 'fake-token')).toEqual({ ok: true })
    expect(calls).toEqual([{ fn: 'approve_device_link', args: { p_token: 'fake-token' } }])
  })
})

describe('createDeviceCode', () => {
  test('gives the code and when it expires', async () => {
    const { client, calls } = fakeClient({
      user: ACCOUNT,
      rpc: { create_device_code: { data: [{ code: 'ABCD-2345', expires_at: '2026-12-10T12:10:00Z' }] } },
    })
    expect(await createDeviceCode(client)).toEqual({ ok: true, code: 'ABCD-2345', expiresAt: '2026-12-10T12:10:00Z' })
    expect(calls).toEqual([{ fn: 'create_device_code', args: undefined }])
  })

  test('signed out, or anything else, says so', async () => {
    const signedOut = fakeClient({ user: ANON, rpc: { create_device_code: { error: { code: '28000', message: 'sign in' } } } })
    expect(await createDeviceCode(signedOut.client)).toEqual({ ok: false, reason: 'signed-out' })
    const down = fakeClient({ user: ACCOUNT, rpc: { create_device_code: { error: { code: '08006', message: 'down' } } } })
    expect(await createDeviceCode(down.client)).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('agreedVersion and agreeToTerms (#98)', () => {
  test('the version the account agreed to, or null if it never did', async () => {
    expect(await agreedVersion(fakeClient({ user: ACCOUNT, agreement: { terms_version: 2 } }).client)).toEqual({ ok: true, version: 2 })
    expect(await agreedVersion(fakeClient({ user: ACCOUNT }).client)).toEqual({ ok: true, version: null })
  })

  test('a failed read says so, rather than looking like "never agreed"', async () => {
    const { client } = fakeClient({ user: ACCOUNT, agreementError: { code: '08006', message: 'down' } })
    expect(await agreedVersion(client)).toEqual({ ok: false })
  })

  test('agreeing sends the page version and returns the stored one', async () => {
    const { client, calls } = fakeClient({ user: ACCOUNT, rpc: { agree_to_terms: { data: { terms_version: 3 } } } })
    expect(await agreeToTerms(client, 3)).toEqual({ ok: true, version: 3 })
    expect(calls).toEqual([{ fn: 'agree_to_terms', args: { p_version: 3 } }])
  })

  test('signed out (or an anonymous browser), or anything else, says so', async () => {
    const signedOut = fakeClient({ user: ANON, rpc: { agree_to_terms: { error: { code: '28000', message: 'sign in' } } } })
    expect(await agreeToTerms(signedOut.client, 1)).toEqual({ ok: false, reason: 'signed-out' })
    const down = fakeClient({ user: ACCOUNT, rpc: { agree_to_terms: { error: { code: '08006', message: 'down' } } } })
    expect(await agreeToTerms(down.client, 1)).toEqual({ ok: false, reason: 'failed' })
  })
})
