import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Database } from '../../lib/database.types.ts'
import SignIn from './SignIn.tsx'

// The sign-in steps (#59) with a fake client: the email, then the code, and
// each error next to its field. All data is fake.
afterEach(() => {
  cleanup()
  localStorage.clear()
})

function fakeClient({ wrongCode = false } = {}) {
  const account = { id: '00000000-0000-4000-8000-0000000000c1', email: 'noor@example.com', is_anonymous: false }
  const client = {
    auth: {
      getSession: async () => ({ data: { session: null }, error: null }),
      signInWithOtp: vi.fn(async () => ({ data: {}, error: null })),
      verifyOtp: vi.fn(async () =>
        wrongCode
          ? { data: { user: null, session: null }, error: { code: 'otp_expired', status: 403, message: 'expired' } }
          : { data: { user: account, session: { user: account } }, error: null },
      ),
    },
    rpc: async () => ({ data: null, error: null }),
    from: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
  }
  return client as unknown as SupabaseClient<Database> & { auth: typeof client.auth }
}

test('a malformed email says so by the field, and focus goes back to it', async () => {
  render(<SignIn client={fakeClient()} onSignedIn={() => {}} />)
  const email = screen.getByLabelText('Email')
  fireEvent.change(email, { target: { value: 'noor' } })
  fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }))
  expect((await screen.findByRole('alert')).textContent).toMatch(/doesn't look like an email/)
  expect(document.activeElement).toBe(email)
  expect(email.getAttribute('aria-invalid')).toBe('true')
})

test('an email sends the code, then the code signs in', async () => {
  const client = fakeClient()
  const onSignedIn = vi.fn()
  render(<SignIn client={client} onSignedIn={onSignedIn} />)
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'Noor@Example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }))
  expect(await screen.findByText('noor@example.com')).toBeTruthy()

  fireEvent.change(screen.getByLabelText('Code'), { target: { value: '123 456' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  await waitFor(() => expect(onSignedIn).toHaveBeenCalledWith(0))
  expect(client.auth.verifyOtp).toHaveBeenCalledWith({ email: 'noor@example.com', token: '123456', type: 'email' })
})

test('a short code or a wrong one says what to do, by the field', async () => {
  render(<SignIn client={fakeClient({ wrongCode: true })} onSignedIn={() => {}} />)
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'noor@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }))
  const code = await screen.findByLabelText('Code')

  fireEvent.change(code, { target: { value: '1234' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  expect((await screen.findByRole('alert')).textContent).toBe('Enter the 6-digit code from the email.')

  fireEvent.change(code, { target: { value: '123456' } })
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toMatch(/doesn't match, or it has expired/))
  expect(document.activeElement).toBe(code)
})

test('"Use a different email" goes back to the email step', async () => {
  render(<SignIn client={fakeClient()} onSignedIn={() => {}} />)
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'noor@example.com' } })
  fireEvent.click(screen.getByRole('button', { name: 'Email me a code' }))
  fireEvent.click(await screen.findByRole('button', { name: 'Use a different email' }))
  expect(screen.getByLabelText('Email')).toBeTruthy()
})
