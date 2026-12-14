import { barItem } from '../ui/styles.ts'

/**
 * "Decisions" with a count of the open ones, the count in Pool (#89; it was
 * quiet with no colour, Ali, Dec 9), in a soft grey circle since #87.
 * Opens the oldest open decision in the panel, else the first one; outlined
 * while the panel is open. On phones, just the count in the outline (#15), or
 * a check when none are open; the label still names it for screen readers,
 * and the tap area grows to 44 px.
 */
export default function DecisionsButton({ active, open, onOpen }: { active: boolean; open: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={active}
      aria-label={open ? `Decisions, ${open} need${open === 1 ? 's' : ''} you` : 'Decisions'}
      // The top bar's button style, as on the other pages (#87, Ali, Dec 13); open, it's the "current" one.
      className={`relative shrink-0 gap-2 max-sm:px-2 max-sm:after:absolute max-sm:after:-inset-0.5 ${barItem(active)}`}
    >
      <span className="max-sm:hidden">Decisions</span>
      {open > 0 ? (
        // The number in Pool inside a soft grey circle (#87, Ali, Dec 13: the solid Pool one looked out of place).
        <span className="min-w-5 rounded-full border border-border-strong px-1.5 text-center text-xs/[1.125rem] font-semibold text-brand-text tabular-nums">
          {open}
        </span>
      ) : (
        <svg
          aria-hidden
          viewBox="0 0 24 24"
          className="size-5 p-0.5 text-muted sm:hidden"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M5 12.5l4.5 4.5L19 7.5" />
        </svg>
      )}
    </button>
  )
}
