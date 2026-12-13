import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useId, useRef, useState, type RefObject } from 'react'
import { NavLink, useLocation, useNavigate } from 'react-router'
import { signOut } from '../lib/account.ts'
import { getSupabase } from '../lib/supabase.ts'
import { useTheme } from '../lib/theme.ts'
import ThemeToggle from './ThemeToggle.tsx'

/** The signed-in pages the bar links to (the dashboard is `/`, #60). */
const LINKS = [
  { to: '/', label: 'Dashboard' },
  { to: '/teams', label: 'Teams' },
  { to: '/settings', label: 'Settings' },
] as const

/** Under More (Ali, Dec 12): the pages about Tap In itself. */
const MORE = [
  { to: '/how-to-use', label: 'How to use Tap In' },
  { to: '/what-tap-in-does', label: 'What Tap In does' },
] as const

/**
 * A button in the bar (Ali, Dec 12): a Pool outline on hover, and the current
 * page in a stronger Pool fill, so it's plain which one you're on; its text
 * keeps the usual colour, in semibold (a cue that isn't colour, the review).
 */
const barItem = (current: boolean) =>
  `flex min-h-10 items-center gap-1 rounded-control border px-3 text-sm transition-colors duration-150 ${
    current
      ? 'border-brand-border bg-brand-selection font-semibold text-foreground'
      : 'border-transparent font-medium text-muted hover:border-brand-border hover:text-foreground'
  }`

/**
 * The top bar's controls on signed-in pages (#60, Ali, Dec 12): Dashboard,
 * Teams, Account and More (How to use, What Tap In does). On desktop, each a
 * link or More's menu, and the theme toggle. On phones, one menu button with
 * the same pages, light or dark mode, and Sign out. The current page is
 * marked (`aria-current`), so the bar always says where you are (the review's
 * Trunk Test).
 */
export default function SignedInNav() {
  return (
    <>
      <nav aria-label="Main" className="flex items-center gap-1 max-md:hidden">
        {LINKS.map((link) => (
          <NavLink key={link.to} to={link.to} end className={({ isActive }) => barItem(isActive)}>
            {link.label}
          </NavLink>
        ))}
        <MoreMenu />
        <ThemeToggle />
      </nav>
      <MenuButton />
    </>
  )
}

/** Escape (focus back on the button) or a click outside closes an open menu. */
function useDismiss(open: boolean, close: () => void, root: RefObject<HTMLElement | null>, button: RefObject<HTMLButtonElement | null>) {
  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      close()
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open, close, root, button])
}

/** Desktop: More, a small menu of the pages about Tap In. Marked while you're on one of them. */
function MoreMenu() {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const reduced = useReducedMotion()
  const { pathname } = useLocation()
  const here = MORE.some((link) => link.to === pathname)
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, close, root, button)

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
        className={barItem(here)}
      >
        More
        <svg aria-hidden viewBox="0 0 24 24" className={`size-4 transition-transform duration-150 ${open ? 'rotate-180' : ''}`} fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      <AnimatePresence>
        {open && (
          <motion.ul
            id={menuId}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: reduced ? 0 : 0.15, ease: 'easeOut' }}
            className="absolute top-full right-0 z-30 mt-2 w-52 rounded-card border border-border bg-surface p-1.5 shadow-lg"
          >
            {MORE.map((link) => (
              <li key={link.to}>
                <NavLink
                  to={link.to}
                  end
                  onClick={() => setOpen(false)}
                  className={({ isActive }) =>
                    `flex min-h-10 w-full items-center rounded-control px-3 text-sm transition-colors duration-150 ${
                      isActive ? 'bg-brand-selection font-medium text-foreground' : 'text-foreground hover:bg-brand-soft/60'
                    }`
                  }
                >
                  {link.label}
                </NavLink>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Phones: everything in one menu. Escape, a click outside, or a choice closes it. */
function MenuButton() {
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useTheme()
  const [signingOut, setSigningOut] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const menuId = useId()
  const reduced = useReducedMotion()
  const navigate = useNavigate()
  const close = useCallback(() => setOpen(false), [])
  useDismiss(open, close, root, button)

  const leave = async () => {
    const client = getSupabase()
    if ('missing' in client) return
    setSigningOut(true)
    await signOut(client)
    navigate('/sign-in', { replace: true, state: { signedOut: true } })
  }

  const item =
    'flex min-h-11 w-full items-center rounded-control px-3 text-left text-base transition-colors duration-150 hover:bg-brand-soft/60 disabled:opacity-50'

  return (
    <div ref={root} className="relative md:hidden">
      <button
        ref={button}
        type="button"
        aria-label="Menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
        className="flex size-11 items-center justify-center rounded-control border border-transparent text-muted transition-colors duration-150 hover:border-brand-border hover:text-foreground"
      >
        <BurgerIcon open={open} />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            id={menuId}
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: reduced ? 0 : 0.15, ease: 'easeOut' }}
            className="absolute top-full right-0 z-30 mt-2 w-64 rounded-card border border-border bg-surface p-1.5 shadow-lg"
          >
            <nav aria-label="Main">
              {/* More's pages after a rule, as in the desktop bar's More. */}
              {[LINKS, MORE].map((group, g) => (
                <div key={g} className={g > 0 ? 'mt-1.5 border-t border-border pt-1.5' : ''}>
                  {group.map((link) => (
                    <NavLink
                      key={link.to}
                      to={link.to}
                      end
                      onClick={() => setOpen(false)}
                      className={({ isActive }) =>
                        `${item} ${isActive ? 'bg-brand-selection font-medium text-foreground' : 'text-foreground'}`
                      }
                    >
                      {link.label}
                    </NavLink>
                  ))}
                </div>
              ))}
            </nav>
            <div className="mt-1.5 border-t border-border pt-1.5">
              <button type="button" className={`${item} text-foreground`} onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
                {theme === 'dark' ? 'Light mode' : 'Dark mode'}
              </button>
              <button type="button" className={`${item} text-danger-text`} disabled={signingOut} onClick={() => void leave()}>
                {signingOut ? 'Signing out…' : 'Sign out'}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** Three lines; a cross while the menu is open. */
function BurgerIcon({ open }: { open: boolean }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-6" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round">
      {open ? <path d="M6 6l12 12M18 6L6 18" /> : <path d="M4 7h16M4 12h16M4 17h16" />}
    </svg>
  )
}
