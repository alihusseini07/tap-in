import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useId, useState } from 'react'
import type { Database } from '../../lib/database.types.ts'
import { myViewerPermissions, setViewerPermissions, type ViewerCan } from '../../lib/permissions.ts'
import { quietButton } from './styles.ts'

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
export default function ViewerPermissions({ client }: { client: SupabaseClient<Database> }) {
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
          What viewers can do
        </h2>
        <p className="text-pretty text-muted">
          On the live page of every session you share from a linked Claude Code. A change reaches sessions you're sharing now
          too. You can always do all of this yourself, signed in here.
        </p>
      </div>
      {can === undefined ? (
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

/**
 * One switch: a native checkbox with the switch role, drawn as a track and
 * a knob from the theme's tokens. Off, the track keeps a 3:1 edge (WCAG
 * 1.4.11); on, it fills with Pool.
 */
export function Switch({
  label,
  hint,
  checked,
  busy,
  disabled,
  onChange,
}: {
  label: string
  hint: string
  checked: boolean
  busy: boolean
  disabled: boolean
  onChange: () => void
}) {
  // Named by the label alone; the hint is its description (clean-ui review).
  const labelId = useId()
  const hintId = useId()
  return (
    <label
      className={`relative flex min-h-11 items-start justify-between gap-4 py-3 ${disabled ? (busy ? 'cursor-progress' : 'cursor-not-allowed') : 'cursor-pointer'}`}
    >
      <span className="min-w-0">
        <span id={labelId} className="block font-medium">
          {label}
        </span>
        <span id={hintId} className="mt-0.5 block text-sm text-pretty text-muted">
          {hint}
        </span>
      </span>
      <input
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        aria-labelledby={labelId}
        aria-describedby={hintId}
        aria-busy={busy || undefined}
        onChange={onChange}
        className="peer sr-only"
      />
      <span
        aria-hidden
        className={`mt-0.5 flex h-7 w-12 shrink-0 items-center rounded-full border-2 p-0.5 transition-[background-color,border-color,opacity] duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:opacity-60 ${
          checked ? 'border-accent bg-accent' : 'border-border-input bg-transparent'
        }`}
      >
        <span
          className={`size-5 rounded-full transition-transform duration-150 motion-reduce:transition-none ${
            checked ? 'translate-x-5 bg-accent-foreground' : 'translate-x-0 bg-border-input'
          }`}
        />
      </span>
    </label>
  )
}
