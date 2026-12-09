/**
 * "Decisions" with a count of the open ones (Ali, Dec 9: quiet, no colour).
 * Opens the oldest open decision in the panel, else the first one; outlined
 * while the panel is open.
 */
export default function DecisionsButton({ active, open, onOpen }: { active: boolean; open: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={active}
      aria-label={open ? `Decisions, ${open} need${open === 1 ? 's' : ''} you` : 'Decisions'}
      className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-control border px-2.5 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-fill ${
        active ? 'border-foreground' : 'border-border'
      }`}
    >
      Decisions
      {open > 0 && (
        <span className="min-w-5 rounded-full bg-foreground px-1.5 text-center text-xs/5 font-semibold text-background tabular-nums">
          {open}
        </span>
      )}
    </button>
  )
}
