import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { disconnectDevice, listDevices, type Device } from '../../lib/account.ts'
import type { Database } from '../../lib/database.types.ts'
import { dangerButton, inlineCode, quietButton } from './styles.ts'

const PLATFORMS: Record<string, string> = { macos: 'macOS', linux: 'Linux', windows: 'Windows' }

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
 * last used, and a Disconnect that asks once before it acts.
 */
export default function Devices({ client }: { client: SupabaseClient<Database> }) {
  const [devices, setDevices] = useState<Device[] | null | undefined>(undefined)
  const [confirming, setConfirming] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Bumped to load the list again: after a disconnect, or Try again.
  const [loads, setLoads] = useState(0)
  useEffect(() => {
    let live = true
    void listDevices(client).then((list) => {
      if (live) setDevices(list)
    })
    return () => {
      live = false
    }
  }, [client, loads])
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
  if (devices.length === 0) return <p className="text-pretty text-muted">No Claude Code linked yet.</p>

  return (
    <ul className="divide-y divide-border border-y border-border">
      {devices.map((device) => {
        const name = `Claude Code on ${PLATFORMS[device.platform] ?? 'another computer'}`
        const asking = confirming === device.id
        return (
          <li key={device.id} className="py-3">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
              <div className="min-w-0">
                <p className="font-medium">{name}</p>
                <p className="text-sm text-subtle tabular-nums">
                  Linked {dayAndTime(device.createdAt)}
                  {device.lastUsedAt ? ` · Last used ${lastUsed(device.lastUsedAt)}` : ' · Not used yet'}
                </p>
              </div>
              {/* Stays in place while asking, so focus doesn't jump. */}
              <button
                type="button"
                className={quietButton}
                aria-expanded={asking}
                aria-controls={`disconnect-${device.id}`}
                onClick={() => {
                  setConfirming(asking ? null : device.id)
                  setError(null)
                }}
              >
                Disconnect
              </button>
            </div>
            {asking && (
              <div id={`disconnect-${device.id}`} className="mt-3 space-y-3">
                <p className="text-sm text-pretty">
                  Disconnect this Claude Code? Sessions it shares won't show as yours until you run{' '}
                  <code className={inlineCode}>/tap-in:connect</code> there again.
                </p>
                {error && (
                  <p role="alert" className="text-sm font-medium text-danger-text">
                    {error}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <button type="button" disabled={busy} className={dangerButton} onClick={() => void disconnect(device.id)}>
                    {busy ? 'Disconnecting…' : `Disconnect ${name}`}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    className={quietButton}
                    onClick={() => {
                      setConfirming(null)
                      setError(null)
                    }}
                  >
                    Keep it
                  </button>
                </div>
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
