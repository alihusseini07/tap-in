/**
 * Where to go after signing in (#59): a path on this site from `?next=`, or
 * the account page. Anything else (another site, `//host`, a backslash) is
 * ignored, so a link can't send someone off-site after they sign in.
 */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.includes('\\')) return '/account'
  return next
}

/** The sign-in page's address, returning to `path` afterwards. */
export const signInPath = (path: string) => `/sign-in?next=${encodeURIComponent(path)}`
