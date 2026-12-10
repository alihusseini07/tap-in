import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTheme } from '../../lib/theme.ts'
import { useMediaQuery } from '../../lib/useMediaQuery.ts'
import { Initials } from './Avatar.tsx'

/**
 * The viewer, as one round avatar in the top bar (#50, Ali, Dec 9); on
 * phones, three dots (#15). Its menu
 * holds who they're watching as, Change name, and light or dark mode, so the
 * bar itself stays quiet. Escape or a click outside closes it.
 */
export default function ViewerMenu({ name, onChangeName }: { name: string; onChangeName: () => void }) {
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useTheme()
  const root = useRef<HTMLDivElement>(null)
  const shown = name || 'Guest'
  const wide = useMediaQuery('(min-width: 640px)')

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
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={`You: ${shown}`}
        onClick={() => setOpen((o) => !o)}
        className={`rounded-full transition-[box-shadow,background-color] duration-150 ${
          wide ? 'hover:ring-2 hover:ring-border-strong' : 'flex size-8 items-center justify-center text-muted hover:bg-fill'
        }`}
      >
        {/* On phones, three dots instead of your initials (Ali, Dec 9, #15),
            leaving the bar's avatars to the other viewers. */}
        {wide ? <Initials name={shown} /> : <MoreIcon />}
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="absolute top-full right-0 z-30 mt-2 w-60 rounded-card border border-border bg-surface p-1.5 shadow-lg"
          >
            <p className="px-2.5 pt-1.5 pb-2 text-sm text-muted">
              Watching as <span className="font-medium break-words text-foreground">{shown}</span>
            </p>
            <div className="border-t border-border pt-1.5">
              <MenuButton
                onClick={() => {
                  setOpen(false)
                  onChangeName()
                }}
              >
                Change name
              </MenuButton>
              <MenuButton onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
                {theme === 'dark' ? 'Light mode' : 'Dark mode'}
              </MenuButton>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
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
    <svg aria-hidden viewBox="0 0 24 24" className="size-5" fill="currentColor">
      <circle cx="5" cy="12" r="1.75" />
      <circle cx="12" cy="12" r="1.75" />
      <circle cx="19" cy="12" r="1.75" />
    </svg>
  )
}
