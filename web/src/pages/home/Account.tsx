import type { SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useState, type FormEvent } from 'react'
import { NAME_MAX, setAccountName, signOut, type Account as AccountInfo } from '../../lib/account.ts'
import type { Database } from '../../lib/database.types.ts'
import { NAME_KEY } from '../connection.tsx'
import ConnectCode from './ConnectCode.tsx'
import Devices from './Devices.tsx'
import { primaryButton, quietButton, textInput } from './styles.ts'

/** The signed-in account page (#59): its name, its linked Claude Code, and signing out. */
export default function Account({
  client,
  account,
  notice,
  onChange,
  onSignOut,
}: {
  client: SupabaseClient<Database>
  account: AccountInfo
  /** A one-time line about what just happened, e.g. the joins that came along. */
  notice: string | null
  onChange: () => Promise<void>
  onSignOut: () => void
}) {
  // Bumped when the page links a Claude Code, so the list loads again.
  const [linked, setLinked] = useState(0)
  const reloadDevices = useCallback(() => setLinked((n) => n + 1), [])
  return (
    <div className="space-y-10">
      <div className="space-y-2">
        <p className="text-muted">
          Signed in as <span className="font-medium break-words text-foreground">{account.email}</span>
        </p>
        <p role="status" className="text-pretty">
          {notice}
        </p>
      </div>

      <section aria-labelledby="name-heading" className="space-y-3">
        <h2 id="name-heading" className="text-lg font-semibold">
          Your name
        </h2>
        <NameField client={client} name={account.name} onSaved={onChange} />
      </section>

      <section aria-labelledby="claude-code-heading" className="space-y-3">
        <h2 id="claude-code-heading" className="text-lg font-semibold">
          Claude Code
        </h2>
        <p className="text-pretty text-muted">
          Sessions you share from a linked Claude Code show your name as the host.
        </p>
        <Devices key={linked} client={client} />
        <ConnectCode client={client} onConnected={reloadDevices} />
      </section>

      <section className="space-y-2 border-t border-border pt-6">
        <button
          type="button"
          className={`${quietButton} -ml-3`}
          onClick={() => {
            void signOut(client).then(onSignOut)
          }}
        >
          Sign out
        </button>
        <p className="text-sm text-subtle">Links you open still work without an account.</p>
      </section>
    </div>
  )
}

/** The account's name: shown with Change, or a form when it has none yet or is being changed. */
function NameField({
  client,
  name,
  onSaved,
}: {
  client: SupabaseClient<Database>
  name: string | null
  onSaved: () => Promise<void>
}) {
  // The form shows while the account has no name, or while it's being
  // changed. Derived, not kept: the name can arrive after the page first loads
  // (a sign-in link finishes moving the joins after it).
  const [changing, setChanging] = useState(false)
  const editing = changing || name === null
  const [value, setValue] = useState(name ?? localStorage.getItem(NAME_KEY) ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // After Save or Cancel, focus goes back to Change rather than the page.
  const [returnFocus, setReturnFocus] = useState(false)
  const close = () => {
    setChanging(false)
    setReturnFocus(true)
  }

  if (!editing && name) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <p className="min-w-0 font-medium break-words">{name}</p>
        <button
          type="button"
          ref={(button) => {
            if (button && returnFocus) {
              button.focus()
              setReturnFocus(false)
            }
          }}
          className={quietButton}
          onClick={() => {
            setValue(name)
            setChanging(true)
          }}
        >
          Change
        </button>
      </div>
    )
  }

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const result = await setAccountName(client, value)
    setBusy(false)
    if (!result.ok) {
      setError(
        result.reason === 'invalid'
          ? `Use 1 to ${NAME_MAX} characters.`
          : result.reason === 'signed-out'
            ? 'You were signed out. Sign in again to change your name.'
            : "Couldn't save your name. Check your connection and try again.",
      )
      return
    }
    localStorage.setItem(NAME_KEY, value.trim())
    close()
    await onSaved()
  }

  return (
    <form onSubmit={save} className="space-y-3">
      {name === null && <p className="text-pretty text-muted">What should teammates see when you watch or answer?</p>}
      <label className="block">
        <span className="sr-only">Your name</span>
        <input
          className={textInput}
          name="display-name"
          autoComplete="name"
          maxLength={NAME_MAX}
          value={value}
          autoFocus={name !== null}
          placeholder="Your name"
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? 'name-error' : undefined}
          onChange={(event) => setValue(event.target.value)}
        />
      </label>
      {error && (
        <p id="name-error" role="alert" className="text-sm font-medium text-danger-text">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy} className={primaryButton}>
          {busy ? 'Saving…' : 'Save name'}
        </button>
        {name !== null && (
          <button type="button" disabled={busy} className={quietButton} onClick={close}>
            Cancel
          </button>
        )}
      </div>
    </form>
  )
}
