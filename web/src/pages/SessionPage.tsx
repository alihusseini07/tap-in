import type { SupabaseClient } from '@supabase/supabase-js'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { Navigate, useMatch, useParams, useSearchParams } from 'react-router'
import { setAccountName } from '../lib/account.ts'
import { sendAnswer } from '../lib/answer.ts'
import { awaitingAnswer, byAsked, decisionOrder } from '../lib/brief.ts'
import { attachedPath, changedFiles, entriesFor, fileOfStep } from '../lib/files.ts'
import { sendSteer } from '../lib/steer.ts'
import { mayAnswer, viewerCan } from '../lib/permissions.ts'
import { skillsFrom } from '../lib/skills.ts'
import type { Database } from '../lib/database.types.ts'
import { peekLink, type LiveState } from '../lib/liveSession.ts'
import { groupMinorSteps, type Entry } from '../lib/steps.ts'
import { timelineItems, type Decision } from '../lib/timeline.ts'
import { useAccount, useIdentityGeneration } from '../lib/useAccount.ts'
import { useLiveSession } from '../lib/useLiveSession.ts'
import { useMediaQuery } from '../lib/useMediaQuery.ts'
import { usePresence } from '../lib/usePresence.ts'
import type { Answering } from './brief/AnswerForm.tsx'
import { ConnectionMessage, NAME_KEY, WithSupabase } from './connection.tsx'
import Layout, { TopBar } from './Layout.tsx'
import AskBanner from './session/AskBanner.tsx'
import DecisionItem from './session/DecisionItem.tsx'
import DecisionsButton from './session/DecisionsButton.tsx'
import DecisionPanel from './session/DecisionPanel.tsx'
import FilesButton from './session/FilesButton.tsx'
import { FilesContext, type FileLinks } from './session/filesContext.ts'
import NameForm from './session/NameForm.tsx'
import NoteBar from './session/NoteBar.tsx'
import SharingLine from './session/SharingLine.tsx'
import SteerItem from './session/SteerItem.tsx'
import ViewerMenu from './session/ViewerMenu.tsx'
import StepItem, { StepGroup } from './session/StepItem.tsx'
import { useAnnouncements } from './session/useAnnouncements.ts'
import { useNewAsk } from './session/useNewAsk.ts'
import { useNow } from './session/useNow.ts'
import { DecisionsContext } from './session/questionCall.ts'
import { ViewerCanContext } from './session/viewerCan.ts'
import TeamOnly from './session/TeamOnly.tsx'
import { useStickToBottom } from './session/useStickToBottom.ts'

// #100: the file panel (and Prism, for its syntax colours) loads only when a
// file is first opened.
const FilePanel = lazy(() => import('./session/FilePanel.tsx'))

// The live session (#13): opened from the /collaborate link (/s/), or from a
// decision's link (/d/), which opens the decision panel on it (#50).
export default function SessionPage() {
  const { token = '' } = useParams()
  return <WithSupabase title="Live session">{(client) => <Identity client={client} token={token} />}</WithSupabase>
}

/**
 * #59: when the browser's user changes under an open page (signing in or out
 * in another tab), connect again as the new user: their joins, name and
 * presence are its own.
 */
function Identity({ client, token }: { client: SupabaseClient<Database>; token: string }) {
  const generation = useIdentityGeneration(client)
  return <LiveSession key={generation} client={client} token={token} />
}

