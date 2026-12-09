import type { ReactNode } from 'react'

// Phone-first page shell shared by every page.
export default function Layout({ title, children }: { title: ReactNode; children: ReactNode }) {
  return (
    <main className="mx-auto min-h-dvh max-w-xl px-5 py-8 text-slate-900">
      <p className="text-sm font-semibold tracking-wide text-indigo-600">Tap In</p>
      <h1 className="mt-1 text-2xl font-bold break-words">{title}</h1>
      <div className="mt-4 space-y-3 text-slate-700">{children}</div>
    </main>
  )
}
