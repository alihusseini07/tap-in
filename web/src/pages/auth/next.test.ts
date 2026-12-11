import { expect, test } from 'vitest'
import { safeNext, signInPath } from './next.ts'

test('a path on this site is kept', () => {
  expect(safeNext('/connect/fake-token')).toBe('/connect/fake-token')
  expect(safeNext('/s/fake-token?decision=1')).toBe('/s/fake-token?decision=1')
})

test('anything else goes to the account page, so a link cannot send you off-site', () => {
  for (const next of [null, undefined, '', 'https://example.com', '//example.com', '/\\example.com', 'account']) {
    expect(safeNext(next)).toBe('/account')
  }
})

test('the sign-in address carries where to come back to', () => {
  expect(signInPath('/connect/fake-token')).toBe('/sign-in?next=%2Fconnect%2Ffake-token')
})
