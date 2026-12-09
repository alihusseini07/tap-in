import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import type { LiveState } from '../lib/liveSession.ts'
import { getSupabase } from '../lib/supabase.ts'
import { timelineItems, type TimelineItem } from '../lib/timeline.ts'
import { useLiveSession } from '../lib/useLiveSession.ts'
import Layout from './Layout.tsx'
import DecisionItem from './session/DecisionItem.tsx'
import SteerItem from './session/SteerItem.tsx'
import StepItem from './session/StepItem.tsx'

/** The viewer's name, remembered in this browser (#13). */
const NAME_KEY = 'tap-in:viewer-name'

// The live session (#13): opened from the /collaborate link.
export default function SessionPage() {
  const { token = '' } = useParams()
  const supabase = getSupabase()
  if ('missing' in supabase) {
    return (
      <Layout title="Live session">
        <p>This page isn't set up yet: {supabase.missing.join(' and ')} missing.</p>
      </Layout>
    )
  }
  return <LiveSession client={supabase} token={token} />
}

function LiveSession({ client, token }: { client: SupabaseClient<Database>; token: string }) {
  // A returning viewer joins straight away under the remembered name (Ali, Dec 9).
  const [name, setName] = useState<string | null>(() => localStorage.getItem(NAME_KEY))
  const [editing, setEditing] = useState(false)
  const state = useLiveSession(client, token, editing ? null : name)
  const items = timelineItems(state.timeline)
  const end = useStickToBottom(items.length)

  if (name === null || editing) {
    return (
      <NameForm
        initial={name ?? ''}
        onJoin={(chosen) => {
          localStorage.setItem(NAME_KEY, chosen)
          setName(chosen)
          setEditing(false)
        }}
      />
    )
  }

  return (
    <Layout title={state.session?.project ?? 'Live session'}>
      <Header state={state} name={name} onChangeName={() => setEditing(true)} />
      <Message state={state} empty={items.length === 0} />
      <ol className="space-y-3">
        {items.map((item) => (
          <Item key={`${item.type}-${item.row.id}`} item={item} stopped={state.status === 'stopped'} />
        ))}
      </ol>
      <div ref={end} />
    </Layout>
  )
}

function Item({ item, stopped }: { item: TimelineItem; stopped: boolean }) {
  if (item.type === 'step') return <StepItem step={item.row} stopped={stopped} />
  if (item.type === 'decision') return <DecisionItem decision={item.row} />
  return <SteerItem steer={item.row} />
}

function Header({ state, name, onChangeName }: { state: LiveState; name: string; onChangeName: () => void }) {
  const started = state.session && new Date(state.session.created_at)
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
      {state.status === 'live' && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-0.5 font-medium text-emerald-700">
          <span aria-hidden className="size-2 animate-pulse rounded-full bg-emerald-500" />
          <span>Live</span>
        </span>
      )}
      {state.status === 'stopped' && (
        <span className="rounded-full bg-slate-100 px-2 py-0.5 font-medium text-slate-600">Sharing stopped</span>
      )}
      {started && <span>Started {started.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
      <span>
        Watching as {name || 'Guest'} ·{' '}
        <button type="button" className="underline hover:text-slate-700" onClick={onChangeName}>
          Change name
        </button>
      </span>
    </div>
  )
}

function Message({ state, empty }: { state: LiveState; empty: boolean }) {
  switch (state.status) {
    case 'connecting':
      return <p className="text-slate-500">Connecting…</p>
    case 'invalid-link':
      return <p>This link doesn't work. It may have been turned off.</p>
    case 'stopped':
      return <p className="font-semibold">The host stopped sharing.</p>
    case 'error':
      return (
        <p>
          Something went wrong: {state.error}.{' '}
          <button type="button" className="underline" onClick={() => window.location.reload()}>
            Try again
          </button>
        </p>
      )
    default:
      return empty ? <p className="text-slate-500">Claude's actions will appear here as they happen.</p> : null
  }
}

/**
 * Keeps the page at the newest entry while the viewer is at the bottom, and
 * leaves it alone once they scroll up to read. Returns a ref for an element
 * after the list.
 */
function useStickToBottom(count: number) {
  const end = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  useEffect(() => {
    const onScroll = () => {
      const page = document.documentElement
      atBottom.current = window.innerHeight + window.scrollY >= page.scrollHeight - 80
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  useLayoutEffect(() => {
    // scrollIntoView is missing in jsdom (tests), hence the `?.`.
    if (count > 0 && atBottom.current) end.current?.scrollIntoView?.({ block: 'end' })
  }, [count])
  return end
}

function NameForm({ initial, onJoin }: { initial: string; onJoin: (name: string) => void }) {
  const [value, setValue] = useState(initial)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    // Blank means Guest. Send it as "Guest", not "": join_session keeps a
    // browser's earlier name when given a blank one.
    onJoin(value.trim() || 'Guest')
  }
  return (
    <Layout title="Join the live session">
      <form onSubmit={submit} className="space-y-3">
        <label className="block">
          <span className="text-sm font-medium">Your name</span>
          <input
            className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2"
            value={value}
            maxLength={60}
            autoFocus
            placeholder="So others know who's watching"
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <button type="submit" className="rounded-md bg-indigo-600 px-4 py-2 font-semibold text-white">
          Join
        </button>
        <p className="text-sm text-slate-500">Leave it blank to join as Guest.</p>
      </form>
    </Layout>
  )
}
