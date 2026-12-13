import { useState, type FormEvent } from 'react'
import type { AnswerFailure, AnswerResult } from '../../lib/answer.ts'

/** How the brief answers (#10): passed in by the page, so Brief stays plain props. */
export interface Answering {
  /** The browser has no remembered name: ask for one before sending. */
  needsName: boolean
  /** An option's label, `approve` or `reject`; for Claude's question (#17), the picked labels. */
  send: (answer: string | string[], note: string, name: string | null) => Promise<AnswerResult>
}

const FAILURES: Record<AnswerFailure, string> = {
  taken: 'Someone already answered this decision.',
  stopped: "The host stopped sharing, so this answer can't be sent.",
  'note-too-long': 'The note is too long: 2,000 characters at most.',
  invalid: "That choice isn't one of the options any more. Reload the page.",
  off: 'The host just turned off answering this from the page. They answer it in their terminal.',
  failed: "Couldn't send the answer. Check your connection and try again.",
}

/**
 * The confirm step under a chosen answer (Ali, Dec 9: tap, then confirm,
 * since answers are final): an optional note, a name if the browser has
 * none, and Send.
 */
export default function AnswerForm({
  answer,
  label,
  answering,
  finePrint = 'Answers are final: Claude gets it at its next step.',
  onSent,
}: {
  /** What's sent: an option's label, `approve` or `reject`; for Claude's question (#17), the picked labels. */
  answer: string | string[]
  /** What the button says: "Send: <label>". */
  label: string
  answering: Answering
  /** The line under Send; an approval's answer reaches Claude Code at once (#16). */
  finePrint?: string
  onSent: () => void
}) {
  const [note, setNote] = useState('')
  const [name, setName] = useState('')
  const [sending, setSending] = useState(false)
  const [failure, setFailure] = useState<AnswerFailure | null>(null)
  const ready = !sending && (!answering.needsName || name.trim() !== '')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!ready) return
    setSending(true)
    setFailure(null)
    const result = await answering.send(answer, note, answering.needsName ? name : null)
    setSending(false)
    if (result.ok) onSent()
    else setFailure(result.reason)
  }

  return (
    <form onSubmit={submit} className="space-y-4 rounded-card border border-border bg-surface p-4">
      {answering.needsName && (
        <label className="block">
          <span className="text-sm font-medium text-foreground">Your name</span>
          <input
            className="mt-1.5 block w-full rounded-control border border-border-input bg-background px-3 py-2 text-base placeholder:text-subtle"
            value={name}
            maxLength={60}
            autoComplete="name"
            name="name"
            placeholder="So everyone knows who answered…"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
      )}
      <label className="block">
        <span className="text-sm font-medium text-foreground">Note for Claude <span className="font-normal text-subtle">(optional)</span></span>
        <textarea
          className="mt-1.5 block w-full rounded-control border border-border-input bg-background px-3 py-2 text-base placeholder:text-subtle"
          rows={3}
          maxLength={2000}
          value={note}
          name="note"
          placeholder="Anything Claude should know with your answer…"
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {failure && (
        <p role="alert" className="text-sm font-medium text-danger-text">
          {FAILURES[failure]}
        </p>
      )}
      <button
        type="submit"
        disabled={!ready}
        className="min-h-11 w-full rounded-control bg-accent px-4 py-2.5 font-medium break-words text-accent-foreground transition-colors duration-150 hover:bg-accent-hover disabled:cursor-not-allowed disabled:bg-fill-strong disabled:text-subtle"
      >
        {sending ? 'Sending…' : `Send: ${label}`}
      </button>
      <p className="text-xs text-subtle">{finePrint}</p>
    </form>
  )
}
