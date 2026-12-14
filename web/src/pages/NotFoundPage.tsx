import { Link } from 'react-router'
import Layout from './Layout.tsx'
import SignedInAware from './SignedInAware.tsx'
import { secondaryButton } from './ui/styles.ts'

/**
 * A path that isn't a page. Signed in, it has the signed-in top bar and leads
 * to the dashboard; signed out, to the homepage (#87). The link waits until
 * the account is known, so its words don't change under the reader.
 */
export default function NotFoundPage() {
  return (
    <SignedInAware>
      {(signedIn) => (
        <Layout title="Page not found" nav={signedIn}>
          <p>Check the link you were sent.</p>
          {signedIn !== null && (
            <p className="pt-2">
              <Link to="/" className={`${secondaryButton} inline-flex items-center`}>
                {signedIn ? 'Go to your dashboard' : 'Go to the homepage'}
              </Link>
            </p>
          )}
        </Layout>
      )}
    </SignedInAware>
  )
}
