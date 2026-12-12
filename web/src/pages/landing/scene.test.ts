import { expect, test } from 'vitest'
import { conversationFor, DECISIONS, PHASES } from './scene.ts'

// The homepage loop's timeline (#91): each line's phase and its delay live
// together on the line, so lines that arrive in the same phase come in one
// after another, never at once. All data is fake.

test('lines that arrive together come in one after another, in order', () => {
  for (const decision of DECISIONS) {
    const lines = conversationFor(decision)
    for (const phase of PHASES) {
      const delays = lines.filter((line) => line.from === phase).map((line) => line.delay ?? 0.3)
      for (let i = 1; i < delays.length; i++) expect(delays[i]).toBeGreaterThan(delays[i - 1])
    }
  }
})

test('the answer arrives a beat after what Claude did meanwhile', () => {
  const lines = conversationFor(DECISIONS[0])
  const meanwhile = lines.find((line) => line.key === 'meanwhile')
  const answer = lines.find((line) => line.key === 'answer')
  expect(answer?.from).toBe(meanwhile?.from)
  expect((answer?.delay ?? 0.3) - (meanwhile?.delay ?? 0.3)).toBeGreaterThanOrEqual(0.5)
})
