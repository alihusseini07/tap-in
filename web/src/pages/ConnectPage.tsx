import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState, type RefCallback } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router'
import { approveDeviceLink, deviceLinkInfo, signOut, type DeviceLink, type LinkFailure } from '../lib/account.ts'
import type { Database } from '../lib/database.types.ts'
import { useAccount } from '../lib/useAccount.ts'
import AuthFrame from './auth/AuthFrame.tsx'
import { signInPath } from './auth/next.ts'
import { WithSupabase } from './connection.tsx'
import { settingsPath } from './home/settingsSections.ts'
import { inlineCode, primaryButton, quietButton, secondaryButton } from './ui/styles.ts'

const TITLE = 'Connect Claude Code'

const PLATFORMS: Record<string, string> = { macos: 'a Mac', linux: 'Linux', windows: 'Windows' }

/** Moves focus to a result that replaced the button that was pressed, so it isn't lost. */
const focusOnMount: RefCallback<HTMLElement> = (element) => element?.focus()

const FAILURES: Record<LinkFailure, string> = {
  gone: 'This link has expired or was already used.',
  'signed-out': 'You were signed out. Sign in again to connect Claude Code.',
  failed: "Couldn't reach Tap In. Check your connection and try again.",
}

const fullWidth = (button: string) => `${button} w-full`

/**
 * The page /tap-in:connect's link opens (#59), in the sign-in frame (Ali,
 * Dec 10): sign in if needed, check the code matches the terminal's, then
 * approve, so sessions shared from that Claude Code show as the account's.
 */
export default function ConnectPage() {
  const { token = '' } = useParams()
  return <WithSupabase title={TITLE}>{(client) => <Connect client={client} token={token} />}</WithSupabase>
}

function Connect({ client, token }: { client: SupabaseClient<Database>; token: string }) {
  const [account] = useAccount(client)

  if (account.status === 'loading') {
    return (
      <AuthFrame title={TITLE}>
        <p className="text-muted">Checking whether you're signed in…</p>
      </AuthFrame>
    )
  }

  // Signed out: sign in (or sign up), then come back here.
  if (account.status === 'signed-out') return <Navigate to={signInPath(`/connect/${token}`)} replace />

  return <Approve client={client} token={token} email={account.account.email} />
}

type View =
  | { step: 'loading' }
  | { step: 'ready'; link: DeviceLink }
  | { step: 'approving'; link: DeviceLink }
  | { step: 'done' }
  | { step: 'cancelled' }
  | { step: 'failed'; reason: LinkFailure; link?: DeviceLink }

