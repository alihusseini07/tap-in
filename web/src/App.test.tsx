import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, expect, test } from 'vitest'
import App from './App.tsx'

afterEach(cleanup)

function renderAt(path: string) {
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
}

test('home page renders', () => {
  renderAt('/')
  expect(screen.getByRole('heading', { name: 'Multiplayer for Claude Code' })).toBeTruthy()
})

test('live session route renders its placeholder', () => {
  renderAt('/s/test-token')
  expect(screen.getByRole('heading', { name: 'Live session' })).toBeTruthy()
})

test('decision brief route renders its placeholder', () => {
  renderAt('/d/test-token')
  expect(screen.getByRole('heading', { name: 'Decision brief' })).toBeTruthy()
})
