import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { formatClock } from '../../lib/brief.ts'
import type { Database } from '../../lib/database.types.ts'
import {
  addedLines,
  changedFiles,
  createdHunks,
  diffRows,
  entriesFor,
  linesOf,
  type ChangedFile,
  type DiffRow,
  type FileEntry,
  type Hunk,
} from '../../lib/files.ts'
import { highlightLine, highlightLines, languageFor, tokenClass, type CodeToken } from '../../lib/highlight.ts'
import type { Timeline } from '../../lib/timeline.ts'
import { Icon } from './icons.tsx'
import { useFileTexts, type TextState } from './useFileTexts.ts'
import { useNow } from './useNow.ts'

/**
 * The file panel (#100, Ali, Dec 11): on the left of the chat on desktop,
 * full screen on phones. With no file chosen, the session's files; with one,
 * its changes (a unified diff per change, newest first) or the whole file,
 * with the lines the newest change added marked. Text comes from
 * `file_texts`, fetched when a file opens, and renders as text, never HTML.
 * Escape closes it (or, with the decision panel also open, only when focus
 * is in this panel).
 */
export default function FilePanel({
  client,
  timeline,
  path,
  stopped,
  onOpen,
  onClose,
}: {
  client: SupabaseClient<Database>
  timeline: Timeline
  /** The open file, or '' for the list. */
  path: string
  stopped: boolean
  onOpen: (path: string) => void
  onClose: () => void
}) {
  const files = changedFiles(timeline)
  const root = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  // Focus the heading when the panel opens or moves to another file, so
  // keyboard and screen-reader users land in it.
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [path])

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      const target = event.target instanceof HTMLElement ? event.target : null
      const here = target !== null && (root.current?.contains(target) ?? false)
      // The decision panel handles Escape when focus isn't here.
      if (!here && document.querySelector('[data-panel]')) return
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const slash = path.lastIndexOf('/')
  // Changes or File, in the header (Ali, Dec 11). Kept for the open file; a
  // file opens on Changes, or on File when it's only a brief's copy.
  const [chosen, setChosen] = useState<{ path: string; view: View } | null>(null)
  const entries = path ? entriesFor(timeline, path) : []
  const view: View =
    chosen?.path === path ? chosen.view : entries.length > 0 && entries.every((e) => e.kind === 'attached') ? 'file' : 'changes'
  return (
    <section ref={root} aria-label="Files" data-file-panel className="flex h-full flex-col bg-surface">
      {/* Tinted like the decision panel's header (#89). */}
      <div className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-brand-wash px-3">
        {path && files.length > 1 && <IconButton label="All files" onClick={() => onOpen('')} path="M15 6l-6 6 6 6" />}
        <div className={`min-w-0 flex-1 ${path && files.length > 1 ? '' : 'pl-2'}`}>
          <h2 ref={heading} tabIndex={-1} className="truncate text-sm font-medium text-brand-text outline-none">
            {path ? (
              <span translate="no" className="font-mono">
                {path.slice(slash + 1)}
              </span>
            ) : (
              'Files'
            )}
          </h2>
          {path && slash > 0 && (
            <p translate="no" className="truncate font-mono text-xs text-muted" title={path}>
              {path.slice(0, slash + 1)}
            </p>
          )}
        </div>
        {path && entries.length > 0 && <ViewToggle view={view} onChange={(v) => setChosen({ path, view: v })} />}
        <IconButton label="Close files" onClick={onClose} path="M6 6l12 12M18 6L6 18" />
      </div>
      <div className="relative min-h-0 flex-1 overflow-y-auto">
        {path ? (
          <FileView key={path} client={client} timeline={timeline} path={path} view={view} stopped={stopped} />
        ) : (
          <FileList files={files} onOpen={onOpen} />
        )}
      </div>
    </section>
  )
}

function IconButton({ label, onClick, path }: { label: string; onClick: () => void; path: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      // 44 px to tap on phones (review, Dec 12).
      className="relative flex size-9 shrink-0 items-center justify-center rounded-control text-muted transition-colors duration-150 max-sm:after:absolute max-sm:after:-inset-1 hover:bg-fill hover:text-foreground"
    >
      <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d={path} />
      </svg>
    </button>
  )
}

/** What happened to a file, in a few words, as the chat's rows say it: "New file", "Edited 2 times", "Attached to a decision". */
function whatHappened(file: ChangedFile): string {
  if (file.changes === 0) return 'Attached to a decision'
  if (file.latest.kind === 'created' && file.changes === 1) return 'New file'
  return file.changes === 1 ? 'Edited once' : `Edited ${file.changes} times`
}

