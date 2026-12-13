import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { AccountRedirect } from './AccountPage.tsx'

// #117: /account became /settings; old links land on Settings with their
// query, hash and router state (sign-in's `moved` count).
afterEach(cleanup)

function Where() {
  const location = useLocation()
  return <p>{`${location.pathname}${location.search}${location.hash} ${JSON.stringify(location.state)}`}</p>
}

test('/account redirects to /settings, keeping the query, hash and state', async () => {
  render(
    <MemoryRouter initialEntries={[{ pathname: '/account', search: '?from=old', hash: '#teams', state: { moved: 2 } }]}>
      <Routes>
        <Route path="/account" element={<AccountRedirect />} />
        <Route path="/settings" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
  expect((await screen.findByText(/^\/settings/)).textContent).toBe('/settings?from=old#teams {"moved":2}')
})
