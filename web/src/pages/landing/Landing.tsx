import { Link } from 'react-router'
import { primaryButton, quietButton, secondaryButton } from '../home/styles.ts'
import { TopBar } from '../Layout.tsx'
import ThemeToggle from '../ThemeToggle.tsx'
import DecisionLoop from './DecisionLoop.tsx'

/**
 * The homepage, signed out (#91): what Tap In is, one clear next step, and a
 * line for a teammate who came with a link, beside one decision brief playing
 * on a loop (Ali, Dec 12: words on one side, the animation on the other; one
 * surface, simple).
 * `showSignIn` is false when the app has no Supabase settings, where signing
 * in can't work.
 */
export default function Landing({ showSignIn }: { showSignIn: boolean }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <TopBar
        end={
          <>
            {showSignIn && (
              <Link to="/sign-in" className={`${quietButton} inline-flex items-center`}>
                Sign in
              </Link>
            )}
            <ThemeToggle />
          </>
        }
      />
      {/* The hero fills the screen under the top bar, centred, so a tall
          monitor isn't left blank below it; on a large monitor the whole
          hero is drawn larger, words and picture together (Ali, Dec 12). */}
      <main className="mx-auto flex w-full max-w-7xl flex-1 items-center px-4 py-12 sm:px-6 sm:py-16 min-[1700px]:[zoom:1.2] min-[2200px]:[zoom:1.45]">
        <section
          aria-labelledby="hero-title"
          className="grid w-full items-center gap-x-16 gap-y-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,32rem)]"
        >
          <div className="max-w-2xl">
            <h1 id="hero-title" className="text-display font-semibold text-balance">
              Pull the right teammate into your Claude Code session.
            </h1>
            <p className="mt-5 max-w-xl text-lg text-pretty text-muted">
              For one decision, without making them read the whole thing or making Claude wait. When they want the whole
              picture, they can watch it live and steer it.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              {showSignIn && (
                <Link to="/sign-in" className={`${primaryButton} inline-flex items-center`}>
                  Sign up or sign in
                </Link>
              )}
              <Link to="/what-tap-in-does" className={`${secondaryButton} inline-flex items-center`}>
                What Tap In does
              </Link>
            </div>
            <p className="mt-6 text-sm text-pretty text-muted">
              Got a link from a teammate? Just open it. Links work without an account or Claude Code.
            </p>
          </div>
          <DecisionLoop />
        </section>
      </main>
    </div>
  )
}