function FileList({ files, onOpen }: { files: ChangedFile[]; onOpen: (path: string) => void }) {
  const now = useNow(60_000)
  if (files.length === 0) return <p className="p-5 text-sm text-muted">No files have changed yet.</p>
  return (
    <ul className="p-2">
      {files.map((file) => (
        <li key={file.path}>
          <button
            type="button"
            onClick={() => onOpen(file.path)}
            className="flex w-full items-start gap-3 rounded-control px-3 py-2.5 text-left transition-colors duration-150 hover:bg-brand-soft/50"
          >
            <span className="mt-0.5 shrink-0 text-subtle">
              <Icon name={file.changes === 0 ? 'ask' : 'edit'} />
            </span>
            <span className="min-w-0 flex-1">
              <span translate="no" className="block font-mono text-sm wrap-anywhere text-foreground">
                {file.path}
              </span>
              <span className="text-xs text-subtle tabular-nums">
                {whatHappened(file)} · {formatClock(file.latest.at, now)}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}

type View = 'changes' | 'file'

/** Changes or File, in the panel's header. */
function ViewToggle({ view, onChange }: { view: View; onChange: (view: View) => void }) {
  return (
    <div role="group" aria-label="Show" className="inline-flex shrink-0 rounded-control border border-border p-0.5">
      {(['changes', 'file'] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => onChange(v)}
          className={`relative rounded-control px-2.5 py-1 text-sm font-medium transition-colors duration-150 max-sm:after:absolute max-sm:after:-inset-y-2 ${
            view === v ? 'bg-fill text-foreground' : 'text-muted hover:text-foreground'
          }`}
        >
          {v === 'changes' ? 'Changes' : 'File'}
        </button>
      ))}
    </div>
  )
}

function FileView({
  client,
  timeline,
  path,
  view,
  stopped,
}: {
  client: SupabaseClient<Database>
  timeline: Timeline
  path: string
  view: View
  stopped: boolean
}) {
  const entries = entriesFor(timeline, path)
  const { get, retry } = useFileTexts(
    client,
    entries.map((e) => e.file.id),
  )
  // Syntax colours (Ali, Dec 11), from the file's extension.
  const language = languageFor(path)

  if (entries.length === 0) return <p className="p-5 text-sm text-muted">This file isn't in the session.</p>
  return (
    <div className="p-4 sm:p-5">
      {view === 'changes' ? (
        <ol className="space-y-6">
          {entries.map((entry) => (
            <li key={entry.file.id}>
              <Change
                path={path}
                entry={entry}
                language={language}
                state={get(entry.file.id)}
                stopped={stopped}
                onRetry={() => retry(entry.file.id)}
              />
            </li>
          ))}
        </ol>
      ) : (
        <WholeFile
          path={path}
          entry={entries[0]!}
          language={language}
          several={entries.length > 1}
          state={get(entries[0]!.file.id)}
          stopped={stopped}
          onRetry={() => retry(entries[0]!.file.id)}
        />
      )}
    </div>
  )
}

/** "+24 −6", added in green and removed in red, as on the row. */
function Counts({ detail }: { detail: string | null }) {
  const lines = detail ? /^\+(\d+)(?: [−-](\d+))?$/.exec(detail) : null
  if (!lines) return null
  return (
    <span className="tabular-nums">
      <span className="text-success-text">+{lines[1]}</span>
      {lines[2] !== undefined && <span className="text-danger-text"> −{lines[2]}</span>}
    </span>
  )
}

function Change({
  path,
  entry,
  language,
  state,
  stopped,
  onRetry,
}: {
  path: string
  entry: FileEntry
  language: string | null
  state: TextState | undefined
  stopped: boolean
  onRetry: () => void
}) {
  const now = useNow(60_000)
  const word = entry.kind === 'attached' ? 'Attached to a decision' : entry.kind === 'created' ? 'Created' : 'Edited'
  return (
    <section className="space-y-2">
      <h3 className="flex flex-wrap items-baseline gap-x-2 text-xs text-subtle">
        <span className="font-medium text-muted">{word}</span>
        <span className="tabular-nums">{formatClock(entry.at, now)}</span>
        <Counts detail={entry.detail} />
      </h3>
      {entry.kind === 'attached' ? (
        <p className="text-sm text-muted">Nothing changed: this is the file as it was when the brief was written. See it under File.</p>
      ) : (
        <TextOr state={state} stopped={stopped} onRetry={onRetry}>
          {({ hunks, text }) => {
            const shown: Hunk[] | null = entry.kind === 'created' ? createdHunks(text ?? '') : hunks
            if (!shown) return <p className="text-sm text-muted">The lines this change made weren't sent. The whole file is under File.</p>
            return <ChangeDiff hunks={shown} text={text} language={language} caption={`Changes to ${path}`} />
          }}
        </TextOr>
      )}
    </section>
  )
}

/**
 * One change's diff, with syntax colours: lines on the new side take their
 * tokens from the whole file, highlighted once (so a comment or string over
 * several lines is coloured right); removed lines, and every line of a file
 * too big to have whole, are highlighted on their own.
 */
function ChangeDiff({ hunks, text, language, caption }: { hunks: Hunk[]; text: string | null; language: string | null; caption: string }) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set())
  const whole = useMemo(() => (text === null ? null : highlightLines(text, language)), [text, language])
  const tokensFor = (row: DiffRow & { type: 'line' }) =>
    (row.newNo !== null && whole?.[row.newNo - 1]) || highlightLine(row.text, language)
  const rows = diffRows(hunks, text, expanded)
  // A new, empty file (review, Dec 12).
  if (rows.length === 0) return <p className="text-sm text-muted">This file is empty.</p>
  return (
    <DiffTable
      caption={caption}
      rows={rows}
      canExpand={text !== null}
      onExpand={(id) => setExpanded(new Set([...expanded, id]))}
      tokensFor={tokensFor}
    />
  )
}

