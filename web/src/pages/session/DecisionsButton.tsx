/**
 * "Decisions" with a count of the open ones, the count in Pool (#89; it was
 * quiet with no colour, Ali, Dec 9).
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
      className={`relative inline-flex h-8 shrink-0 items-center gap-2 rounded-control border px-1.5 max-sm:after:absolute max-sm:after:-inset-1.5 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-fill sm:px-2.5 ${
        active ? 'border-foreground' : 'border-border'
      }`}
    >
      <span className="max-sm:hidden">Decisions</span>
      {open > 0 ? (
        <span className="min-w-5 rounded-full bg-accent px-1.5 text-center text-xs/5 font-semibold text-accent-foreground tabular-nums">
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
