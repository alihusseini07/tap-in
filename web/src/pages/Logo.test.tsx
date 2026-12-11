import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import AuthFrame from './auth/AuthFrame.tsx'
import { TopBar } from './Layout.tsx'

// The Tee drop mark and the "tap in" wordmark (#89) in the top bar and the
// sign-in frame: the home link keeps the name "Tap In" for screen readers.

afterEach(cleanup)

function homeLink() {
  const link = screen.getByRole('link', { name: 'Tap In' })
  expect(link.getAttribute('href')).toBe('/')
  return link
}

test('the top bar links home with the mark and the wordmark', () => {
  render(
    <MemoryRouter>
      <TopBar />
    </MemoryRouter>,
  )
  const link = homeLink()
  expect(link.querySelector('svg[aria-hidden="true"]')).toBeTruthy()
  expect(link.textContent).toBe('tap in')
})

test('the compact top bar keeps only the mark on phones; the word stays for screen readers', () => {
  render(
    <MemoryRouter>
      <TopBar compact />
    </MemoryRouter>,
  )
  const link = homeLink()
  expect(link.querySelector('svg')).toBeTruthy()
  expect(screen.getByText('tap in').className).toContain('max-sm:sr-only')
})

test('the sign-in frame shows the same mark and wordmark', () => {
  render(
    <MemoryRouter>
      <AuthFrame title="Sign in to Tap In">form</AuthFrame>
    </MemoryRouter>,
  )
  const link = homeLink()
  expect(link.querySelector('svg[aria-hidden="true"]')).toBeTruthy()
  expect(link.textContent).toBe('tap in')
})
