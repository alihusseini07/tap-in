import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Navigate, useLocation, useSearchParams } from 'react-router'
import {
  agreedVersion,
  listDevices,
  NAME_MAX,
  sendCode,
  setAccountName,
  verifyCode,
  type SendFailure,
  type VerifyFailure,
} from '../lib/account.ts'
import type { Database } from '../lib/database.types.ts'
import { useAccount } from '../lib/useAccount.ts'
import { goesToWelcome, isFirstSignIn } from '../lib/welcome.ts'
import { isCurrent } from '../lib/whatTapInDoes.ts'
import AuthFrame from './auth/AuthFrame.tsx'
import CodeBoxes from './auth/CodeBoxes.tsx'
import { NEXT_KEY, safeNext, signInReason } from './auth/next.ts'
import { NAME_KEY, WithSupabase } from './connection.tsx'
import { primaryButton, quietButton, textInput } from './ui/styles.ts'

// Signing in and signing up, one page (#59, Ali, Dec 10): the email, then
// the six-digit code from it, then, for a new account, its name. Afterwards
// it goes back to `?next=` (a path on this site), or the Settings page; a new
// account with nothing set up goes to /welcome instead (#98).

/**
 * How long before "Send a new code" works again: the hosted project's
 * "Minimum interval per user" (Supabase, Rate Limits), so a new code is
 * never refused as too soon.
 */
const RESEND_WAIT_S = 60

const SEND_FAILURES: Record<SendFailure, string> = {
  'invalid-email': "That doesn't look like an email address. Check it and try again.",
  'rate-limited': 'Too many codes asked for just now. Wait a minute, then try again.',
  failed: "Couldn't send the code. Check your connection and try again.",
}

const VERIFY_FAILURES: Record<VerifyFailure, string> = {
  'wrong-code': "That code doesn't match, or it has expired. Check the newest email, or send a new code.",
  'rate-limited': 'Too many tries just now. Wait a minute, then try again.',
  failed: "Couldn't sign in. Check your connection and try again.",
}

const fullWidth = (button: string) => `${button} w-full`

/**
 * Focus a field when the page opens only where there's a mouse: on phones
 * it would pop the keyboard before the page has been read (clean-ui review).
 */
const focusOnOpen = () => typeof window !== 'undefined' && window.matchMedia?.('(pointer: fine)').matches === true

export default function SignInPage() {
  return <WithSupabase title="Sign in to Tap In">{(client) => <SignIn client={client} />}</WithSupabase>
}

function SignIn({ client }: { client: SupabaseClient<Database> }) {
  const [params] = useSearchParams()
  // ?next= in this tab; or, landing from the email's link, what this browser kept.
  const next = safeNext(params.get('next') ?? localStorage.getItem(NEXT_KEY))
  const [account, refresh] = useAccount(client)
  const [skipName, setSkipName] = useState(false)
  // How many of this browser's joins came along, for the Settings page to say.
  const [moved, setMoved] = useState(0)
  // Coming from Sign out on the Settings page: say it worked.
  const signedOut = (useLocation().state as { signedOut?: boolean } | null)?.signedOut === true

  if (account.status === 'loading') {
    return (
      <AuthFrame title="Sign in to Tap In">
        <p className="text-muted">Checking whether you're signed in…</p>
      </AuthFrame>
    )
  }

  // Signed in: a new account names itself first, then off to where it was going.
  if (account.status === 'signed-in') {
    if (account.account.name === null && !skipName) {
      return <NameStep client={client} onDone={() => void refresh()} onSkip={() => setSkipName(true)} />
    }
    return <AfterSignIn client={client} next={next} moved={moved} />
  }

  return (
    <EmailAndCode
      client={client}
      next={next}
      signedOut={signedOut}
      onSignedIn={(count) => {
        setMoved(count)
        void refresh()
      }}
    />
  )
}

/**
 * Signed in and named: off to `next`, or for a new account's first sign-in
 * with nothing set up and nowhere in particular to go, to /welcome (#98;
 * Ali, Dec 11).
 */
