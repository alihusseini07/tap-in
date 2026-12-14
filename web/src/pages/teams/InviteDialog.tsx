import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import type { Database } from '../../lib/database.types.ts'
import { inviteByEmail, inviteLink, ROLE_MAX, type Team } from '../../lib/teams.ts'
import CommandBox from '../home/CommandBox.tsx'
import { primaryButton, quietButton, textInput } from '../ui/styles.ts'
import Modal from '../ui/Modal.tsx'

/**
 * Inviting someone to a team (#84, Ali, Dec 11; after Toggl Track's and
 * Browserbase's invite dialogs): an email address and a role, then Send
 * invite. An address with no account gets an email; an account sees it on
 * its home page. Below, the team's link to copy, or reset.
 */
export default function InviteDialog({
  client,
  team,
  open,
  onClose,
  onInvited,
}: {
  client: SupabaseClient<Database>
  team: Team
  open: boolean
  onClose: () => void
  onInvited: () => void
}) {
  const [email, setEmail] = useState('')
  const [role, setRole] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [sent, setSent] = useState<string | null>(null)
  const [link, setLink] = useState<string | null | 'failed'>(null)
  const [resetting, setResetting] = useState(false)
  const emailInput = useRef<HTMLInputElement>(null)
  const emailId = useId()
  const roleId = useId()
  const errorId = useId()

  // The team's link, once the dialog opens.
  useEffect(() => {
    if (!open) return
    let live = true
    void inviteLink(client, team.id).then((result) => {
      if (live) setLink(result.ok ? `${window.location.origin}${result.path}` : 'failed')
    })
    return () => {
      live = false
    }
  }, [client, team.id, open])

  const close = () => {
    setEmail('')
    setRole('')
    setError(null)
    setSent(null)
    setResetting(false)
    onClose()
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setBusy(true)
    setError(null)
    setSent(null)
    const result = await inviteByEmail(client, team.id, email, role)
    setBusy(false)
    if (!result.ok) {
      setError(
        result.reason === 'bad-email'
          ? 'Enter an email address, other than your own.'
          : result.reason === 'already-member'
            ? 'That address is already on this team.'
            : result.reason === 'bad-name'
              ? `Keep the role to ${ROLE_MAX} characters.`
              : "Couldn't send the invite. Check your connection and try again.",
      )
      emailInput.current?.focus()
      return
    }
    setSent(email.trim())
    setEmail('')
    setRole('')
    emailInput.current?.focus()
    onInvited()
  }

  const reset = async () => {
    const result = await inviteLink(client, team.id, true)
    setResetting(false)
    setLink(result.ok ? `${window.location.origin}${result.path}` : 'failed')
  }

  return (
    <Modal open={open} title={`Invite to ${team.name}`} description="Teammates can send each other live sessions and decisions from Claude Code, by name or to a whole team." onClose={close} busy={busy}>
      <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
        <div>
          <label htmlFor={emailId} className="text-sm font-medium">
            Email address
          </label>
          <input
            ref={emailInput}
            id={emailId}
            type="email"
            name="email"
            autoComplete="off"
            data-1p-ignore
            spellCheck={false}
            placeholder="name@company.com"
            className={textInput}
            value={email}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            onChange={(e) => setEmail(e.target.value)}
          />
        </div>
        <div>
          <label htmlFor={roleId} className="text-sm font-medium">
            Role <span className="font-normal text-subtle">(optional)</span>
          </label>
          <input
            id={roleId}
            name="role"
            autoComplete="off"
            maxLength={ROLE_MAX}
            placeholder="e.g. Designer, Lead dev"
            className={textInput}
            value={role}
            onChange={(e) => setRole(e.target.value)}
          />
        </div>
        {error && (
          <p id={errorId} role="alert" className="text-sm font-medium text-danger-text">
            {error}
          </p>
        )}
        <p role="status" className="text-sm text-pretty text-success-text empty:hidden">
          {sent ? `Invite sent to ${sent}. If they don't have an account yet, they'll get an email; if they do, it's on their home page.` : ''}
        </p>
        <button type="submit" className={`${primaryButton} w-full`} disabled={busy}>
          {busy ? 'Sending…' : 'Send invite'}
        </button>
      </form>

      <div className="space-y-2 border-t border-border pt-4">
        <p className="text-sm font-medium">Or share the invite link</p>
        <p className="text-sm text-pretty text-muted">Anyone with an account who opens it can join. Share it only with your team.</p>
        {link === null ? (
          <p className="text-sm text-muted">Loading the link…</p>
        ) : link === 'failed' ? (
          <p className="text-sm text-muted">Couldn't load the link. Close this and try again.</p>
        ) : (
          <CommandBox command={link} label="Copy link" copiedMessage="Copied the invite link." />
        )}
        {link !== null && link !== 'failed' &&
          (resetting ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-pretty text-muted">The current link stops working.</span>
              <button type="button" className={`${quietButton} text-danger-text`} onClick={() => void reset()}>
                Reset link
              </button>
              <button type="button" className={quietButton} onClick={() => setResetting(false)}>
                Keep it
              </button>
            </div>
          ) : (
            <button type="button" className={`${quietButton} -ml-3`} onClick={() => setResetting(true)}>
              Reset link
            </button>
          ))}
      </div>

      <div className="flex justify-end">
        <button type="button" className={quietButton} onClick={close} disabled={busy}>
          Done
        </button>
      </div>
    </Modal>
  )
}
