import { useEffect } from 'react'
import { forWhom } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import type { Answering } from '../brief/AnswerForm.tsx'
import { DecisionControls, DigestInfo } from '../brief/Digest.tsx'
import { Summary } from './parts.tsx'

/**
 * The decision panel (#50, Ali, Dec 9): beside the chat on desktop, full
 * screen on phones. The digest scrolls; the choice stays pinned at the
 * bottom. Escape closes it.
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
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <section aria-label="Decision" className="flex h-full flex-col bg-surface">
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
        <h2 className="mt-1 text-xl font-semibold text-balance break-words">
          <Summary text={decision.question} />
        </h2>
        <div className="mt-4">
          <DigestInfo decision={decision} stopped={stopped} />
        </div>
      </div>
      <div className="max-h-[60%] shrink-0 overflow-y-auto border-t border-border px-5 pt-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
        <DecisionControls key={decision.id} decision={decision} stopped={stopped} answering={answering} />
      </div>
    </section>
  )
}
