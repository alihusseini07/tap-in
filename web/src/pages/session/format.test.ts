import { expect, test } from 'vitest'
import { formatDuration, formatElapsed } from './format.ts'

test('formatDuration: <0.1 s, then tenths under 10 s, whole seconds under a minute, then minutes', () => {
  expect(formatDuration(0)).toBe('<0.1 s')
  expect(formatDuration(40)).toBe('<0.1 s')
  expect(formatDuration(100)).toBe('0.1 s')
  expect(formatDuration(412)).toBe('0.4 s')
  expect(formatDuration(5012)).toBe('5.0 s')
  expect(formatDuration(12_400)).toBe('12 s')
  expect(formatDuration(59_999)).toBe('59 s')
  expect(formatDuration(65_000)).toBe('1 min 5 s')
  expect(formatDuration(3_600_000)).toBe('60 min 0 s')
})

test('formatElapsed: whole seconds, for a time that ticks; never negative', () => {
  expect(formatElapsed(3_900)).toBe('3 s')
  expect(formatElapsed(65_000)).toBe('1 min 5 s')
  expect(formatElapsed(-2_000)).toBe('0 s') // the browser's clock a little behind the database's
})
