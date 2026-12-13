import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'
import type { Database } from '../../lib/database.types.ts'
import {
  myNotificationSettings,
  setNotificationSettings,
  type NotificationSettings as Settings,
  type NoticeKind,
} from '../../lib/notifications.ts'
import { askPermission, usePermission, type PermissionState } from '../../lib/useNotifier.ts'
import { primaryButton, quietButton } from '../ui/styles.ts'
import Switch from '../ui/Switch.tsx'

/** The five switches, in the order they're asked about most. */
const SWITCHES: { key: NoticeKind; label: string; hint: string }[] = [
  { key: 'briefsToMe', label: 'Briefs for you', hint: "A brief sent to you by name, or a new one in a session you've joined." },
  { key: 'sessionsToMe', label: 'Sessions sent to you', hint: 'A teammate shares a live session with you by name.' },
  { key: 'invites', label: 'Team invites', hint: 'Someone invites your email to a team.' },
  { key: 'briefsToTeam', label: 'Briefs sent to your teams', hint: "A brief sent to a whole team you're on." },
  { key: 'sessionsToTeam', label: 'Sessions sent to your teams', hint: "A live session shared with a whole team you're on." },
]

/**
 * Desktop notifications (#121): whether this browser may show them (asked
 * here, after a click, as browsers require), and the account's five
 * switches, saved as they're flipped, as "What viewers can do" does. The
 * switches are the account's, for every browser it signs in on; the
 * permission is this browser's.
 */
export default function NotificationSettings({ client }: { client: SupabaseClient<Database> }) {
  // undefined: loading; null: the read failed.
  const [settings, setSettings] = useState<Settings | null | undefined>(undefined)
  const [saving, setSaving] = useState<NoticeKind | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const [attempt, setAttempt] = useState(0)
  // Until this browser shows notifications, the switches are drawn quieter (#87).
  const on = usePermission() === 'granted'

  useEffect(() => {
    let live = true
    void myNotificationSettings(client).then((result) => {
      if (live) setSettings(result.ok ? result.settings : null)
    })
    return () => {
      live = false
    }
  }, [client, attempt])

  const flip = async (key: NoticeKind) => {
    if (!settings || saving) return
    const before = settings
    const next = { ...settings, [key]: !settings[key] }
    setSettings(next)
    setSaving(key)
    setError(null)
    setSaved(false)
    const result = await setNotificationSettings(client, next)
    setSaving(null)
    if (result.ok) return setSaved(true)
    setSettings(before)
    setError(
      result.reason === 'signed-out'
        ? 'You were signed out. Sign in again to change your notifications.'
        : "Couldn't save that. Check your connection and try again.",
    )
  }

  return (
    <section aria-labelledby="notifications-heading" className="space-y-4 py-8">
      <div className="space-y-1">
        <h2 id="notifications-heading" className="text-lg font-semibold text-brand-text">
          Desktop notifications
        </h2>
        <p className="text-pretty text-muted">
          Get a notification on your computer when something is sent to you or needs you, while a Tap In tab is open in this
          browser, even in the background.
        </p>
      </div>
      <Permission />
      {settings === undefined ? (
        <p className="text-muted">Loading your notification settings…</p>
      ) : settings === null ? (
        <div className="space-y-2">
          <p role="alert" className="font-medium text-danger-text">
            Couldn't load your notification settings.
          </p>
          <button type="button" className={quietButton} onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : (
        <>
          {!on && (
            <p className="text-sm text-pretty text-muted">
              These take effect once notifications are on in this browser. You can choose them now.
            </p>
          )}
          <ul className="divide-y divide-border" aria-label="Notify me about">
            {SWITCHES.map(({ key, label, hint }) => (
              <li key={key}>
                <Switch
                  label={label}
                  hint={hint}
                  checked={settings[key]}
                  busy={saving === key}
                  disabled={saving !== null}
                  quiet={!on}
                  onChange={() => void flip(key)}
                />
              </li>
            ))}
          </ul>
          {error && (
            <p role="alert" className="text-sm font-medium text-danger-text">
              {error}
            </p>
          )}
          <p aria-live="polite" className="text-sm text-success-text empty:hidden">
            {saved ? "Saved. Every browser you're signed in on follows it." : ''}
          </p>
        </>
      )}
    </section>
  )
}

/** This browser's permission: ask for it, say it's on, or say how to undo a block. */
function Permission() {
  const permission = usePermission()
  const [asking, setAsking] = useState(false)
  const [result, setResult] = useState<PermissionState | null>(null)
  const [tested, setTested] = useState(false)
  const status = useRef<HTMLParagraphElement>(null)

  // Turn on goes away once the browser answers: focus moves to what it said,
  // not to the page (clean-ui review).
  useEffect(() => {
    if (result === 'granted' || result === 'denied') status.current?.focus()
  }, [result])

  if (permission === 'unsupported') {
    return <p className="text-pretty text-muted">This browser can't show desktop notifications. Your dashboard still lists everything.</p>
  }
  if (permission === 'granted') {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p ref={status} tabIndex={-1} className="flex items-center gap-2 font-medium text-success-text outline-none">
          <CheckIcon />
          On in this browser
        </p>
        <button
          type="button"
          className={quietButton}
          onClick={() => {
            try {
              new Notification('Tap In notifications are on', {
                body: 'Briefs and sessions sent to you will show like this.',
                icon: '/favicon.svg',
              })
              setTested(true)
            } catch {
              setTested(false)
            }
          }}
        >
          Send a test notification
        </button>
        <p aria-live="polite" className="w-full text-sm text-pretty text-muted empty:hidden">
          {tested ? "Didn't see it? Check that your computer allows notifications from this browser." : ''}
        </p>
      </div>
    )
  }
  if (permission === 'denied') {
    return (
      <div className="space-y-1">
        <p ref={status} tabIndex={-1} className="font-medium text-attention-text outline-none">
          Blocked in this browser
        </p>
        <p className="text-sm text-pretty text-muted">
          To turn them on, allow notifications in your browser's settings for this site (in Chrome, the icon left of the
          address), then come back to this page.
        </p>
      </div>
    )
  }
  return (
    <div className="space-y-2">
      <button
        type="button"
        className={primaryButton}
        disabled={asking}
        onClick={async () => {
          setAsking(true)
          setResult(await askPermission())
          setAsking(false)
        }}
      >
        {asking ? 'Waiting for your browser…' : 'Turn on desktop notifications'}
      </button>
      <p aria-live="polite" className="text-sm text-pretty text-muted">
        {result === 'default' ? "Your browser didn't turn them on. Try again, and choose Allow." : 'Your browser will ask you to allow them.'}
      </p>
    </div>
  )
}

function CheckIcon() {
  return (
    <svg aria-hidden viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" className="size-5 shrink-0">
      <path d="m5 10.5 3.2 3L15 6.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}
