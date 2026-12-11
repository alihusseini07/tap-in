import type { SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createDeviceCode, listDevices } from '../../lib/account.ts'
import type { Database } from '../../lib/database.types.ts'
import { primaryButton, quietButton, secondaryButton } from './styles.ts'

/** How often to look for the newly linked Claude Code while a code is shown. */
const POLL_MS = 3000

type View =
  | { step: 'making' }
  | { step: 'shown'; code: string; expiresAt: number }
  | { step: 'expired' }
  | { step: 'connected' }
  | { step: 'failed'; message: string }

/**
 * Linking Claude Code from the web (#59, Stage 5), inline in the account's
 * Claude Code section (Ali, Dec 10): a one-time code to type as
 * /tap-in:connect <code>, made as soon as the panel opens. While it's shown,
 * the page looks for the new Claude Code and says when it's connected.
 */
export default function ConnectCode({
  client,
  onConnected,
  onClose,
}: {
  client: SupabaseClient<Database>
  /** A new Claude Code was linked: the list should load again. */
  onConnected: () => void
  onClose: () => void
}) {
  const [view, setView] = useState<View>({ step: 'making' })
  const [copied, setCopied] = useState(false)
  // Copy failed (no clipboard access): say so, and select the command instead.
  const [copyFailed, setCopyFailed] = useState(false)
  const commandText = useRef<HTMLElement>(null)
  const result = useRef<HTMLParagraphElement>(null)
  // Only the newest request's code is shown: a new code replaces the old one
  // on the server, so an older reply arriving late must be ignored.
  const latest = useRef(0)

  const make = useCallback(async () => {
    const request = ++latest.current
    const made = await createDeviceCode(client)
    if (request !== latest.current) return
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
  }, [client])

  // The first code, made once: React's development mode runs effects twice,
  // and two codes at once could reach the server in the other order, leaving
  // the page showing the one that was replaced.
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void make()
  }, [make])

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

  // A result replaces what was there: move focus to it.
  useEffect(() => {
    if (view.step === 'connected' || view.step === 'expired' || view.step === 'failed') result.current?.focus()
  }, [view.step])

  const panel = 'space-y-4 rounded-card border border-border p-4'

  if (view.step === 'making') {
    return (
      <div className={panel}>
        <p role="status" className="text-muted">
          Making a code…
        </p>
      </div>
    )
  }

  if (view.step === 'shown') {
    const command = `/tap-in:connect ${view.code}`
    return (
      <div className={panel}>
        <p className="font-medium">In Claude Code, type:</p>
        <div className="flex items-center gap-2 rounded-control bg-fill py-1 pr-1 pl-3">
          <code ref={commandText} className="min-w-0 flex-1 font-mono text-base break-words select-all">
            {command}
          </code>
          <button
            type="button"
            className={quietButton}
            onClick={() => {
              const fail = () => {
                setCopyFailed(true)
                const text = commandText.current
                if (text) window.getSelection()?.selectAllChildren(text)
              }
              if (!navigator.clipboard) return fail()
              navigator.clipboard.writeText(command).then(() => {
                setCopied(true)
                setCopyFailed(false)
              }, fail)
            }}
          >
            {copied ? 'Copied' : 'Copy'}
          </button>
          <span role="status" className="sr-only">
            {copied ? 'Copied the command.' : ''}
          </span>
        </div>
        {copyFailed && (
          <p role="alert" className="text-sm font-medium text-danger-text">
            Couldn't copy it here. The command is selected: copy it with your keyboard.
          </p>
        )}
        <p className="text-sm text-pretty text-muted">
          The code works once, for 10 minutes. Only type it into your own Claude Code: it links that Claude Code to this
          account.
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p role="status" className="flex items-center gap-2 text-sm text-muted">
            <span aria-hidden className="size-2 rounded-full bg-attention motion-safe:animate-pulse" />
            Waiting for Claude Code…
          </p>
          <button type="button" className={quietButton} onClick={onClose}>
            Cancel
          </button>
        </div>
      </div>
    )
  }

  if (view.step === 'connected') {
    return (
      <div className={panel}>
        <p ref={result} tabIndex={-1} role="status" className="flex items-center gap-2 font-medium outline-none">
          <span aria-hidden className="size-2 rounded-full bg-success" />
          Connected. It's in the list above.
        </p>
        <button type="button" className={secondaryButton} onClick={onClose}>
          Done
        </button>
      </div>
    )
  }

  return (
    <div className={panel}>
      <p
        ref={result}
        tabIndex={-1}
        role={view.step === 'failed' ? 'alert' : 'status'}
        className={`text-pretty outline-none ${view.step === 'failed' ? 'font-medium text-danger-text' : ''}`}
      >
        {view.step === 'expired' ? 'That code expired before Claude Code used it.' : view.message}
      </p>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={primaryButton}
          onClick={() => {
            setView({ step: 'making' })
            setCopied(false)
            void make()
          }}
        >
          Get a new code
        </button>
        <button type="button" className={quietButton} onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  )
}
