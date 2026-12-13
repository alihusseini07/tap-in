import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router'
import type { Database } from '../../lib/database.types.ts'
import { answerInvitation, myInvitations, type Invitation } from '../../lib/teams.ts'
import { Icon } from '../session/icons.tsx'
import { primaryButton, quietButton } from './styles.ts'

/** A card: a soft outline, no fill (the house style, #50). */
const card = 'rounded-card border border-border p-5'

/**
 * Team invitations sent to this account's email, with Join and Decline
 * (#84), at the top of the dashboard (#60). Nothing shows when there are
 * none, or if they can't load: the dashboard below still works. They reload
 * when the tab comes back into view; the inbox hint can't reach an address
 * before it has an account, so they aren't live.
 */
export default function Invitations({ client }: { client: SupabaseClient<Database> }) {
  const [invitations, setInvitations] = useState<Invitation[]>([])
  const [loads, setLoads] = useState(0)
  const load = () => setLoads((n) => n + 1)

  useEffect(() => {
    let live = true
    void myInvitations(client).then((result) => {
      if (live && result.ok) setInvitations(result.invitations)
    })
    return () => {
      live = false
    }
  }, [client, loads])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setLoads((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  if (invitations.length === 0) return null
  return (
    <section aria-labelledby="invitations-heading" className="space-y-3">
      <h2 id="invitations-heading" className="text-base font-semibold">
        Team invites
      </h2>
      {/* One column in the dashboard's left column; two on a mid-width page. */}
      <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-1">
        {invitations.map((invitation) => (
          <InvitationCard key={invitation.id} client={client} invitation={invitation} onAnswered={load} />
        ))}
      </ul>
    </section>
  )
}

function InvitationCard({
  client,
  invitation,
  onAnswered,
}: {
  client: SupabaseClient<Database>
  invitation: Invitation
  onAnswered: () => void
}) {
  const [busy, setBusy] = useState<'join' | 'decline' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const navigate = useNavigate()
  const members = invitation.memberCount === 1 ? '1 member' : `${invitation.memberCount} members`

  const answer = async (join: boolean) => {
    setBusy(join ? 'join' : 'decline')
    setError(null)
    const result = await answerInvitation(client, invitation.id, join)
    setBusy(null)
    if (!result.ok) {
      if (result.reason === 'gone') return onAnswered()
      setError("That didn't work. Check your connection and try again.")
      return
    }
    if (join) navigate(`/teams?team=${invitation.teamId}`, { state: { joined: invitation.teamName } })
    else onAnswered()
  }

  return (
    <li className={`${card} flex flex-col gap-4 border-brand-border`}>
      <div className="flex gap-3">
        <span aria-hidden className="flex size-10 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand-text">
          <Icon name="users" className="size-5" />
        </span>
        <div className="min-w-0">
          <p className="font-semibold break-words">Join {invitation.teamName}</p>
          <p className="text-sm text-pretty text-muted">
            {invitation.invitedBy ?? 'A teammate'} invited you{invitation.role ? ` as ${invitation.role}` : ''} · {members}
          </p>
        </div>
      </div>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger-text">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <button type="button" className={`${primaryButton} flex-1`} disabled={busy !== null} onClick={() => void answer(true)}>
          {busy === 'join' ? 'Joining…' : 'Join team'}
        </button>
        <button type="button" className={quietButton} disabled={busy !== null} onClick={() => void answer(false)}>
          {busy === 'decline' ? 'Declining…' : 'Decline'}
        </button>
      </div>
    </li>
  )
}
