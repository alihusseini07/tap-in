import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import App from './App.tsx'

afterEach(() => {
  cleanup()
  vi.unstubAllEnvs()
})

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

test('home page renders', () => {
  renderAt('/')
  expect(screen.getByRole('heading', { name: 'Multiplayer for Claude Code' })).toBeTruthy()
})

test('live session route says what is missing when Supabase is not set up', () => {
  // A local .env may set these; CI has none. Test the same either way.
  vi.stubEnv('VITE_SUPABASE_URL', '')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
  renderAt('/s/test-token')
  expect(screen.getByRole('heading', { name: 'Live session' })).toBeTruthy()
  expect(screen.getByText(/VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY missing/)).toBeTruthy()
})

test('a decision link says what is missing when Supabase is not set up', () => {
  vi.stubEnv('VITE_SUPABASE_URL', '')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
  renderAt('/d/test-token')
  // A /d/ link opens the live session (#50).
  expect(screen.getByRole('heading', { name: 'Live session' })).toBeTruthy()
  expect(screen.getByText(/VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY missing/)).toBeTruthy()
})
