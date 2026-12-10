import type { SupabaseClient } from '@supabase/supabase-js'
import { useRef, useState, type FormEvent } from 'react'
import { sendCode, verifyCode, type SendFailure, type VerifyFailure } from '../../lib/account.ts'
import type { Database } from '../../lib/database.types.ts'
import { primaryButton, quietButton, textInput } from './styles.ts'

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

/**
 * Sign in with an email code (#59): the email, then the 6-digit code from it.
 * The code signs in this tab, so the sessions this browser joined come along.
 */
export default function SignIn({
  client,
  onSignedIn,
}: {
  client: SupabaseClient<Database>
  /** With how many of this browser's joins came along. */
  onSignedIn: (moved: number) => void
}) {
  const [email, setEmail] = useState('')
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)

  /** Shows an error by its field, and moves focus there to fix it. */
  const fail = (message: string, field: HTMLInputElement | null) => {
    setError(message)
    field?.focus()
  }

  const send = async (address: string) => {
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await sendCode(client, address, `${window.location.origin}/`)
    setBusy(false)
    if (!result.ok) {
      fail(SEND_FAILURES[result.reason], sentTo ? codeInput.current : emailInput.current)
      return false
    }
    setSentTo(address.trim().toLowerCase())
    return true
  }

  const submitEmail = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (!email.trim()) {
      fail('Enter your email address.', emailInput.current)
      return
    }
    await send(email)
  }

  const submitCode = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !sentTo) return
    if (code.replace(/\s/g, '').length !== 6) {
      fail('Enter the 6-digit code from the email.', codeInput.current)
      return
    }
    setBusy(true)
    setError(null)
    setNotice(null)
    const result = await verifyCode(client, sentTo, code)
    setBusy(false)
    if (result.ok) onSignedIn(result.moved)
    else fail(VERIFY_FAILURES[result.reason], codeInput.current)
  }

  const resend = async () => {
    if (sentTo && !busy && (await send(sentTo))) {
      setCode('')
      setNotice(`Sent a new code to ${sentTo}.`)
    }
  }

  if (!sentTo) {
    return (
      <form onSubmit={submitEmail} className="space-y-3" noValidate>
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
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? 'Sending the code…' : 'Email me a code'}
        </button>
      </form>
    )
  }

  return (
    <form onSubmit={submitCode} className="space-y-3" noValidate>
      <p className="text-pretty">
        We sent a 6-digit code to <span className="font-medium break-words">{sentTo}</span>. It works for an hour.
      </p>
      <label className="block">
        <span className="text-sm font-medium">Code</span>
        <input
          ref={codeInput}
          className={`${textInput} max-w-48 font-mono tabular-nums`}
          name="code"
          autoComplete="one-time-code"
          inputMode="numeric"
          maxLength={7}
          autoFocus
          value={code}
          placeholder="123456"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'sign-in-error' : undefined}
          onChange={(event) => setCode(event.target.value)}
        />
      </label>
      {error && (
        <p id="sign-in-error" role="alert" className="text-sm font-medium text-danger-text">
          {error}
        </p>
      )}
      {/* Always rendered, so screen readers announce the text when it appears. */}
      <p role="status" className="text-sm text-muted">
        {notice}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>
        <button type="button" disabled={busy} onClick={resend} className={quietButton}>
          Send a new code
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setSentTo(null)
            setCode('')
            setError(null)
            setNotice(null)
          }}
          className={quietButton}
        >
          Use a different email
        </button>
      </div>
    </form>
  )
}