function LiveSession({ client, token }: { client: SupabaseClient<Database>; token: string }) {
  // A /d/ link opens this same view, with the panel on its decision (Ali,
  // Dec 9). It asks for no name: reading should cost no taps (#9).
  const viaBrief = useMatch('/d/:token') !== null
  // A returning viewer joins straight away under the remembered name (Ali, Dec 9).
  const [storedName, setName] = useState<string | null>(() => localStorage.getItem(NAME_KEY) ?? (viaBrief ? '' : null))
  const [editing, setEditing] = useState(false)
  // #59: a signed-in account joins under its own name, with no name form.
  // Wait for it before joining, so the page doesn't join twice.
  const [account, refreshAccount] = useAccount(client)
  const accountName = account.status === 'signed-in' ? account.account.name : null
  // A name typed here that the account couldn't save: this page uses it anyway.
  const [unsaved, setUnsaved] = useState<string | null>(null)
  const name = account.status === 'loading' ? null : (unsaved ?? accountName ?? storedName)
  const state = useLiveSession(client, token, editing || account.status === 'loading' ? null : name)
  // #71: a visitor with no name yet is checked before the name form, so one
  // the host didn't send it to isn't asked a name first (clean-ui review).
  // undefined while it checks (the page says Connecting…, so the form doesn't flash); null if it couldn't tell.
  const [peek, setPeek] = useState<'ok' | 'team-only' | 'invalid' | null | undefined>(undefined)
  const asksName = account.status !== 'loading' && name === null
  useEffect(() => {
    if (!asksName) return
    let live = true
    void peekLink(client, token).then((result) => {
      if (live) setPeek(result)
    })
    return () => {
      live = false
    }
  }, [asksName, client, token])
  // A name given while answering from a /d/ link (#10). Shown and reused, but
  // not joined with again here: the answer already did, and changing `name`
  // would reconnect the page.
  const [answeredAs, setAnsweredAs] = useState<string | null>(null)
  // Who else is watching (#15): this browser shows up to the others once
  // joined, under its name (blank: "Guest"), and leaves when sharing stops.
  const others = usePresence(client, state.status === 'live' ? (state.session?.id ?? null) : null, answeredAs ?? name ?? '')
  const items = timelineItems(state.timeline)
  // #79: the open page's own stop line counts too, so a viewer at the bottom sees it.
  const { scroller, onScroll } = useStickToBottom(items.length + (state.status === 'stopped' ? 1 : 0))

  // The decision open in the panel (#50) lives in the address (?decision=),
  // so a reload or a shared link keeps it; a /d/ link opens its own decision
  // until it's closed. Focus goes back to whatever opened the panel.
  const [params, setParams] = useSearchParams()
  const [dismissed, setDismissed] = useState(false)
  const selectedId = params.get('decision') ?? (viaBrief && !dismissed ? state.decisionId : null)
  // #100: the file panel opens on the left; from 1280 px both panels can be
  // open, below that opening one closes the other (Ali, Dec 11).
  const wide = useMediaQuery('(min-width: 1024px)')
  const roomy = useMediaQuery('(min-width: 1280px)')
  const select = useCallback(
    (id: string | null, replace = false) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current)
          if (id) next.set('decision', id)
          else next.delete('decision')
          if (id && !roomy) next.delete('file')
          return next
        },
        { replace },
      ),
    [setParams, roomy],
  )
  // #100: the open file lives in the address too (?file=<path>; empty: the
  // list of files), so a reload or a shared link keeps it.
  const filePath = params.get('file')
  const selectFile = useCallback(
    (path: string | null, replace = false) => {
      if (path !== null && !roomy) setDismissed(true)
      setParams(
        (current) => {
          const next = new URLSearchParams(current)
          if (path === null) next.delete('file')
          else next.set('file', path)
          if (path !== null && !roomy) next.delete('decision')
          return next
        },
        { replace },
      )
    },
    [setParams, roomy],
  )
  const fileOpener = useRef<HTMLElement | null>(null)
  const openFile = useCallback(
    (path: string) => {
      if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('[data-file-panel]')) {
        fileOpener.current = document.activeElement
      }
      selectFile(path)
    },
    [selectFile],
  )
  const closeFile = useCallback(() => {
    selectFile(null)
    fileOpener.current?.focus()
  }, [selectFile])
  const opener = useRef<HTMLElement | null>(null)
  const openPanel = useCallback(
    (id: string | null) => {
      if (document.activeElement instanceof HTMLElement && !document.activeElement.closest('[data-panel]')) {
        opener.current = document.activeElement
      }
      select(id)
    },
    [select],
  )
  const close = useCallback(() => {
    setDismissed(true)
    select(null)
    opener.current?.focus()
  }, [select])
  // What the flip holds while the panel is open: everything that needed an
  // answer since it opened, so answering one doesn't move it or drop it
  // (Ali, Dec 10). Set during render, React's pattern for state that follows
  // an input; cleared when the panel closes.
  const [kept, setKept] = useState<readonly string[]>([])
  // A decision in the address this session doesn't have (an old or pasted
  // link): drop it, rather than showing nothing (#50 review).
  // (`has` just checked it, so `get` can't be null.)
  const unknown = params.has('decision') && state.status === 'live' && !state.timeline.decisions.has(params.get('decision')!)
  useEffect(() => {
    if (unknown) select(null, true)
  }, [unknown, select])
  // #100: the same for a file the session doesn't have.
  const unknownFile = filePath ? state.status === 'live' && entriesFor(state.timeline, filePath).length === 0 : false
  useEffect(() => {
    if (!unknownFile) return
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.set('file', '')
        return next
      },
      { replace: true },
    )
  }, [unknownFile, setParams])
  const reduced = useReducedMotion()
  // So an approval past its deadline (#16) drops out of the open count on its own.
  const now = useNow(5_000)
  const announcement = useAnnouncements(state)
  // #80: a new ask (approval, decision or question) since the page loaded
  // shows in a banner above the note bar (AskBanner), at every width, with
  // "Answer" to open it. Nothing opens by itself (Ali, Dec 11, after trying
  // a panel that did). Dismissed, it stays gone until the next ask.
  const asked = useNewAsk(state, now)
  const [dismissedAsk, setDismissedAsk] = useState(0)

  if (account.status === 'loading') {
    return (
      <Layout title="Live session">
        <p className="text-muted">Connecting…</p>
      </Layout>
    )
  }

  if (state.status === 'team-only' || (name === null && peek === 'team-only')) {
    return (
      <TeamOnly
        client={client}
        path={`/${viaBrief ? 'd' : 's'}/${token}`}
        email={account.status === 'signed-in' ? account.account.email : null}
        cutOff={state.session !== null}
      />
    )
  }

  if (name === null && peek === undefined) {
    return (
      <Layout title="Live session">
        <p className="text-muted">Connecting…</p>
      </Layout>
    )
  }

  if (name === null || editing) {
    return (
      <NameForm
        initial={name ?? ''}
        onJoin={async (chosen) => {
          localStorage.setItem(NAME_KEY, chosen)
          // Signed in: the account's name changes, everywhere it's joined.
          if (account.status === 'signed-in' && chosen !== 'Guest') {
            const saved = await setAccountName(client, chosen)
            setUnsaved(saved.ok ? null : chosen)
            if (saved.ok) await refreshAccount()
          }
          setName(chosen)
          setEditing(false)
        }}
      />
    )
  }

  // A session link opened at /d/ has no decision: show it at its own address.
  const joined = state.status === 'live' || state.status === 'stopped'
  if (viaBrief && joined && state.decisionId === null) return <Navigate to={`/s/${token}`} replace />
  // Until the session has loaded (connecting, a link that doesn't work, an
  // error), just the message: no empty chat or note bar (#50 review).
  if (!joined) {
    return (
      <Layout title="Live session">
        <ConnectionMessage state={state} />
      </Layout>
    )
  }

  const entries = groupMinorSteps(items)
  const stopped = state.status === 'stopped'
  // "[host]" in square brackets (Ali, Dec 13, #87).
  const host = state.session?.host_name ? `${state.session.host_name} [host]` : 'Host'
  // An approval past its deadline (#16) no longer counts as open.
  const ordered = decisionOrder(state.timeline.decisions.values(), now)
  const open = ordered.filter((d) => awaitingAnswer(d, now))
  const selected = selectedId ? state.timeline.decisions.get(selectedId) : undefined
  const missing = viaBrief && state.status === 'live' && state.decisionId !== null && !state.timeline.decisions.has(state.decisionId)
  // #10: answer under the joined name, or ask for one at answer time (a /d/
  // link in a browser with no name), then remember it.
  const viewer = answeredAs ?? name
  /** A name given while answering or sending a note is remembered once the send works (#10, #14). */
  const rememberName = <R extends { ok: boolean }>(result: R, given: string | null): R => {
    if (result.ok && given !== null) {
      localStorage.setItem(NAME_KEY, given.trim())
      setAnsweredAs(given.trim())
    }
    return result
  }
  // #71: what the host lets viewers do (never limiting the host's own account).
  const can = viewerCan(state.session, state.isHost)
  // The asks waiting on this viewer: what the count and the banner name.
  const yours = open.filter((d) => mayAnswer(d.kind, can))
  const answeringFor = (d: Decision): Answering | undefined =>
    mayAnswer(d.kind, can) ? answerer(d) : undefined
  const answerer = (d: Decision): Answering => ({
    needsName: !viewer.trim(),
    send: async (answer, note, given) => {
      const result = rememberName(await sendAnswer(client, { token, decisionId: d.id, name: given, answer, note }), given)
      if (result.ok) moveOnFrom(d)
      return result
    },
  })
  /**
   * After an answer, the panel moves on to the next ask that still needs one,
   * in the order they were asked (wrapping round), once "Answer sent." has
   * shown; the answered one keeps its place in the flip (Ali, Dec 12). Only
   * if the panel is still open on it; with nothing else open it stays.
   */
  const moveOnFrom = (d: Decision) => {
    const asked = [...open].sort(byAsked)
    const at = asked.findIndex((x) => x.id === d.id)
    const next = [...asked.slice(at + 1), ...asked.slice(0, Math.max(at, 0))].find((x) => x.id !== d.id)
    if (!next) return
    window.setTimeout(() => {
      // Still open, and still on the one answered (a /d/ link's own decision has no ?decision=).
      const shown = new URLSearchParams(window.location.search).get('decision')
      if (!document.querySelector('[data-panel]') || (shown !== null && shown !== d.id)) return
      flipTo(next.id)
    }, MOVE_ON_MS)
  }
  /** Show a decision in the panel, and bring its card into view in the chat (flipping, and moving on after an answer). */
  const flipTo = (id: string) => {
    select(id, true)
    document.getElementById(`decision-${id}`)?.scrollIntoView?.({ behavior: reduced ? 'auto' : 'smooth', block: 'center' })
  }
  // #14: a note to Claude, under the joined name, or a name asked for in the
  // note bar (a /d/ link with none), then remembered as an answer's is.
  // #78: or a request to run one of the project's skills.
  const sendNote = async (body: string, given: string | null, skill: string | null) => {
    if (!state.session) return { ok: false as const, reason: 'failed' as const }
    return rememberName(await sendSteer(client, { token, sessionId: state.session.id, name: given, body, skill }), given)
  }
  const skills = skillsFrom(state.session?.skills)
  // Flip through what needs an answer (Ali, Dec 9), in the order it was
  // asked. One answered while the panel is open keeps its place (Ali, Dec 10);
  // an answered decision opened from its card shows on its own.
  const newlyOpen = selected ? open.filter((d) => !kept.includes(d.id)).map((d) => d.id) : []
  if (!selected && kept.length > 0) setKept([])
  else if (newlyOpen.length > 0) setKept([...kept, ...newlyOpen])
  const inFlip = ordered.filter((d) => awaitingAnswer(d, now) || kept.includes(d.id)).sort(byAsked)
  const flipping = !selected ? [] : inFlip.some((d) => d.id === selected.id) ? inFlip : [selected]
  // #100: below 1280 px only one panel shows; the file panel wins.
  const showDecision = selected !== undefined && (roomy || filePath === null)
  const panel = showDecision && selected && (
    <DecisionPanel
      decisions={flipping}
      selectedId={selected.id}
      onSelect={flipTo}
      stopped={stopped}
      answeringFor={answeringFor}
      hostName={state.session?.host_name ?? null}
      onClose={close}
    />
  )
  const split = Boolean(panel && wide)
  const filePanel = filePath !== null && (
    <Suspense fallback={<p className="h-full bg-surface p-5 text-sm text-muted">Opening the file panel…</p>}>
      <FilePanel client={client} timeline={state.timeline} path={filePath} stopped={stopped} onOpen={openFile} onClose={closeFile} />
    </Suspense>
  )
  const fileSplit = Boolean(filePanel && wide)
  const fileCount = changedFiles(state.timeline).length
  const fileLinks: FileLinks = {
    stepFile: (stepId) => fileOfStep(state.timeline, stepId)?.path ?? null,
    attached: (decisionId, item) => attachedPath(state.timeline, decisionId, item),
    open: openFile,
  }
  // #80: the new ask, while it still needs an answer and isn't dismissed, and the panel is closed.
  const askNow = asked ? state.timeline.decisions.get(asked.id) : undefined
  // #71: not for an ask this viewer can't answer.
  const banner =
    !selected && !stopped && asked && asked.count !== dismissedAsk && askNow && awaitingAnswer(askNow, now) && mayAnswer(askNow.kind, can)
      ? askNow
      : null
  return (
    // An app shell: the chat scrolls inside its own pane, so with the panel
    // open the two sit side by side as rounded panes on the canvas, rounded
    // only where they meet (Ali, Dec 9).
    // #17: one of Claude's questions words its status from the rest of its call.
    <DecisionsContext.Provider value={state.timeline.decisions}>
      <ViewerCanContext.Provider value={can}>
      <FilesContext.Provider value={fileLinks}>
      {/* `relative`: screen-reader-only labels (absolutely positioned) inside the
          scrolling panes are placed within the shell, never against the page,
          which they'd stretch below the app (Ali, Dec 11, #100). */}
      <div className="relative flex h-dvh overflow-hidden bg-canvas">
        {/* Key events, read out by screen readers (not every step: that would be noise). */}
        <p aria-live="polite" className="sr-only">
          {announcement}
        </p>
        {/* #100: the file panel, on the left on desktop, as wide as the decision panel (Ali, Dec 11):
            a third of the width, or 30% each when both are open, squeezing the chat. */}
        <AnimatePresence initial={false}>
          {fileSplit && (
            <motion.aside
              key="files"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: split ? '30vw' : '33.333vw', opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ duration: reduced ? 0 : 0.25, ease: 'easeOut' }}
              className="h-full shrink-0 overflow-hidden"
            >
              {/* The right padding is the gap where the canvas shows between the panes. */}
              <div className={`h-full pr-2 ${split ? 'w-[30vw]' : 'w-[33.333vw]'}`}>
                <div className="h-full overflow-hidden rounded-r-card border-r border-border-strong">{filePanel}</div>
              </div>
            </motion.aside>
          )}
        </AnimatePresence>
        <div
          // Behind a full-screen panel on phones, the chat can't be reached.
          inert={Boolean((panel || filePanel) && !wide)}
          className={`flex min-w-0 flex-1 flex-col overflow-hidden bg-background transition-[border-radius] duration-200 ${
            split ? 'rounded-r-card border-r border-border-strong' : ''
          } ${fileSplit ? 'rounded-l-card border-l border-border-strong' : ''}`}
        >
          <TopBar
            compact
            end={
              <>
                {/* Clicked again, each closes its panel (#87, Ali, Dec 13). */}
                {fileCount > 0 && (
                  <FilesButton active={filePath !== null} count={fileCount} onOpen={() => (filePath !== null ? closeFile() : openFile(''))} />
                )}
                {state.timeline.decisions.size > 0 && (
                  <DecisionsButton
                    active={selected !== undefined}
                    open={state.status === 'live' ? yours.length : 0}
                    onOpen={() => (selected !== undefined ? close() : openPanel(open[0]?.id ?? ordered[0]?.id ?? null))}
                  />
                )}
                <ViewerMenu
                  name={viewer}
                  others={others}
                  signedIn={account.status === 'signed-in'}
                  onChangeName={() => setEditing(true)}
                />
              </>
            }
          >
            <Header state={state} />
          </TopBar>
          <div ref={scroller} onScroll={onScroll} className="relative min-h-0 flex-1 overflow-y-auto">
            {/* Full width on desktop: Claude on the left, people on the right (Ali, Dec 9). */}
            <main className="w-full px-4 pt-6 pb-4 sm:px-6 lg:px-10">
              {missing && <p className="mb-4 text-center text-sm font-medium text-muted">This decision isn't available.</p>}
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
                  {/* #79: the session can't be read after a stop, so its stop step never
                      arrives here; the page ends with its own line, timed when it heard. */}
                  {stopped && (
                    <motion.li
                      key="stopped"
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.2, ease: 'easeOut' }}
                    >
                      <SharingLine text="The host stopped sharing" at={new Date(state.stoppedAt ?? now).toISOString()} />
                    </motion.li>
                  )}
                </AnimatePresence>
              </ol>
              {/* Under the start line while nothing else has happened (#79). */}
              {!stopped && !missing && items.every((item) => item.type === 'step' && item.row.kind === 'sharing') && (
                <p className="py-12 text-center text-muted">Claude's actions will appear here as they happen.</p>
              )}
            </main>
          </div>
          <AnimatePresence>
            {banner && asked && (
              <AskBanner
                key={banner.id}
                decision={banner}
                more={yours.filter((d) => d.id !== banner.id).length}
                onAnswer={() => {
                  setDismissedAsk(asked.count)
                  openPanel(banner.id)
                }}
                onDismiss={() => setDismissedAsk(asked.count)}
              />
            )}
          </AnimatePresence>
          <NoteBar stopped={stopped} off={!can.notes} needsName={!viewer.trim()} skills={skills} send={sendNote} />
        </div>
        {/* Desktop: a third of the width, squeezing the chat, never covering it (Ali, Dec 9);
            30% beside the file panel (#100). */}
        <AnimatePresence initial={false}>
          {split && (
            <motion.aside
              key="panel"
              initial={{ width: 0, opacity: 0 }}
              animate={{ width: fileSplit ? '30vw' : '33.333vw', opacity: 1 }}
              exit={{ width: 0, opacity: 0 }}
              transition={{ duration: reduced ? 0 : 0.25, ease: 'easeOut' }}
              className="h-full shrink-0 overflow-hidden"
            >
              {/* The left padding is the gap where the canvas shows between the panes. */}
              <div className={`h-full pl-2 ${fileSplit ? 'w-[30vw]' : 'w-[33.333vw]'}`}>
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
        {/* #100: the file panel on phones and narrow windows, full screen like the decision panel. */}
        <AnimatePresence>
          {filePanel && !wide && (
            <motion.div
              key="file-sheet"
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 24 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              role="dialog"
              aria-modal="true"
              aria-label="Files"
              className="fixed inset-0 z-20"
            >
              {filePanel}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
      </FilesContext.Provider>
      </ViewerCanContext.Provider>
    </DecisionsContext.Provider>
  )
}

/** How long "Answer sent." shows before the panel moves on to the next ask (Ali, Dec 12). */
const MOVE_ON_MS = 900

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
  return <SteerItem steer={entry.row} stopped={stopped} />
}

function Header({ state }: { state: LiveState }) {
  const session = state.session
  return (
    <div className="flex min-w-0 items-center gap-3 border-l border-border pl-4">
      <div className="min-w-0">
        <h1 className="truncate text-sm font-semibold">{session?.project ?? 'Live session'}</h1>
        {/* Muted, not subtle: it sits on the top bar's stronger Pool end (#89). */}
        {session?.host_name && <p className="truncate text-xs text-muted">{session.host_name}'s session</p>}
      </div>
      {state.status === 'live' && (
        // On phones, just the green dot (Ali, Dec 9, #15); "Live" stays for
        // screen readers and on hover.
        <span
          title="Live"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-full text-xs font-medium text-success-text sm:border sm:border-success-border sm:bg-success-soft sm:px-2 sm:py-0.5"
        >
          <span aria-hidden className="size-2 animate-pulse rounded-full bg-success sm:size-1.5" />
          <span className="max-sm:sr-only">Live</span>
        </span>
      )}
      {state.status === 'stopped' && (
        // Red, like the Live pill's green (#80, Ali, Dec 11).
        <span className="shrink-0 rounded-full border border-danger-border bg-danger-soft px-2 py-0.5 text-xs font-medium text-danger-text">Sharing stopped</span>
      )}
    </div>
  )
}
