import type { SupabaseClient } from '@supabase/supabase-js'
import { useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import { getSupabase } from '../lib/supabase.ts'
import { codeSpans, timelineItems } from '../lib/timeline.ts'
import { useLiveSession } from '../lib/useLiveSession.ts'
import Layout from './Layout.tsx'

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
  const [name, setName] = useState<string | null>(() => localStorage.getItem(NAME_KEY))
  const [editing, setEditing] = useState(false)
  const state = useLiveSession(client, token, editing ? null : name)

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

  const title = state.session?.project ?? 'Live session'
  return (
    <Layout title={title}>
      <p className="text-sm text-slate-500">
        Watching as {name || 'Guest'} ·{' '}
        <button type="button" className="underline" onClick={() => setEditing(true)}>
          Change name
        </button>
      </p>
      {state.status === 'connecting' && <p>Connecting…</p>}
      {state.status === 'invalid-link' && <p>This link doesn't work. It may have been turned off.</p>}
      {state.status === 'error' && (
        <p>
          Something went wrong: {state.error}.{' '}
          <button type="button" className="underline" onClick={() => window.location.reload()}>
            Try again
          </button>
        </p>
      )}
      {state.status === 'stopped' && <p className="font-semibold">The host stopped sharing.</p>}
      <ol className="space-y-2">
        {timelineItems(state.timeline).map((item) =>
          item.type === 'step' ? (
            <li key={`step-${item.row.id}`}>
              {item.row.status ? `[${item.row.status}] ` : `[${item.row.kind}] `}
              {codeSpans(item.row.summary).map((span, i) =>
                span.code ? <code key={i}>{span.text}</code> : <span key={i}>{span.text}</span>,
              )}
              {item.row.detail && <span className="text-slate-500"> · {item.row.detail}</span>}
            </li>
          ) : null,
        )}
      </ol>
    </Layout>
  )
}

function NameForm({ initial, onJoin }: { initial: string; onJoin: (name: string) => void }) {
  const [value, setValue] = useState(initial)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    onJoin(value.trim())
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
