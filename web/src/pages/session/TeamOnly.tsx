import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router'
import { signOut } from '../../lib/account.ts'
import type { Database } from '../../lib/database.types.ts'
import { signInPath } from '../auth/next.ts'
import { primaryButton, quietButton, secondaryButton } from '../home/styles.ts'
import Layout from '../Layout.tsx'

/**
 * #71: the session was sent to a team or a person, and this browser isn't
 * signed in as one of them (or the host): it can't watch. Signed out, it can
 * sign in and come back; signed in as someone else, it can switch accounts,
 * or the host has to send it to them.
 */
export default function TeamOnly({
  client,
  path,
  email,
  cutOff,
}: {
  client: SupabaseClient<Database>
  /** This link's path, to come back to after signing in. */
  path: string
  /** The signed-in account's email, or null when signed out (anonymous). */
  email: string | null
  /** The page was watching and a send cut it off: focus the heading so it's read out (clean-ui review). */
  cutOff: boolean
}) {
  const place = useRef<HTMLDivElement>(null)
  const navigate = useNavigate()
  const [switching, setSwitching] = useState(false)

  useEffect(() => {
    if (!cutOff) return
    const heading = place.current?.closest('main')?.querySelector('h1')
    if (!heading) return
    heading.tabIndex = -1
    heading.focus()
  }, [cutOff])

  return (
    <Layout title="Only the people the host sent this to can watch it">
      <div ref={place} className="max-w-prose space-y-4">
        {email === null ? (
          <>
            <p className="text-pretty">
              The host sent this session to a team or to people by name. If you're one of them, sign in with your Tap In account.
            </p>
            <Link to={signInPath(path)} className={`${primaryButton} inline-flex items-center justify-center`}>
              Sign in to watch
            </Link>
          </>
        ) : (
          <>
            <p className="text-pretty">
              You're signed in as <span className="break-words">{email}</span>, and the host didn't send this session to you or to a team
              you're on. Ask them to send it to you.
            </p>
            <div className="flex flex-wrap gap-2">
              <Link to="/" className={`${secondaryButton} inline-flex items-center justify-center`}>
                Go to your dashboard
              </Link>
              <button
                type="button"
                disabled={switching}
                className={quietButton}
                onClick={() => {
                  setSwitching(true)
                  void signOut(client).then(() => navigate(signInPath(path)))
                }}
              >
                {switching ? 'Signing out…' : 'Sign in with another account'}
              </button>
            </div>
          </>
        )}
      </div>
    </Layout>
  )
}
