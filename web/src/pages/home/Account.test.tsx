import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { Database } from '../../lib/database.types.ts'
import { TERMS_VERSION } from '../../lib/whatTapInDoes.ts'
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
  expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe('Noor')
  expect(screen.getByRole('button', { name: 'Save name' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  localStorage.clear()
})

test('a saved name: no Save until it changes, then Save and Cancel; Cancel puts it back', () => {
  render(page('Noor'))
  const field = screen.getByLabelText('Full name') as HTMLInputElement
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
  expect((screen.getByLabelText('Full name') as HTMLInputElement).value).toBe('Noor')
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

// #98: the Claude Code section's setup steps and agree notice.
describe('the Claude Code section (#98)', () => {
  const device = { id: 'd1', platform: 'macos', created_at: '2026-12-10T15:29:00Z', last_used_at: null, revoked_at: null }

  function claudeCodeClient({ devices = [] as unknown[], agreement = null as { terms_version: number } | null } = {}) {
    const agreed = vi.fn()
    const fake = {
      auth: { signOut: async () => ({ error: null }) },
      from: (table: string) => {
        if (table === 'agreements') return { select: () => ({ maybeSingle: async () => ({ data: agreement, error: null }) }) }
        if (table === 'profiles') return { select: () => ({ maybeSingle: async () => ({ data: null, error: null }) }) }
        const query = { select: () => query, is: () => query, order: async () => ({ data: devices, error: null }) }
        return query
      },
      rpc: async (fn: string) => {
        if (fn === 'agree_to_terms') {
          agreed()
          return { data: { terms_version: TERMS_VERSION }, error: null }
        }
        return { data: null, error: null }
      },
    } as unknown as SupabaseClient<Database>
    return { fake, agreed }
  }

  function showWith(fake: SupabaseClient<Database>) {
    render(
      <MemoryRouter>
        <Account client={fake} account={account('Noor')} notice={null} onChange={async () => {}} onSignOut={() => {}} />
      </MemoryRouter>,
    )
  }

  afterEach(() => localStorage.clear())

  test('none linked: the setup steps, folded until asked for, instead of the list and Connect', async () => {
    showWith(claudeCodeClient().fake)
    const open = await screen.findByRole('button', { name: 'Set up Claude Code' })
    expect(open.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('heading', { name: 'Agree to what Tap In does' })).toBeNull()
    fireEvent.click(open)
    // Under the section's own h2: steps are h3, their sections h4.
    expect(screen.getByRole('heading', { level: 3, name: 'Agree to what Tap In does' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 4, name: 'Never sent' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Install the plugin' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'Try it' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Connect Claude Code' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Skip for now' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Hide setup' }))
    expect(screen.queryByRole('heading', { name: 'Agree to what Tap In does' })).toBeNull()
  })

  test('#117: Claude Code settings show once a Claude Code is linked, below what viewers can do', async () => {
    showWith(claudeCodeClient({ devices: [device] }).fake)
    const settings = await screen.findByRole('heading', { level: 2, name: 'Claude Code settings' })
    const headings = screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
    expect(headings.indexOf('Claude Code settings')).toBe(headings.indexOf('What viewers can do') + 1)
    expect(settings).toBeTruthy()
    cleanup()
    showWith(claudeCodeClient().fake)
    await screen.findByRole('button', { name: 'Set up Claude Code' })
    expect(screen.queryByRole('heading', { name: 'Claude Code settings' })).toBeNull()
  })

  test('none linked but agreed already: the button says to finish setting up', async () => {
    showWith(claudeCodeClient({ agreement: { terms_version: TERMS_VERSION } }).fake)
    expect(await screen.findByRole('button', { name: 'Finish setting up' })).toBeTruthy()
  })

  test('linked and never agreed: a notice to agree; "Not now" hides it, and it stays hidden', async () => {
    const { fake } = claudeCodeClient({ devices: [device] })
    showWith(fake)
    expect(await screen.findByRole('region', { name: 'Agree to what Tap In does' })).toBeTruthy()
    expect(screen.getByText('Claude Code on macOS')).toBeTruthy()
    expect(screen.getByRole('heading', { level: 4, name: 'Never sent' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('region', { name: 'Agree to what Tap In does' })).toBeNull()
    // Focus stays on the section, not lost with the button.
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 2, name: 'Claude Code' }))
    // One quiet line brings it back.
    expect(screen.getByText(/You haven’t agreed to what Tap In does yet/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Read and agree' }))
    expect(screen.getByRole('region', { name: 'Agree to what Tap In does' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }))
    cleanup()
    showWith(fake)
    await screen.findByText('Claude Code on macOS')
    expect(screen.queryByRole('region', { name: 'Agree to what Tap In does' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Read and agree' })).toBeTruthy()
  })

  test('linked and never agreed: I agree records it and says thanks', async () => {
    const { fake, agreed } = claudeCodeClient({ devices: [device] })
    showWith(fake)
    await screen.findByRole('region', { name: 'Agree to what Tap In does' })
    fireEvent.click(screen.getByRole('button', { name: 'I agree' }))
    const thanks = await screen.findByText(/Thanks: you agreed/)
    expect(thanks.textContent).toContain(`page version ${TERMS_VERSION}`)
    expect(document.activeElement).toBe(thanks)
    expect(agreed).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('region', { name: 'Agree to what Tap In does' })).toBeNull()
  })

  test('the list couldn’t load: Connect stays, and no notice or steps', async () => {
    const { fake } = claudeCodeClient()
    const broken = {
      ...fake,
      from: (table: string) => {
        if (table !== 'devices') return (fake as unknown as { from: (t: string) => unknown }).from(table)
        const query = { select: () => query, is: () => query, order: async () => ({ data: null, error: { message: 'down' } }) }
        return query
      },
    } as unknown as SupabaseClient<Database>
    showWith(broken)
    expect(await screen.findByText(/Couldn't load your linked Claude Code/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect Claude Code' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Set up Claude Code' })).toBeNull()
  })

  test('linked and agreed to this version: today’s section, no notice', async () => {
    showWith(claudeCodeClient({ devices: [device], agreement: { terms_version: TERMS_VERSION } }).fake)
    expect(await screen.findByText('Claude Code on macOS')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Connect Claude Code' })).toBeTruthy()
    expect(screen.queryByRole('region', { name: 'Agree to what Tap In does' })).toBeNull()
  })
})
