import { describe, expect, test } from 'vitest'
import { goesToWelcome, isFirstSignIn } from './welcome.ts'

describe('isFirstSignIn', () => {
  test('confirmed and signed in moments apart: a new account', () => {
    expect(isFirstSignIn({ email_confirmed_at: '2026-12-11T10:00:00Z', last_sign_in_at: '2026-12-11T10:00:02Z' })).toBe(true)
  })

  test('confirmed long before: a returning account', () => {
    expect(isFirstSignIn({ email_confirmed_at: '2026-12-10T10:00:00Z', last_sign_in_at: '2026-12-11T10:00:00Z' })).toBe(false)
  })

  test('missing times: not new', () => {
    expect(isFirstSignIn({ email_confirmed_at: null, last_sign_in_at: '2026-12-11T10:00:00Z' })).toBe(false)
    expect(isFirstSignIn(null)).toBe(false)
  })
})

describe('goesToWelcome', () => {
  const fresh = { next: '/settings', firstSignIn: true, linked: false, agreed: false }

  test('a new account with nothing set up, going nowhere in particular', () => {
    expect(goesToWelcome(fresh)).toBe(true)
  })

  test('a next other than the Settings page goes first', () => {
    expect(goesToWelcome({ ...fresh, next: '/connect/fake-token' })).toBe(false)
    expect(goesToWelcome({ ...fresh, next: '/s/fake-token' })).toBe(false)
  })

  test('a returning account, a linked Claude Code, or an agreement: no', () => {
    expect(goesToWelcome({ ...fresh, firstSignIn: false })).toBe(false)
    expect(goesToWelcome({ ...fresh, linked: true })).toBe(false)
    expect(goesToWelcome({ ...fresh, agreed: true })).toBe(false)
  })

  test("couldn't tell: go where it was going", () => {
    expect(goesToWelcome({ ...fresh, linked: null })).toBe(false)
    expect(goesToWelcome({ ...fresh, agreed: null })).toBe(false)
  })
})
