import { useId, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { STEER_MAX, type SteerFailure, type SteerResult } from '../../lib/steer.ts'

const FAILURES: Record<SteerFailure, string> = {
  empty: 'Write a note first.',
  'too-long': 'Notes can be up to 2,000 characters. Shorten it and send again.',
  stopped: "The host stopped sharing, so notes can't reach Claude any more.",
  failed: "Couldn't send your note. Check your connection and try again.",
}

/** The count shows once a note gets near the limit. */
const COUNT_FROM = STEER_MAX - 200

/**
 * The note box at the bottom of the live page (#14): a viewer's note to
 * Claude. It reaches Claude at its next step, labelled as theirs, not the
 * host's. A viewer with no name yet (from a /d/ link) gives one here first.
 */
export default function NoteBar({
  stopped,
  needsName,
  send,
}: {
  /** The host stopped sharing: nothing can be sent. */
  stopped: boolean
  /** The browser has no name yet: ask for one before sending. */
  needsName: boolean
  /** Sends the note, with the name given here when one was asked for. */
  send: (body: string, name: string | null) => Promise<SteerResult>
}) {
  const [body, setBody] = useState('')
  const [name, setName] = useState('')
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<SteerFailure | null>(null)
  const [sent, setSent] = useState(false)
  const box = useRef<HTMLTextAreaElement>(null)
  const hintId = useId()

  const length = body.trim().length
  const ready = !stopped && !sending && length > 0 && length <= STEER_MAX && (!needsName || name.trim() !== '')

  async function submit(event?: FormEvent) {
    event?.preventDefault()
    if (!ready) return
    setSending(true)
    setFailure(null)
    const result = await send(body, needsName ? name : null)
    setSending(false)
    if (result.ok) {
      setBody('')
      setSent(true)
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
  }

  return (
    <div className="shrink-0 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-10">
      <form aria-label="Send Claude a note" onSubmit={submit}>
        {/* Only once they start a note, so it never sits beside the answer form's own name field unasked. */}
        {needsName && !stopped && body.trim() !== '' && (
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
        {/* The box shows focus as a whole: the textarea itself has no outline. */}
        <div className="flex items-end gap-2 rounded-card border border-border bg-surface p-2 pl-4 has-[textarea:focus-visible]:outline-2 has-[textarea:focus-visible]:outline-offset-2 has-[textarea:focus-visible]:outline-ring">
          <textarea
            ref={box}
            value={body}
            disabled={stopped}
            rows={1}
            aria-label="Note to Claude"
            aria-describedby={hintId}
            placeholder={stopped ? 'Sharing stopped' : 'Send Claude a note…'}
            onChange={(event) => {
              setBody(event.target.value)
              setSent(false)
            }}
            onKeyDown={onKeyDown}
            className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none bg-transparent py-2.5 text-base outline-none placeholder:text-subtle disabled:cursor-not-allowed"
          />
          <button
            type="submit"
            disabled={!ready}
            aria-label="Send note"
            className="flex size-11 shrink-0 items-center justify-center rounded-control bg-accent text-accent-foreground transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-fill-strong disabled:text-subtle"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
          </button>
        </div>
        {/* The error or the hint, whichever shows, describes the box (hintId). */}
        <div className="mt-1.5 flex justify-center gap-3 px-1 text-center text-xs text-pretty">
          {failure ? (
            <p id={hintId} role="alert" className="font-medium text-danger-text">
              {FAILURES[failure]}
            </p>
          ) : (
            <p id={hintId} className="text-subtle">
              {stopped
                ? "You can't send notes once the host stops sharing."
                : 'Claude reads notes after its current step, and asks the host first if one changes their plan.'}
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
          {sent ? "Note sent. Claude reads it after its current step." : ''}
        </p>
      </form>
    </div>
  )
}
