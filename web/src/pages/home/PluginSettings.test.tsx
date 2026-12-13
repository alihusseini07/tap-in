import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import type { Database } from '../../lib/database.types.ts'
import PluginSettings from './PluginSettings.tsx'

// The Settings page's "Claude Code settings" (#117) with a fake client. All data is fake.
afterEach(cleanup)

const ROW = { files_off: false, wake_off: false, ask_every_brief: false, gated_default: false, gated_extra: ['fly deploy'] }

function fakeClient(row: unknown, write: { code: string } | null = null) {
  const saved: Record<string, unknown>[] = []
  const client = {
    from: () => {
      const query = { select: () => query, maybeSingle: async () => ({ data: row, error: null }) }
      return query
    },
    rpc: async (_fn: string, args: Record<string, unknown>) => {
      saved.push(args)
      return write ? { data: null, error: write } : { data: {}, error: null }
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, saved }
}

const toggle = (name: string) => screen.getByRole('switch', { name }) as HTMLInputElement
const commands = () => screen.getByRole('textbox', { name: 'Also ask before' }) as HTMLInputElement

test('no row yet: nothing made stricter, and no extra commands', async () => {
  render(<PluginSettings client={fakeClient(null).client} />)
  await waitFor(() => expect(toggle('Don’t send file contents').checked).toBe(false))
  expect(toggle('Notes wait for my next prompt').checked).toBe(false)
  expect(toggle('Ask me before every brief').checked).toBe(false)
  expect(toggle('Always use Tap In’s hard-to-undo list').checked).toBe(false)
  expect(commands().value).toBe('')
})

test('a flip saves every setting, and says when it applies, under its group', async () => {
  const { client, saved } = fakeClient(ROW)
  render(<PluginSettings client={client} />)
  await waitFor(() => expect(commands().value).toBe('fly deploy'))
  fireEvent.click(toggle('Don’t send file contents'))
  await waitFor(() =>
    expect(saved).toEqual([
      { p_files_off: true, p_wake_off: false, p_ask_every_brief: false, p_gated_default: false, p_gated_extra: ['fly deploy'] },
    ]),
  )
  expect((await screen.findByText(/^Saved\. It applies the next time you start sharing/)).textContent).toContain('/tap-in:collaborate')
})

test('a failed save switches back and says why', async () => {
  render(<PluginSettings client={fakeClient(ROW, { code: '28000' }).client} />)
  await waitFor(() => expect(toggle('Notes wait for my next prompt').checked).toBe(false))
  fireEvent.click(toggle('Notes wait for my next prompt'))
  expect((await screen.findByRole('alert')).textContent).toBe('You were signed out. Sign in again to change these settings.')
  expect(toggle('Notes wait for my next prompt').checked).toBe(false)
})

test('extra commands: a problem stops the save; a change saves with the button', async () => {
  const { client, saved } = fakeClient(ROW)
  render(<PluginSettings client={client} />)
  await waitFor(() => expect(commands().value).toBe('fly deploy'))
  fireEvent.change(commands(), { target: { value: 'fly deploy, Fly Deploy' } })
  expect(screen.getByText('Each command once.')).toBeTruthy()
  expect((screen.getByRole('button', { name: 'Save commands' }) as HTMLButtonElement).disabled).toBe(true)
  expect(screen.getByText('Not saved yet')).toBeTruthy()

  fireEvent.change(commands(), { target: { value: ' fly deploy ,make release ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Save commands' }))
  await waitFor(() => expect(saved.at(-1)?.p_gated_extra).toEqual(['fly deploy', 'make release']))
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Save commands' })).toBeNull())
  expect(commands().value).toBe('fly deploy, make release')
})

test('Cancel puts the saved commands back', async () => {
  render(<PluginSettings client={fakeClient(ROW).client} />)
  await waitFor(() => expect(commands().value).toBe('fly deploy'))
  fireEvent.change(commands(), { target: { value: 'something else' } })
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(commands().value).toBe('fly deploy')
})
