import { useEffect, useId, useRef, type ReactNode } from 'react'

/**
 * A dialog over the page (#84): the browser's modal <dialog>, so focus
 * stays inside it, Esc or a click on the backdrop closes it, and focus goes
 * back to whatever opened it. The one place that drives <dialog>: the short
 * forms (invite, new team, a role) and ConfirmDialog are built on it.
 */
export default function Modal({
  open,
  title,
  description,
  onClose,
  busy = false,
  narrow = false,
  children,
}: {
  open: boolean
  title: string
  description?: ReactNode
  onClose: () => void
  /** While working, Esc and the backdrop don't close it. */
  busy?: boolean
  /** ConfirmDialog's narrower card. */
  narrow?: boolean
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const descriptionId = useId()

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
      aria-describedby={description ? descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault()
        if (!busy) onClose()
      }}
      onClick={(event) => {
        if (event.target === dialog.current && !busy) onClose()
      }}
      className={`m-auto w-[calc(100%-2rem)] ${narrow ? 'max-w-sm' : 'max-w-md'} rounded-card border border-border bg-surface p-0 text-foreground shadow-xl backdrop:bg-canvas/80`}
    >
      {open && (
        <div className="space-y-5 p-6">
          <div className="space-y-1.5">
            <h2 id={titleId} className="text-lg font-semibold text-balance break-words">
              {title}
            </h2>
            {description && (
              <div id={descriptionId} className="text-sm text-pretty text-muted">
                {description}
              </div>
            )}
          </div>
          {children}
        </div>
      )}
    </dialog>
  )
}
