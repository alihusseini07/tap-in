import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState, type RefObject } from 'react'
import { decisionStatus } from '../../lib/brief.ts'
import { Dot } from '../brief/Digest.tsx'
import { Initials } from '../session/Avatar.tsx'
import { DECISIONS, HOST, PHASE_MS, PHASES, reached, viewFor, type Phase, type SceneDecision } from './scene.ts'
import ClaudeCode from './ClaudeCode.tsx'

/**
 * The homepage's picture (#91; Ali, Dec 12: one surface, simple, looping,
 * starting in Claude Code). One view at a time, for each teammate:
 * - Sam's Claude Code: Sam's request, Claude working until it needs a call
 *   that isn't Sam's, and Sam sending it with `/tap-in:ask-teammate <name>`;
 * - the teammate's screen: the brief on Tap In, and one tap;
 * - Sam's Claude Code: what Claude did meanwhile, the answer arriving, and
 *   Claude carrying on.
 *
 * Then the next teammate, round and round: a designer, an architect, a team
 * lead. A line above says whose screen it is.
 *
 * It plays only while it's on screen. Under reduced motion it shows the
 * first one finished, still. The picture is hidden from screen readers and
 * inert; a sentence says what it shows.
 */
export default function DecisionLoop() {
  const box = useRef<HTMLDivElement>(null)
  const { index, phase } = useLoop(box)
  const decision = DECISIONS[index]
  const view = viewFor(phase)

  return (
    <div className="mx-auto w-full max-w-lg">
      <p className="sr-only">
        A short animation: in Claude Code, Sam asks Claude for a feature. Claude needs a design decision, so Sam sends it
        to the designer with /tap-in:ask-teammate. The designer answers with one tap on Tap In, and the answer arrives
        in Claude Code while Claude keeps working. Then the same for an architect and a team lead.
      </p>
      <div ref={box} aria-hidden inert className="select-none">
        {/* Whose screen it is. */}
        <div className="mb-3 h-5">
          <AnimatePresence mode="wait" initial={false}>
            <motion.p
              key={`${index}-${view}`}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="flex items-center gap-2 text-sm text-muted"
            >
              {view === 'claude-code' ? (
                <>
                  <span className="size-2 rounded-full bg-claude" />
                  {HOST}, in Claude Code
                </>
              ) : (
                <>
                  <span className="size-2 rounded-full bg-brand" />
                  {decision.teammate}, the {decision.role}, on Tap In
                </>
              )}
            </motion.p>
          </AnimatePresence>
        </div>

        {/* Both views stay put, one shown at a time: the one leaving fades out
            before the other fades in, so they never overlap. */}
        <div className="relative h-[22rem]">
          <motion.div initial={false} animate={view === 'claude-code' ? SHOWN : HIDDEN} className="absolute inset-0">
            <ClaudeCode key={index} decision={decision} phase={phase} />
          </motion.div>
          <motion.div initial={false} animate={view === 'teammate' ? SHOWN : HIDDEN} className="absolute inset-0">
            <Brief decision={decision} phase={phase} />
          </motion.div>
        </div>

        {/* Whose turn it is, round the loop. */}
        <ol className="mt-5 flex items-center justify-center gap-5 text-sm">
          {DECISIONS.map((d, i) => (
            <li
              key={d.role}
              className={`flex items-center gap-2 transition-colors duration-300 ${i === index ? 'text-foreground' : 'text-subtle'}`}
            >
              <span className={`size-1.5 rounded-full transition-colors duration-300 ${i === index ? 'bg-brand' : 'bg-fill-strong'}`} />
              {d.role.charAt(0).toUpperCase() + d.role.slice(1)}
            </li>
          ))}
        </ol>
      </div>
    </div>
  )
}

/** The view in front, fading in once the other has gone; and the one behind. */
const SHOWN = { opacity: 1, scale: 1, transition: { duration: 0.3, ease: 'easeOut', delay: 0.25 } } as const
const HIDDEN = { opacity: 0, scale: 0.98, transition: { duration: 0.2, ease: 'easeOut' } } as const

