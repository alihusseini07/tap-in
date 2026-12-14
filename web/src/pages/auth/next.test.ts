import { expect, test } from 'vitest'
import { safeNext, signInPath, signInReason } from './next.ts'

test('a path on this site is kept', () => {
  expect(safeNext('/connect/fake-token')).toBe('/connect/fake-token')
  expect(safeNext('/s/fake-token?decision=1')).toBe('/s/fake-token?decision=1')
})

test('anything else goes to the Settings page, so a link cannot send you off-site', () => {
  for (const next of [null, undefined, '', 'https://example.com', '//example.com', '/\\example.com', 'account']) {
    expect(safeNext(next)).toBe('/settings')
  }
})

test('#117: /account, the Settings page before it was renamed, is the Settings page', () => {
  expect(safeNext('/account')).toBe('/settings')
  expect(safeNext('/account?tab=1')).toBe('/settings?tab=1')
  expect(safeNext('/accounts')).toBe('/accounts')
})

test('the sign-in address carries where to come back to', () => {
  expect(signInPath('/connect/fake-token')).toBe('/sign-in?next=%2Fconnect%2Ffake-token')
})

test('#87: the sign-in page says why when a link sent you there', () => {
  expect(signInReason('/connect/fake-token')).toMatch(/^Sign in or create an account to connect Claude Code\./)
  expect(signInReason('/join/fake-token')).toMatch(/^Sign in or create an account to join the team\./)
  expect(signInReason('/settings')).toMatch(/^Or create an account\./)
})
