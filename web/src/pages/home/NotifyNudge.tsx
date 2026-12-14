import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { askPermission, usePermission } from '../../lib/useNotifier.ts'
import { Icon } from '../session/icons.tsx'
import { card, primaryButton } from '../ui/styles.ts'
import { settingsPath } from './settingsSections.ts'

/** Set once the nudge is dismissed in this browser. */
export const NUDGE_KEY = 'tap-in:notify-nudge-dismissed'

const dismissedBefore = () => {
  try {
    return localStorage.getItem(NUDGE_KEY) === '1'
  } catch {
    return false
  }
}

/**
 * The dashboard's one-time nudge (#121, Ali, Dec 13): while this browser
 * hasn't been asked about notifications, a quiet line offers to turn them on.
 * Gone once they're on, blocked, or dismissed (kept in localStorage). Right
 * after Turn on, it says what happened (on, with a link to the Settings page's
 * switches, or blocked), until dismissed or the page is left.
 */
export default function NotifyNudge() {
  const permission = usePermission()
  const [dismissed, setDismissed] = useState(dismissedBefore)
  // What this visit's Turn on led to: said here until dismissed or the page is left.
  const [outcome, setOutcome] = useState<'on' | 'blocked' | null>(null)
  const [asking, setAsking] = useState(false)
  const link = useRef<HTMLAnchorElement>(null)
  const close = useRef<HTMLButtonElement>(null)

  // Turn on goes away once answered: focus moves on instead of to the page (clean-ui review).
  useEffect(() => {
    if (outcome === 'on') link.current?.focus()
    if (outcome === 'blocked') close.current?.focus()
  }, [outcome])

  if (dismissed || (permission !== 'default' && outcome === null)) return null

  const dismiss = () => {
    try {
      localStorage.setItem(NUDGE_KEY, '1')
    } catch {
      // Private mode: it hides for this visit only.
    }
    setDismissed(true)
  }

  return (
    <section aria-label="Desktop notifications" className={`${card} flex items-center gap-3 py-2 pr-2 pl-4`}>
      <Icon name="bell" className="size-5 shrink-0 text-brand-text" />
      <p aria-live="polite" className="min-w-0 flex-1 text-sm text-pretty">
        {outcome === 'on' ? (
          <>
            Desktop notifications are on.{' '}
            <Link ref={link} to={settingsPath('notifications')} className="font-medium text-brand-text underline">
              Choose what notifies you
            </Link>
          </>
        ) : outcome === 'blocked' ? (
          "Blocked. You can allow them later in your browser's settings for this site."
        ) : (
          'Get notified when something needs you.'
        )}
      </p>
      {outcome === null && (
        <button
          type="button"
          className={`${primaryButton} shrink-0 text-sm`}
          disabled={asking}
          onClick={async () => {
            setAsking(true)
            const result = await askPermission()
            setAsking(false)
            if (result === 'granted') setOutcome('on')
            else if (result === 'denied') setOutcome('blocked')
          }}
        >
          {asking ? 'Waiting for your browser…' : 'Turn on'}
        </button>
      )}
      <button
        ref={close}
        type="button"
        aria-label="Dismiss notifications suggestion"
        onClick={dismiss}
        className="flex size-11 shrink-0 items-center justify-center rounded-control text-muted transition-colors duration-150 hover:bg-fill hover:text-foreground"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </section>
  )
}
