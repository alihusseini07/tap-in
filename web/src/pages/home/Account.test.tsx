import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import type { Database } from '../../lib/database.types.ts'
import Account from './Account.tsx'

// The account page (#59) with a fake client. All data is fake.
afterEach(cleanup)

const signedOut = vi.fn()
const client = {
  auth: { signOut: async () => (signedOut(), { error: null }) },
  from: () => {
    const query = { select: () => query, is: () => query, order: async () => ({ data: [], error: null }) }
    return query
  },
  rpc: async () => ({ data: null, error: null }),
} as unknown as SupabaseClient<Database>

const account = (name: string | null) => ({ userId: 'u1', email: 'noor@example.com', name })

function page(name: string | null, onSignOut = () => {}) {
  return (
    <MemoryRouter>
      <Account client={client} account={account(name)} notice={null} onChange={async () => {}} onSignOut={onSignOut} />
    </MemoryRouter>
  )
}

test('an account with no name: the field starts from the name this browser used, ready to save', () => {
  localStorage.setItem('tap-in:viewer-name', 'Noor')
  render(page(null))
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Noor')
  expect(screen.getByRole('button', { name: 'Save name' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  localStorage.clear()
})

test('a saved name: no Save until it changes, then Save and Cancel; Cancel puts it back', () => {
  render(page('Noor'))
  const field = screen.getByLabelText('Name') as HTMLInputElement
  expect(screen.queryByRole('button', { name: 'Save name' })).toBeNull()
  fireEvent.change(field, { target: { value: 'Noor K' } })
  expect(screen.getByRole('button', { name: 'Save name' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(field.value).toBe('Noor')
  expect(screen.queryByRole('button', { name: 'Save name' })).toBeNull()
})

test('a name that arrives after the page loaded fills the field, with nothing to save (a sign-in link moves the joins after it)', () => {
  const { rerender } = render(page(null))
  rerender(page('Noor'))
  expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Noor')
  expect(screen.queryByRole('button', { name: 'Save name' })).toBeNull()
})

test('Sign out asks in a dialog first; "Stay signed in" keeps you signed in, Sign out there signs out', async () => {
  const onSignOut = vi.fn()
  render(page('Noor', onSignOut))
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  expect(signedOut).not.toHaveBeenCalled()
  const dialog = screen.getByRole('dialog', { name: 'Sign out of this browser?' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Stay signed in' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Sign out' }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign out' }))
  await waitFor(() => expect(onSignOut).toHaveBeenCalled())
  expect(signedOut).toHaveBeenCalledTimes(1)
})
