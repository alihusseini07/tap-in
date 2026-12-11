import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '../session/icons.tsx'

export interface MenuItem {
  label: string
  onSelect: () => void
  danger?: boolean
}

/**
 * A "…" button that opens a short list of actions (#84: a member's or the
 * team's), as the viewer menu does (#50): a disclosure, closed by Escape or
 * a click outside, with focus back on the button.
 */
export default function RowMenu({ label, items }: { label: string; items: MenuItem[] }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const first = useRef<HTMLButtonElement>(null)
  const reduced = useReducedMotion()

  // Opening moves focus to the first item, so the keyboard lands in the menu (clean-ui review).
  useEffect(() => {
    if (open) first.current?.focus()
  }, [open])

  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      setOpen(false)
      button.current?.focus()
    }
    document.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  if (items.length === 0) return null
  return (
    <div ref={root} className="relative shrink-0">
      <button
        ref={button}
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={label}
        onClick={() => setOpen((o) => !o)}
        className="flex size-11 items-center justify-center rounded-control text-muted transition-colors duration-150 hover:bg-brand-soft/50 hover:text-foreground"
      >
        <Icon name="dots" className="size-5" />
      </button>
      <AnimatePresence>
        {open && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: reduced ? 0 : 0.15, ease: 'easeOut' }}
            className="absolute top-full right-0 z-30 mt-1 w-52 rounded-card border border-border bg-surface p-1.5 shadow-lg"
          >
            {items.map((item, index) => (
              <button
                key={item.label}
                ref={index === 0 ? first : undefined}
                type="button"
                onClick={() => {
                  setOpen(false)
                  // Back on the button first, so a dialog the item opens returns focus there.
                  button.current?.focus()
                  item.onSelect()
                }}
                className={`flex min-h-10 w-full items-center rounded-control px-2.5 py-2 text-left text-sm transition-colors duration-150 hover:bg-fill ${
                  item.danger ? 'text-danger-text' : 'text-foreground'
                }`}
              >
                {item.label}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}
