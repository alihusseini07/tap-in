/**
 * Where to go after signing in (#59): a path on this site from `?next=`, or
 * the Settings page. Anything else (another site, `//host`, a backslash) is
 * ignored, so a link can't send someone off-site after they sign in. #117:
 * an old `/account` is the Settings page too, so a first sign-in from an old
 * link still reaches /welcome.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/settings'
  if (next === '/account' || next.startsWith('/account?') || next.startsWith('/account#')) return `/settings${next.slice('/account'.length)}`
  return next
}

/**
 * Where to return after a sign-in that finishes through the email's link,
 * kept in this browser: the email's link itself goes to plain /sign-in, so
 * a `/s/` or `/connect/` token never sits in someone's inbox (pre-PR audit).
 */
export const NEXT_KEY = 'tap-in:sign-in-next'

/**
 * The sign-in page's subtitle, saying why when a link sent the visitor here
 * (#87): approving Claude Code or joining a team. Otherwise the plain one.
 */
export function signInReason(next: string): string {
  const how = "We'll email you a code, so there's no password."
  if (next.startsWith('/connect/')) return `Sign in or create an account to connect Claude Code. ${how}`
  if (next.startsWith('/join/')) return `Sign in or create an account to join the team. ${how}`
  return `Or create an account. ${how}`
}

/** The sign-in page's address, returning to `path` afterwards. */
export const signInPath = (path: string) => `/sign-in?next=${encodeURIComponent(path)}`
