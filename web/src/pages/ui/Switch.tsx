import { useId, type ReactNode } from 'react'

/**
 * One switch: a native checkbox with the switch role, drawn as a track and
 * a knob from the theme's tokens. Off, the track keeps a 3:1 edge (WCAG
 * 1.4.11); on, it fills with Pool. Shared by "What viewers can do" (#71)
 * and "Claude Code settings" (#117).
 */
export default function Switch({
  label,
  hint,
  checked,
  busy,
  disabled,
  quiet = false,
  onChange,
}: {
  label: string
  hint: ReactNode
  checked: boolean
  busy: boolean
  disabled: boolean
  /** Drawn quieter, on with a light fill (the edge, label and hint keep their contrast): it doesn't take effect yet (#87). */
  quiet?: boolean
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
        className={`mt-0.5 flex h-7 w-12 shrink-0 items-center rounded-full border-2 p-0.5 transition-[background-color,border-color,opacity] duration-150 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-disabled:opacity-60 ${
          // On, it's filled with Pool, so its focus ring is the text colour, as for filled buttons (accentFill).
          // Quiet and on (#87 review): a light fill inside the same Pool edge, which keeps its 3:1 (WCAG 1.4.11).
          checked
            ? quiet
              ? 'border-accent bg-brand-soft peer-focus-visible:outline-ring'
              : 'border-accent bg-accent peer-focus-visible:outline-foreground'
            : 'border-border-input bg-transparent peer-focus-visible:outline-ring'
        }`}
      >
        <span
          className={`size-5 rounded-full transition-transform duration-150 motion-reduce:transition-none ${
            checked ? `translate-x-5 ${quiet ? 'bg-accent' : 'bg-accent-foreground'}` : 'translate-x-0 bg-border-input'
          }`}
        />
      </span>
    </label>
  )
}