function Approve({ client, token, email }: { client: SupabaseClient<Database>; token: string; email: string }) {
  const [view, setView] = useState<View>({ step: 'loading' })
  // Bumped by Try again, to load the link once more.
  const [loads, setLoads] = useState(0)
  const navigate = useNavigate()

  useEffect(() => {
    let live = true
    void deviceLinkInfo(client, token).then((result) => {
      if (live) setView(result.ok ? { step: 'ready', link: result.link } : { step: 'failed', reason: result.reason })
    })
    return () => {
      live = false
    }
  }, [client, token, loads])

  const approve = async (link: DeviceLink) => {
    setView({ step: 'approving', link })
    const result = await approveDeviceLink(client, token)
    setView(result.ok ? { step: 'done' } : { step: 'failed', reason: result.reason, link })
  }

  // Approve as someone else: sign out, sign in again, and come back here.
  const otherAccount = (
    <>
      Signed in as <span className="font-medium break-words text-muted">{email}</span>.{' '}
      <button
        type="button"
        // A 44 px tap area without changing the line (#87 review, WCAG 2.5.8).
        className="relative font-medium text-brand-text underline-offset-4 after:absolute after:-inset-x-1 after:-inset-y-3 hover:underline"
        onClick={() => {
          void signOut(client).then(() => navigate(signInPath(`/connect/${token}`), { replace: true }))
        }}
      >
        Use a different account
      </button>
    </>
  )

  if (view.step === 'loading') {
    return (
      <AuthFrame title={TITLE}>
        <p className="text-muted">Loading the link…</p>
      </AuthFrame>
    )
  }

  if (view.step === 'done') {
    return (
      <AuthFrame title="Claude Code is connected">
        <div role="status" tabIndex={-1} ref={focusOnMount} className="space-y-6 outline-none">
          <p className="flex items-start gap-2 text-pretty text-muted">
            <span aria-hidden className="mt-2 size-2 shrink-0 rounded-full bg-success" />
            <span>
              It's linked to <span className="font-medium break-words text-foreground">{email}</span>. Sessions you share
              from it now show your name as the host. You can close this page and go back to your terminal.
            </span>
          </p>
          <Link to={settingsPath('claude-code')} className={`${fullWidth(secondaryButton)} inline-flex items-center justify-center`}>
            Go to Settings
          </Link>
        </div>
      </AuthFrame>
    )
  }

  if (view.step === 'cancelled') {
    return (
      <AuthFrame title="Nothing was connected">
        <div role="status" tabIndex={-1} ref={focusOnMount} className="space-y-6 outline-none">
          <p className="text-pretty text-muted">
            The link stops working in a few minutes. To connect later, run <code className={inlineCode}>/tap-in:connect</code>{' '}
            in Claude Code again.
          </p>
          <Link to={settingsPath('claude-code')} className={`${fullWidth(secondaryButton)} inline-flex items-center justify-center`}>
            Go to Settings
          </Link>
        </div>
      </AuthFrame>
    )
  }

  if (view.step === 'failed' && !view.link) {
    const gone = view.reason === 'gone'
    return (
      <AuthFrame title={gone ? 'This link has expired' : "Couldn't load the link"} footer={otherAccount}>
        <div className="space-y-6">
          <p role="alert" className="text-pretty text-muted">
            {gone ? (
              <>
                It may have been used already, or its 10 minutes ran out. Run{' '}
                <code className={inlineCode}>/tap-in:connect</code> in Claude Code again for a new one.
              </>
            ) : (
              FAILURES[view.reason]
            )}
          </p>
          {gone ? (
            <Link to={settingsPath('claude-code')} className={`${fullWidth(secondaryButton)} inline-flex items-center justify-center`}>
              Go to Settings
            </Link>
          ) : (
            <button type="button" className={fullWidth(secondaryButton)} onClick={() => setLoads((n) => n + 1)}>
              Try again
            </button>
          )}
        </div>
      </AuthFrame>
    )
  }

  // Only ready, approving, or failed while approving are left, each with its link.
  const link = view.link as DeviceLink
  const busy = view.step === 'approving'
  return (
    <AuthFrame
      title={TITLE}
      subtitle={
        <>
          Link Claude Code on {PLATFORMS[link.platform] ?? 'your computer'} to your account. Sessions you share from it
          will show your name as the host.
        </>
      }
      footer={otherAccount}
    >
      <div className="space-y-6">
        <div className="space-y-3">
          <p className="text-sm font-medium">Check it matches the code in your terminal</p>
          <CodeDisplay code={link.code} />
        </div>
        <p className="flex items-start gap-2.5 text-sm text-pretty">
          <ShieldIcon />
          <span>
            Only connect it if you just ran <code className={inlineCode}>/tap-in:connect</code> yourself and the codes
            match. If someone sent you this link, don't: their Claude Code would share as you.
          </span>
        </p>
        {view.step === 'failed' && (
          <p role="alert" className="text-sm font-medium text-danger-text">
            {FAILURES[view.reason]}
          </p>
        )}
        <div className="space-y-2">
          <button type="button" disabled={busy} className={fullWidth(primaryButton)} onClick={() => void approve(link)}>
            {busy ? 'Connecting…' : 'Connect this Claude Code'}
          </button>
          <button
            type="button"
            disabled={busy}
            className={fullWidth(quietButton)}
            onClick={() => setView({ step: 'cancelled' })}
          >
            Cancel
          </button>
        </div>
      </div>
    </AuthFrame>
  )
}

/**
 * The code as boxes, in the terminal's XXXX-XXXX shape, matching the
 * sign-in code's boxes. Read out as its characters one by one.
 */
function CodeDisplay({ code }: { code: string }) {
  const [first = '', second = ''] = code.split('-')
  const box = (char: string, key: string) => (
    <span
      key={key}
      className="flex aspect-square items-center justify-center rounded-control border border-border-input bg-surface font-mono text-lg font-semibold text-foreground"
    >
      {char}
    </span>
  )
  return (
    <p>
      <span className="sr-only">Code {code.split('').join(' ')}</span>
      {/* Eight equal boxes that fill the column, with the dash between the halves. */}
      <span aria-hidden className="grid w-full grid-cols-[repeat(4,1fr)_auto_repeat(4,1fr)] items-center gap-1.5">
        {first.split('').map((char, i) => box(char, `a${i}`))}
        <span className="px-0.5 text-subtle">–</span>
        {second.split('').map((char, i) => box(char, `b${i}`))}
      </span>
    </p>
  )
}

function ShieldIcon() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      className="mt-0.5 size-4 shrink-0 text-muted"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M12 3l7 3v5c0 4.5-3 8.2-7 10-4-1.8-7-5.5-7-10V6z" />
    </svg>
  )
}
