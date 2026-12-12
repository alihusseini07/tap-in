import { useMemo, useState, type ReactNode } from 'react'
import type { DiffRow } from '../../lib/files.ts'
import { highlightLines, tokenClass, type CodeToken } from '../../lib/highlight.ts'
import { Icon } from './icons.tsx'

// The file panel's code tables (#100): the whole file and a change's diff,
// with line numbers, syntax colours, a hanging indent, a hidden caption and
// column headers for screen readers, and "Show all" past 500 rows. Text is
// React text, never HTML. Split from FilePanel.tsx (#100, audit).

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
export function WholeText({ text, language, marked, caption }: { text: string; language: string | null; marked: ReadonlySet<number>; caption: string }) {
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

export function DiffTable({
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
