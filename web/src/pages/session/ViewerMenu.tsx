import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { signInPath } from '../auth/next.ts'
import type { Watcher } from '../../lib/presence.ts'
import { useTheme } from '../../lib/theme.ts'
import { Initials } from './Avatar.tsx'
import Watchers from './Watchers.tsx'

/**
 * The viewer, as one round avatar in the top bar (#50, Ali, Dec 9); on
 * phones, three dots (#15). The other viewers' avatars sit just before it and
 * open the same menu (#15). The menu holds who they're watching as, everyone
 * else watching (on phones the only place for every name), Change name, and
 * light or dark mode, so the bar itself stays quiet. Escape or a click outside
 * closes it. #59: it also leads to the account, or to signing in. #60 (Ali,
 * Dec 12): signed in, there's no Change name (the name is the account's, set
 * on its page), and it leads to the dashboard, your teams and your account,
 * in this tab (Ali, Dec 12). Sign in, signed out, still opens a new tab, so
 * signing in doesn't leave the session.
 */
export default function ViewerMenu({
  name,
  others,
  signedIn = false,
  onChangeName,
}: {
  name: string
  others: Watcher[]
  /** #59: signed in with an account, so "Settings" (#117; "Your account" before) rather than "Sign in". */
  signedIn?: boolean
  onChangeName: () => void
}) {
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useTheme()
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const shown = name || 'Guest'
  const listId = useId()
  const reduced = useReducedMotion()
  const location = useLocation()

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    // Escape closes only the menu, not the decision panel too: caught first
    // (capture) and stopped there.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      // Back to the avatar, so a keyboard user doesn't lose their place (#60 review).
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  return (
    <div ref={root} className="relative flex items-center gap-2">
      <Watchers others={others} open={open} onToggle={() => setOpen((o) => !o)} />
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        ref={button}
        aria-label={`You: ${shown}`}
        onClick={() => setOpen((o) => !o)}
        // On phones the tap area grows to 44 px without changing the look.
        // A faint Pool outline, like Files and Decisions beside it (#87, Ali, Dec 13).
        className="relative flex size-8 items-center justify-center rounded-full text-muted ring-1 ring-brand-border transition-[box-shadow,background-color] duration-150 max-sm:after:absolute max-sm:after:-inset-1.5 max-sm:hover:bg-fill sm:hover:ring-2 sm:hover:ring-border-strong"
      >
        {/* On phones, three dots instead of your initials (Ali, Dec 9, #15),
            leaving the bar's avatars to the other viewers. */}
        <Initials name={shown} className="max-sm:hidden" />
        <MoreIcon />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: reduced ? 0 : 0.15, ease: 'easeOut' }}
            className="absolute top-full right-0 z-30 mt-2 w-60 rounded-card border border-border bg-surface p-1.5 shadow-lg"
          >
            <p className="px-2.5 pt-1.5 pb-2 text-sm text-muted">
              Watching as <span className="font-medium break-words text-foreground">{shown}</span>
            </p>
            {others.length > 0 && (
              <div className="border-t border-border px-2.5 pt-2 pb-2">
                <p id={listId} className="text-xs text-subtle">
                  Also watching
                </p>
                <ul aria-labelledby={listId} className="mt-1.5 max-h-48 space-y-1.5 overflow-y-auto">
                  {others.map((watcher) => (
                    <li key={watcher.userId} className="flex items-center gap-2 text-sm text-foreground">
                      <Initials name={watcher.name} small />
                      <span className="min-w-0 truncate" title={watcher.name}>
                        {watcher.name}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            <div className="border-t border-border pt-1.5">
              {!signedIn && (
                <MenuButton
                  onClick={() => {
                    setOpen(false)
                    onChangeName()
                  }}
                >
                  Change name
                </MenuButton>
              )}
              <MenuButton onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
                {theme === 'dark' ? 'Light mode' : 'Dark mode'}
              </MenuButton>
            </div>
            <div className="mt-1.5 border-t border-border pt-1.5">
              {signedIn ? (
                <>
                  <MenuLink to="/">Dashboard</MenuLink>
                  <MenuLink to="/teams">Teams</MenuLink>
                  <MenuLink to="/settings">Settings</MenuLink>
                </>
              ) : (
                <MenuLink to={signInPath(location.pathname)} newTab>
                  Sign in
                </MenuLink>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** A page of the app; `newTab` keeps the session open here (#59's Sign in). */
function MenuLink({ to, newTab = false, children }: { to: string; newTab?: boolean; children: ReactNode }) {
  return (
    <Link
      to={to}
      target={newTab ? '_blank' : undefined}
      className="flex w-full items-center rounded-control px-2.5 py-2 text-left text-sm text-foreground transition-colors duration-150 hover:bg-fill"
    >
      {children}
      {newTab && <span className="sr-only"> (opens in a new tab)</span>}
    </Link>
  )
}

function MenuButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center rounded-control px-2.5 py-2 text-left text-sm text-foreground transition-colors duration-150 hover:bg-fill"
    >
      {children}
    </button>
  )
}

/** Three dots in a row: "more". */
function MoreIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-5 sm:hidden" fill="currentColor">
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  )
}
