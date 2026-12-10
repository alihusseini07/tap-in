import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'
import { createDeviceCode, listDevices } from '../../lib/account.ts'
import type { Database } from '../../lib/database.types.ts'
import { inlineCode, quietButton, secondaryButton } from './styles.ts'

/** How often to look for the newly linked Claude Code while a code is shown. */
const POLL_MS = 3000

type View =
  | { step: 'idle' }
  | { step: 'making' }
  | { step: 'shown'; code: string; expiresAt: number }
  | { step: 'expired' }
  | { step: 'connected' }
  | { step: 'failed'; message: string }

/**
 * Linking Claude Code from the web (#59, Stage 5): a one-time code to type
 * as /tap-in:connect <code>. While it's shown, the page looks for the new
 * Claude Code and says when it's connected.
 */
export default function ConnectCode({
  client,
  onConnected,
}: {
  client: SupabaseClient<Database>
  /** A new Claude Code was linked: the list should load again. */
  onConnected: () => void
}) {
  const [view, setView] = useState<View>({ step: 'idle' })
  const [copied, setCopied] = useState(false)
  const result = useRef<HTMLParagraphElement>(null)

  const make = async () => {
    setView({ step: 'making' })
    setCopied(false)
    const made = await createDeviceCode(client)
    setView(
      made.ok
        ? { step: 'shown', code: made.code, expiresAt: Date.parse(made.expiresAt) }
        : {
            step: 'failed',
            message:
              made.reason === 'signed-out'
                ? 'You were signed out. Sign in again to connect Claude Code.'
                : "Couldn't make a code. Check your connection and try again.",
          },
    )
  }

  // While a code is shown: look for a Claude Code that wasn't there before,
  // and stop at the code's expiry.
  const shown = view.step === 'shown' ? view : null
  useEffect(() => {
    if (!shown) return
    let live = true
    let before: Set<string> | null = null
    const check = async () => {
      if (Date.now() > shown.expiresAt) {
        if (live) setView({ step: 'expired' })
        return
      }
      const list = await listDevices(client)
      if (!live || !list) return
      const ids = new Set(list.map((d) => d.id))
      if (before && [...ids].some((id) => !before!.has(id))) {
        setView({ step: 'connected' })
        onConnected()
        return
      }
      before ??= ids
    }
    void check()
    const timer = setInterval(() => void check(), POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [client, shown, onConnected])

  // A result replaces the button that was pressed: move focus to it.
  useEffect(() => {
    if (view.step === 'connected' || view.step === 'expired' || view.step === 'failed') result.current?.focus()
  }, [view.step])

  if (view.step === 'idle' || view.step === 'making') {
    return (
      <div className="space-y-2 pt-2">
        <button type="button" disabled={view.step === 'making'} className={secondaryButton} onClick={() => void make()}>
          {view.step === 'making' ? 'Making a code…' : 'Connect Claude Code'}
        </button>
        <p className="text-sm text-pretty text-muted">
          Or run <code className={inlineCode}>/tap-in:connect</code> in Claude Code and approve the link it shows.
        </p>
      </div>
    )
  }

  if (view.step === 'shown') {
    const command = `/tap-in:connect ${view.code}`
    return (
      <div className="space-y-3 pt-2">
        <p className="text-pretty">In Claude Code, type:</p>
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded-control bg-fill px-3 py-2 font-mono text-base break-words">{command}</code>
          <button
            type="button"
            className={quietButton}
            onClick={() => {
              void navigator.clipboard?.writeText(command).then(() => setCopied(true))
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          <span role="status" className="sr-only">
            {copied ? 'Copied the command.' : ''}
          </span>
        </div>
        <p className="text-sm text-pretty text-muted">
          The code works once, for 10 minutes. Only type it into your own Claude Code: it links that Claude Code to this
          account.
        </p>
        <p role="status" className="text-sm text-muted">
          Waiting for Claude Code…
        </p>
        <button type="button" className={`${quietButton} -ml-3`} onClick={() => setView({ step: 'idle' })}>
          Cancel
        </button>
      </div>
    )
  }

  const message =
    view.step === 'connected'
      ? 'Claude Code is connected. It now shows in the list above.'
      : view.step === 'expired'
        ? 'That code expired before Claude Code used it.'
        : view.message
  return (
    <div className="space-y-2 pt-2">
      <p
        ref={result}
        tabIndex={-1}
        role={view.step === 'failed' ? 'alert' : 'status'}
        className={`text-pretty outline-none ${view.step === 'failed' ? 'font-medium text-danger-text' : ''}`}
      >
        {message}
      </p>
      <button type="button" className={secondaryButton} onClick={() => void make()}>
        {view.step === 'connected' ? 'Connect another Claude Code' : 'Get a new code'}
      </button>
    </div>
  )
}
