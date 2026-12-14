import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import NotifyNudge, { NUDGE_KEY } from './NotifyNudge.tsx'

// The dashboard's nudge to turn on desktop notifications (#121), with a fake
// Notification. All data is fake.
beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function fakeNotifications(permission: NotificationPermission, answer: NotificationPermission = permission) {
  const Fake = class {
    static permission = permission
    static requestPermission = vi.fn(async () => {
      Fake.permission = answer
      return answer
    })
  }
  vi.stubGlobal('Notification', Fake)
  return Fake
}

const show = () =>
  render(
    <MemoryRouter>
      <NotifyNudge />
    </MemoryRouter>,
  )

test('not asked yet: offers to turn them on', () => {
  fakeNotifications('default')
  show()
  expect(screen.getByText('Get notified when something needs you.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Turn on' })).toBeTruthy()
})

test('already on, blocked or unsupported: nothing shows', () => {
  for (const permission of ['granted', 'denied'] as const) {
    fakeNotifications(permission)
    const { container } = show()
    expect(container.textContent).toBe('')
    cleanup()
  }
  vi.stubGlobal('Notification', undefined)
  const { container } = show()
  expect(container.textContent).toBe('')
})

test('dismissed: gone, and stays gone in this browser', () => {
  fakeNotifications('default')
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Dismiss notifications suggestion' }))
  expect(screen.queryByText('Get notified when something needs you.')).toBeNull()
  expect(localStorage.getItem(NUDGE_KEY)).toBe('1')
  cleanup()
  show()
  expect(screen.queryByText('Get notified when something needs you.')).toBeNull()
})

test('turned on: says so, links to the switches, and focus moves to the link', async () => {
  fakeNotifications('default', 'granted')
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
  const link = await screen.findByRole('link', { name: 'Choose what notifies you' })
  expect(link.getAttribute('href')).toBe('/settings?section=notifications')
  expect(screen.getByText(/Desktop notifications are on/)).toBeTruthy()
  await waitFor(() => expect(document.activeElement).toBe(link))
})

test('blocked from the prompt: says so instead of vanishing, with focus on dismiss', async () => {
  fakeNotifications('default', 'denied')
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
  await screen.findByText("Blocked. You can allow them later in your browser's settings for this site.")
  const close = screen.getByRole('button', { name: 'Dismiss notifications suggestion' })
  await waitFor(() => expect(document.activeElement).toBe(close))
})

test('closed without an answer: offers it again', async () => {
  fakeNotifications('default', 'default')
  show()
  fireEvent.click(screen.getByRole('button', { name: 'Turn on' }))
  await screen.findByRole('button', { name: 'Turn on' })
  expect(screen.getByText('Get notified when something needs you.')).toBeTruthy()
})