function WholeFile({
  path,
  entry,
  language,
  several,
  state,
  stopped,
  onRetry,
}: {
  path: string
  entry: FileEntry
  language: string | null
  several: boolean
  state: TextState | undefined
  stopped: boolean
  onRetry: () => void
}) {
  const now = useNow(60_000)
  return (
    <TextOr state={state} stopped={stopped} onRetry={onRetry}>
      {({ hunks, text }) => {
        if (text === null) {
          return <p className="text-sm text-muted">This file is too big to show whole (over 5,000 lines or 200 KB). Its changes are under Changes.</p>
        }
        const lines = linesOf(text)
        // 6. An empty file (review, Dec 12).
        if (lines.length === 0) return <p className="text-sm text-muted">This file is empty.</p>
        const marked = entry.kind === 'created' ? new Set(lines.map((_, i) => i + 1)) : entry.kind === 'edited' && hunks ? addedLines(hunks) : new Set<number>()
        const when = formatClock(entry.at, now)
        return (
          <div className="space-y-2">
            <p className="text-xs text-subtle">
              {entry.kind === 'attached'
                ? `As it was when the brief was written, at ${when}.`
                : `${several ? `As of the newest change, at ${when}. ` : ''}Lines ${several ? 'it' : 'this change'} added are marked.`}
            </p>
            <WholeText text={text} language={language} marked={marked} caption={`${path}, the whole file`} />
          </div>
        )
      }}
    </TextOr>
  )
}

/** Rows shown at first; a longer table shows "Show all" under them (review, Dec 12: slow on phones). */
const ROWS_AT_FIRST = 500

function ShowAll({ total, onShow }: { total: number; onShow: () => void }) {
  return (
    <button
      type="button"
      onClick={onShow}
      className="mt-2 w-full rounded-control border border-border py-2 text-sm font-medium text-brand-text transition-colors duration-150 hover:bg-fill"
    >
      Show all {total.toLocaleString()} lines
    </button>
  )
}

/** The whole file, highlighted once, with the given lines marked as added. */
function WholeText({ text, language, marked, caption }: { text: string; language: string | null; marked: ReadonlySet<number>; caption: string }) {
  const lines = useMemo(() => highlightLines(text, language), [text, language])
  const [all, setAll] = useState(false)
  const shown = all ? lines : lines.slice(0, ROWS_AT_FIRST)
  return (
    <>
      <CodeFrame caption={caption} columns={['Line', 'Change', 'Code']}>
        <tbody>
          {shown.map((tokens, i) => {
            const added = marked.has(i + 1)
            return (
              <tr key={i} className={added ? 'bg-success-soft' : undefined}>
                <LineNo n={i + 1} />
                <td className={`w-4 select-none text-center align-top ${added ? 'text-success-text' : ''}`}>
                  {added && (
                    <>
                      <span aria-hidden>+</span>
                      <span className="sr-only">Added</span>
                    </>
                  )}
                </td>
                <CodeCell tokens={tokens} />
              </tr>
            )
          })}
        </tbody>
      </CodeFrame>
      {shown.length < lines.length && <ShowAll total={lines.length} onShow={() => setAll(true)} />}
    </>
  )
}

/** The fetched text, or what to say while it loads, failed, or isn't there. */
function TextOr({
  state,
  stopped,
  onRetry,
  children,
}: {
  state: TextState | undefined
  stopped: boolean
  onRetry: () => void
  children: (text: { hunks: Hunk[] | null; text: string | null }) => ReactNode
}) {
  if (state === undefined || state === 'loading') {
    return (
      <p aria-busy="true" className="text-sm text-muted">
        Loading the file's text…
      </p>
    )
  }
  if (state === 'error') {
    return (
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
        Tap In couldn't load this file's text.
        <button type="button" onClick={onRetry} className="rounded-control font-medium text-brand-text hover:underline">
          Try again
        </button>
      </p>
    )
  }
  if (state === 'missing') {
    return (
      <p className="text-sm text-muted">
        {stopped ? "Sharing stopped, and the file's text was removed with it." : "Tap In doesn't have this file's text."}
      </p>
    )
  }
  return <>{children(state)}</>
}

