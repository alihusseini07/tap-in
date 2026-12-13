import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { disconnectDevice, listDevices, type Device } from '../../lib/account.ts'
import type { Database } from '../../lib/database.types.ts'
import ConfirmDialog from '../ui/ConfirmDialog.tsx'
import { inlineCode, quietButton } from '../ui/styles.ts'

const PLATFORMS: Record<string, string> = { macos: 'macOS', linux: 'Linux', windows: 'Windows' }

/** "Claude Code on macOS". */
const deviceName = (device: Device) => `Claude Code on ${PLATFORMS[device.platform] ?? 'another computer'}`

/** "Dec 10" (with the year when it isn't this year). */
function day(iso: string, now = new Date()): string {
  const date = new Date(iso)
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  })
}

/** "Dec 10, 1:05 PM": when linked, so several Claude Code on one platform can be told apart. */
function dayAndTime(iso: string, now = new Date()): string {
  return `${day(iso, now)}, ${new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`
}

/** "today", "yesterday", or a day. */
function lastUsed(iso: string, now = new Date()): string {
  const start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round((start(now) - start(new Date(iso))) / 86_400_000)
  return days <= 0 ? 'today' : days === 1 ? 'yesterday' : day(iso, now)
}

/**
 * The account's linked Claude Code (#59), each with when it was linked and
 * last used, and a Disconnect that asks in a pop-up first (Ali, Dec 10).
 */
export default function Devices({
  client,
  onLoaded,
}: {
  client: SupabaseClient<Database>
  /** How many are linked, each time the list loads, or null if it couldn't load (#98: none shows the setup steps instead). */
  onLoaded?: (count: number | null) => void
}) {
  const [devices, setDevices] = useState<Device[] | null | undefined>(undefined)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Bumped to load the list again: after a disconnect, or Try again.
  const [loads, setLoads] = useState(0)
  useEffect(() => {
    let live = true
    void listDevices(client).then((list) => {
      if (!live) return
      // Before setDevices, in the same batch: the page can swap this list
      // for the setup steps without the empty line flashing first.
      onLoaded?.(list ? list.length : null)
      setDevices(list)
    })
    return () => {
      live = false
    }
  }, [client, loads, onLoaded])
  const load = () => setLoads((n) => n + 1)

  const disconnect = async (id: string) => {
    setBusy(true)
    setError(null)
    const ok = await disconnectDevice(client, id)
    setBusy(false)
    if (!ok) {
      setError("Couldn't disconnect it. Check your connection and try again.")
      return
    }
    setConfirming(null)
    load()
  }

  if (devices === undefined) return <p className="text-muted">Loading your linked Claude Code…</p>
  if (devices === null) {
    return (
      <p>
        Couldn't load your linked Claude Code.{' '}
        <button type="button" className="font-medium underline" onClick={load}>
          Try again
        </button>
      </p>
    )
  }
  if (devices.length === 0) {
    return (
      <p className="text-pretty text-muted">
        None linked yet. Connect one, or run <code className={inlineCode}>/tap-in:connect</code> in Claude Code.
      </p>
    )
  }

  const asking = devices.find((device) => device.id === confirming)
  return (
    <>
      <ul className="divide-y divide-border border-y border-border">
        {devices.map((device) => {
          const name = deviceName(device)
          return (
            <li key={device.id} className="py-3">
              <div className="flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <span
                    aria-hidden
                    className="flex size-10 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand-text"
                  >
                    <TerminalIcon />
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium">{name}</p>
                    <p className="text-sm text-subtle tabular-nums">
                      Linked {dayAndTime(device.createdAt)}
                      {device.lastUsedAt ? ` · Last used ${lastUsed(device.lastUsedAt)}` : ' · Not used yet'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className={`${quietButton} shrink-0`}
                  aria-haspopup="dialog"
                  aria-label={`Disconnect ${name}, linked ${dayAndTime(device.createdAt)}`}
                  onClick={() => {
                    setConfirming(device.id)
                    setError(null)
                  }}
                >
                  Disconnect
                </button>
              </div>
            </li>
          )
        })}
      </ul>
      <ConfirmDialog
        open={!!asking}
        title={asking ? `Disconnect ${deviceName(asking)}?` : 'Disconnect?'}
        confirmLabel={busy ? 'Disconnecting…' : 'Disconnect'}
        cancelLabel="Keep it"
        busy={busy}
        error={error}
        onCancel={() => {
          setConfirming(null)
          setError(null)
        }}
        onConfirm={() => {
          if (asking) void disconnect(asking.id)
        }}
      >
        Sessions it shares won't show as yours until you run <code className={inlineCode}>/tap-in:connect</code> there
        again.
      </ConfirmDialog>
    </>
  )
}

/** A terminal prompt in a window: Claude Code. */
function TerminalIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
      <path d="M7.5 10l3 2.5-3 2.5" />
      <path d="M12.5 15.5h4" />
    </svg>
  )
}
