import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import type { LiveState } from '../lib/liveSession.ts'
import { timelineItems, type TimelineItem } from '../lib/timeline.ts'
import { useLiveSession } from '../lib/useLiveSession.ts'
import { ConnectionMessage, NAME_KEY, WithSupabase } from './connection.tsx'
import Layout from './Layout.tsx'
import DecisionItem from './session/DecisionItem.tsx'
import SteerItem from './session/SteerItem.tsx'
import StepItem from './session/StepItem.tsx'

// The live session (#13): opened from the /collaborate link.
export default function SessionPage() {
  const { token = '' } = useParams()
  return <WithSupabase title="Live session">{(client) => <LiveSession client={client} token={token} />}</WithSupabase>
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
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
      {state.status === 'live' && (
        <span className="inline-flex items-center gap-1.5 rounded-full bg-success-soft px-2 py-0.5 font-medium text-success-text">
          <span aria-hidden className="size-2 animate-pulse rounded-full bg-success" />
          <span>Live</span>
        </span>
      )}
      {state.status === 'stopped' && (
        <span className="rounded-full bg-fill px-2 py-0.5 font-medium text-muted">Sharing stopped</span>
      )}
      {started && <span>Started {started.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
      <span>
        Watching as {name || 'Guest'} ·{' '}
        <button type="button" className="underline hover:text-foreground" onClick={onChangeName}>
          Change name
        </button>
      </span>
    </div>
  )
}

function Message({ state, empty }: { state: LiveState; empty: boolean }) {
  if (state.status === 'stopped') return <p className="font-semibold">The host stopped sharing.</p>
  if (state.status === 'live') return empty ? <p className="text-muted">Claude's actions will appear here as they happen.</p> : null
  return <ConnectionMessage state={state} />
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
            className="mt-1 block w-full rounded-control border border-border-strong bg-surface px-3 py-2 text-base placeholder:text-subtle"
            value={value}
            maxLength={60}
            autoFocus
            placeholder="So others know who's watching"
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <button type="submit" className="rounded-control bg-accent px-4 py-2 font-semibold text-accent-foreground hover:bg-accent-hover">
          Join
        </button>
        <p className="text-sm text-muted">Leave it blank to join as Guest.</p>
      </form>
    </Layout>
  )
}
