import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import HomePage from './HomePage.tsx'

// / (#91): the homepage signed out, #60's dashboard signed in. A fake client;
// all data is fake.
const fake = vi.hoisted(() => ({
  user: null as Record<string, unknown> | null,
  missing: false,
  rpc: {} as Record<string, unknown[]>,
}))

vi.mock('../lib/supabase.ts', () => {
  const client = {
    auth: {
      getSession: async () => ({ data: { session: fake.user ? { user: fake.user } : null }, error: null }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => {} } } }),
    },
    realtime: { setAuth: async () => {} },
    channel: () => {
      const channel = { on: () => channel, subscribe: () => channel, presenceState: () => ({}) }
      return channel
    },
    removeChannel: async () => {},
    rpc: async (fn: string) => ({ data: fake.rpc[fn] ?? [], error: null }),
    from: () => ({ select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }),
  }
  return { getSupabase: () => (fake.missing ? { missing: ['VITE_SUPABASE_URL'] } : client) }
})

afterEach(() => {
  cleanup()
  fake.user = null
  fake.missing = false
  fake.rpc = {}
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

test('signed out, it says what Tap In is, with Sign up and Sign in', async () => {
  show()
  expect(await screen.findByRole('heading', { level: 1, name: HEADLINE })).toBeTruthy()
  expect(hrefs('Sign up')).toEqual(['/sign-in'])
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

const ACCOUNT = { id: '00000000-0000-4000-8000-0000000000e2', is_anonymous: false, email: 'fake-noor@example.com' }

test('signed in, / is the dashboard: teams, settings, what needs you and live sessions', async () => {
  fake.user = ACCOUNT
  show()
  expect(await screen.findByRole('heading', { level: 1, name: /^Good (morning|afternoon|evening)/ })).toBeTruthy()
  expect(hrefs('Teams')).toEqual(['/teams'])
  expect(hrefs('Settings')).toEqual(['/settings'])
  expect(screen.queryByRole('heading', { name: HEADLINE })).toBeNull()
  expect(await screen.findByRole('heading', { level: 2, name: 'Needs you' })).toBeTruthy()
  expect(screen.getByRole('heading', { level: 2, name: 'Live sessions' })).toBeTruthy()
  expect(screen.getByText(/Nothing needs you right now/)).toBeTruthy()
  expect(screen.getByText(/No live sessions\. Share yours/)).toBeTruthy()
  const glance = screen.getByRole('list', { name: 'At a glance' })
  // The Need you tile moves focus to the list's heading (Ali, Dec 12).
  fireEvent.click(screen.getByRole('link', { name: /Need you/ }))
  expect(document.activeElement?.id).toBe('needs-heading')
  expect([...glance.querySelectorAll('a')].map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
    ['0Need you', '#needs-heading'],
    ['0Live sessions', '#sessions-heading'],
  ])
})

test('signed in, the top bar has Dashboard, Teams and Settings, with How to use Tap In under More', async () => {
  fake.user = ACCOUNT
  show()
  await screen.findByRole('heading', { level: 2, name: 'Needs you' })
  expect(hrefs('Dashboard')).toEqual(['/'])
  expect(screen.getByRole('link', { name: 'Dashboard' }).getAttribute('aria-current')).toBe('page')
  expect(screen.queryByRole('link', { name: 'How to use Tap In' })).toBeNull()
  const more = screen.getByRole('button', { name: 'More' })
  fireEvent.click(more)
  expect(more.getAttribute('aria-expanded')).toBe('true')
  expect(hrefs('How to use Tap In')).toEqual(['/how-to-use'])
  expect(hrefs('What Tap In does')).toEqual(['/what-tap-in-does'])
})

test('signed in, each brief opens on its decision and each session opens its link', async () => {
  fake.user = ACCOUNT
  const at = new Date(Date.now() - 4 * 60_000).toISOString()
  fake.rpc = {
    needs_me: [
      {
        decision_id: '00000000-0000-4000-8000-0000000000d1',
        session_id: '00000000-0000-4000-8000-000000000001',
        question: 'Fake: one page or a wizard?',
        project: 'app-a',
        host_name: 'Ali (fake)',
        token: 'fakeTokenAAAAAAAAAAAAA',
        link_kind: 'session',
        own_link: false,
        sender_name: null,
        team_name: null,
        asked_at: at,
      },
    ],
    my_sessions: [
      {
        session_id: '00000000-0000-4000-8000-000000000001',
        project: 'app-a',
        host_name: 'Ali (fake)',
        is_host: false,
        joined: true,
        token: 'fakeTokenAAAAAAAAAAAAA',
        link_kind: 'session',
        sender_name: null,
        team_name: null,
        started_at: at,
        last_active_at: at,
      },
      {
        session_id: '00000000-0000-4000-8000-000000000002',
        project: 'app-b',
        host_name: 'Ali (fake)',
        is_host: false,
        joined: false,
        token: 'fakeTokenBBBBBBBBBBBBB',
        link_kind: 'session',
        sender_name: 'Ali (fake)',
        team_name: 'Design (fake)',
        started_at: at,
        last_active_at: at,
      },
    ],
  }
  show()
  const answer = await screen.findByRole('link', { name: /one page or a wizard/ })
  expect(answer.getAttribute('href')).toBe('/s/fakeTokenAAAAAAAAAAAAA?decision=00000000-0000-4000-8000-0000000000d1')
  // Whose session it is, for screen readers only (the session's card shows the host).
  expect(answer.textContent).toContain("in Ali (fake)'s session")
  expect(answer.textContent).toContain('4 min ago')
  expect(hrefs(/app-a/).filter((h) => h === '/s/fakeTokenAAAAAAAAAAAAA')).toHaveLength(1)
  // A card's name is short, not the whole card read out (the review).
  expect(screen.getByRole('link', { name: "app-a, hosted by Ali (fake), 1 needs input. Watch" }).getAttribute('href')).toBe(
    '/s/fakeTokenAAAAAAAAAAAAA',
  )
  const sent = screen.getByRole('link', { name: /app-b/ })
  expect(sent.getAttribute('href')).toBe('/s/fakeTokenBBBBBBBBBBBBB')
  expect(sent.textContent).toContain('Not opened yet')
})

test('with no Supabase settings, the homepage shows without signing in', () => {
  fake.missing = true
  show()
  expect(screen.getByRole('heading', { level: 1, name: HEADLINE })).toBeTruthy()
  expect(screen.queryByRole('link', { name: /^Sign (up|in)$/ })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Set up Tap In' })).toBeNull()
  expect(hrefs('What Tap In does')).toEqual(['/what-tap-in-does', '/what-tap-in-does'])
})
