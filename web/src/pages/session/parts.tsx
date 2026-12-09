import { codeSpans } from '../../lib/timeline.ts'

/** A summary, with backtick pairs as code. React text only, never HTML. */
export function Summary({ text }: { text: string }) {
  return (
    <>
      {codeSpans(text).map((span, i) =>
        span.code ? (
          <code key={i} className="rounded-md bg-fill px-1 py-0.5 font-mono text-[0.9em] text-foreground">
            {span.text}
          </code>
        ) : (
          <span key={i}>{span.text}</span>
        ),
      )}
    </>
  )
}

/** Longer text (a prompt, output, an error, a reply), folded until opened. */
export function Folded({ label, text }: { label: string; text: string }) {
  return (
    <details className="mt-1 text-sm">
      <summary className="cursor-pointer text-muted hover:text-foreground">{label}</summary>
      <pre className="mt-1 max-h-80 overflow-auto rounded-control bg-inset p-3 font-mono text-xs whitespace-pre-wrap break-words text-foreground">
        {text}
      </pre>
    </details>
  )
}
