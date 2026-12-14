import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter, Route, Routes } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { TERMS_VERSION } from '../lib/whatTapInDoes.ts'
import SignInPage from './SignInPage.tsx'

// The sign-in page (#59): the email, the six code boxes, a new account's
// name, then back to ?next=. The client is fake; all data is fake.
const fake = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  profile: null as { display_name: string } | null,
  devices: [] as { id: string }[],
  agreement: null as { terms_version: number } | null,
  wrongCode: false,
  calls: [] as { fn: string; args?: unknown }[],
  listeners: [] as ((event: string, session: unknown) => void)[],
}))

vi.mock('../lib/supabase.ts', () => {
  const account = { id: '00000000-0000-4000-8000-0000000000e1', email: 'noor@example.com', is_anonymous: false }
  const client = {
    auth: {
      getSession: async () => ({ data: { session: fake.user ? { user: fake.user } : null }, error: null }),
      onAuthStateChange: (listener: (event: string, session: unknown) => void) => {
        fake.listeners.push(listener)
        return { data: { subscription: { unsubscribe: () => {} } } }
      },
      signInWithOtp: async (args: unknown) => {
        fake.calls.push({ fn: 'signInWithOtp', args })
        return { data: {}, error: null }
      },
      verifyOtp: async (args: unknown) => {
        fake.calls.push({ fn: 'verifyOtp', args })
        if (fake.wrongCode) return { data: { user: null, session: null }, error: { code: 'otp_expired', status: 403 } }
        fake.user = account
        return { data: { user: account, session: { user: account } }, error: null }
      },
    },
    rpc: async (fn: string, args: unknown) => {
      fake.calls.push({ fn, args })
      if (fn === 'set_profile_name') fake.profile = { display_name: (args as { p_name: string }).p_name }
      return { data: null, error: null }
    },
    from: (table: string) => {
      if (table === 'devices') {
        const query = { select: () => query, is: () => query, order: async () => ({ data: fake.devices, error: null }) }
        return query
      }
      const data = table === 'agreements' ? fake.agreement : fake.profile
      return { select: () => ({ maybeSingle: async () => ({ data, error: null }) }) }
    },
  }
  return { getSupabase: () => client }
})