function AfterSignIn({ client, next, moved }: { client: SupabaseClient<Database>; next: string; moved: number }) {
  const [to, setTo] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    const decide = async () => {
      if (next !== '/settings') return next
      const { data } = await client.auth.getSession()
      if (!isFirstSignIn(data.session?.user)) return next
      const [agreed, devices] = await Promise.all([agreedVersion(client), listDevices(client)])
      const welcome = goesToWelcome({
        next,
        firstSignIn: true,
        linked: devices === null ? null : devices.length > 0,
        agreed: agreed.ok ? isCurrent(agreed.version) : null,
      })
      return welcome ? '/welcome' : next
    }
    void decide()
      .catch(() => next)
      .then((path) => {
        if (live) setTo(path)
      })
    return () => {
      live = false
    }
  }, [client, next])

  if (!to) {
    return (
      <AuthFrame title="Signing you in">
        <p className="text-muted">Getting your account ready…</p>
      </AuthFrame>
    )
  }
  localStorage.removeItem(NEXT_KEY)
  return <Navigate to={to} replace state={{ moved }} />
}

function EmailAndCode({
  client,
  next,
  signedOut,
  onSignedIn,
}: {
  client: SupabaseClient<Database>
  next: string
  signedOut: boolean
  onSignedIn: (moved: number) => void
}) {
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [waitUntil, setWaitUntil] = useState(0)
  const [now, setNow] = useState(() => Date.now())
  const emailInput = useRef<HTMLInputElement>(null)
  const boxes = useRef<HTMLDivElement>(null)
  // The boxes are disabled while a code is checked, so focus drops to the
  // page; after a wrong code, put it back on the first box (clean-ui review).
  useEffect(() => {
    if (error && sentTo && !busy) boxes.current?.querySelector('input')?.focus()
  }, [error, sentTo, busy])

  // Tick once a second while "Send a new code" is waiting.
  useEffect(() => {
    if (waitUntil <= Date.now()) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [waitUntil])
  // In 5-second steps, so a screen reader on the button isn't read a new number every second.
  const waitS = Math.max(0, Math.ceil((waitUntil - now) / 5000) * 5)

  const send = async (address: string) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    // The email's link goes to plain /sign-in: where to go next stays in this browser.
    localStorage.setItem(NEXT_KEY, next)
    const result = await sendCode(client, address, `${window.location.origin}/sign-in`)
    setBusy(false)
    if (!result.ok) {
      setError(SEND_FAILURES[result.reason])
      if (!sentTo) emailInput.current?.focus()
      return false
    }
    setSentTo(address.trim().toLowerCase())
    setWaitUntil(Date.now() + RESEND_WAIT_S * 1000)
    setNow(Date.now())
    return true
  }

  const submitEmail = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!email.trim()) {
      setError('Enter your email address.')
      emailInput.current?.focus()
      return
    }
    await send(email)
  }

  const verify = async (full: string) => {
    if (busy || !sentTo) return
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await verifyCode(client, sentTo, full)
    setBusy(false)
    if (result.ok) {
      onSignedIn(result.moved)
      return
    }
    setError(VERIFY_FAILURES[result.reason])
    setCode('')
  }

  if (!sentTo) {
    return (
      <AuthFrame
        title="Sign in to Tap In"
        subtitle={signInReason(next)}
        footer="Links from teammates work without an account."
      >
        <form onSubmit={submitEmail} className="space-y-4" noValidate>
          {signedOut && !error && (
            <p role="status" className="font-medium">
              You signed out of this browser.
            </p>
          )}
          <label className="block">
            <span className="text-sm font-medium">Email</span>
            <input
              ref={emailInput}
              className={textInput}
              type="email"
              name="email"
              autoComplete="email"
              inputMode="email"
              spellCheck={false}
              autoFocus={focusOnOpen()}
              value={email}
              placeholder="you@example.com"
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? 'sign-in-error' : undefined}
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          {error && (
            <p id="sign-in-error" role="alert" className="text-sm font-medium text-danger-text">
              {error}
            </p>
          )}
          <button type="submit" disabled={busy} className={fullWidth(primaryButton)}>
            {busy ? 'Sending the code…' : 'Continue with email'}
          </button>
        </form>
      </AuthFrame>
    )
  }

  return (
    <AuthFrame
      title="Check your email"
      subtitle={
        <p className="flex flex-wrap items-center gap-x-1">
          We sent a code to <span className="font-medium break-words text-foreground">{sentTo}</span>
          <button
            type="button"
            aria-label="Use a different email"
            title="Use a different email"
            className="-my-2 flex size-9 items-center justify-center rounded-control text-muted transition-colors duration-150 hover:bg-fill hover:text-foreground"
            onClick={() => {
              setSentTo(null)
              setCode('')
              setError(null)
              setNotice(null)
            }}
          >
            <PencilIcon />
          </button>
        </p>
      }
    >
      <div ref={boxes} className="space-y-4">
        <CodeBoxes
          value={code}
          onChange={setCode}
          onComplete={(full) => void verify(full)}
          disabled={busy}
          invalid={!!error}
          describedBy={error ? 'sign-in-error' : undefined}
        />
        {error && (
          <p id="sign-in-error" role="alert" className="text-sm font-medium text-danger-text">
            {error}
          </p>
        )}
        <p role="status" className="text-sm text-muted">
          {busy ? 'Signing in…' : notice}
        </p>
        <p className="text-sm text-muted">
          Didn't get it?{' '}
          <button
            type="button"
            disabled={busy || waitS > 0}
            className="font-medium text-foreground underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:text-subtle disabled:no-underline"
            onClick={async () => {
              if (await send(sentTo)) {
                setCode('')
                setNotice(`Sent a new code to ${sentTo}.`)
              }
            }}
          >
            {waitS > 0 ? `Send a new code in ${waitS} s` : 'Send a new code'}
          </button>
        </p>
      </div>
    </AuthFrame>
  )
}

