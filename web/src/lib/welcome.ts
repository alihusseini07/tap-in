// Who is walked through setting up Tap In after signing in (#98; Ali,
// Dec 11: a new account's first sign-in only). Plain functions, tested on
// their own; SignInPage loads what they need.

/**
 * Is this the account's first sign-in? Supabase confirms an email at its
 * first code and never again, so on a first sign-in the confirmation and the
 * sign-in are moments apart; a returning account confirmed long before.
 */
export function isFirstSignIn(
  user: { email_confirmed_at?: string | null; last_sign_in_at?: string | null } | null | undefined,
): boolean {
  const confirmed = Date.parse(user?.email_confirmed_at ?? '')
  const signedIn = Date.parse(user?.last_sign_in_at ?? '')
  if (Number.isNaN(confirmed) || Number.isNaN(signedIn)) return false
  return Math.abs(signedIn - confirmed) < 60_000
}

/**
 * Should signing in go to /welcome instead of `next`? Only for a new
 * account's first sign-in, with no linked Claude Code, that hasn't agreed to
 * this version of the page, and that wasn't on its way somewhere: a `next`
 * other than the Settings page (a /connect/ link already has the plugin; a
 * /s/ link wants its session) goes first.
 */
export function goesToWelcome({
  next,
  firstSignIn,
  linked,
  agreed,
}: {
  /** Where signing in would go (safeNext's answer). */
  next: string
  firstSignIn: boolean
  /** Has a linked Claude Code; null if that couldn't be loaded. */
  linked: boolean | null
  /** Agreed to this version of the page; null if that couldn't be loaded. */
  agreed: boolean | null
}): boolean {
  // Couldn't tell: go where it was going, rather than send a host who's set
  // up through setup again.
  if (linked === null || agreed === null) return false
  return firstSignIn && next === '/settings' && !linked && !agreed
}
