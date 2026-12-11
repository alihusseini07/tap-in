import type { SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useState, type FormEvent } from 'react'
import { NAME_MAX, setAccountName, signOut, type Account as AccountInfo } from '../../lib/account.ts'
import type { Database } from '../../lib/database.types.ts'
import { NAME_KEY } from '../connection.tsx'
import { Initials } from '../session/Avatar.tsx'
import ConfirmDialog from './ConfirmDialog.tsx'
import ConnectCode from './ConnectCode.tsx'
import Devices from './Devices.tsx'
import { dangerButton, primaryButton, quietButton, secondaryButton, textInput } from './styles.ts'

/**
 * The account page (#59; Ali, Dec 10, after a Mobbin look: one column,
 * the name edited in place, connecting inline): Profile, Claude Code, and
 * signing out, as sections with soft lines between them.
 */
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
  return (
    <div className="divide-y divide-border pt-4">
      {notice && (
        <p role="status" className="pb-6 text-pretty">
          {notice}
        </p>
      )}
      <Profile client={client} account={account} onSaved={onChange} />
      <ClaudeCode client={client} />
      <SignOut client={client} onSignedOut={onSignOut} />
    </div>
  )
}

/**
 * Sign out, with a confirm first (Ali, Dec 10): a pop-up over the page.
 */
function SignOut({ client, onSignedOut }: { client: SupabaseClient<Database>; onSignedOut: () => void }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <section className="space-y-3 py-8">
      {/* A button with a red accent (Ali, Dec 10), from the danger tokens. */}
      <button type="button" className={dangerButton} aria-haspopup="dialog" onClick={() => setAsking(true)}>
        Sign out
      </button>
      <p className="text-sm text-subtle">Signs out of this browser. Links you open still work without an account.</p>
      <ConfirmDialog
        open={asking}
        title="Sign out of this browser?"
        confirmLabel={busy ? 'Signing out…' : 'Sign out'}
        cancelLabel="Stay signed in"
        busy={busy}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setBusy(true)
          void signOut(client).then(onSignedOut)
        }}
      >
        Links you open still work without an account, and you can sign in again any time.
      </ConfirmDialog>
    </section>
  )
}

/** Your name, edited in place (Save shows once it changes), and your sign-in email. */
function Profile({
  client,
  account,
  onSaved,
}: {
  client: SupabaseClient<Database>
  account: AccountInfo
  onSaved: () => Promise<void>
}) {
  const saved = account.name ?? ''
  // What's typed; null until you type, so the field follows the saved name
  // (which can arrive after the page loads). An account with no name yet
  // starts from the name this browser used.
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const value = draft ?? (account.name ?? localStorage.getItem(NAME_KEY) ?? '')
  const changed = value.trim() !== '' && value.trim() !== saved

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !changed) return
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
    setDraft(null)
    await onSaved()
  }

  return (
    <section aria-labelledby="profile-heading" className="space-y-5 py-8 first:pt-0">
      <h2 id="profile-heading" className="text-lg font-semibold text-brand-text">
        Profile
      </h2>
      <form onSubmit={save} className="flex items-start gap-4">
        <Initials name={value || account.email} className="mt-7 size-12 text-base" />
        <div className="min-w-0 flex-1 space-y-3">
          <label className="block">
            <span className="text-sm font-medium">Name</span>
            <input
              className={textInput}
              name="display-name"
              autoComplete="name"
              maxLength={NAME_MAX}
              value={value}
              placeholder="What teammates call you"
              aria-invalid={error ? true : undefined}
              aria-describedby={`name-hint${error ? ' name-error' : ''}`}
              onChange={(event) => setDraft(event.target.value === saved ? null : event.target.value)}
            />
          </label>
          <p id="name-hint" className="text-sm text-subtle">
            {account.name === null
              ? 'Add a name so teammates know who is watching or answering.'
              : 'Teammates see it when you watch a session or answer a decision.'}
          </p>
          {error && (
            <p id="name-error" role="alert" className="text-sm font-medium text-danger-text">
              {error}
            </p>
          )}
          {changed && (
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={busy} className={primaryButton}>
                {busy ? 'Saving…' : 'Save name'}
              </button>
              {account.name !== null && (
                <button
                  type="button"
                  disabled={busy}
                  className={quietButton}
                  onClick={() => {
                    setDraft(null)
                    setError(null)
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          )}
          <div className="pt-2">
            <p className="text-sm font-medium">Sign-in email</p>
            <p className="mt-1 break-words text-muted">{account.email}</p>
          </div>
        </div>
      </form>
    </section>
  )
}

/** The linked Claude Code, with Connect at the section's top right and its code inline. */
function ClaudeCode({ client }: { client: SupabaseClient<Database> }) {
  const [connecting, setConnecting] = useState(false)
  // Bumped when the page links a Claude Code, so the list loads again.
  const [linked, setLinked] = useState(0)
  const reload = useCallback(() => setLinked((n) => n + 1), [])

  return (
    <section aria-labelledby="claude-code-heading" className="space-y-4 py-8">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 id="claude-code-heading" className="text-lg font-semibold text-brand-text">
            Claude Code
          </h2>
          {!connecting && (
            <button type="button" className={secondaryButton} onClick={() => setConnecting(true)}>
              Connect Claude Code
            </button>
          )}
        </div>
        <p className="text-pretty text-muted">Sessions you share from a linked Claude Code show your name as the host.</p>
      </div>
      <Devices key={linked} client={client} />
      {connecting && <ConnectCode client={client} onConnected={reload} onClose={() => setConnecting(false)} />}
    </section>
  )
}
