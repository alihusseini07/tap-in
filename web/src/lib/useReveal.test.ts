import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { REVEAL_MS, useReveal } from './useReveal.ts'

// #60: jump, focus and ring briefly (the Need you tile, How to use's fields).
beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const element = () => {
  const el = document.createElement('div')
  el.tabIndex = -1
  el.scrollIntoView = vi.fn()
  document.body.append(el)
  return el
}

test('scrolls the target into view, focuses it, and flags the value for a moment', () => {
  const { result } = renderHook(() => useReveal<string>())
  const row = element()
  act(() => result.current[1]('<who>', { scroll: row, block: 'nearest' }))
  expect(row.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'nearest' })
  expect(document.activeElement).toBe(row)
  expect(result.current[0]).toBe('<who>')
  act(() => vi.advanceTimersByTime(REVEAL_MS))
  expect(result.current[0]).toBeNull()
})

test('focuses a different element when asked, and a new reveal restarts the moment', () => {
  const { result } = renderHook(() => useReveal<true>())
  const section = element()
  const heading = element()
  act(() => result.current[1](true, { scroll: section, focus: heading }))
  expect(section.scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'start' })
  expect(document.activeElement).toBe(heading)
  act(() => vi.advanceTimersByTime(REVEAL_MS - 100))
  act(() => result.current[1](true, { scroll: section, focus: heading }))
  act(() => vi.advanceTimersByTime(REVEAL_MS - 100))
  expect(result.current[0]).toBe(true)
  act(() => vi.advanceTimersByTime(100))
  expect(result.current[0]).toBeNull()
})
