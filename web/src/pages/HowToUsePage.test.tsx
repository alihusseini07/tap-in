import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import { SECTIONS } from '../lib/howToUse.ts'
import HowToUsePage from './HowToUsePage.tsx'

// /how-to-use (#60, Stage 5): readable signed out, no client needed.
afterEach(cleanup)

const show = () =>
  render(
    <MemoryRouter>
      <HowToUsePage />
    </MemoryRouter>,
  )

test('every section has a heading, and "On this page" links to each', () => {
  show()
  expect(screen.getByRole('heading', { level: 1, name: 'How to use Tap In' })).toBeTruthy()
  const contents = screen.getByRole('navigation', { name: 'On this page' })
  for (const section of SECTIONS) {
    const heading = screen.getByRole('heading', { level: 2, name: section.title })
    expect(heading.id).toBe(section.id)
    expect(contents.querySelector(`a[href="#${section.id}"]`)?.textContent).toBe(section.title)
  }
})

test('commands show what to type, with their fields outlined', () => {
  const { container } = show()
  const lines = [...container.querySelectorAll('code')].map((code) => code.textContent)
  expect(lines).toContain('/tap-in:collaborate [<who>]')
  expect(lines).toContain('/tap-in:ask-teammate [<who>] [<note>]')
  const usage = [...container.querySelectorAll('code')].find((code) => code.textContent === '/tap-in:collaborate [<who>]')
  expect([...(usage?.querySelectorAll('span') ?? [])].map((span) => span.textContent)).toEqual(['<who>'])
  expect(screen.getByRole('link', { name: 'What Tap In does' }).getAttribute('href')).toBe('/what-tap-in-does')
})

test('only commands to run as they are have Copy (Ali, Dec 12); made-up examples are shown without it', () => {
  show()
  expect(screen.getAllByRole('button', { name: 'Copy' })).toHaveLength(5)
  expect(screen.getByText('/tap-in:collaborate Noor')).toBeTruthy()
})

test('a legend says how commands, fields and notes look', () => {
  show()
  const legend = screen.getByRole('region', { name: 'How to read this page' })
  expect(legend.textContent).toContain('A command or an example')
  expect(legend.textContent).toContain('A field')
  expect(legend.textContent).toContain('A note')
})
