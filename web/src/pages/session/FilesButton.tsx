import { barItem } from '../ui/styles.ts'
import { Icon } from './icons.tsx'

/**
 * #100: "Files", opening the file panel's list (closing it when it's open,
 * #87); outlined while the panel is open. How many files the session changed
 * or a brief attached is in its label only (#87, Ali, Dec 13: no number on
 * screen; Decisions keeps its count, since those need an answer). On phones,
 * a page icon; the label still names it, and the tap area grows to 44 px.
 */
export default function FilesButton({ active, count, onOpen }: { active: boolean; count: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={active}
      aria-label={`Files, ${count} changed`}
      // The top bar's button style, as on the other pages (#87, Ali, Dec 13); open, it's the "current" one.
      className={`relative shrink-0 gap-2 max-sm:px-2 max-sm:after:absolute max-sm:after:-inset-0.5 ${barItem(active)}`}
    >
      <Icon name="read" className="size-4 text-muted sm:hidden" />
      {/* No number on screen (#87, Ali, Dec 13); the label still says how many. */}
      <span className="max-sm:hidden">Files</span>
    </button>
  )
}
