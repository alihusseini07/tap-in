import { useEffect, useRef, useState } from 'react'
import { forWhom } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import type { Answering } from '../brief/AnswerForm.tsx'
import { DecisionControls, DigestInfo, SectionLevel } from '../brief/Digest.tsx'
import { Summary } from './parts.tsx'

/**
 * The decision panel (#50, Ali, Dec 9): beside the chat on desktop, full
 * screen on phones. The digest scrolls; the choice stays pinned at the
 * bottom. Escape closes it. Keyed by decision in the page, so its state
 * starts fresh for each one.
 */
export default function DecisionPanel({
  decision,
  stopped,
  answering,
  onClose,
}: {
  decision: Decision
  stopped: boolean
  answering?: Answering
  onClose: () => void
}) {
  // Picking an option opens the note form below the options. The tray keeps
  // the height it had (its options scroll down to the form) instead of
  // jumping up (Ali, Dec 9).
  const tray = useRef<HTMLDivElement>(null)
  const [held, setHeld] = useState<number | null>(null)
  const onFormToggle = (opening: boolean) => setHeld(opening ? (held ?? tray.current?.offsetHeight ?? null) : null)

  // Focus the question on open, so keyboard and screen-reader users land in
  // the panel (#50 review).
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <section aria-label="Decision" data-panel className="flex h-full flex-col bg-surface">
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-5">
        <p className="text-sm font-medium text-muted">Decision</p>
        <button
          type="button"
          aria-label="Close decision"
          onClick={onClose}
          className="flex size-9 items-center justify-center rounded-control text-muted transition-colors duration-150 hover:bg-fill hover:text-foreground"
        >
          <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        <p className="text-sm text-muted">For {forWhom(decision)}</p>
        <h2 ref={heading} tabIndex={-1} className="mt-1 rounded-md text-xl font-semibold text-balance break-words outline-offset-4">
          <Summary text={decision.question} />
        </h2>
        <div className="mt-4">
          {/* The question is this panel's heading, so its sections sit one level under it. */}
          <SectionLevel value={3}>
            <DigestInfo decision={decision} stopped={stopped} />
          </SectionLevel>
        </div>
      </div>
      <div
        ref={tray}
        style={held === null ? undefined : { height: held }}
        className="flex max-h-[60%] shrink-0 flex-col overflow-hidden rounded-t-card border-x border-t border-border-strong bg-background"
      >
        <SectionLevel value={3}>
          <DecisionControls decision={decision} stopped={stopped} answering={answering} onFormToggle={onFormToggle} pinnedTitle />
        </SectionLevel>
      </div>
    </section>
  )
}
