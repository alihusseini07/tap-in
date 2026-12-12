import { lineCounts } from '../../lib/steps.ts'
import { codeSpans } from '../../lib/timeline.ts'
import { Icon } from './icons.tsx'

/**
 * A summary, with backtick pairs as code. React text only, never HTML.
 * `wrap`: code breaks anywhere by default (long paths on the live page);
 * `words` breaks it only when it can't fit on a line (commands, #98).
 * `link` (#100): the first code span opens something (a changed file).
 */
export function Summary({
  text,
  wrap = 'anywhere',
  link,
}: {
  text: string
  wrap?: 'anywhere' | 'words'
  link?: { label: string; onClick: () => void }
}) {
  const spans = codeSpans(text)
  const linked = link ? spans.findIndex((s) => s.code) : -1
  return (
    <>
      {spans.map((span, i) =>
        i === linked && link ? (
          <button
            key={i}
            type="button"
            onClick={link.onClick}
            aria-label={link.label}
            className="rounded-md font-medium text-brand-text decoration-brand-text/50 underline-offset-2 hover:underline"
          >
            <code translate="no" className="rounded-md bg-fill px-1 py-0.5 font-mono text-[0.9em] wrap-anywhere">
              {span.text}
            </code>
          </button>
        ) : span.code ? (
          // Inline code keeps a small radius: rounded-control would make it a pill.
          // Never translated: auto-translate would garble commands and paths.
          <code
            key={i}
            translate="no"
            className={`rounded-md bg-fill px-1 py-0.5 font-mono text-[0.9em] ${wrap === 'words' ? 'break-words' : 'wrap-anywhere'}`}
          >
            {span.text}
          </code>
        ) : (
          <span key={i}>{span.text}</span>
        ),
      )}
    </>
  )
}

/** Longer text (output, an error, a prompt), folded until opened. Errors can start open. */
export function Folded({ label, text, open = false }: { label: string; text: string; open?: boolean }) {
  return (
    <details className="group mt-1.5 text-sm" open={open}>
      <summary className="inline-flex cursor-pointer list-none items-center gap-1 rounded-control text-subtle transition-colors duration-150 hover:text-brand-text [&::-webkit-details-marker]:hidden">
        <Icon name="chevron" className="size-3.5 transition-transform duration-150 group-open:rotate-90" />
        {label}
      </summary>
      <pre className="mt-1.5 max-h-80 overflow-auto rounded-control border border-border bg-inset p-3 font-mono text-xs/5 whitespace-pre-wrap break-words text-foreground">
        {text}
      </pre>
    </details>
  )
}

/**
 * A file change's "+24 −6", or a new file's "+38" (#57): added lines green,
 * removed lines red (Ali, Dec 9). Nothing for any other result. Used by the
 * chat's rows and the file panel (#100).
 */
export function LineCounts({ detail }: { detail: string | null }) {
  const lines = lineCounts(detail)
  if (!lines) return null
  return (
    <span className="tabular-nums">
      <span className="text-success-text">+{lines[1]}</span>
      {lines[2] !== undefined && <span className="text-danger-text"> −{lines[2]}</span>}
    </span>
  )
}