/**
 * A new account's name (Ali, Dec 10: its own step). Not prefilled with the
 * name this browser watched as (#87): on a shared computer that's someone else's.
 */
function NameStep({
  client,
  onDone,
  onSkip,
}: {
  client: SupabaseClient<Database>
  onDone: () => void
  onSkip: () => void
}) {
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    // Nothing typed: say what to do, not the length rule (#87 review).
    if (!value.trim()) {
      setError('Enter your name, or skip for now.')
      return
    }
    setBusy(true)
    setError(null)
    const result = await setAccountName(client, value)
    setBusy(false)
    if (!result.ok) {
      setError(
        result.reason === 'invalid'
          ? `Use 1 to ${NAME_MAX} characters.`
          : "Couldn't save your name. Check your connection and try again.",
      )
      return
    }
    localStorage.setItem(NAME_KEY, value.trim())
    onDone()
  }

  // #71 (Ali, Dec 13): a full name, since hosts send by name and a first name two people share matches neither.
  return (
    <AuthFrame
      title="What’s your full name?"
      subtitle="Teammates see it when you watch a session or answer a decision, and hosts send you sessions and briefs by it."
    >
      <form onSubmit={save} className="space-y-4" noValidate>
        <label className="block">
          <span className="text-sm font-medium">Full name</span>
          <input
            className={textInput}
            name="display-name"
            autoComplete="name"
            maxLength={NAME_MAX}
            autoFocus={focusOnOpen()}
            value={value}
            placeholder="Noor Khan"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? 'name-error' : undefined}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        {error && (
          <p id="name-error" role="alert" className="text-sm font-medium text-danger-text">
            {error}
          </p>
        )}
        <button type="submit" disabled={busy} className={fullWidth(primaryButton)}>
          {busy ? 'Saving…' : 'Continue'}
        </button>
        <button type="button" disabled={busy} className={fullWidth(quietButton)} onClick={onSkip}>
          Skip for now
        </button>
      </form>
    </AuthFrame>
  )
}

function PencilIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
      <path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" />
      <path d="M13.5 6.5l4 4" />
    </svg>
  )
}
