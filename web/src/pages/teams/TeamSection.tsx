import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useId, useState, type FormEvent } from 'react'
import type { Database } from '../../lib/database.types.ts'
import {
  cancelInvite,
  deleteTeam,
  leaveTeam,
  pendingInvites,
  removeMember,
  ROLE_MAX,
  setMemberRole,
  type Member,
  type PendingInvite,
  type Team,
} from '../../lib/teams.ts'
import { teamSends, type SentItem } from '../../lib/sends.ts'
import { timeLeft } from '../../lib/time.ts'
import ConfirmDialog from '../home/ConfirmDialog.tsx'
import { SentCard } from '../home/SentToYou.tsx'
import { inlineCode, primaryButton, quietButton, textInput } from '../home/styles.ts'
import { Initials } from '../session/Avatar.tsx'
import { Icon } from '../session/icons.tsx'
import { useNow } from '../session/useNow.ts'
import InviteDialog from './InviteDialog.tsx'
import Modal from './Modal.tsx'
import RowMenu, { type MenuItem } from './RowMenu.tsx'

type Asking = { kind: 'leave' } | { kind: 'delete' } | { kind: 'remove'; member: Member } | { kind: 'cancel'; invite: PendingInvite }

const memberName = (m: Member) => m.name ?? 'No name yet'

