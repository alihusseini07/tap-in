import { codeSpans } from '../../lib/timeline.ts'
import { Icon } from './icons.tsx'

/**
 * A summary, with backtick pairs as code. React text only, never HTML.
 * `wrap`: code breaks anywhere by default (long paths on the live page);
 * `words` breaks it only when it can't fit on a line (commands, #98).
 */
export function Summary({ text, wrap = 'anywhere' }: { text: string; wrap?: 'anywhere' | 'words' }) {
  return (
    <>
      {codeSpans(text).map((span, i) =>
        span.code ? (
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
