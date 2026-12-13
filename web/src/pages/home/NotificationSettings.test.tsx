import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import type { Database } from '../../lib/database.types.ts'
import NotificationSettings from './NotificationSettings.tsx'

// The account page's "Desktop notifications" (#121) with a fake client and a
// fake Notification. All data is fake.
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function fakeClient(row: unknown, opts: { read?: { code: string }; write?: { code: string } } = {}) {
  const saved: unknown[] = []
  let reads = 0
  const client = {
    from: () => {
      const query = {
        select: () => query,
        maybeSingle: async () => {
          reads++
          return opts.read && reads === 1 ? { data: null, error: opts.read } : { data: row, error: null }
        },
      }
      return query
    },
    rpc: async (_fn: string, args: unknown) => {
      saved.push(args)
      return opts.write ? { data: null, error: opts.write } : { data: {}, error: null }
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, saved }
}

/** A fake Notification with a given permission, recording what it shows. */
function fakeNotifications(permission: NotificationPermission, answer: NotificationPermission = permission) {
  const shown: string[] = []
  const Fake = class {
    static permission = permission
    static requestPermission = vi.fn(async () => {
      Fake.permission = answer
      return answer
    })
    constructor(title: string) {
      shown.push(title)
    }
  }
  vi.stubGlobal('Notification', Fake)
  return { Fake, shown }
}

const toggle = (name: string) => screen.getByRole('switch', { name }) as HTMLInputElement

test('no row yet: briefs and sessions for you and invites on, team sends off', async () => {
  fakeNotifications('granted')
  render(<NotificationSettings client={fakeClient(null).client} />)
  await waitFor(() => expect(toggle('Briefs for you').checked).toBe(true))
  expect(toggle('Sessions sent to you').checked).toBe(true)
  expect(toggle('Team invites').checked).toBe(true)
  expect(toggle('Briefs sent to your teams').checked).toBe(false)
  expect(toggle('Sessions sent to your teams').checked).toBe(false)
})

test('a flip saves all five, and says so', async () => {
  fakeNotifications('granted')
  const { client, saved } = fakeClient({
    sessions_to_me: true,
    sessions_to_team: false,
    briefs_to_me: true,
    briefs_to_team: false,
    invites: true,
  })
  render(<NotificationSettings client={client} />)
  await waitFor(() => expect(toggle('Briefs sent to your teams').checked).toBe(false))
  fireEvent.click(toggle('Briefs sent to your teams'))
  await screen.findByText("Saved. Every browser you're signed in on follows it.")
  expect(saved).toEqual([
    { p_sessions_to_me: true, p_sessions_to_team: false, p_briefs_to_me: true, p_briefs_to_team: true, p_invites: true },
  ])
})

test('a failed save puts the switch back and says why', async () => {
  fakeNotifications('granted')
  render(<NotificationSettings client={fakeClient(null, { write: { code: 'XX000' } }).client} />)
  await waitFor(() => expect(toggle('Team invites').checked).toBe(true))
  fireEvent.click(toggle('Team invites'))
  await screen.findByText("Couldn't save that. Check your connection and try again.")
  expect(toggle('Team invites').checked).toBe(true)
})

test('signed out while saving: says to sign in again', async () => {
  fakeNotifications('granted')
  render(<NotificationSettings client={fakeClient(null, { write: { code: '28000' } }).client} />)
  await waitFor(() => expect(toggle('Team invites').checked).toBe(true))
  fireEvent.click(toggle('Team invites'))
  await screen.findByText('You were signed out. Sign in again to change your notifications.')
})

test('a failed load offers Try again', async () => {
  fakeNotifications('granted')
  render(<NotificationSettings client={fakeClient(null, { read: { code: 'XX000' } }).client} />)
  await screen.findByText("Couldn't load your notification settings.")
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(toggle('Briefs for you').checked).toBe(true))
})

test('not asked yet: Turn on asks the browser, then shows it on, with focus there', async () => {
  const { Fake } = fakeNotifications('default', 'granted')
  render(<NotificationSettings client={fakeClient(null).client} />)
  expect(screen.getByText('Your browser will ask you to allow them.')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Turn on desktop notifications' }))
  const on = await screen.findByText('On in this browser')
  expect(Fake.requestPermission).toHaveBeenCalledOnce()
  await waitFor(() => expect(document.activeElement).toBe(on))
})

test('while the browser asks, the button says so', async () => {
  let answer: (p: NotificationPermission) => void = () => {}
  const { Fake } = fakeNotifications('default')
  Fake.requestPermission = vi.fn(() => new Promise<NotificationPermission>((resolve) => (answer = resolve)))
  render(<NotificationSettings client={fakeClient(null).client} />)
  fireEvent.click(screen.getByRole('button', { name: 'Turn on desktop notifications' }))
  const waiting = (await screen.findByRole('button', { name: 'Waiting for your browser…' })) as HTMLButtonElement
  expect(waiting.disabled).toBe(true)
  answer('default')
  await screen.findByRole('button', { name: 'Turn on desktop notifications' })
})

test('blocked from the prompt: focus moves to what the browser said', async () => {
  fakeNotifications('default', 'denied')
  render(<NotificationSettings client={fakeClient(null).client} />)
  fireEvent.click(screen.getByRole('button', { name: 'Turn on desktop notifications' }))
  const blocked = await screen.findByText('Blocked in this browser')
  await waitFor(() => expect(document.activeElement).toBe(blocked))
})

test('dismissed without an answer: says to try again', async () => {
  fakeNotifications('default', 'default')
  render(<NotificationSettings client={fakeClient(null).client} />)
  fireEvent.click(screen.getByRole('button', { name: 'Turn on desktop notifications' }))
  await screen.findByText("Your browser didn't turn them on. Try again, and choose Allow.")
})

test('on: a test notification shows', async () => {
  const { shown } = fakeNotifications('granted')
  render(<NotificationSettings client={fakeClient(null).client} />)
  fireEvent.click(screen.getByRole('button', { name: 'Send a test notification' }))
  expect(shown).toEqual(['Tap In notifications are on'])
  await screen.findByText("Didn't see it? Check that your computer allows notifications from this browser.")
})

test('blocked: says how to allow them, with no button', () => {
  fakeNotifications('denied')
  render(<NotificationSettings client={fakeClient(null).client} />)
  expect(screen.getByText('Blocked in this browser')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Turn on desktop notifications' })).toBeNull()
})

test('a browser without notifications says so', () => {
  vi.stubGlobal('Notification', undefined)
  render(<NotificationSettings client={fakeClient(null).client} />)
  expect(screen.getByText("This browser can't show desktop notifications. Your dashboard still lists everything.")).toBeTruthy()
})
