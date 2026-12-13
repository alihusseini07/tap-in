import { useState } from 'react'
import { Link } from 'react-router'
import { askPermission, usePermission } from '../../lib/useNotifier.ts'
import { Icon } from '../session/icons.tsx'
import { card, secondaryButton } from './styles.ts'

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
 * after turning them on, it says so and points to the account page's
 * switches, until dismissed or the page is left.
 */
export default function NotifyNudge() {
  const permission = usePermission()
  const [dismissed, setDismissed] = useState(dismissedBefore)
  const [turnedOn, setTurnedOn] = useState(false)
  const [asking, setAsking] = useState(false)

  if (dismissed || (permission !== 'default' && !(turnedOn && permission === 'granted'))) return null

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
        {turnedOn ? (
          <>
            Desktop notifications are on.{' '}
            <Link to="/account" className="font-medium text-brand-text underline">
              Choose what notifies you
            </Link>
          </>
        ) : (
          'Get a desktop notification when something needs you, while a Tap In tab is open.'
        )}
      </p>
      {!turnedOn && (
        <button
          type="button"
          className={`${secondaryButton} shrink-0 text-sm`}
          disabled={asking}
          onClick={async () => {
            setAsking(true)
            const result = await askPermission()
            setAsking(false)
            if (result === 'granted') setTurnedOn(true)
          }}
        >
          Turn on
        </button>
      )}
      <button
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
