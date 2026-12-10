import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState, type RefCallback } from 'react'
import { Link, useParams } from 'react-router'
import { approveDeviceLink, deviceLinkInfo, type DeviceLink, type LinkFailure } from '../lib/account.ts'
import type { Database } from '../lib/database.types.ts'
import { useAccount } from '../lib/useAccount.ts'
import { WithSupabase } from './connection.tsx'
import SignIn from './home/SignIn.tsx'
import { inlineCode, primaryButton, quietButton } from './home/styles.ts'
import Layout from './Layout.tsx'

const TITLE = 'Connect Claude Code'

const PLATFORMS: Record<string, string> = { macos: 'a Mac', linux: 'Linux', windows: 'Windows' }

/** Moves focus to a result that replaced the button that was pressed, so it isn't lost. */
const focusOnMount: RefCallback<HTMLElement> = (element) => element?.focus()

const FAILURES: Record<LinkFailure, string> = {
  gone: 'This link has expired or was already used.',
  'signed-out': 'You were signed out. Sign in again to connect Claude Code.',
  failed: "Couldn't reach Tap In. Check your connection and try again.",
}

/**
 * The page /tap-in:connect's link opens (#59): sign in if needed, check the
 * code matches the terminal's, then approve, so sessions shared from that
 * Claude Code show as the account's.
 */
export default function ConnectPage() {
  const { token = '' } = useParams()
  return <WithSupabase title={TITLE}>{(client) => <Connect client={client} token={token} />}</WithSupabase>
}

function Connect({ client, token }: { client: SupabaseClient<Database>; token: string }) {
  const [account, refresh] = useAccount(client)

  if (account.status === 'loading') {
    return (
      <Layout title={TITLE}>
        <p className="text-muted">Checking whether you're signed in…</p>
      </Layout>
    )
  }

  if (account.status === 'signed-out') {
    return (
      <Layout title={TITLE}>
        <p className="text-pretty">
          Sign in to link the Claude Code that showed you this link to your Tap In account. New here? The same code makes
          your account.
        </p>
        <div className="pt-3">
          <SignIn client={client} onSignedIn={() => void refresh()} />
        </div>
      </Layout>
    )
  }

  return (
    <Layout title={TITLE}>
      <Approve client={client} token={token} email={account.account.email} />
    </Layout>
  )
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

  if (view.step === 'loading') return <p className="text-muted">Loading the link…</p>

  if (view.step === 'done') {
    return (
      <div role="status" tabIndex={-1} ref={focusOnMount} className="space-y-3 outline-none">
        <p className="text-pretty">
          <span className="font-medium">Claude Code is connected to {email}.</span> Sessions you share from it now show
          your name as the host. You can close this page.
        </p>
        <Link to="/" className={`${quietButton} -ml-3 inline-flex items-center`}>
          Go to your account
        </Link>
      </div>
    )
  }

  if (view.step === 'cancelled') {
    return (
      <div role="status" tabIndex={-1} ref={focusOnMount} className="space-y-3 outline-none">
        <p className="text-pretty">Nothing was connected. The link stops working in a few minutes.</p>
        <Link to="/" className={`${quietButton} -ml-3 inline-flex items-center`}>
          Go to your account
        </Link>
      </div>
    )
  }

  if (view.step === 'failed' && !view.link) {
    return (
      <div className="space-y-3">
        <p role="alert" className="font-medium text-danger-text">
          {FAILURES[view.reason]}
        </p>
        {view.reason === 'gone' ? (
          <p className="text-pretty">
            Run <code className={inlineCode}>/tap-in:connect</code> in Claude Code again for a new one.
          </p>
        ) : (
          <button type="button" className={`${quietButton} -ml-3`} onClick={() => setLoads((n) => n + 1)}>
            Try again
          </button>
        )}
      </div>
    )
  }

  // Only ready, approving, or failed while approving are left, each with its link.
  const link = view.link as DeviceLink
  const busy = view.step === 'approving'
  return (
    <div className="space-y-5">
      <p className="text-pretty">
        Connect Claude Code on {PLATFORMS[link.platform] ?? 'your computer'} to <span className="font-medium break-words">{email}</span>?
        Sessions you share from it will show your name as the host.
      </p>
      <div>
        <p className="text-sm text-muted">Check this code matches the one in your terminal:</p>
        <p className="mt-1 font-mono text-3xl font-semibold tabular-nums" aria-label={`Code ${link.code.split('').join(' ')}`}>
          {link.code}
        </p>
      </div>
      <p className="text-sm text-pretty">
        Only connect it if you just ran <code className={inlineCode}>/tap-in:connect</code> yourself and the codes match. If
        someone sent you this link, don't: their Claude Code would share as you.
      </p>
      {view.step === 'failed' && (
        <p role="alert" className="text-sm font-medium text-danger-text">
          {FAILURES[view.reason]}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} className={primaryButton} onClick={() => void approve(link)}>
          {busy ? 'Connecting…' : 'Connect this Claude Code'}
        </button>
        <button type="button" disabled={busy} className={quietButton} onClick={() => setView({ step: 'cancelled' })}>
          Cancel
        </button>
      </div>
    </div>
  )
}
