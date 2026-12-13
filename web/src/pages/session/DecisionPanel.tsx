import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { awaitingAnswer, fromClaudeCode, kindName } from '../../lib/brief.ts'
import type { Decision } from '../../lib/timeline.ts'
import type { Answering } from '../brief/AnswerForm.tsx'
import DecisionControls from '../brief/DecisionControls.tsx'
import { DigestInfo } from '../brief/Digest.tsx'
import { Summary } from './parts.tsx'
import { useNow } from './useNow.ts'

/**
 * The decision panel (#50, Ali, Dec 9): beside the chat on desktop, full
 * screen on phones. A header with "‹ 2 of 3 ›" flips through the session's
 * decisions (in `decisions`' order); the whole panel below it changes, sliding
 * the way you went. The digest scrolls; the choice stays pinned at the bottom.
 * Escape closes it.
 */
export default function DecisionPanel({
  decisions,
  selectedId,
  onSelect,
  stopped,
  answeringFor,
  lockedFor = () => null,
  hostName,
  onClose,
}: {
  decisions: Decision[]
  selectedId: string
  onSelect: (id: string) => void
  stopped: boolean
  answeringFor: (decision: Decision) => Answering | undefined
  /** #71: why this viewer can't answer it (the host turned that off), or null. */
  lockedFor?: (decision: Decision) => string | null
  /** The session's host, for a host's note (#11). */
  hostName: string | null
  onClose: () => void
}) {
  const index = decisions.findIndex((d) => d.id === selectedId)
  const decision = decisions[index]
  const reduced = useReducedMotion()
  // Which way the last flip went: 1 forward, -1 back.
  const [direction, setDirection] = useState(1)
  const flip = (step: 1 | -1) => {
    const next = decisions[index + step]
    if (!next) return
    setDirection(step)
    onSelect(next.id)
  }

  // Focus the question when the panel opens, so keyboard and screen-reader
  // users land in it (#50 review). Flipping keeps focus on the arrows.
  const root = useRef<HTMLElement>(null)
  useEffect(() => {
    root.current?.querySelector<HTMLElement>('[data-question]')?.focus({ preventScroll: true })
  }, [])

  // Escape closes (or, in a text field, leaves it); ← and → flip while focus
  // is in the panel, except in a text field (#50 review).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // The target can be the window itself, which isn't an element.
      const target = event.target instanceof HTMLElement ? event.target : null
      const typing = target?.closest('input, textarea, [contenteditable]') ?? null
      if (event.key === 'Escape') {
        // #100: Escape in the file panel is the file panel's.
        if (target?.closest('[data-file-panel]')) return
        // In a text field, Escape only leaves it, so a half-written answer
        // isn't lost; a second Escape closes the panel (#50 audit).
        if (typing instanceof HTMLElement) typing.blur()
        else onClose()
        return
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
      if (!target || !root.current?.contains(target) || typing) return
      event.preventDefault()
      flip(event.key === 'ArrowRight' ? 1 : -1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  if (!decision) return null
  return (
    <section ref={root} aria-label="Decision" data-panel className="flex h-full flex-col bg-surface">
      {/* Tinted like the top bar beside it, with its title in Pool (#89). */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-brand-wash px-5">
        <div className="flex items-center gap-3">
          <p className="text-sm font-medium text-brand-text">{kindName(decision.kind)?.title ?? 'Decision'}</p>
          {decisions.length > 1 && (
            <div className="flex items-center gap-1">
              <FlipButton label="Previous decision" disabled={index === 0} onClick={() => flip(-1)} path="M15 6l-6 6 6 6" />
              {/* Read out with the question, so flipping says where you landed. */}
              <p aria-live="polite" className="min-w-12 text-center text-sm text-muted tabular-nums">
                <span>
                  {index + 1} of {decisions.length}
                </span>
                <span className="sr-only">: {decision.question.replaceAll('`', '')}</span>
              </p>
              <FlipButton
                label="Next decision"
                disabled={index === decisions.length - 1}
                onClick={() => flip(1)}
                path="M9 6l6 6-6 6"
              />
            </div>
          )}
        </div>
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
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <AnimatePresence initial={false} custom={direction}>
          <motion.div
            key={decision.id}
            custom={direction}
            variants={{
              enter: (dir: number) => ({ x: dir * 32, opacity: 0 }),
              center: { x: 0, opacity: 1 },
              exit: (dir: number) => ({ x: dir * -32, opacity: 0 }),
            }}
            initial="enter"
            animate="center"
            exit="exit"
            transition={{ duration: reduced ? 0 : 0.2, ease: 'easeOut' }}
            className="absolute inset-0 flex flex-col"
          >
            <DecisionView
              decision={decision}
              stopped={stopped}
              answering={answeringFor(decision)}
              locked={lockedFor(decision)}
              hostName={hostName}
            />
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  )
}

/**
 * A flip arrow. At the end it's marked unavailable rather than disabled, so a
 * keyboard user's focus stays on it instead of falling back to the page
 * (#50 review).
 */
function FlipButton({ label, disabled, onClick, path }: { label: string; disabled: boolean; onClick: () => void; path: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled}
      onClick={disabled ? undefined : onClick}
      className="flex size-8 items-center justify-center rounded-control text-brand-text transition-colors duration-150 hover:bg-brand-soft aria-disabled:cursor-not-allowed aria-disabled:text-muted aria-disabled:opacity-40 aria-disabled:hover:bg-transparent"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={path} />
      </svg>
    </button>
  )
}

/** One decision: its digest scrolling, its choice pinned at the bottom. */
function DecisionView({
  decision,
  stopped,
  answering,
  locked,
  hostName,
}: {
  decision: Decision
  stopped: boolean
  answering?: Answering
  locked: string | null
  hostName: string | null
}) {
  // The tray takes at most 40% of a phone's height (60% on desktop), so the
  // brief above it, the host's note included, stays readable.
  // Picking an option, or Approve or Deny, opens the note form below. The
  // tray then grows smoothly to fit the form, no taller, up to that cap, and
  // scrolls down to it (Ali, Dec 9 for approve or deny; Dec 10 for options,
  // which used to keep their height and jumped up then back down).
  const tray = useRef<HTMLDivElement>(null)
  // The tray's height: null follows its content; a pair grows it from the
  // first to the second, then holds it. Explicit keyframes, since motion
  // would start from the height it last knew ("auto": the full height).
  const [size, setSize] = useState<[number, number] | null>(null)
  // The height the tray was pinned at, waiting to be measured; `growing`
  // re-renders this view for it (picking an option re-renders only the controls).
  const pinned = useRef<number | null>(null)
  const [growing, setGrowing] = useState(false)
  const reduced = useReducedMotion()
  // A closed approval or question has nothing left to choose: its status
  // line says how it went, so no tray (Ali, Dec 9).
  const now = useNow(5_000)
  const noChoice = fromClaudeCode(decision.kind) && !awaitingAnswer(decision, now)
  const onFormToggle = (opening: boolean) => {
    if (!opening) return setSize(null)
    const el = tray.current
    if (!el) return
    // Pin the tray at its height now, before the form renders, and change
    // nothing motion sees until it's measured: motion only applies a height a
    // frame later, so the form showed at full height first, then the tray
    // snapped back (#17, Ali, Dec 10).
    pinned.current = el.offsetHeight
    el.style.height = `${pinned.current}px`
    setGrowing(true)
  }
  // Once the form is in, measure the height it needs (max-h still caps it),
  // then grow from the pinned height to that. Before paint, so the form never
  // shows in a tray of the wrong height.
  useLayoutEffect(() => {
    const el = tray.current
    const from = pinned.current
    if (!growing || from === null || !el) return
    pinned.current = null
    el.style.height = 'auto'
    const fits = el.offsetHeight
    el.style.height = `${from}px`
    setGrowing(false)
    setSize([from, fits])
  }, [growing])

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
        {/* A brief names no one: Claude picked its role, and nobody was sent
            it (#88). The header already says Decision. */}
        {fromClaudeCode(decision.kind) && <p className="text-sm text-muted">The host's Claude Code is asking</p>}
        <h2
          data-question
          tabIndex={-1}
          className="mt-1 text-xl font-semibold text-pretty break-words outline-none"
        >
          <Summary text={decision.question} />
        </h2>
        <div className="mt-3">
          <DigestInfo decision={decision} stopped={stopped} hostName={hostName} />
        </div>
      </div>
      {!noChoice && (
        <motion.div
          ref={tray}
          initial={false}
          animate={{ height: size ?? 'auto' }}
          transition={{ duration: reduced ? 0 : 0.25, ease: 'easeOut' }}
          className="flex max-h-[40%] shrink-0 flex-col overflow-hidden rounded-t-card border-x border-t border-border-strong bg-background lg:max-h-[60%]"
        >
          <DecisionControls decision={decision} stopped={stopped} answering={answering} locked={locked} onFormToggle={onFormToggle} />
        </motion.div>
      )}
    </>
  )
}
