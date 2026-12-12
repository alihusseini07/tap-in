import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { Claim } from './Digest.tsx'

// #80, #105: Claude's own words on an ask ("What it does", an approval's
// "Why"), folded after 300 characters. All data is fake.

afterEach(cleanup)

const long = `${'Push the fake sign-up commits to origin. '.repeat(10)}The end.`

test('a long claim shows its first part, and its "…" shows the rest', () => {
  render(<Claim text={long} more="Show the whole reason" />)
  expect(screen.queryByText(/The end\./)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show the whole reason' }))
  expect(screen.getByText(/The end\./)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Show the whole reason' })).toBeNull()
})

test('the "…" hands keyboard focus to the text it unfolds, not the page (#105 review, WCAG 2.4.3)', () => {
  render(<Claim text={long} more="Show the full description" />)
  const button = screen.getByRole('button', { name: 'Show the full description' })
  button.focus()
  fireEvent.click(button)
  const text = screen.getByText(/The end\./).closest('p')
  expect(document.activeElement).toBe(text)
})

test('a short claim has no "…"', () => {
  render(<Claim text="Push main to origin." more="Show the full description" />)
  expect(screen.queryByRole('button')).toBeNull()
})
