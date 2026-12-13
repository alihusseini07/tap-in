import { renderHook } from '@testing-library/react'
import { afterEach, expect, test, vi } from 'vitest'
import { useOnVisible } from './useOnVisible.ts'

// #60: the dashboard, its teammates and its invites load again when the tab comes back.
const setVisibility = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
  document.dispatchEvent(new Event('visibilitychange'))
}

afterEach(() => setVisibility('visible'))

test('calls back when the tab comes back into view, not when it leaves', () => {
  const callback = vi.fn()
  renderHook(() => useOnVisible(callback))
  setVisibility('hidden')
  expect(callback).not.toHaveBeenCalled()
  setVisibility('visible')
  expect(callback).toHaveBeenCalledTimes(1)
})

test('uses the latest callback, and stops listening once unmounted', () => {
  const first = vi.fn()
  const second = vi.fn()
  const { rerender, unmount } = renderHook(({ cb }) => useOnVisible(cb), { initialProps: { cb: first } })
  rerender({ cb: second })
  setVisibility('visible')
  expect(first).not.toHaveBeenCalled()
  expect(second).toHaveBeenCalledTimes(1)
  unmount()
  setVisibility('visible')
  expect(second).toHaveBeenCalledTimes(1)
})
