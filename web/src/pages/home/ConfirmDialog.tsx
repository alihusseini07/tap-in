import type { ReactNode } from 'react'
import Modal from '../teams/Modal.tsx'
import { dangerButton, quietButton } from './styles.ts'

/**
 * A confirm that opens over the page (Ali, Dec 10: Sign out asks in a
 * pop-up, not at the bottom of the page), on Modal (#84): Esc or a click on
 * the backdrop cancels. Opens on the safe choice.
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
  return (
    <Modal open={open} title={title} description={children} onClose={onCancel} busy={busy} narrow>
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
    </Modal>
  )
}
