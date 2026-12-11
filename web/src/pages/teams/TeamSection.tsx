import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useId, useState } from 'react'
import type { Database } from '../../lib/database.types.ts'
import { inviteLink, leaveTeam, removeMember, type Member, type Team } from '../../lib/teams.ts'
import CommandBox from '../home/CommandBox.tsx'
import ConfirmDialog from '../home/ConfirmDialog.tsx'
import { dangerButton, quietButton } from '../home/styles.ts'
import { Initials } from '../session/Avatar.tsx'

type Asking = { kind: 'leave' } | { kind: 'reset' } | { kind: 'remove'; member: Member }

const memberName = (m: Member) => m.name ?? 'No name yet'

/**
 * One team (#84): its members, its invite link (copy, or reset), and
 * leaving. The owner can remove members (Ali, Dec 11). Every change asks in
 * a dialog first, and the list loads again after it.
 */
export default function TeamSection({
  client,
  team,
  onChange,
}: {
  client: SupabaseClient<Database>
  team: Team
  onChange: () => void
}) {
  const headingId = useId()
  const [invite, setInvite] = useState<string | null | 'failed'>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    void inviteLink(client, team.id).then((result) => {
      if (live) setInvite(result.ok ? `${window.location.origin}${result.path}` : 'failed')
    })
    return () => {
      live = false
    }
  }, [client, team.id])

  const confirm = async () => {
    if (!asking) return
    setBusy(true)
    setError(null)
    if (asking.kind === 'reset') {
      const result = await inviteLink(client, team.id, true)
      setBusy(false)
      if (!result.ok) return setError("Couldn't reset the link. Check your connection and try again.")
      setInvite(`${window.location.origin}${result.path}`)
      setAsking(null)
      setNotice('The old invite link no longer works. Share the new one.')
      return
    }
    const result = asking.kind === 'leave' ? await leaveTeam(client, team.id) : await removeMember(client, team.id, asking.member.userId)
    setBusy(false)
    if (!result.ok) {
      return setError(
        result.reason === 'not-owner'
          ? 'Only the team’s owner can remove members.'
          : "That didn't work. Check your connection and try again.",
      )
    }
    setAsking(null)
    onChange()
  }

  const lastMember = team.members.length === 1
  const dialog =
    asking?.kind === 'leave'
      ? {
          title: `Leave ${team.name}?`,
          body: lastMember
            ? 'You’re its last member, so the team is deleted.'
            : 'You stop seeing its members, and they can’t send you sessions or decisions by name. You can join again with its invite link.',
          confirmLabel: busy ? 'Leaving…' : 'Leave team',
          cancelLabel: 'Stay',
        }
      : asking?.kind === 'reset'
        ? {
            title: 'Reset the invite link?',
            body: 'The current link stops working. Everyone already on the team stays.',
            confirmLabel: busy ? 'Resetting…' : 'Reset link',
            cancelLabel: 'Keep this link',
          }
        : asking?.kind === 'remove'
          ? {
              title: `Remove ${memberName(asking.member)} from ${team.name}?`,
              body: 'They stop seeing the team, and nobody on it can send them sessions or decisions by name. They could join again with the invite link: reset it if it was shared too widely.',
              confirmLabel: busy ? 'Removing…' : 'Remove',
              cancelLabel: 'Keep them',
            }
          : null

  return (
    <section aria-labelledby={headingId} className="space-y-5 py-8 first:pt-2">
      <h2 id={headingId} className="text-lg font-semibold text-balance break-words text-brand-text">
        {team.name}
      </h2>

      <div className="space-y-2">
        <h3 className="font-medium">Members</h3>
        <ul className="divide-y divide-border border-y border-border">
          {team.members.map((member) => (
            <li key={member.userId} className="flex min-h-14 items-center justify-between gap-3 py-2">
              <div className="flex min-w-0 items-center gap-3">
                <Initials name={member.name ?? '?'} />
                <p className="min-w-0 break-words">
                  <span className={member.name ? 'font-medium' : 'text-muted'}>{memberName(member)}</span>
                  {member.isMe && <span className="text-muted"> (you)</span>}
                  {member.isOwner && <span className="ml-2 text-sm text-subtle">Owner</span>}
                </p>
              </div>
              {team.mine && !member.isMe && (
                <button
                  type="button"
                  className={`${quietButton} shrink-0`}
                  aria-label={`Remove ${memberName(member)}`}
                  onClick={() => setAsking({ kind: 'remove', member })}
                >
                  Remove
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2">
        <h3 className="font-medium">Invite link</h3>
        <p className="text-pretty text-muted">
          Anyone with a Tap In account who opens it can join this team. Share it only with your teammates.
        </p>
        {invite === null ? (
          <p className="text-muted">Loading the invite link…</p>
        ) : invite === 'failed' ? (
          <p className="text-muted" role="alert">
            Couldn’t load the invite link. Reload the page to try again.
          </p>
        ) : (
          <CommandBox command={invite} label="Copy link" copiedMessage="Copied the invite link." />
        )}
        <p role="status" className="text-sm text-muted">
          {notice ?? ''}
        </p>
        {invite !== null && invite !== 'failed' && (
          <button type="button" className={quietButton} onClick={() => setAsking({ kind: 'reset' })}>
            Reset link
          </button>
        )}
      </div>

      <div>
        <button type="button" className={dangerButton} onClick={() => setAsking({ kind: 'leave' })}>
          Leave team
        </button>
      </div>

      <ConfirmDialog
        open={!!dialog}
        title={dialog?.title ?? ''}
        confirmLabel={dialog?.confirmLabel ?? ''}
        cancelLabel={dialog?.cancelLabel ?? 'Cancel'}
        busy={busy}
        error={error}
        onCancel={() => {
          setAsking(null)
          setError(null)
        }}
        onConfirm={() => void confirm()}
      >
        <p className="text-pretty">{dialog?.body}</p>
      </ConfirmDialog>
    </section>
  )
}
