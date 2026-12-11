/**
 * Tap In's wordmark (#89): the Tee drop mark, then "tap in" in lowercase
 * bold, tight. The mark is a T for Tap, drawn as a tee joint tapping into a
 * live line, with one drop falling from it (one decision, sent to one
 * person), in Pool (`text-brand`) with `currentColor`. Its viewBox is the
 * issue's 64 × 64 artwork cropped to the shape, so its size is the shape's
 * size: about 1.25× the cap height (Geist's caps are 0.7em).
 * `public/favicon.svg` is the same artwork on a dark tile.
 *
 * `wordClassName` lets the live page's top bar hide the word on phones. The
 * link around it names it "Tap In" for screen readers.
 */
export function Wordmark({ wordClassName = '' }: { wordClassName?: string }) {
  return (
    <>
      <svg aria-hidden="true" focusable="false" viewBox="9 13 46 46" className="size-[0.9em] shrink-0 text-brand">
        <path d="M14 18h36M32 18v18" stroke="currentColor" strokeWidth="9" strokeLinecap="round" fill="none" />
        <circle cx="32" cy="51" r="6.5" fill="currentColor" />
      </svg>
      {/* A name, not words: browser translation leaves it alone. */}
      <span translate="no" className={`font-bold tracking-[-0.04em] ${wordClassName}`}>
        tap in
      </span>
    </>
  )
}
