import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Database } from '../../lib/database.types.ts'
import Devices from './Devices.tsx'

// The linked Claude Code list (#59) with a fake client. All data is fake.
afterEach(cleanup)

function fakeClient({ revokeFails = false } = {}) {
  let rows = [{ id: 'd1', platform: 'macos', created_at: '2026-12-10T15:29:00Z', last_used_at: null, revoked_at: null }]
  const revoked = vi.fn()
  const client = {
    from: () => {
      const query = { select: () => query, is: () => query, order: async () => ({ data: rows, error: null }) }
      return query
    },
    rpc: async (_fn: string, args: { p_device_id: string }) => {
      if (revokeFails) return { error: { code: '08006', message: 'down' } }
      revoked(args.p_device_id)
      rows = []
      return { error: null }
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, revoked }
}

test('Disconnect asks in a pop-up naming the Claude Code; Keep it leaves it, Disconnect removes it', async () => {
  const { client, revoked } = fakeClient()
  render(<Devices client={client} />)
  fireEvent.click(await screen.findByRole('button', { name: /^Disconnect Claude Code on macOS, linked/ }))
  const dialog = screen.getByRole('dialog', { name: 'Disconnect Claude Code on macOS?' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Keep it' }))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(revoked).not.toHaveBeenCalled()

  fireEvent.click(screen.getByRole('button', { name: /^Disconnect Claude Code on macOS, linked/ }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Disconnect' }))
  await waitFor(() => expect(revoked).toHaveBeenCalledWith('d1'))
  expect(await screen.findByText(/None linked yet/)).toBeTruthy()
})

test('a failed disconnect says so in the pop-up, which stays open to try again', async () => {
  const { client } = fakeClient({ revokeFails: true })
  render(<Devices client={client} />)
  fireEvent.click(await screen.findByRole('button', { name: /^Disconnect Claude Code on macOS, linked/ }))
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Disconnect' }))
  expect((await within(screen.getByRole('dialog')).findByRole('alert')).textContent).toMatch(/Couldn't disconnect it/)
})
