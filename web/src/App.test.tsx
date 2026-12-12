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
  // Signed out with no Supabase settings (as in CI): the homepage (#91).
  // A local .env would make it check for an account first (#84).
  vi.stubEnv('VITE_SUPABASE_URL', '')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
  renderAt('/')
  expect(screen.getByRole('heading', { name: 'Pull the right teammate into your Claude Code session.' })).toBeTruthy()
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

test('what Tap In does reads signed out, with no Supabase set up at all (#98)', () => {
  vi.stubEnv('VITE_SUPABASE_URL', '')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
  renderAt('/what-tap-in-does')
  expect(screen.getByRole('heading', { level: 1, name: 'What Tap In does' })).toBeTruthy()
  expect(screen.getAllByRole('heading', { level: 2 }).length).toBeGreaterThanOrEqual(10)
  expect(screen.getByRole('link', { name: 'Set up Tap In' }).getAttribute('href')).toBe('/welcome')
})

test('setting up says what is missing when Supabase is not set up (#98)', () => {
  vi.stubEnv('VITE_SUPABASE_URL', '')
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', '')
  renderAt('/welcome')
  expect(screen.getByRole('heading', { name: 'Set up Tap In' })).toBeTruthy()
  expect(screen.getByText(/VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY missing/)).toBeTruthy()
})
