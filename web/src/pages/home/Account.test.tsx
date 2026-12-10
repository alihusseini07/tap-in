import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import type { Database } from '../../lib/database.types.ts'
import Account from './Account.tsx'

// The account page (#59) with a fake client. All data is fake.
afterEach(cleanup)

const client = {
  from: () => {
    const query = { select: () => query, is: () => query, order: async () => ({ data: [], error: null }) }
    return query
  },
  rpc: async () => ({ data: null, error: null }),
} as unknown as SupabaseClient<Database>

const account = (name: string | null) => ({ userId: 'u1', email: 'noor@example.com', name })

function page(name: string | null) {
  return (
    <MemoryRouter>
      <Account client={client} account={account(name)} notice={null} onChange={async () => {}} onSignOut={() => {}} />
    </MemoryRouter>
  )
}

test('an account with no name gets the name form, open', () => {
  render(page(null))
  expect(screen.getByRole('button', { name: 'Save name' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
})

test('a name that arrives after the page loaded closes the name form (a sign-in link moves the joins after it)', () => {
  const { rerender } = render(page(null))
  rerender(page('Noor'))
  expect(screen.queryByRole('button', { name: 'Save name' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy()
})
