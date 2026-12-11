import { expect, test } from 'vitest'
import { timeAgo, timeLeft } from './time.ts'

const NOW = Date.parse('2026-12-11T15:00:00Z')

test('timeAgo', () => {
  expect(timeAgo('2026-12-11T14:59:40Z', NOW)).toBe('just now')
  expect(timeAgo('2026-12-11T14:55:00Z', NOW)).toBe('5 min ago')
  expect(timeAgo('2026-12-11T12:00:00Z', NOW)).toBe('3 h ago')
  expect(timeAgo('not a time', NOW)).toBe('')
})

test('timeLeft', () => {
  expect(timeLeft('2026-12-17T15:00:00Z', NOW)).toBe('in 6 days')
  expect(timeLeft('2026-12-11T20:00:00Z', NOW)).toBe('in 5 h')
  expect(timeLeft('2026-12-11T15:20:00Z', NOW)).toBe('in 20 min')
  expect(timeLeft('2026-12-11T14:00:00Z', NOW)).toBe('expired')
})
