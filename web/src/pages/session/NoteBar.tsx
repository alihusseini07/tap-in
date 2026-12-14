import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { hostOnlyCommand, leadingCommand, type Skill } from '../../lib/skills.ts'
import { STEER_MAX, type SteerFailure, type SteerResult } from '../../lib/steer.ts'
import { accentFill } from '../ui/styles.ts'

const FAILURES: Record<SteerFailure, string> = {
  empty: 'Write a note first.',
  'too-long': 'Notes can be up to 2,000 characters. Shorten it and send again.',
  stopped: "The host stopped sharing, so notes can't reach Claude any more.",
  'not-a-skill': "That skill isn't one of this project's any more. Pick another, or send a note.",
  off: 'The host just turned off notes to Claude from this page.',
  failed: "Couldn't send your note. Check your connection and try again.",
}

/** The note box's id: where the new-ask banner hands focus back when it goes (#80). */
export const NOTE_BOX_ID = 'note-to-claude'
/** The count shows once a note gets near the limit. */
const COUNT_FROM = STEER_MAX - 200

/**
 * The note box at the bottom of the live page (#14): a viewer's note to
 * Claude. It reaches Claude at its next step, or wakes it if it's idle (#78),
 * labelled as theirs, not the host's. A viewer with no name yet (from a /d/
 * link) gives one here first.
 *
 * #78: a viewer can also ask Claude to run one of the project's skills: the
 * "/" button lists them, and typing `/name` picks one too. Claude runs it
 * when it fits the host's task. Anything else typed as a command (`/clear`,
 * `/tap-in:collaborate`) can't be sent: only the host runs those.
 */
