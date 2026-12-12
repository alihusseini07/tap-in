import { Icon } from './icons.tsx'

/**
 * #100: "Files" with how many files the session changed or a brief attached,
 * like `DecisionsButton`, the other way round: Decisions fills its count in
 * Pool (they need an answer), Files writes its number in Pool on a quiet pill
 * (Ali, Dec 11). Opens the file panel's list; outlined while the panel is open. On
 * phones, a page icon and the count; the label still names it, and the tap
 * area grows to 44 px.
 */
export default function FilesButton({ active, count, onOpen }: { active: boolean; count: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={active}
      aria-label={`Files, ${count} changed`}
      className={`relative inline-flex h-8 shrink-0 items-center gap-2 rounded-control border px-1.5 max-sm:after:absolute max-sm:after:-inset-1.5 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-fill sm:px-2.5 ${
        active ? 'border-foreground' : 'border-border'
      }`}
    >
      <Icon name="read" className="size-4 text-muted sm:hidden" />
      <span className="max-sm:hidden">Files</span>
      <span className="min-w-5 rounded-full bg-fill px-1.5 text-center text-xs/5 font-semibold text-brand-text tabular-nums">{count}</span>
    </button>
  )
}