/** The decision brief, as the teammate sees it once they open the link. */
function Brief({ decision, phase }: { decision: SceneDecision; phase: Phase }) {
  const answered = reached(phase, 'answered')
  // The live page's own status line (brief.ts), so the words match the product.
  const status = decisionStatus(
    {
      status: answered ? 'answered' : 'open',
      blocking: false,
      deadline: null,
      answer: answered ? decision.answer : null,
      answered_by: answered ? decision.teammate : null,
      recommendation: decision.recommended,
      delivered_at: null,
    },
    0,
  )
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-card border border-border-strong bg-surface shadow-xl">
      <div className="flex h-9 shrink-0 items-center justify-between gap-3 border-b border-border bg-brand-wash px-4 text-xs">
        <span className="truncate text-muted">Tap In · sent to you</span>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2 py-0.5 font-medium text-success-text">
          <span className="size-1.5 rounded-full bg-success" />
          Live
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-4 p-5">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted">
            From {HOST}’s session, for the {decision.role}
          </p>
          <span className="flex shrink-0 items-center gap-2 text-sm font-medium">
            <Initials name={decision.teammate} small />
            {decision.teammate}
          </span>
        </div>
        <p className="text-xl font-semibold text-balance">{decision.brief}</p>
        <ol className="space-y-2">
          {decision.options.map((option) => {
            const chosen = answered && option === decision.answer
            return (
              <li
                key={option}
                className={`relative flex items-center justify-between gap-3 overflow-hidden rounded-control border px-4 py-3 transition-colors duration-200 ${
                  chosen ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-border-strong bg-background'
                }`}
              >
                <span className="font-medium">{option}</span>
                <span className="flex items-center gap-2">
                  {option === decision.recommended && <span className="text-xs text-muted">Claude’s pick</span>}
                  {chosen && (
                    <svg aria-hidden viewBox="0 0 16 16" className="size-4 text-brand-text" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
                      <path d="M3.5 8.5l3 3 6-7" />
                    </svg>
                  )}
                </span>
                {/* The tap: a drop of Pool spreading from it. */}
                <AnimatePresence>
                  {option === decision.answer && phase === 'answered' && (
                    <motion.span
                      key="tap"
                      initial={{ scale: 0, opacity: 0.5 }}
                      animate={{ scale: 14, opacity: 0 }}
                      transition={{ duration: 0.7, ease: 'easeOut' }}
                      className="pointer-events-none absolute top-1/2 left-1/2 -mt-2 -ml-2 size-4 rounded-full bg-brand"
                    />
                  )}
                </AnimatePresence>
              </li>
            )
          })}
        </ol>
        <p className="mt-auto flex items-baseline gap-2 text-sm text-muted">
          <span className="relative -top-px">
            <Dot tone={status.tone} />
          </span>
          {status.text}
        </p>
      </div>
    </div>
  )
}

type LoopState = { index: number; phase: Phase }

/**
 * Where the loop is: which decision, and which phase of it. It moves on only
 * while the picture is on screen, and pauses when it's scrolled away.
 * Reduced motion, or a browser that can't tell what's on screen (tests): the
 * first decision, finished, still.
 */
function useLoop(box: RefObject<HTMLDivElement | null>): LoopState {
  const reduced = useReducedMotion() ?? false
  const canWatch = typeof IntersectionObserver !== 'undefined'
  const [onScreen, setOnScreen] = useState(false)
  const [state, setState] = useState<LoopState>({ index: 0, phase: PHASES[0] })

  useEffect(() => {
    const el = box.current
    if (!el || !canWatch || reduced) return
    const watcher = new IntersectionObserver(([seen]) => setOnScreen(seen?.isIntersecting ?? false), { threshold: 0.3 })
    watcher.observe(el)
    return () => watcher.disconnect()
  }, [box, canWatch, reduced])

  useEffect(() => {
    if (!onScreen) return
    const timer = setTimeout(() => {
      setState(({ index, phase }) => {
        const next = PHASES.indexOf(phase) + 1
        return next < PHASES.length
          ? { index, phase: PHASES[next] }
          : { index: (index + 1) % DECISIONS.length, phase: PHASES[0] }
      })
    }, PHASE_MS[state.phase])
    return () => clearTimeout(timer)
  }, [onScreen, state])

  return reduced || !canWatch ? { index: 0, phase: 'moving' } : state
}