export default function NoteBar({
  stopped,
  off = false,
  needsName,
  skills,
  send,
}: {
  /** The host stopped sharing: nothing can be sent. */
  stopped: boolean
  /**
   * #71: the host turned off notes from the page. The bar then says so
   * instead of offering a box that would fail.
   */
  off?: boolean
  /** The browser has no name yet: ask for one before sending. */
  needsName: boolean
  /** The project's skills Claude may run, from the session (#78). */
  skills: readonly Skill[]
  /** Sends the note (or a skill request), with the name given here when one was asked for. */
  send: (body: string, name: string | null, skill: string | null) => Promise<SteerResult>
}) {
  const [body, setBody] = useState('')
  const [name, setName] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  // The skill list: from the / button, or a lone "/" typed in an empty box (Ali, Dec 10).
  const [listOpen, setListOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<SteerFailure | null>(null)
  const [sent, setSent] = useState<string | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const hintId = useId()
  const listId = useId()

  // A note typed as `/name …`: one of the project's skills, or a command only the host can run.
  const typed = picked ? null : leadingCommand(body)
  const typedSkill = typed && skills.some((s) => s.name === typed.name) ? typed.name : null
  const hostOnly = typed && !typedSkill && hostOnlyCommand(typed) ? typed.name : null
  const skill = picked ?? typedSkill
  const note = typedSkill ? (typed?.rest ?? '') : body

  const length = note.trim().length
  const ready =
    !stopped && !sending && !hostOnly && note.trim() !== '/' && (length > 0 || skill !== null) && length <= STEER_MAX && (!needsName || name.trim() !== '')
  // Why Send is off once something is written (#87, from #14's review): it used to just go grey.
  const started = length > 0 || skill !== null
  const blocked =
    stopped || sending || hostOnly || !started
      ? null
      : length > STEER_MAX
        ? `Shorten it to ${STEER_MAX.toLocaleString('en-US')} characters to send it.`
        : needsName && name.trim() === ''
          ? 'Add your name above to send it.'
          : null

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!ready) return
    setSending(true)
    setFailure(null)
    const result = await send(note, needsName ? name : null, skill)
    setSending(false)
    if (result.ok) {
      setBody('')
      setPicked(null)
      setSent(skill ? `Asked Claude to run ${skill}.` : 'Note sent.')
      box.current?.focus()
    } else {
      setFailure(result.reason)
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter sends, Shift+Enter is a new line; never mid-composition (IME).
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
    // Backspace in an empty box takes the picked skill off.
    if (event.key === 'Backspace' && picked && body === '') setPicked(null)
    // From a typed "/", the down arrow moves into the list.
    if (event.key === 'ArrowDown' && listOpen) {
      event.preventDefault()
      document.querySelector<HTMLButtonElement>(`#${CSS.escape(listId)} li button`)?.focus()
    }
  }

  const pick = (chosen: string) => {
    setPicked(chosen)
    setFailure(null)
    // A typed `/name` becomes the pick; the rest stays as the note. A lone "/" goes.
    if (typed) setBody(typed.rest)
    else if (body.trim() === '/') setBody('')
    box.current?.focus()
  }

  // #71: no box when notes are off; one line where it would be. Once
  // sharing stops, the stopped box says so instead.
  // Read out when it changes under an open page (role="status"); a note
  // being written then stays, as text to copy (clean-ui review).
  if (off && !stopped) {
    return (
      <div className="shrink-0 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-10">
        <div className="space-y-2 rounded-card border border-border px-4 py-3">
          <p role="status" className="flex items-center justify-center gap-2 text-center text-sm text-pretty text-muted">
            <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0 text-subtle" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="5" y="11" width="14" height="9" rx="2" />
              <path d="M8 11V8a4 4 0 0 1 8 0v3" />
            </svg>
            The host turned off notes to Claude from this page.
          </p>
          {body.trim() !== '' && (
            <div className="border-t border-border pt-2">
              <p className="text-xs text-subtle">Your note wasn't sent. Copy it if you want to keep it:</p>
              <p className="mt-1 max-h-24 overflow-y-auto text-sm break-words whitespace-pre-wrap select-all">{body}</p>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="shrink-0 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-10">
      <form aria-label="Send Claude a note" onSubmit={submit}>
        {/* Only once they start a note, so it never sits beside the answer form's own name field unasked. */}
        {needsName && !stopped && (body.trim() !== '' || picked) && (
          <label className="mb-2 flex items-center gap-3 px-1">
            <span className="text-sm text-muted">Your name</span>
            <input
              className="min-h-10 w-full max-w-56 rounded-control border border-border-input bg-background px-3 py-1.5 text-base placeholder:text-subtle"
              value={name}
              autoComplete="name"
              name="name"
              maxLength={60}
              placeholder="e.g. Maya"
              spellCheck={false}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
        )}
        {/* A command only the host can run: said right above the box, where the eye is (Ali, Dec 10). */}
        {hostOnly && !failure && (
          <p id={hintId} className="mb-2 px-1 text-sm font-medium text-pretty text-attention-text">
            Only the host can run <code className="font-mono">/{hostOnly}</code>, in their terminal.
            {skills.length > 0 ? " To ask Claude to run one of the project's skills, pick it with the / button." : ''}
          </p>
        )}
        {/* The box shows focus as a whole: the textarea itself has no outline.
            A Pool edge, the fields' 3:1 one (WCAG 1.4.11), and caret (#89). */}
        <div className="rounded-card border border-border-input bg-surface p-2 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-ring">
          {skill && (
            <div className="flex items-center gap-2 px-2 pt-1 pb-0.5">
              <span className="flex min-w-0 items-center gap-1.5 rounded-full border border-border bg-fill py-1 pr-1 pl-3 text-sm">
                <span className="text-muted">Run</span>
                <code className="min-w-0 truncate font-mono text-foreground">{skill}</code>
                {picked && (
                  <button
                    type="button"
                    aria-label={`Don't run ${skill}`}
                    onClick={() => {
                      setPicked(null)
                      box.current?.focus()
                    }}
                    className="relative flex size-6 shrink-0 items-center justify-center rounded-full text-muted transition-colors duration-150 after:absolute after:-inset-2.5 hover:bg-fill-strong hover:text-foreground"
                  >
                    <svg aria-hidden viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                      <path d="M6 6l12 12M18 6L6 18" />
                    </svg>
                  </button>
                )}
              </span>
            </div>
          )}
          <div className="flex items-end gap-2">
            {skills.length > 0 && !stopped ? (
              <SkillMenu skills={skills} picked={skill} onPick={pick} open={listOpen} setOpen={setListOpen} listId={listId} />
            ) : (
              <span aria-hidden className="w-2" />
            )}
            <textarea
              id={NOTE_BOX_ID}
              ref={box}
              value={body}
              disabled={stopped}
              rows={1}
              aria-label={skill ? `Note with ${skill} (optional)` : 'Note to Claude'}
              aria-describedby={hintId}
              placeholder={stopped ? 'Sharing stopped' : skill ? 'Add a note (optional)…' : 'Send Claude a note…'}
              onChange={(event) => {
                const value = event.target.value
                // A lone "/" in an empty box opens the skill list; typing on closes it.
                if (skills.length > 0 && !picked) {
                  if (value === '/' && body === '') setListOpen(true)
                  else if (listOpen && value !== '/') setListOpen(false)
                }
                setBody(value)
                setSent(null)
                setFailure(null)
              }}
              onKeyDown={onKeyDown}
              className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-base caret-brand outline-none placeholder:text-subtle disabled:cursor-not-allowed"
            />
            <button
              type="submit"
              disabled={!ready}
              aria-busy={sending || undefined}
              aria-label={sending ? 'Sending' : skill ? `Ask Claude to run ${skill}` : 'Send note'}
              className={`flex size-11 shrink-0 items-center justify-center rounded-control ${accentFill} disabled:bg-fill-strong disabled:text-subtle ${sending ? 'disabled:cursor-progress' : 'disabled:cursor-not-allowed'}`}
            >
              {sending ? (
                // While it sends (#87): a turning arc, still under reduced motion.
                <svg aria-hidden viewBox="0 0 24 24" className="size-4 animate-spin" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <path d="M12 3a9 9 0 1 0 9 9" />
                </svg>
              ) : (
                <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 19V5M6 11l6-6 6 6" />
                </svg>
              )}
            </button>
          </div>
        </div>
        {/* The error, the command note above or the hint, whichever shows, describes the box (hintId). */}
        <div className="mt-1.5 flex justify-center gap-3 px-1 text-center text-xs text-pretty">
          {failure ? (
            <p id={hintId} role="alert" className="font-medium text-danger-text">
              {FAILURES[failure]}
            </p>
          ) : hostOnly ? null : blocked ? (
            <p id={hintId} className="font-medium text-attention-text">
              {blocked}
            </p>
          ) : (
            <p id={hintId} className="text-subtle">
              {stopped
                ? "You can't send notes once the host stops sharing."
                : skill
                  ? "Claude runs it if it fits what the host asked for, and asks the host first if it doesn't."
                  : "Claude reads notes after its current step, or right away if it's idle. It asks the host first if one changes their plan."}
            </p>
          )}
          {!stopped && length >= COUNT_FROM && (
            <p className={`shrink-0 tabular-nums ${length > STEER_MAX ? 'font-medium text-danger-text' : 'text-subtle'}`}>
              {length.toLocaleString('en-US')} / {STEER_MAX.toLocaleString('en-US')}
            </p>
          )}
        </div>
        {/* Read out after a send (the page's own live region is for decisions and stops). */}
        <p aria-live="polite" className="sr-only">
          {sent ? `${sent} Claude reads it after its current step, or right away if it's idle.` : ''}
        </p>
      </form>
    </div>
  )
}

/**
 * The "/" button and its list of the project's skills (#78). Escape or a
 * click outside closes it, as the viewer menu does.
 */
function SkillMenu({
  skills,
  picked,
  onPick,
  open,
  setOpen,
  listId,
}: {
  skills: readonly Skill[]
  picked: string | null
  onPick: (name: string) => void
  open: boolean
  setOpen: (open: boolean | ((was: boolean) => boolean)) => void
  listId: string
}) {
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const headingId = useId()
  const reduced = useReducedMotion()

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      // The note box stays usable while the list is open from a typed "/".
      if (!root.current?.contains(event.target as Node) && !(event.target as Element).closest?.('textarea')) setOpen(false)
    }
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      // Back to the button only from inside the list; from the note box, focus stays there.
      if (root.current?.contains(document.activeElement)) button.current?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open, setOpen])

  return (
    <div ref={root} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label="Ask Claude to run a project skill"
        title="Project skills"
        onClick={() => setOpen((o) => !o)}
        className="flex size-11 items-center justify-center rounded-control border border-border-strong bg-fill font-mono text-lg text-foreground transition-colors duration-150 hover:bg-fill-strong aria-expanded:bg-fill-strong"
      >
        /
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            id={listId}
            role="group"
            aria-labelledby={headingId}
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: reduced ? 0 : 0.15, ease: 'easeOut' }}
            className="absolute bottom-full left-0 z-30 mb-3 w-[min(20rem,calc(100vw-3rem))] rounded-card border border-border bg-surface p-1.5 shadow-lg"
          >
            <div className="px-2.5 pt-1.5 pb-2">
              <p id={headingId} className="text-sm font-medium text-foreground">
                Ask Claude to run a skill
              </p>
              <p className="mt-0.5 text-xs text-muted text-pretty">This project's own skills. Claude runs one if it fits the host's task.</p>
            </div>
            <ul className="max-h-72 overflow-y-auto border-t border-border pt-1.5">
              {skills.map((s) => (
                <li key={s.name}>
                  <button
                    type="button"
                    aria-pressed={picked === s.name}
                    onClick={() => {
                      onPick(s.name)
                      setOpen(false)
                    }}
                    className="flex min-h-11 w-full flex-col items-start gap-0.5 rounded-control px-2.5 py-2 text-left transition-colors duration-150 hover:bg-fill aria-pressed:bg-fill"
                  >
                    <code className="font-mono text-sm break-all text-foreground">{s.name}</code>
                    {s.description && <span className="line-clamp-2 text-xs text-muted text-pretty">{s.description}</span>}
                  </button>
                </li>
              ))}
            </ul>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
