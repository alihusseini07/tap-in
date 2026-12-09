import type { ReactNode } from 'react'
import { Link } from 'react-router'
import ThemeToggle from './ThemeToggle.tsx'

// The app shell every page shares (#50): a full-width header with the
// wordmark and the theme toggle, over the page. The content keeps a readable
// width until the collab view becomes a full-width chat (#50, Stage 2).
export default function Layout({
  title,
  kicker,
  children,
}: {
  title: ReactNode
  /** A short line above the title, e.g. who a decision is for. */
  kicker?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 border-b border-border bg-background">
        <div className="flex h-14 items-center justify-between gap-4 px-4 sm:px-6">
          <Link to="/" className="flex items-center gap-2 rounded-control font-semibold text-foreground">
            <span aria-hidden className="size-2.5 rounded-full bg-accent" />
            Tap In
          </Link>
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6">
        {kicker && <p className="mb-2 text-sm text-muted">{kicker}</p>}
        <h1 className="text-2xl font-semibold text-balance break-words">{title}</h1>
        <div className="mt-4 space-y-3 text-pretty text-foreground">{children}</div>
      </main>
    </div>
  )
}
