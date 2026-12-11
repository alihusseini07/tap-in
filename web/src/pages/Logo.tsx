/**
 * Tap In's mark, the Tee drop (#89): a T for Tap, drawn as a tee joint
 * tapping into a live line, with one drop falling from it (one decision, sent
 * to one person). Drawn in Pool (`text-brand`) with `currentColor`. The
 * viewBox is the issue's 64 × 64 artwork cropped to the shape, so its size is
 * the shape's size; `public/favicon.svg` is the same artwork on a dark tile.
 */
export function Mark({ className = '' }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox="9 13 46 46"
      className={`shrink-0 text-brand ${className}`}
    >
      <path d="M14 18h36M32 18v18" stroke="currentColor" strokeWidth="9" strokeLinecap="round" fill="none" />
      <circle cx="32" cy="51" r="6.5" fill="currentColor" />
    </svg>
  )
}

/**
 * The mark, then "tap in" in lowercase bold, tight (#89). The mark is about
 * 1.25× the cap height (Geist's caps are 0.7em). `wordClassName` lets the
 * live page's top bar hide the word on phones. The link around it names it
 * "Tap In" for screen readers.
 */
export function Wordmark({ wordClassName = '' }: { wordClassName?: string }) {
  return (
    <>
      <Mark className="size-[0.9em]" />
      {/* A name, not words: browser translation leaves it alone. */}
      <span translate="no" className={`font-bold tracking-[-0.04em] ${wordClassName}`}>
        tap in
      </span>
    </>
  )
}