beforeEach(() => {
  fake.user = null
  fake.profile = null
  fake.devices = []
  fake.agreement = null
  fake.wrongCode = false
  fake.calls.length = 0
  fake.listeners.length = 0
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

function show(path = '/sign-in?next=%2Fconnect%2Ffake-token', state?: unknown) {
  render(
    <MemoryRouter initialEntries={[{ pathname: path.split('?')[0], search: path.includes('?') ? `?${path.split('?')[1]}` : '', state }]}>
      <Routes>
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/connect/:token" element={<p>Approve page</p>} />
        <Route path="/settings" element={<p>Settings page</p>} />
        <Route path="/welcome" element={<p>Welcome page</p>} />
        <Route path="/s/:token" element={<p>Session page</p>} />
      </Routes>
    </MemoryRouter>,
  )
}

async function toCodeStep() {
  fireEvent.change(await screen.findByLabelText('Email'), { target: { value: 'Noor@Example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Continue with email' }))
  await screen.findByRole('heading', { name: 'Check your email' })
}

test('an empty email says so by the field', async () => {
  show()
  fireEvent.click(await screen.findByRole('button', { name: 'Continue with email' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Enter your email address.')
  expect(fake.calls).toEqual([])
})

test('the email, then a pasted code signs in by itself; a new account names itself, then goes back where it was going', async () => {
  localStorage.setItem('tap-in:viewer-name', 'Noor')
  show()
  await toCodeStep()
  expect(screen.getByText('noor@example.com')).toBeTruthy()
  expect(fake.calls[0]?.fn).toBe('signInWithOtp')
  // The email's link never carries a link token: where to go next stays in this browser.
  const sent = fake.calls[0]?.args as { options: { emailRedirectTo: string } } | undefined
  expect(sent?.options.emailRedirectTo).toBe(`${window.location.origin}/sign-in`)
  expect(localStorage.getItem('tap-in:sign-in-next')).toBe('/connect/fake-token')

  fireEvent.paste(screen.getByLabelText('Digit 1 of 6'), { clipboardData: { getData: () => '123 456' } })
  await waitFor(() =>
    expect(fake.calls).toContainEqual({ fn: 'verifyOtp', args: { email: 'noor@example.com', token: '123456', type: 'email' } }),
  )
  fake.listeners.forEach((listener) => listener('SIGNED_IN', { user: fake.user }))

  // Not prefilled with the name this browser watched as (#87): it may be someone else's.
  const name = await screen.findByLabelText('Full name')
  expect((name as HTMLInputElement).value).toBe('')
  // #87 review: Continue with nothing typed says what to do, not the length rule.
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Enter your name, or skip for now.')
  fireEvent.change(name, { target: { value: 'Noor Khan' } })
  fireEvent.click(screen.getByRole('button', { name: 'Continue' }))
  expect(await screen.findByText('Approve page')).toBeTruthy()
})

test('typing moves box to box; a wrong code says so and empties the boxes', async () => {
  fake.wrongCode = true
  show()
  await toCodeStep()
  for (const [i, digit] of ['1', '2', '3', '4', '5', '6'].entries()) {
    fireEvent.change(screen.getByLabelText(`Digit ${i + 1} of 6`), { target: { value: digit } })
  }
  expect((await screen.findByRole('alert')).textContent).toMatch(/doesn't match, or it has expired/)
  expect((screen.getByLabelText('Digit 1 of 6') as HTMLInputElement).value).toBe('')
  await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('Digit 1 of 6')))
})

test('"Send a new code" waits 60 seconds first, as the hosted project allows', async () => {
  show()
  await toCodeStep()
  const resend = screen.getByRole('button', { name: /Send a new code in \d+ s/ }) as HTMLButtonElement
  expect(resend.disabled).toBe(true)
})

test('the pencil goes back to the email step', async () => {
  show()
  await toCodeStep()
  fireEvent.click(screen.getByRole('button', { name: 'Use a different email' }))
  expect(await screen.findByLabelText('Email')).toBeTruthy()
})

test('already signed in with a name: straight on to where it was going', async () => {
  fake.user = { id: 'u1', email: 'noor@example.com', is_anonymous: false }
  fake.profile = { display_name: 'Noor' }
  show()
  expect(await screen.findByText('Approve page')).toBeTruthy()
})

test('after signing out on the Settings page, the sign-in page says so', async () => {
  show('/sign-in', { signedOut: true })
  expect((await screen.findByRole('status')).textContent).toBe('You signed out of this browser.')
})

test('landing from the email\'s link (no ?next=), it goes where this browser kept', async () => {
  localStorage.setItem('tap-in:sign-in-next', '/connect/fake-token')
  fake.user = { id: 'u1', email: 'noor@example.com', is_anonymous: false }
  fake.profile = { display_name: 'Noor' }
  show('/sign-in')
  expect(await screen.findByText('Approve page')).toBeTruthy()
  expect(localStorage.getItem('tap-in:sign-in-next')).toBeNull()
})

// #98: who is sent to /welcome after signing in.
describe('after signing in (#98)', () => {
  const now = new Date().toISOString()
  const newAccount = { id: 'u1', email: 'noor@example.com', is_anonymous: false, email_confirmed_at: now, last_sign_in_at: now }
  const returning = { ...newAccount, email_confirmed_at: '2026-12-01T10:00:00Z' }

  beforeEach(() => {
    fake.profile = { display_name: 'Noor' }
  })

  test("a new account with nothing set up, going nowhere in particular, is walked through setup", async () => {
    fake.user = newAccount
    show('/sign-in')
    expect(await screen.findByText('Welcome page')).toBeTruthy()
  })

  test('a next other than the Settings page goes first', async () => {
    fake.user = newAccount
    show('/sign-in?next=%2Fs%2Ffake-token')
    expect(await screen.findByText('Session page')).toBeTruthy()
  })

  test('#117: an old next of /account is the Settings page too, so a new account still goes to /welcome', async () => {
    fake.user = newAccount
    show('/sign-in?next=%2Faccount')
    expect(await screen.findByText('Welcome page')).toBeTruthy()
  })

  test('a returning account goes to its Settings page, even if it skipped setup', async () => {
    fake.user = returning
    show('/sign-in')
    expect(await screen.findByText('Settings page')).toBeTruthy()
  })

  test('a new account that already has Claude Code linked, or agreed, goes to its Settings page', async () => {
    fake.user = newAccount
    fake.devices = [{ id: 'd1' }]
    show('/sign-in')
    expect(await screen.findByText('Settings page')).toBeTruthy()
    cleanup()
    fake.devices = []
    fake.agreement = { terms_version: TERMS_VERSION }
    show('/sign-in')
    expect(await screen.findByText('Settings page')).toBeTruthy()
  })
})
