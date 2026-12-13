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

test('commands show what to type, and examples can be copied', () => {
  show()
  expect(screen.getByText('/tap-in:collaborate [<who>]')).toBeTruthy()
  expect(screen.getByText('/tap-in:ask-teammate [<who>] [<note>]')).toBeTruthy()
  expect(screen.getAllByRole('button', { name: 'Copy' }).length).toBeGreaterThan(5)
  expect(screen.getByRole('link', { name: 'What Tap In does' }).getAttribute('href')).toBe('/what-tap-in-does')
})
