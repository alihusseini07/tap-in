import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import type { Database } from '../../lib/database.types.ts'
import { TERMS_VERSION } from '../../lib/whatTapInDoes.ts'
import SetupSteps, { INSTALL_COMMAND } from './SetupSteps.tsx'

// Setting up Claude Code (#98) with a fake client. All data is fake.
afterEach(() => {
  cleanup()
  localStorage.clear()
})

function fakeClient({ agreeFails = false } = {}) {
  const calls: string[] = []
  const client = {
    rpc: async (fn: string) => {
      calls.push(fn)
      if (fn === 'agree_to_terms') {
        return agreeFails
          ? { data: null, error: { code: '08006', message: 'down' } }
          : { data: { terms_version: TERMS_VERSION }, error: null }
      }
      if (fn === 'create_device_code') return { data: [{ code: 'ABCD-2345', expires_at: new Date(Date.now() + 600_000).toISOString() }], error: null }
      return { data: null, error: null }
    },
    from: () => {
      const query = { select: () => query, is: () => query, order: async () => ({ data: [], error: null }) }
      return query
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, calls }
}

function show(props: Partial<Parameters<typeof SetupSteps>[0]> = {}, fake = fakeClient()) {
  render(
    <MemoryRouter>
      <SetupSteps client={fake.client} userId="fake-user" agreed={null} linked={false} {...props} />
    </MemoryRouter>,
  )
  return fake
}

test('install and connect stay locked until you agree', () => {
  show()
  expect(screen.getByText('Opens once you agree.')).toBeTruthy()
  expect(screen.getByText('Opens once the plugin is installed.')).toBeTruthy()
  expect(screen.queryByText(INSTALL_COMMAND)).toBeNull()
  expect(screen.getByRole('button', { name: 'I agree' })).toBeTruthy()
})

test('agree, then install, then connect with a code', async () => {
  const fake = show()
  fireEvent.click(screen.getByRole('button', { name: 'I agree' }))
  expect(await screen.findByText(INSTALL_COMMAND)).toBeTruthy()
  expect(fake.calls).toContain('agree_to_terms')
  expect(screen.getByText(`You agreed to page version ${TERMS_VERSION}.`, { exact: false })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'I’ve installed it' }))
  expect(await screen.findByText('/tap-in:connect ABCD-2345')).toBeTruthy()
  expect(screen.getByText('Installed.')).toBeTruthy()
  // Embedded, the code panel has no Cancel of its own.
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
})

test('a failed agreement says so, and the steps stay locked', async () => {
  show({}, fakeClient({ agreeFails: true }))
  fireEvent.click(screen.getByRole('button', { name: 'I agree' }))
  expect((await screen.findByRole('alert')).textContent).toMatch(/Couldn't save that/)
  expect(screen.getByText('Opens once you agree.')).toBeTruthy()
})

test('Skip is there at every step it’s offered', async () => {
  const onSkip = vi.fn()
  show({ onSkip })
  fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }))
  expect(onSkip).toHaveBeenCalledTimes(1)
  fireEvent.click(screen.getByRole('button', { name: 'I agree' }))
  await screen.findByText(INSTALL_COMMAND)
  fireEvent.click(screen.getByRole('button', { name: 'Skip for now' }))
  expect(onSkip).toHaveBeenCalledTimes(2)
})

test('agreed and linked already: straight to Try it', () => {
  show({ agreed: TERMS_VERSION, linked: true, finish: <a href="/account">Go to your account</a> })
  expect(screen.getByText('/tap-in:collaborate')).toBeTruthy()
  expect(screen.getByText('Go to your account')).toBeTruthy()
  expect(screen.getByText('Connected: sessions you share show your name as host.')).toBeTruthy()
})

test('without a finish there is no Try it step (the account page)', () => {
  show({ agreed: TERMS_VERSION, linked: true })
  expect(screen.queryByRole('heading', { name: 'Try it' })).toBeNull()
})

test('Read it again opens what Tap In does right there, and Hide it folds it away', () => {
  show({ agreed: TERMS_VERSION })
  expect(screen.queryByRole('heading', { name: 'Never sent' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Read it again' }))
  expect(screen.getByRole('heading', { name: 'Never sent' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Hide it' }))
  expect(screen.queryByRole('heading', { name: 'Never sent' })).toBeNull()
})

test('the open step is marked as the current one, for screen readers', () => {
  show()
  const steps = screen.getAllByRole('listitem').filter((li) => li.parentElement?.tagName === 'OL')
  expect(steps.map((li) => li.getAttribute('aria-current'))).toEqual(['step', null, null])
})

test('"I’ve installed it" is remembered in this browser, so a reload goes straight to Connect', async () => {
  show({ agreed: TERMS_VERSION })
  fireEvent.click(screen.getByRole('button', { name: 'I’ve installed it' }))
  await screen.findByText('/tap-in:connect ABCD-2345')
  cleanup()
  show({ agreed: TERMS_VERSION })
  expect(screen.getByText('Installed.')).toBeTruthy()
  expect(await screen.findByText('/tap-in:connect ABCD-2345')).toBeTruthy()
})
