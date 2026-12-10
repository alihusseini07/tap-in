import type { ReactNode } from 'react'
import { Link } from 'react-router'
import ThemeToggle from '../ThemeToggle.tsx'

/**
 * The frame for signing in and connecting Claude Code (#59, Ali, Dec 10): a
 * narrow column centred in the window, under the Tap In mark, with nothing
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
        <Link to="/" className="mb-8 flex w-fit items-center gap-2 rounded-control font-semibold text-foreground">
          <span aria-hidden className="size-3 rounded-full bg-accent" />
          Tap In
        </Link>
        <h1 className="text-2xl font-semibold text-balance">{title}</h1>
        {subtitle && <div className="mt-2 text-pretty text-muted">{subtitle}</div>}
        <div className="mt-8">{children}</div>
        {footer && <div className="mt-8 text-sm text-pretty text-subtle">{footer}</div>}
      </main>
    </div>
  )
}