/**
 * One team, the open tab on /teams (#84; Ali, Dec 11, after folk's and
 * Productboard's members pages): its name and Invite, then its members
 * (name, role, owner) with a "…" menu each, then pending email invites.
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
  const now = useNow(60_000)
  const [inviting, setInviting] = useState(false)
  const [editing, setEditing] = useState<Member | null>(null)
  const [asking, setAsking] = useState<Asking | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [invites, setInvites] = useState<PendingInvite[]>([])
  const [sent, setSent] = useState<SentItem[] | null>(null)
  const [loads, setLoads] = useState(0)

  useEffect(() => {
    let live = true
    void pendingInvites(client, team.id).then((result) => {
      if (live && result.ok) setInvites(result.invites)
    })
    // Stage 9b: what hosts sent to the whole team, live only.
    void teamSends(client, team.id).then((result) => {
      if (live) setSent(result.ok ? result.items : [])
    })
    return () => {
      live = false
    }
  }, [client, team.id, loads])
  const reloadInvites = () => setLoads((n) => n + 1)

  const me = team.members.find((m) => m.isMe)
  const memberCount = team.members.length === 1 ? '1 member' : `${team.members.length} members`

  const confirm = async () => {
    if (!asking) return
    setBusy(true)
    setError(null)
    const result =
      asking.kind === 'leave'
        ? await leaveTeam(client, team.id)
        : asking.kind === 'delete'
          ? await deleteTeam(client, team.id)
        : asking.kind === 'remove'
          ? await removeMember(client, team.id, asking.member.userId)
          : await cancelInvite(client, asking.invite.id)
    setBusy(false)
    if (!result.ok) {
      setError(result.reason === 'not-owner' ? 'Only the team’s owner can do that.' : "That didn't work. Check your connection and try again.")
      return
    }
    setAsking(null)
    if (asking.kind === 'cancel') reloadInvites()
    else onChange()
  }

  const dialog =
    asking?.kind === 'delete'
      ? {
          title: `Delete ${team.name}?`,
          body: 'Everyone is removed from it, its invite link stops working, and pending invites are cancelled. This can’t be undone.',
          confirmLabel: busy ? 'Deleting…' : 'Delete team',
          cancelLabel: 'Keep it',
        }
      : asking?.kind === 'leave'
      ? {
          title: `Leave ${team.name}?`,
          body:
            team.members.length === 1
              ? 'You’re its last member, so the team is deleted.'
              : 'You stop seeing its members, and they can’t send you sessions or decisions by name. You can join again with an invite.',
          confirmLabel: busy ? 'Leaving…' : 'Leave team',
          cancelLabel: 'Stay',
        }
      : asking?.kind === 'remove'
        ? {
            title: `Remove ${memberName(asking.member)}?`,
            body: `They leave ${team.name}, and nobody on it can send them sessions or decisions by name. If the invite link was shared too widely, reset it from Invite.`,
            confirmLabel: busy ? 'Removing…' : 'Remove',
            cancelLabel: 'Keep them',
          }
        : asking?.kind === 'cancel'
          ? {
              title: 'Cancel this invite?',
              body: `${asking.invite.email} can no longer join with it.`,
              confirmLabel: busy ? 'Cancelling…' : 'Cancel invite',
              cancelLabel: 'Keep it',
            }
          : null

  const menuFor = (member: Member): MenuItem[] => {
    const items: MenuItem[] = []
    if (member.isMe || team.mine) items.push({ label: member.isMe ? 'Change your role' : 'Change role', onSelect: () => setEditing(member) })
    if (member.isMe) items.push({ label: 'Leave team', danger: true, onSelect: () => setAsking({ kind: 'leave' }) })
    else if (team.mine) items.push({ label: 'Remove from team', danger: true, onSelect: () => setAsking({ kind: 'remove', member }) })
    return items
  }

  return (
    <section aria-labelledby={headingId} className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id={headingId} className="text-xl font-semibold text-balance break-words">
            {team.name}
          </h2>
          <p className="mt-0.5 text-sm text-muted tabular-nums">
            {memberCount}
            {me?.role ? ` · you’re ${me.role}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className={`${primaryButton} inline-flex items-center gap-2`} onClick={() => setInviting(true)}>
            <Icon name="plus" className="size-4" />
            Invite
          </button>
          {team.mine && (
            <RowMenu
              label={`Options for ${team.name}`}
              items={[{ label: 'Delete team', danger: true, onSelect: () => setAsking({ kind: 'delete' }) }]}
            />
          )}
        </div>
      </div>

      <ul className="divide-y divide-border border-y border-border" aria-label={`Members of ${team.name}`}>
        {team.members.map((member) => (
          <li key={member.userId} className="flex min-h-16 items-center gap-3 py-2">
            <Initials name={member.name ?? '?'} />
            <div className="min-w-0 flex-1">
              <p className="break-words">
                <span className={member.name ? 'font-medium' : 'text-muted'}>{memberName(member)}</span>
                {member.isMe && <span className="text-muted"> (you)</span>}
              </p>
              <p className="text-sm break-words text-muted">
                {member.role ?? (member.isMe ? <span className="text-subtle">No role yet</span> : <span className="text-subtle">No role</span>)}
              </p>
            </div>
            {member.isOwner && <span className="shrink-0 text-sm text-subtle">Owner</span>}
            <RowMenu label={`Options for ${memberName(member)}`} items={menuFor(member)} />
          </li>
        ))}
        {invites.map((invite) => (
          <li key={invite.id} className="flex min-h-16 items-center gap-3 py-2">
            <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-full border border-dashed border-border-strong text-subtle">
              <Icon name="mail" className="size-4" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="break-all">{invite.email}</p>
              <p className="text-sm text-muted tabular-nums">
                Invited{invite.role ? ` as ${invite.role}` : ''} · expires {timeLeft(invite.expiresAt, now)}
              </p>
            </div>
            <button
              type="button"
              className={`${quietButton} shrink-0`}
              aria-label={`Cancel the invite to ${invite.email}`}
              onClick={() => setAsking({ kind: 'cancel', invite })}
            >
              Cancel
            </button>
          </li>
        ))}
      </ul>

      <section aria-labelledby={`${headingId}-sent`} className="space-y-3 pt-2">
        <h3 id={`${headingId}-sent`} className="text-sm font-medium text-muted">
          Sent to this team
        </h3>
        {sent === null ? (
          <p className="text-sm text-muted">Loading what was sent to {team.name}…</p>
        ) : sent.length === 0 ? (
          <p className="rounded-card border border-dashed border-border p-5 text-sm text-pretty text-muted">
            Nothing right now. A host sends a live session or a decision to everyone on {team.name} with{' '}
            <code className={`${inlineCode} whitespace-nowrap`}>/tap-in:collaborate {team.name}</code>; it shows here while
            they're sharing.
          </p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {sent.map((item) => (
              <SentCard key={item.id} item={item} now={now} onTeamPage />
            ))}
          </ul>
        )}
      </section>

      <InviteDialog client={client} team={team} open={inviting} onClose={() => setInviting(false)} onInvited={reloadInvites} />
      <RoleDialog client={client} team={team} member={editing} onClose={() => setEditing(null)} onSaved={onChange} />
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

/** Setting a role (#84): your own, or anyone's as the owner. */
function RoleDialog({
  client,
  team,
  member,
  onClose,
  onSaved,
}: {
  client: SupabaseClient<Database>
  team: Team
  member: Member | null
  onClose: () => void
  onSaved: () => void
}) {
  const [role, setRole] = useState('')
  const [shownFor, setShownFor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const inputId = useId()
  // Start from the member's role each time the dialog opens for someone.
  if (member && shownFor !== member.userId) {
    setShownFor(member.userId)
    setRole(member.role ?? '')
    setError(null)
  }
  if (!member && shownFor !== null) setShownFor(null)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!member) return
    setBusy(true)
    const result = await setMemberRole(client, team.id, member.userId, role)
    setBusy(false)
    if (!result.ok) {
      setError(result.reason === 'bad-name' ? `Keep it to ${ROLE_MAX} characters.` : "Couldn't save the role. Check your connection and try again.")
      return
    }
    onClose()
    onSaved()
  }

  const whose = member?.isMe ? 'Your role' : `${member ? memberName(member) : ''}’s role`
  return (
    <Modal
      open={!!member}
      title={`${whose} on ${team.name}`}
      description="Teammates can send to a role from Claude Code too, as with a name."
      onClose={onClose}
      busy={busy}
    >
      <form onSubmit={(e) => void submit(e)} className="space-y-4" noValidate>
        <div>
          <label htmlFor={inputId} className="text-sm font-medium">
            Role
          </label>
          <input
            id={inputId}
            name="role"
            autoComplete="off"
            maxLength={ROLE_MAX}
            placeholder="e.g. Designer, Lead dev"
            className={textInput}
            value={role}
            onChange={(e) => setRole(e.target.value)}
          />
          <p className="mt-1.5 text-sm text-subtle">Leave it empty for no role.</p>
        </div>
        {error && (
          <p role="alert" className="text-sm font-medium text-danger-text">
            {error}
          </p>
        )}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className={quietButton} onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className={primaryButton} disabled={busy}>
            {busy ? 'Saving…' : 'Save role'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