/**
 * Code lines in a table, with the gutter, in mono; long lines wrap so the
 * page never scrolls sideways. `relative`: the screen-reader labels inside
 * (sr-only, absolutely positioned) are placed within it, not against the
 * page, which they'd otherwise stretch below the app (Ali, Dec 11).
 */
function CodeFrame({ caption, columns, children }: { caption: string; columns: string[]; children: ReactNode }) {
  return (
    <div className="relative overflow-hidden rounded-control border border-border">
      <table translate="no" className="w-full border-collapse font-mono text-xs/5 [tab-size:2]">
        {/* What the table is and which column is which, for screen readers (review, Dec 12). */}
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column} scope="col" className="sr-only">
                {column}
              </th>
            ))}
          </tr>
        </thead>
        {children}
      </table>
    </div>
  )
}

function LineNo({ n }: { n: number | null }) {
  return <td className="w-10 px-2 text-right align-top text-subtle tabular-nums select-none">{n ?? ''}</td>
}

/**
 * A line of code, coloured by its tokens, as React text (never HTML). When
 * it wraps, the rest goes on under the line's own indent, plus two (a
 * hanging indent, review, Dec 12), not at the left edge.
 */
function CodeCell({ tokens }: { tokens: CodeToken[] }) {
  const blank = tokens.every((t) => t.content === '')
  const lead = /^[ \t]*/.exec(tokens.map((t) => t.content).join(''))?.[0] ?? ''
  const hang = `${[...lead].reduce((n, c) => n + (c === '\t' ? 2 : 1), 0) + 2}ch`
  return (
    <td style={{ paddingLeft: hang, textIndent: `-${hang}` }} className="pr-3 align-top whitespace-pre-wrap wrap-anywhere text-foreground">
      {/* A blank line keeps its height. */}
      {blank
        ? '\u00a0'
        : tokens.map((token, i) => (
            <span key={i} className={tokenClass(token.types)}>
              {token.content}
            </span>
          ))}
    </td>
  )
}

function DiffTable({
  caption,
  rows,
  canExpand,
  onExpand,
  tokensFor,
}: {
  caption: string
  rows: DiffRow[]
  canExpand: boolean
  onExpand: (id: string) => void
  tokensFor: (row: DiffRow & { type: 'line' }) => CodeToken[]
}) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, ROWS_AT_FIRST)
  return (
    <>
      <CodeFrame caption={caption} columns={['Old line', 'New line', 'Change', 'Code']}>
        <tbody>
          {shown.map((row) =>
            row.type === 'gap' ? (
              <tr key={`gap-${row.id}`} className="border-y border-border">
                <td colSpan={4} className="px-2 py-1 font-sans text-xs text-subtle">
                  {canExpand && row.count !== null ? (
                    <button
                      type="button"
                      onClick={() => onExpand(row.id)}
                      className="inline-flex items-center gap-1 rounded-control transition-colors duration-150 hover:text-brand-text"
                    >
                      <Icon name="chevron" className="size-3.5 rotate-90" />
                      Show {row.count} unchanged {row.count === 1 ? 'line' : 'lines'}
                    </button>
                  ) : (
                    <span>{row.count === null ? 'Unchanged lines' : `${row.count} unchanged ${row.count === 1 ? 'line' : 'lines'}`}</span>
                  )}
                </td>
              </tr>
            ) : (
              <tr
                key={`${row.mark}${row.oldNo ?? ''}-${row.newNo ?? ''}`}
                className={row.mark === '+' ? 'bg-success-soft' : row.mark === '-' ? 'bg-danger-soft' : undefined}
              >
                <LineNo n={row.oldNo} />
                <LineNo n={row.newNo} />
                <td className={`w-4 text-center align-top select-none ${row.mark === '+' ? 'text-success-text' : row.mark === '-' ? 'text-danger-text' : ''}`}>
                  {row.mark !== ' ' && (
                    <>
                      <span aria-hidden>{row.mark === '-' ? '−' : '+'}</span>
                      <span className="sr-only">{row.mark === '-' ? 'Removed' : 'Added'}</span>
                    </>
                  )}
                </td>
                <CodeCell tokens={tokensFor(row)} />
              </tr>
            ),
          )}
        </tbody>
      </CodeFrame>
      {shown.length < rows.length && <ShowAll total={rows.length} onShow={() => setAll(true)} />}
    </>
  )
}
