import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react'

/** Supabase's email codes are 6 digits (the hosted project is set to match). */
export const CODE_LENGTH = 6

/**
 * The emailed code as six boxes (#59, Ali, Dec 10): typing moves to the next
 * box, Backspace to the one before, and a paste (or the phone's one-time-code
 * fill) spreads over all of them. `onComplete` runs once every box is full.
 */
export default function CodeBoxes({
  value,
  onChange,
  onComplete,
  disabled = false,
  invalid = false,
  describedBy,
}: {
  value: string
  onChange: (code: string) => void
  onComplete: (code: string) => void
  disabled?: boolean
  invalid?: boolean
  describedBy?: string
}) {
  const boxes = useRef<(HTMLInputElement | null)[]>([])
  const digits = Array.from({ length: CODE_LENGTH }, (_, i) => value[i] ?? '')

  const set = (next: string, focusAt: number) => {
    const code = next.replace(/\D/g, '').slice(0, CODE_LENGTH)
    onChange(code)
    boxes.current[Math.min(focusAt, CODE_LENGTH - 1)]?.focus()
    if (code.length === CODE_LENGTH) onComplete(code)
  }

  const type = (index: number, typed: string) => {
    const clean = typed.replace(/\D/g, '')
    if (!clean) return
    // More than one digit at once: a paste or the phone's code fill.
    if (clean.length > 1) return set(clean, clean.length)
    set(value.slice(0, index) + clean + value.slice(index + 1), index + 1)
  }

  const key = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Backspace') {
      event.preventDefault()
      if (digits[index]) set(value.slice(0, index) + value.slice(index + 1), index)
      else if (index > 0) set(value.slice(0, index - 1) + value.slice(index), index - 1)
    } else if (event.key === 'ArrowLeft' && index > 0) {
      boxes.current[index - 1]?.focus()
    } else if (event.key === 'ArrowRight' && index < CODE_LENGTH - 1) {
      boxes.current[index + 1]?.focus()
    }
  }

  const paste = (event: ClipboardEvent<HTMLInputElement>) => {
    event.preventDefault()
    set(event.clipboardData.getData('text'), CODE_LENGTH)
  }

  return (
    <div role="group" aria-label="Code from the email" aria-describedby={describedBy} className="flex justify-between gap-2">
      {digits.map((digit, index) => (
        <input
          key={index}
          ref={(element) => {
            boxes.current[index] = element
          }}
          value={digit}
          name={index === 0 ? 'code' : `code-${index + 1}`}
          disabled={disabled}
          // The whole code fills in from the first box (iOS and Android offer it there).
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          inputMode="numeric"
          pattern="[0-9]*"
          maxLength={index === 0 ? CODE_LENGTH : 1}
          autoFocus={index === 0}
          aria-label={`Digit ${index + 1} of ${CODE_LENGTH}`}
          aria-invalid={invalid ? true : undefined}
          onChange={(event) => type(index, event.target.value)}
          onKeyDown={(event) => key(index, event)}
          onPaste={paste}
          onFocus={(event) => event.target.select()}
          className="size-12 min-w-0 rounded-control border border-border-input bg-surface text-center font-mono text-xl font-semibold tabular-nums text-foreground transition-colors duration-150 aria-invalid:border-danger-border disabled:opacity-50 sm:size-14"
        />
      ))}
    </div>
  )
}
