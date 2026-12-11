import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import WelcomePage from './WelcomePage.tsx'

// /welcome (#98) with a fake client. All data is fake.
const fake = vi.hoisted(() => ({ user: null as Record<string, unknown> | null }))

vi.mock('../lib/supabase.ts', () => {
  const client = {
    auth: {
      getSession: async () => ({ data: { session: fake.user ? { user: fake.user } : null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    rpc: async () => ({ data: null, error: null }),
    from: (table: string) => {
      if (table === 'devices') {
        const query = { select: () => query, is: () => query, order: async () => ({ data: [], error: null }) }
        return query
      }
      return { select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }
    },
  }
  return { getSupabase: () => client }
})

afterEach(() => {
  cleanup()
  fake.user = null
  localStorage.clear()
})

function SignIn() {
  const location = useLocation()
  return <p>Sign-in page {location.search}</p>
}

function show() {
  render(
    <MemoryRouter initialEntries={['/welcome']}>
      <Routes>
        <Route path="/welcome" element={<WelcomePage />} />
        <Route path="/sign-in" element={<SignIn />} />
      </Routes>
    </MemoryRouter>,
  )
}

test('signed out, it sends you to sign in and back', async () => {
  show()
  expect((await screen.findByText(/Sign-in page/)).textContent).toBe('Sign-in page ?next=%2Fwelcome')
})

test('signed in, it shows the steps from the first one not done', async () => {
  fake.user = { id: 'u1', email: 'noor@example.com', is_anonymous: false }
  show()
  expect(await screen.findByRole('heading', { level: 2, name: 'Agree to what Tap In does' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'I agree' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Skip for now' })).toBeTruthy()
})
