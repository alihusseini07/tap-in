import { useEffect, useId, useRef, type ReactNode } from 'react'
import { dangerButton, quietButton } from './styles.ts'

/**
 * A confirm that opens over the page (Ali, Dec 10: Sign out asks in a
 * pop-up, not at the bottom of the page). The browser's own modal <dialog>:
 * focus stays inside it, Esc or a click on the backdrop cancels, and focus
 * goes back to whatever opened it. Opens on the safe choice.
 */
export default function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel,
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}: {
  open: boolean
  title: string
  children: ReactNode
  confirmLabel: string
  cancelLabel: string
  busy?: boolean
  /** Why the action failed, shown in the dialog so it can be tried again. */
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) {
      // jsdom (tests) has no showModal: open it plainly there.
      if (typeof element.showModal === 'function') element.showModal()
      else element.setAttribute('open', '')
    } else if (!open && element.open) {
      if (typeof element.close === 'function') element.close()
      else element.removeAttribute('open')
    }
  }, [open])

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      // Esc: the browser closes it; keep our state in step.
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onCancel()
      }}
      // A click on the backdrop (the dialog element itself, outside the card) cancels.
      onClick={(event) => {
        if (event.target === dialog.current && !busy) onCancel()
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-card border border-border bg-surface p-0 text-foreground shadow-xl backdrop:bg-canvas/80"
    >
      <div className="space-y-5 p-6">
        <div className="space-y-2">
          <h2 id={titleId} className="text-lg font-semibold text-balance">
            {title}
          </h2>
          <div className="text-sm text-pretty text-muted">{children}</div>
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium text-danger-text">
            {error}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" autoFocus disabled={busy} className={quietButton} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button type="button" disabled={busy} className={dangerButton} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </dialog>
  )
}
