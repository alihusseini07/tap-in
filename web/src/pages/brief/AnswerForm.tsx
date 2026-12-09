import { useState, type FormEvent } from 'react'
import type { AnswerFailure, AnswerResult } from '../../lib/answer.ts'

/** How the brief answers (#10): passed in by the page, so Brief stays plain props. */
export interface Answering {
  /** The browser has no remembered name: ask for one before sending. */
  needsName: boolean
  send: (answer: string, note: string, name: string | null) => Promise<AnswerResult>
}

const FAILURES: Record<AnswerFailure, string> = {
  taken: 'Someone already answered this decision.',
  stopped: "The host stopped sharing, so this answer can't be sent.",
  'note-too-long': 'The note is too long: 2,000 characters at most.',
  invalid: "That choice isn't one of the options any more. Reload the page.",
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
  onSent,
}: {
  /** What's sent: an option's label, `approve` or `reject`. */
  answer: string
  /** What the button says: "Send: <label>". */
  label: string
  answering: Answering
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
    <form onSubmit={submit} className="space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
      {answering.needsName && (
        <label className="block">
          <span className="text-sm font-medium">Your name</span>
          <input
            className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2"
            value={name}
            maxLength={60}
            autoComplete="name"
            placeholder="So everyone knows who answered"
            onChange={(event) => setName(event.target.value)}
          />
        </label>
      )}
      <label className="block">
        <span className="text-sm font-medium">Note for Claude (optional)</span>
        <textarea
          className="mt-1 block w-full rounded-md border border-slate-300 bg-white px-3 py-2"
          rows={3}
          maxLength={2000}
          value={note}
          placeholder="Anything Claude should know with your answer"
          onChange={(event) => setNote(event.target.value)}
        />
      </label>
      {failure && (
        <p role="alert" className="text-sm font-medium text-rose-700">
          {FAILURES[failure]}
        </p>
      )}
      <button
        type="submit"
        disabled={!ready}
        className="w-full rounded-md bg-indigo-600 px-4 py-2.5 font-semibold break-words text-white disabled:bg-slate-300"
      >
        {sending ? 'Sending…' : `Send: ${label}`}
      </button>
      <p className="text-xs text-slate-500">Answers are final: Claude gets it at its next step.</p>
    </form>
  )
}
