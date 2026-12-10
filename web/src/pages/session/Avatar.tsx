/**
 * Someone's initials in a round avatar (#50, #15): your own in the top bar
 * (`size-8`) and the other viewers beside it (`size-7`). The initials are
 * decoration; whoever uses this gives the name to screen readers.
 */
export function Initials({ name, small = false }: { name: string; small?: boolean }) {
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center rounded-full bg-fill-strong text-xs font-semibold text-foreground ${
        small ? 'size-7 ring-2 ring-background' : 'size-8'
      }`}
    >
      {initials(name)}
    </span>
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
