import type { SupabaseClient } from '@supabase/supabase-js'
import { AnimatePresence, motion } from 'motion/react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { sendAnswer } from '../lib/answer.ts'
import type { Database } from '../lib/database.types.ts'
import type { LiveState } from '../lib/liveSession.ts'
import { groupMinorSteps, type Entry } from '../lib/steps.ts'
import { timelineItems } from '../lib/timeline.ts'
import { useLiveSession } from '../lib/useLiveSession.ts'
import { useMediaQuery } from '../lib/useMediaQuery.ts'
import type { Answering } from './brief/AnswerForm.tsx'
import { ConnectionMessage, NAME_KEY, WithSupabase } from './connection.tsx'
import Layout, { TopBar } from './Layout.tsx'
import DecisionItem from './session/DecisionItem.tsx'
import DecisionPanel from './session/DecisionPanel.tsx'
import SteerItem from './session/SteerItem.tsx'
import StepItem, { StepGroup } from './session/StepItem.tsx'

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
  // The decision open in the panel (#50); null when it's closed.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const close = useCallback(() => setSelectedId(null), [])
  const wide = useMediaQuery('(min-width: 1024px)')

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

  const entries = groupMinorSteps(items)
  const stopped = state.status === 'stopped'
  const host = state.session?.host_name ? `${state.session.host_name} (host)` : 'Host'
  const selected = selectedId ? state.timeline.decisions.get(selectedId) : undefined
  const open = openDecisions(state)
  const answering: Answering | undefined = selected && {
    // The viewer joined with their name, so answers carry it (#10).
    needsName: false,
    send: (answer, note) => sendAnswer(client, { token, decisionId: selected.id, name: null, answer, note }),
  }
  const panel = selected && (
    <DecisionPanel decision={selected} stopped={stopped} answering={answering} onClose={close} />
  )
  return (
    <div className="flex min-h-dvh flex-col">
      <TopBar
        end={
          <>
            {state.status === 'live' && open.length > 0 && <NeedsYou count={open.length} onOpen={() => setSelectedId(open[0].id)} />}
            <Viewer name={name} onChangeName={() => setEditing(true)} />
          </>
        }
      >
        <Header state={state} />
      </TopBar>
      <div className="flex flex-1">
        <div className="flex min-w-0 flex-1 flex-col">
          <main className="mx-auto w-full max-w-3xl flex-1 px-4 pt-6 pb-4 sm:px-6">
            <Message state={state} empty={items.length === 0} />
            <ol className="space-y-1">
              <AnimatePresence initial={false}>
                {entries.map((entry) => (
                  <motion.li
                    key={entryKey(entry)}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.2, ease: 'easeOut' }}
                  >
                    <Item entry={entry} stopped={stopped} host={host} selectedId={selectedId} onOpen={setSelectedId} />
                  </motion.li>
                ))}
              </AnimatePresence>
            </ol>
          </main>
          <NoteBar />
          {/* After the note bar, so the newest entry isn't left under it. */}
          <div ref={end} />
        </div>
        {/* Desktop: a third of the width, squeezing the chat, never covering it (Ali, Dec 9). */}
        <AnimatePresence initial={false}>
          {panel && wide && (
            <motion.aside
              key="panel"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: '33.333vw', opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
              className="sticky top-14 h-[calc(100dvh-3.5rem)] shrink-0 self-start overflow-hidden border-l border-border"
            >
              <div className="h-full w-[33.333vw]">{panel}</div>
            </motion.aside>
          )}
        </AnimatePresence>
      </div>
      {/* Phones and narrow windows: full screen over the chat, for now (mobile is designed later). */}
      <AnimatePresence>
        {panel && !wide && (
          <motion.div
            key="sheet"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            className="fixed inset-0 z-20"
          >
            {panel}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/** The session's open decisions, oldest first. */
function openDecisions(state: LiveState) {
  return [...state.timeline.decisions.values()]
    .filter((d) => d.status === 'open')
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
}

const entryKey = (entry: Entry) => (entry.type === 'group' ? `group-${entry.rows[0].id}` : `${entry.type}-${entry.row.id}`)

function Item({
  entry,
  stopped,
  host,
  selectedId,
  onOpen,
}: {
  entry: Entry
  stopped: boolean
  host: string
  selectedId: string | null
  onOpen: (id: string) => void
}) {
  if (entry.type === 'group') return <StepGroup rows={entry.rows} />
  if (entry.type === 'step') return <StepItem step={entry.row} stopped={stopped} host={host} />
  if (entry.type === 'decision') {
    return <DecisionItem decision={entry.row} selected={entry.row.id === selectedId} onOpen={() => onOpen(entry.row.id)} />
  }
  return <SteerItem steer={entry.row} />
}

/** "2 decisions need you": opens the oldest open one in the panel. */
function NeedsYou({ count, onOpen }: { count: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className="inline-flex shrink-0 items-center gap-2 rounded-full border border-attention-border bg-attention-soft px-3 py-1 text-sm font-medium text-attention-text transition-colors duration-150 hover:border-attention"
    >
      <span aria-hidden className="size-2 rounded-full bg-attention" />
      {count === 1 ? '1 decision needs you' : `${count} decisions need you`}
    </button>
  )
}

function Header({ state }: { state: LiveState }) {
  const session = state.session
  return (
    <div className="flex min-w-0 items-center gap-3 border-l border-border pl-4">
      <div className="min-w-0">
        <h1 className="truncate text-sm font-semibold">{session?.project ?? 'Live session'}</h1>
        {session?.host_name && <p className="truncate text-xs text-subtle">{session.host_name}'s session</p>}
      </div>
      {state.status === 'live' && (
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-success-border bg-success-soft px-2 py-0.5 text-xs font-medium text-success-text">
          <span aria-hidden className="size-1.5 animate-pulse rounded-full bg-success" />
          <span>Live</span>
        </span>
      )}
      {state.status === 'stopped' && (
        <span className="shrink-0 rounded-full border border-border bg-fill px-2 py-0.5 text-xs font-medium text-muted">Sharing stopped</span>
      )}
    </div>
  )
}

function Viewer({ name, onChangeName }: { name: string; onChangeName: () => void }) {
  return (
    <p className="text-sm text-muted">
      Watching as {name || 'Guest'} ·{' '}
      <button type="button" className="rounded-md underline underline-offset-4 hover:text-foreground" onClick={onChangeName}>
        Change name
      </button>
    </p>
  )
}

/** The note box, shown but off until steering lands (#14). */
function NoteBar() {
  return (
    <div className="sticky bottom-0 bg-background px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
      <div className="mx-auto max-w-3xl">
        <div className="flex items-end gap-2 rounded-card border border-border bg-surface p-2 pl-4">
          <textarea
            disabled
            rows={1}
            aria-label="Note to Claude"
            placeholder="Send Claude a note…"
            className="min-h-10 flex-1 resize-none bg-transparent py-2 text-base outline-none placeholder:text-subtle disabled:cursor-not-allowed"
          />
          <button
            type="button"
            disabled
            aria-label="Send note"
            className="flex size-10 shrink-0 items-center justify-center rounded-control bg-fill-strong text-subtle disabled:cursor-not-allowed"
          >
            <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 19V5M6 11l6-6 6 6" />
            </svg>
          </button>
        </div>
        <p className="mt-1.5 text-center text-xs text-subtle">Notes to Claude are coming soon. They reach Claude after its current step.</p>
      </div>
    </div>
  )
}

function Message({ state, empty }: { state: LiveState; empty: boolean }) {
  if (state.status === 'stopped') return <p className="mb-4 text-center text-sm font-medium text-muted">The host stopped sharing.</p>
  if (state.status === 'live') return empty ? <p className="py-12 text-center text-muted">Claude's actions will appear here as they happen.</p> : null
  return (
    <div className="py-12 text-center text-muted">
      <ConnectionMessage state={state} />
    </div>
  )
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
