import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Wordmark } from './Logo.tsx'
import SignedInNav from './SignedInNav.tsx'
import ThemeToggle from './ThemeToggle.tsx'
import { barTint } from './ui/styles.ts'

/**
 * The full-width bar at the top of every page (#50): the wordmark (#89), then
 * whatever the page adds, and its own controls at the far right (`end`).
 * `compact` (the live session, #15): on phones the word gives way to the
 * mark, leaving room for the other viewers.
 */
export function TopBar({ children, end, compact = false }: { children?: ReactNode; end?: ReactNode; compact?: boolean }) {
  return (
    // A slight Pool tint in each mode: a light diagonal gradient from the
    // logo (#89, Ali), kept even across the bar (#87, Ali: its end was
    // nearly white in light mode), with the bottom corners slightly rounded.
    // The browser bar (theme.ts) has the bar's end colour. The header itself
    // is page-coloured, so what scrolls under the bar doesn't show through
    // its rounded corners (#87 review).
    <header className="sticky top-0 z-10 bg-background">
      <div className={`flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 rounded-b-control border-b border-border ${barTint} px-4 py-2 sm:px-6`}>
        {/* Compact on phones, just the mark (Ali, Dec 9, #15). The link is
            named "Tap In" for screen readers, and the tap area stays 44 px. */}
        <Link
          to="/"
          aria-label="Tap In"
          // A wider focus offset gives the ring room around the mark (#89 review).
          className={`flex shrink-0 items-center gap-1.5 rounded-control text-lg text-foreground transition-opacity duration-150 hover:opacity-80 focus-visible:outline-offset-4 ${
            compact ? 'relative max-sm:size-6 max-sm:justify-center max-sm:after:absolute max-sm:after:-inset-2.5' : ''
          }`}
        >
          <Wordmark wordClassName={compact ? 'max-sm:sr-only' : ''} />
        </Link>
        <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
        <div className="flex items-center gap-2">
          {end}
        </div>
      </div>
    </header>
  )
}

// The shell for simple pages (home, not found, the name form, connection
// messages): the top bar over a readable column. The live session has its own
// full-width chat layout. #60: `nav` puts the signed-in pages' links in the
// bar (Dashboard, Teams, Account, More); `wide` gives the page the whole width, with side
// space that grows with the screen (the dashboard's columns, Ali, Dec 12).
export default function Layout({
  title,
  children,
  nav = false,
  wide = false,
  medium = false,
  bare = false,
  large = false,
}: {
  title: ReactNode
  children: ReactNode
  /** Signed in: the signed-in links; null: not known yet, so the bar's end stays empty. */
  nav?: boolean | null
  wide?: boolean
  /** A wider centred column (Teams, #87: as wide as Settings' and How to use's text). */
  medium?: boolean
  /** No heading from the layout: the page places its own `<h1>` (Settings, #87). */
  bare?: boolean
  /** A bigger heading: the page's one most important line (the dashboard's greeting). */
  large?: boolean
}) {
  return (
    <div className="flex min-h-dvh flex-col">
      <TopBar end={nav === null ? null : nav ? <SignedInNav /> : <ThemeToggle />} />
      <main className={`mx-auto w-full flex-1 py-8 ${wide ? 'px-[clamp(1rem,5vw,8rem)]' : medium ? 'max-w-[60rem] px-4 sm:px-6' : 'max-w-3xl px-4 sm:px-6'}`}>
        {bare ? (
          children
        ) : (
          <>
            <h1 className={`font-semibold text-balance break-words ${large ? 'text-2xl sm:text-3xl' : 'text-2xl'}`}>{title}</h1>
            <div className="mt-4 space-y-3 text-pretty text-foreground">{children}</div>
          </>
        )}
      </main>
    </div>
  )
}
