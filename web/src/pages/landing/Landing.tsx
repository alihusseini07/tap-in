import { Link } from 'react-router'
import { primaryButton, quietButton, secondaryButton } from '../home/styles.ts'
import { TopBar } from '../Layout.tsx'
import { Wordmark } from '../Logo.tsx'
import ThemeToggle from '../ThemeToggle.tsx'
import DecisionLoop from './DecisionLoop.tsx'

/**
 * The homepage, signed out (#91): what Tap In is and one clear next step,
 * beside a picture of it at work on a loop (Ali, Dec 12: words on one side,
 * the animation on the other; one surface, simple), over a quiet footer.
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
              {/* A product's name: browser translation leaves it alone (clean-ui review). */}
              Pull the right teammate into your <span translate="no">Claude Code</span> session.
            </h1>
            <p className="mt-5 max-w-xl text-lg text-pretty text-muted">
              For one decision, without making them read the whole thing or making Claude wait. When they want the whole
              picture, they can watch it live and steer it.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              {showSignIn && (
                // Sign up (Ali, Dec 12); /sign-in also signs in, and the top bar says Sign in.
                <Link to="/sign-in" className={`${primaryButton} inline-flex items-center`}>
                  Sign up
                </Link>
              )}
              <Link to="/what-tap-in-does" className={`${secondaryButton} inline-flex items-center`}>
                What Tap In does
              </Link>
            </div>
          </div>
          <DecisionLoop />
        </section>
      </main>
      {/* A quiet way on for whoever scrolls past the hero. */}
      <footer className="border-t border-border">
        <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-3 text-sm sm:px-6">
          <p className="flex items-center">
            <span className="flex items-center gap-1.5">
              <Wordmark />
            </span>
            <span className="text-muted">
              : multiplayer for <span translate="no">Claude Code</span>.
            </span>
          </p>
          <nav aria-label="More about Tap In" className="flex flex-wrap gap-x-5">
            <Link to="/what-tap-in-does" className={footerLink}>
              What Tap In does
            </Link>
            <Link to="/how-to-use" className={footerLink}>
              How to use
            </Link>
            {showSignIn && (
              <Link to="/welcome" className={footerLink}>
                Set up Tap In
              </Link>
            )}
            <a href="https://github.com/alihusseini07/tap-in" target="_blank" rel="noreferrer" className={footerLink}>
              Source on GitHub
            </a>
          </nav>
        </div>
      </footer>
    </div>
  )
}

/** A real link, in Pool (#50's house style), underlined on hover; 44 px tall to tap. */
const footerLink = 'inline-flex min-h-11 items-center rounded-control text-brand-text underline-offset-4 hover:underline'
