import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test, vi } from 'vitest'
import NotFoundPage from './NotFoundPage.tsx'

// A path that isn't a page (#87). With no Supabase settings it renders signed
// out, without waiting for an account.
vi.mock('../lib/supabase.ts', () => ({ getSupabase: () => ({ missing: ['VITE_SUPABASE_URL'] }) }))

afterEach(cleanup)

test('says the page was not found and leads back to the homepage', () => {
  render(
    <MemoryRouter initialEntries={['/nope']}>
      <NotFoundPage />
    </MemoryRouter>,
  )
  expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Go to the homepage' }).getAttribute('href')).toBe('/')
})
