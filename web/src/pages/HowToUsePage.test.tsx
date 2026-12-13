import { cleanup, fireEvent, render, screen } from '@testing-library/react'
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
  // What you see, without the screen-reader words on each field's link.
  const seen = (code: Element) => {
    const copy = code.cloneNode(true) as Element
    copy.querySelectorAll('.sr-only').forEach((hidden) => hidden.remove())
    return copy.textContent
  }
  const codes = [...container.querySelectorAll('code')]
  expect(codes.map(seen)).toContain('/tap-in:collaborate [<who>]')
  expect(codes.map(seen)).toContain('/tap-in:ask-teammate [<who>] [<note>]')
  const usage = codes.find((code) => seen(code) === '/tap-in:collaborate [<who>]')
  expect([...(usage?.querySelectorAll('a') ?? [])].map(seen)).toEqual(['<who>'])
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

test('a field in a command line jumps to what it means (Ali, Dec 12)', () => {
  show()
  const who = screen.getAllByRole('link', { name: /^<who>\s*\(what it means\)$/ })[0]!
  fireEvent.click(who)
  const row = document.activeElement as HTMLElement
  expect(row.textContent).toContain('<who>')
  expect(row.textContent).toContain('a teammate’s name')
})
