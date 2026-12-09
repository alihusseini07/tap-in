import type { SupabaseClient } from '@supabase/supabase-js'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useCallback, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { useParams } from 'react-router'
import { sendAnswer } from '../lib/answer.ts'
import { answerLabel, forWhom } from '../lib/brief.ts'
import type { Database } from '../lib/database.types.ts'
import type { LiveState } from '../lib/liveSession.ts'
import { groupMinorSteps, type Entry } from '../lib/steps.ts'
import { timelineItems, type Timeline } from '../lib/timeline.ts'
import { useLiveSession } from '../lib/useLiveSession.ts'
import { useMediaQuery } from '../lib/useMediaQuery.ts'
import type { Answering } from './brief/AnswerForm.tsx'
import { ConnectionMessage, NAME_KEY, WithSupabase } from './connection.tsx'
import Layout, { TopBar } from './Layout.tsx'
import DecisionItem from './session/DecisionItem.tsx'
import DecisionPanel from './session/DecisionPanel.tsx'
import SteerItem from './session/SteerItem.tsx'
import ViewerMenu from './session/ViewerMenu.tsx'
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
  const { scroller, onScroll } = useStickToBottom(items.length)
  // The decision open in the panel (#50); null when it's closed. Focus goes
  // back to whatever opened it when it closes.
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const opener = useRef<HTMLElement | null>(null)
  const openPanel = useCallback((id: string | null) => {
    if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('[data-panel]')) {
      opener.current = document.activeElement
    }
    setSelectedId(id)
  }, [])
  const close = useCallback(() => {
    setSelectedId(null)
    opener.current?.focus()
  }, [])
  const wide = useMediaQuery('(min-width: 1024px)')
  const reduced = useReducedMotion()
  const announcement = useAnnouncements(state)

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
    <DecisionPanel key={selected.id} decision={selected} stopped={stopped} answering={answering} onClose={close} />
  )
  const split = Boolean(panel && wide)
  return (
    // An app shell: the chat scrolls inside its own pane, so with the panel
    // open the two sit side by side as rounded panes on the canvas, rounded
    // only where they meet (Ali, Dec 9).
    <div className="flex h-dvh overflow-hidden bg-canvas">
      {/* Key events, read out by screen readers (not every step: that would be noise). */}
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <div
        // Behind the full-screen panel on phones, the chat can't be reached.
        inert={Boolean(panel && !wide)}
        className={`flex min-w-0 flex-1 flex-col overflow-hidden bg-background transition-[border-radius] duration-200 ${
          split ? 'rounded-r-card border-r border-border-strong' : ''
        }`}
      >
        <TopBar
          themeToggle={false}
          end={
            <>
              {state.timeline.decisions.size > 0 && (
                <DecisionsButton
                  active={selected !== undefined}
                  open={state.status === 'live' ? open.length : 0}
                  onOpen={() => openPanel(open[0]?.id ?? firstDecision(state)?.id ?? null)}
                />
              )}
              <ViewerMenu name={name} onChangeName={() => setEditing(true)} />
            </>
          }
        >
          <Header state={state} />
        </TopBar>
        <div ref={scroller} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
          {/* Full width on desktop: Claude on the left, people on the right (Ali, Dec 9). */}
          <main className="w-full px-4 pt-6 pb-4 sm:px-6 lg:px-10">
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
                    <Item entry={entry} stopped={stopped} host={host} selectedId={selectedId} onOpen={openPanel} />
                  </motion.li>
                ))}
              </AnimatePresence>
            </ol>
          </main>
        </div>
        <NoteBar />
      </div>
      {/* Desktop: a third of the width, squeezing the chat, never covering it (Ali, Dec 9). */}
      <AnimatePresence initial={false}>
        {split && (
          <motion.aside
            key="panel"
            initial={{ width: 0, opacity: 0 }}
            animate={{ width: '33.333vw', opacity: 1 }}
            exit={{ width: 0, opacity: 0 }}
            transition={{ duration: reduced ? 0 : 0.25, ease: 'easeOut' }}
            className="h-full shrink-0 overflow-hidden"
          >
            {/* The left padding is the gap where the canvas shows between the panes. */}
            <div className="h-full w-[33.333vw] pl-2">
              <div className="h-full overflow-hidden rounded-l-card border-l border-border-strong">{panel}</div>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
      {/* Phones and narrow windows: full screen over the chat, for now (mobile is designed later). */}
      <AnimatePresence>
        {panel && !wide && (
          <motion.div
            key="sheet"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ duration: 0.2, ease: 'easeOut' }}
            role="dialog"
            aria-modal="true"
            aria-label="Decision"
            className="fixed inset-0 z-20"
          >
            {panel}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

/**
 * What to read out when something important changes: a new decision, an
 * answer, or sharing stopping. Changes in the first load aren't announced.
 */
function useAnnouncements(state: LiveState): string {
  // Compared with the last state seen, during render (React's pattern for
  // state that follows a changing input), not in an effect.
  const [seen, setSeen] = useState<{ decisions: Timeline['decisions']; status: LiveState['status'] } | null>(null)
  const [message, setMessage] = useState('')
  const { decisions } = state.timeline
  const loaded = state.status === 'live' || state.status === 'stopped'
  if (loaded && (seen?.decisions !== decisions || seen.status !== state.status)) {
    setSeen({ decisions, status: state.status })
    if (seen) {
      const said: string[] = []
      for (const d of decisions.values()) {
        const before = seen.decisions.get(d.id)
        if (!before) said.push(`New decision for ${forWhom(d)}: ${d.question.replaceAll('`', '')}`)
        else if (before.status === 'open' && d.status !== 'open' && d.answered_by) {
          said.push(`${d.answered_by} answered: ${answerLabel(d.answer)}`)
        }
      }
      if (state.status === 'stopped' && seen.status !== 'stopped') said.push('The host stopped sharing.')
      if (said.length) setMessage(said.join(' '))
    }
  }
  return message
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

/** The session's first decision, for the Decisions button when none is open. */
function firstDecision(state: LiveState) {
  return [...state.timeline.decisions.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))[0]
}

/**
 * "Decisions" with a count of the open ones (Ali, Dec 9: quiet, no colour).
 * Opens the oldest open decision in the panel, else the first one; outlined
 * while the panel is open.
 */
function DecisionsButton({ active, open, onOpen }: { active: boolean; open: number; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={active}
      aria-label={open ? `Decisions, ${open} need${open === 1 ? 's' : ''} you` : 'Decisions'}
      className={`inline-flex h-8 shrink-0 items-center gap-2 rounded-control border px-2.5 text-sm font-medium text-foreground transition-colors duration-150 hover:bg-fill ${
        active ? 'border-foreground' : 'border-border'
      }`}
    >
      Decisions
      {open > 0 && (
        <span className="min-w-5 rounded-full bg-foreground px-1.5 text-center text-xs/5 font-semibold text-background tabular-nums">
          {open}
        </span>
      )}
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

/** The note box, shown but off until steering lands (#14). */
function NoteBar() {
  return (
    <div className="shrink-0 px-4 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-10">
      <div>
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
 * Keeps the chat at the newest entry while the viewer is at the bottom, and
 * leaves it alone once they scroll up to read. Returns the scroll pane's ref
 * and its scroll handler.
 */
function useStickToBottom(count: number) {
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  const onScroll = () => {
    const pane = scroller.current
    if (pane) atBottom.current = pane.scrollTop + pane.clientHeight >= pane.scrollHeight - 80
  }
  useLayoutEffect(() => {
    const pane = scroller.current
    if (count > 0 && atBottom.current && pane) pane.scrollTop = pane.scrollHeight
  }, [count])
  return { scroller, onScroll }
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
            className="mt-1 block w-full rounded-control border border-border-input bg-surface px-3 py-2 text-base placeholder:text-subtle"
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
