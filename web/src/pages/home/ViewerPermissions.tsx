import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import type { Database } from '../../lib/database.types.ts'
import { myViewerPermissions, setViewerPermissions, type ViewerCan } from '../../lib/permissions.ts'
import { quietButton, secondaryButton } from '../ui/styles.ts'
import { settingsPath } from './settingsSections.ts'
import Switch from '../ui/Switch.tsx'

/** The three switches, in the order the live page shows them. */
const SWITCHES: { key: keyof ViewerCan; label: string; hint: string }[] = [
  {
    key: 'prompts',
    label: 'Answer permission prompts',
    hint: 'Approve or deny what Claude Code asks you before it runs a command or changes a file.',
  },
  {
    key: 'questions',
    label: "Answer Claude's questions",
    hint: 'Pick from the options when Claude asks a multiple-choice question.',
  },
  {
    key: 'notes',
    label: 'Send notes to Claude',
    hint: "Write to Claude from the live page, or ask it to run one of the project's skills.",
  },
]

/**
 * What viewers can do (#71; Ali, Dec 13: the host's defaults, set here, not
 * per session). Each switch saves as it's flipped, and reaches the sessions
 * you're sharing now at once. The server enforces it; the live page shows
 * viewers what's off.
 */
export default function ViewerPermissions({
  client,
  linked,
}: {
  client: SupabaseClient<Database>
  /**
   * Whether a Claude Code is linked (undefined: not known yet). With none,
   * the switches would apply to nothing, so the section says so instead
   * (#87), as Claude Code's settings do.
   */
  linked?: boolean
}) {
  // undefined: loading; null: the read failed.
  const [can, setCan] = useState<ViewerCan | null | undefined>(undefined)
  const [saving, setSaving] = useState<keyof ViewerCan | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Said after each save, so the host knows it reached their live sessions (clean-ui review).
  const [saved, setSaved] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let live = true
    void myViewerPermissions(client).then((result) => {
      if (live) setCan(result.ok ? result.can : null)
    })
    return () => {
      live = false
    }
  }, [client, attempt])

  const flip = async (key: keyof ViewerCan) => {
    if (!can || saving) return
    const before = can
    const next = { ...can, [key]: !can[key] }
    setCan(next)
    setSaving(key)
    setError(null)
    setSaved(false)
    const result = await setViewerPermissions(client, next)
    setSaving(null)
    if (result.ok) return setSaved(true)
    setCan(before)
    setError(
      result.reason === 'signed-out'
        ? 'You were signed out. Sign in again to change what viewers can do.'
        : "Couldn't save that. Check your connection and try again.",
    )
  }

  return (
    <section aria-labelledby="viewers-heading" className="space-y-4 py-8">
      <div className="space-y-1">
        <h2 id="viewers-heading" className="text-lg font-semibold text-brand-text">
          Live sessions
        </h2>
        {/* The heading is the category's name (#87 review: the page says what was clicked). */}
        <p className="text-pretty text-muted">
          What viewers can do on the live page of every session you share from a linked Claude Code. A change reaches sessions you're sharing now
          too. You can always do all of this yourself, signed in here.
        </p>
      </div>
      {linked === false ? (
        <div className="space-y-3">
          <p className="text-pretty">These apply once you link a Claude Code to your account.</p>
          <Link to={settingsPath('claude-code')} className={`${secondaryButton} inline-flex items-center`}>
            Set up Claude Code
          </Link>
        </div>
      ) : can === undefined ? (
        <p className="text-muted">Loading what viewers can do…</p>
      ) : can === null ? (
        <div className="space-y-2">
          <p role="alert" className="font-medium text-danger-text">
            Couldn't load what viewers can do.
          </p>
          <button type="button" className={quietButton} onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {SWITCHES.map(({ key, label, hint }) => (
              <li key={key}>
                <Switch
                  label={label}
                  hint={hint}
                  checked={can[key]}
                  busy={saving === key}
                  // One save at a time: the others wait, visibly (clean-ui review).
                  disabled={saving !== null}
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
            {saved ? "Saved. Sessions you're sharing now follow it." : ''}
          </p>
          <p className="text-sm text-pretty text-subtle">Decision briefs you send can always be answered.</p>
        </>
      )}
    </section>
  )
}
