import type { ReactNode } from 'react'
import { Link } from 'react-router'
import { Wordmark } from '../Logo.tsx'
import ThemeToggle from '../ThemeToggle.tsx'

/**
 * The frame for signing in and connecting Claude Code (#59, Ali, Dec 10): a
 * narrow column centred in the window, under the Tap In wordmark (#89), with nothing
 * else on the page but the theme switch.
 */
export default function AuthFrame({
  title,
  subtitle,
  children,
  footer,
}: {
  title: ReactNode
  subtitle?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  return (
    <div className="flex min-h-dvh flex-col bg-background px-4 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
      <div className="flex justify-end py-2">
        <ThemeToggle />
      </div>
      <main className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center pb-16">
        {/* The tap area grows to 44 px without changing the look (#89 review). */}
        <Link
          to="/"
          aria-label="Tap In"
          className="relative mb-8 flex w-fit items-center gap-1.5 rounded-control text-xl text-foreground transition-opacity duration-150 after:absolute after:-inset-2 hover:opacity-80 focus-visible:outline-offset-4"
        >
          <Wordmark />
        </Link>
        <h1 className="text-2xl font-semibold text-balance">{title}</h1>
        {subtitle && <div className="mt-2 text-pretty text-muted">{subtitle}</div>}
        <div className="mt-8">{children}</div>
        {footer && <div className="mt-8 text-sm text-pretty text-subtle">{footer}</div>}
      </main>
    </div>
  )
}
