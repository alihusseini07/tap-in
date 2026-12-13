import { useState, type FormEvent } from 'react'
import Layout from '../Layout.tsx'
import { primaryButton, textInput } from '../ui/styles.ts'

/**
 * Only with a mouse or trackpad: on a phone, focusing the field opens the
 * keyboard over half the page before the viewer has read it (#87 review).
 * matchMedia is missing in jsdom (tests), hence the `?.`.
 */
const finePointer = () => window.matchMedia?.('(pointer: fine)').matches ?? false

/** Asks a viewer of the live session for a name before joining (#13). */
export default function NameForm({ initial, onJoin }: { initial: string; onJoin: (name: string) => void }) {
  const [value, setValue] = useState(initial)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    // Blank means Guest. Send it as "Guest", not "": join_session keeps a
    // browser's earlier name when given a blank one.
    onJoin(value.trim() || 'Guest')
  }
  return (
    <Layout title="Join the live session">
      <form onSubmit={submit} className="space-y-3">
        <label className="block">
          <span className="text-sm font-medium">Your name</span>
          <input
            className={textInput}
            value={value}
            maxLength={60}
            autoFocus={finePointer()}
            // A display name, not a login: keep password managers out of it.
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            name="display-name"
            placeholder="So others know who's watching…"
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <button type="submit" className={primaryButton}>
          Join
        </button>
        <p className="text-sm text-muted">Leave it blank to join as Guest.</p>
      </form>
    </Layout>
  )
}
