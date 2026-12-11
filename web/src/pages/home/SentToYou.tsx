import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { formatClock } from '../../lib/brief.ts'
import type { Database } from '../../lib/database.types.ts'
import { sentLine, sentToMe, type SentItem } from '../../lib/sends.ts'
import { Icon } from '../session/icons.tsx'
import { Summary } from '../session/parts.tsx'
import { useNow } from '../session/useNow.ts'
import { inlineCode } from './styles.ts'

type State = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; items: SentItem[] }

/**
 * What teammates sent this account (#84), newest first, each opening its
 * link. Only links still shared are listed, so a stop takes an item away.
 * It loads again when the tab comes back into view; live updates are #60's.
 */
export default function SentToYou({ client }: { client: SupabaseClient<Database> }) {
  const [state, setState] = useState<State>({ status: 'loading' })
  // Each change loads again, as Devices does; a newer load wins.
  const [loads, setLoads] = useState(0)
  // Times read as today's clock time, or a weekday, so a minute's tick is plenty.
  const now = useNow(60_000)
  const load = () => setLoads((n) => n + 1)

  useEffect(() => {
    let live = true
    void sentToMe(client).then((result) => {
      if (live) setState(result.ok ? { status: 'ready', items: result.items } : { status: 'failed' })
    })
    return () => {
      live = false
    }
  }, [client, loads])

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') setLoads((n) => n + 1)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [])

  if (state.status === 'loading') return <p className="text-muted">Loading what teammates sent you…</p>
  if (state.status === 'failed') {
    return (
      <p className="text-pretty text-muted" role="alert">
        Couldn't load what teammates sent you.{' '}
        <button type="button" className="font-medium text-foreground underline" onClick={load}>
          Try again
        </button>
      </p>
    )
  }
  if (state.items.length === 0) {
    return (
      <p className="text-pretty text-muted">
        Nothing right now. When a teammate runs <code className={inlineCode}>/tap-in:collaborate</code> or{' '}
        <code className={inlineCode}>/tap-in:ask-teammate</code> with your name, it shows here while they're sharing.
      </p>
    )
  }

  return (
    <ul className="divide-y divide-border border-y border-border">
      {state.items.map((item) => {
        const { who, what, question } = sentLine(item)
        const when = formatClock(item.sentAt, now)
        return (
          <li key={item.id}>
            <Link
              to={item.path}
              className="group -mx-2 flex min-h-11 items-center gap-3 rounded-control px-2 py-3 transition-colors duration-150 hover:bg-brand-soft/50"
            >
              <span
                aria-hidden
                className="flex size-10 shrink-0 items-center justify-center rounded-control bg-brand-soft text-brand-text"
              >
                <Icon name={item.kind === 'session' ? 'run' : 'ask'} className="size-5" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="line-clamp-2 break-words text-pretty">
                  <span className="font-medium">{who}</span> {what}
                  {question && (
                    <>
                      {' '}
                      <Summary text={question} />
                    </>
                  )}
                </span>
                <span className="mt-0.5 block truncate text-sm text-subtle tabular-nums">
                  {item.project ? `${item.project} · ` : ''}
                  <time dateTime={item.sentAt}>{when}</time>
                </span>
              </span>
              <Icon name="chevron" className="size-4 shrink-0 text-subtle transition-colors group-hover:text-foreground" />
            </Link>
          </li>
        )
      })}
    </ul>
  )
}
