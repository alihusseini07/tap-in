import { Link } from 'react-router'
import { signInPath } from '../auth/next.ts'
import { primaryButton, secondaryButton } from '../home/styles.ts'
import Layout from '../Layout.tsx'

/**
 * #71: the session was sent to a team or a person, and this browser isn't
 * signed in as one of them (or the host): it can't watch. Signed out, it can
 * sign in and come back; signed in, the host has to send it to them.
 */
export default function TeamOnly({ path, email }: { path: string; email: string | null }) {
  return (
    <Layout title="This session is shared with a team">
      <div className="max-w-prose space-y-4">
        {email === null ? (
          <>
            <p className="text-pretty">
              The host sent it to a team or to particular people, so only they can watch it. If that's you, sign in with your Tap In
              account.
            </p>
            <Link to={signInPath(path)} className={`${primaryButton} inline-flex items-center justify-center`}>
              Sign in to watch
            </Link>
          </>
        ) : (
          <>
            <p className="text-pretty">
              The host sent it to a team or to particular people, and your account (<span className="break-words">{email}</span>) isn't one
              of them. Ask the host to send it to you.
            </p>
            <Link to="/" className={`${secondaryButton} inline-flex items-center justify-center`}>
              Go to your dashboard
            </Link>
          </>
        )}
      </div>
    </Layout>
  )
}
