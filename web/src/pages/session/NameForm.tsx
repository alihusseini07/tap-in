import { useState, type FormEvent } from 'react'
import Layout from '../Layout.tsx'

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
            className="mt-1 block w-full rounded-control border border-border-input bg-surface px-3 py-2 text-base placeholder:text-subtle"
            value={value}
            maxLength={60}
            autoFocus
            // A display name, not a login: keep password managers out of it.
            autoComplete="off"
            data-1p-ignore
            data-lpignore="true"
            name="display-name"
            placeholder="So others know who's watching…"
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <button type="submit" className="rounded-control bg-accent px-4 py-2 font-semibold text-accent-foreground hover:bg-accent-hover">
          Join
        </button>
        <p className="text-sm text-muted">Leave it blank to join as Guest.</p>
      </form>
    </Layout>
  )
}
