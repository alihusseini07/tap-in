import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import HomePage from './HomePage.tsx'

// / (#91): the homepage signed out, #84's Home signed in. A fake client;
// all data is fake.
const fake = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  missing: false,
}))

vi.mock('../lib/supabase.ts', () => {
  const client = {
    auth: {
      getSession: async () => ({ data: { session: fake.user ? { user: fake.user } : null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    rpc: async () => ({ data: [], error: null }),
    from: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
  }
  return { getSupabase: () => (fake.missing ? { missing: ['VITE_SUPABASE_URL'] } : client) }
})

afterEach(() => {
  cleanup()
  fake.user = null
  fake.missing = false
})

const HEADLINE = 'Pull the right teammate into your Claude Code session.'

function show() {
  return render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>,
  )
}

const hrefs = (name: string | RegExp) => screen.getAllByRole('link', { name }).map((link) => link.getAttribute('href'))

test('signed out, it says what Tap In is and how to sign up or sign in', async () => {
  show()
  expect(await screen.findByRole('heading', { level: 1, name: HEADLINE })).toBeTruthy()
  expect(hrefs('Sign up or sign in')).toEqual(['/sign-in'])
  // The top bar's Sign in, for an account that already exists.
  expect(hrefs('Sign in')).toEqual(['/sign-in'])
  // In the hero and the footer (#98's plan left this link to #91).
  expect(hrefs('What Tap In does')).toEqual(['/what-tap-in-does', '/what-tap-in-does'])
})

test('signed out, the footer names Tap In and links to the source and to setting up', async () => {
  show()
  await screen.findByRole('heading', { level: 1, name: HEADLINE })
  const footer = screen.getByRole('contentinfo')
  expect(footer.textContent).toContain('tap in: multiplayer for Claude Code.')
  expect(footer.querySelector('a[href="https://github.com/alihusseini07/tap-in"]')?.textContent).toBe('Source on GitHub')
  expect(footer.querySelector('a[href="/welcome"]')?.textContent).toBe('Set up Tap In')
})

test('the animation is hidden from screen readers, with a sentence in its place', async () => {
  const { container } = show()
  await screen.findByRole('heading', { level: 1, name: HEADLINE })
  const picture = container.querySelector('[aria-hidden="true"][inert]')
  expect(picture).toBeTruthy()
  // Nothing in it can take focus.
  expect(picture?.querySelector('a, button, input')).toBeNull()
  expect(screen.getByText(/A short animation: in Claude Code, Sam asks Claude for a feature/)).toBeTruthy()
})

test('signed in, / is still Home: teams, the account, and what was sent to you', async () => {
  fake.user = { id: 'fake-user', is_anonymous: false, email: 'fake-host@example.com' }
  show()
  expect(await screen.findByRole('heading', { level: 1, name: 'Home' })).toBeTruthy()
  expect(hrefs('Teams')).toEqual(['/teams'])
  expect(hrefs('Account')).toEqual(['/account'])
  expect(screen.queryByRole('heading', { name: HEADLINE })).toBeNull()
})

test('with no Supabase settings, the homepage shows without signing in', () => {
  fake.missing = true
  show()
  expect(screen.getByRole('heading', { level: 1, name: HEADLINE })).toBeTruthy()
  expect(screen.queryByRole('link', { name: /Sign up or sign in|^Sign in$/ })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Set up Tap In' })).toBeNull()
  expect(hrefs('What Tap In does')).toEqual(['/what-tap-in-does', '/what-tap-in-does'])
})
