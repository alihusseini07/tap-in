import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTheme } from '../../lib/theme.ts'

/**
 * The viewer, as one round avatar in the top bar (#50, Ali, Dec 9). Its menu
 * holds who they're watching as, Change name, and light or dark mode, so the
 * bar itself stays quiet. Escape or a click outside closes it.
 */
export default function ViewerMenu({ name, onChangeName }: { name: string; onChangeName: () => void }) {
  const [open, setOpen] = useState(false)
  const [theme, setTheme] = useTheme()
  const root = useRef<HTMLDivElement>(null)
  const shown = name || 'Guest'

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
        className="flex size-8 items-center justify-center rounded-full bg-fill-strong text-xs font-semibold text-foreground transition-shadow duration-150 hover:ring-2 hover:ring-border-strong"
      >
        {initials(shown)}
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

/** "Priya (fake)" → "PF"; one word → its first letter. */
function initials(name: string): string {
  const letters = name
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .trim()
    .split(/\s+/)
    .map((word) => word.charAt(0))
    .slice(0, 2)
    .join('')
  return letters.toUpperCase() || '?'
}
