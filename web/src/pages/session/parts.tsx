import { codeSpans } from '../../lib/timeline.ts'

/** A summary, with backtick pairs as code. React text only, never HTML. */
export function Summary({ text }: { text: string }) {
  return (
    <>
      {codeSpans(text).map((span, i) =>
        span.code ? (
          <code key={i} className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[0.9em] text-slate-800">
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
      <summary className="cursor-pointer text-slate-500 hover:text-slate-700">{label}</summary>
      <pre className="mt-1 max-h-80 overflow-auto rounded-md bg-slate-900 p-3 font-mono text-xs whitespace-pre-wrap break-words text-slate-100">
        {text}
      </pre>
    </details>
  )
}
