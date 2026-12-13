import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useId, useRef, useState } from 'react'
import { NavLink, useNavigate } from 'react-router'
import { signOut } from '../lib/account.ts'
import { getSupabase } from '../lib/supabase.ts'
import { useTheme } from '../lib/theme.ts'
import ThemeToggle from './ThemeToggle.tsx'

/** The signed-in pages the bar links to (the dashboard is `/`, #60). */
const LINKS = [
  { to: '/', label: 'Dashboard', desktop: true },
  { to: '/teams', label: 'Teams', desktop: true },
  { to: '/account', label: 'Account', desktop: true },
  // #60, Stage 5: the commands, a tap away.
  { to: '/how-to-use', label: 'How to use', desktop: true },
] as const

/**
 * The top bar's controls on signed-in pages (#60, Ali, Dec 12): Dashboard,
 * Teams and Account. On desktop, each a link, and the theme toggle. On phones,
 * one menu button with the same links, light or dark mode, and Sign out. The
 * current page is marked (`aria-current`), so the bar always says where you
 * are (the review's Trunk Test).
 */
export default function SignedInNav() {
  return (
    <>
      <nav aria-label="Main" className="flex items-center gap-1 max-md:hidden">
        {LINKS.filter((link) => link.desktop).map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end
            className={({ isActive }) =>
              `flex min-h-10 items-center rounded-control px-3 text-sm font-medium transition-colors duration-150 hover:bg-fill hover:text-foreground ${
                isActive ? 'bg-brand-soft/60 text-foreground' : 'text-muted'
              }`
            }
          >
            {link.label}
          </NavLink>
        ))}
        <ThemeToggle />
      </nav>
      <MenuButton />
    </>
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

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const leave = async () => {
    const client = getSupabase()
    if ('missing' in client) return
    setSigningOut(true)
    await signOut(client)
    navigate('/sign-in', { replace: true, state: { signedOut: true } })
  }

  const item =
    'flex min-h-11 w-full items-center rounded-control px-3 text-left text-base transition-colors duration-150 hover:bg-fill disabled:opacity-50'

  return (
    <div ref={root} className="relative md:hidden">
      <button
        ref={button}
        type="button"
        aria-label="Menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((o) => !o)}
        className="flex size-11 items-center justify-center rounded-control text-muted transition-colors duration-150 hover:bg-fill hover:text-foreground active:bg-fill-strong"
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
              {LINKS.map((link) => (
                <NavLink
                  key={link.to}
                  to={link.to}
                  end
                  onClick={() => setOpen(false)}
                  className={({ isActive }) => `${item} text-foreground ${isActive ? 'bg-brand-soft/60 font-medium' : ''}`}
                >
                  {link.label}
                </NavLink>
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
