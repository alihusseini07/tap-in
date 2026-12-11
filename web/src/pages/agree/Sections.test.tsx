import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { SECTIONS } from '../../lib/whatTapInDoes.ts'
import Sections from './Sections.tsx'

// "What Tap In does" (#98): the sections every Agree page shows.
afterEach(cleanup)

const openCount = (container: HTMLElement) => [...container.querySelectorAll('details')].filter((d) => d.open).length

test('each section is a heading, and only the one to read carefully starts open', () => {
  const { container } = render(<Sections />)
  expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(SECTIONS.map((s) => s.title))
  expect(openCount(container)).toBe(SECTIONS.filter((s) => s.important).length)
  expect(screen.getByText('Read carefully')).toBeTruthy()
})

test('Open all opens every section, and Close all closes them', () => {
  const { container } = render(<Sections />)
  fireEvent.click(screen.getByRole('button', { name: 'Open all' }))
  expect(openCount(container)).toBe(SECTIONS.length)
  fireEvent.click(screen.getByRole('button', { name: 'Close all' }))
  expect(openCount(container)).toBe(0)
})

test('code is shown as code, as text', () => {
  render(<Sections />)
  const code = screen.getAllByText('/tap-in:collaborate')[0]
  expect(code?.tagName).toBe('CODE')
  expect(code?.getAttribute('translate')).toBe('no')
})
