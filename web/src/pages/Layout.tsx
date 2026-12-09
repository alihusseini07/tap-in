import type { ReactNode } from 'react'
import { Link } from 'react-router'
import ThemeToggle from './ThemeToggle.tsx'

/**
 * The full-width bar at the top of every page (#50): the wordmark, then
 * whatever the page adds, with the theme toggle at the far right.
 */
export function TopBar({
  children,
  end,
  themeToggle = true,
}: {
  children?: ReactNode
  end?: ReactNode
  /** The live page moves the theme switch into its viewer menu. */
  themeToggle?: boolean
}) {
  return (
    <header className="sticky top-0 z-10 border-b border-border bg-background">
      <div className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2 sm:px-6">
        <Link to="/" className="flex shrink-0 items-center gap-2 rounded-control font-semibold text-foreground">
          <span aria-hidden className="size-2.5 rounded-full bg-accent" />
          Tap In
        </Link>
        <div className="flex min-w-0 flex-1 items-center gap-3">{children}</div>
        <div className="flex items-center gap-2">
          {end}
          {themeToggle && <ThemeToggle />}
        </div>
      </div>
    </header>
  )
}

// The shell for simple pages (home, not found, the name form, connection
// messages): the top bar over a readable column. The live session has its own
// full-width chat layout.
export default function Layout({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <TopBar />
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6">
        <h1 className="text-2xl font-semibold text-balance break-words">{title}</h1>
        <div className="mt-4 space-y-3 text-pretty text-foreground">{children}</div>
      </main>
    </div>
  )
}
