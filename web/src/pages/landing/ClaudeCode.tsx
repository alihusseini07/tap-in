import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { conversationFor, reached, typingIn, type Line, type Phase, type SceneDecision } from './scene.ts'

/** Each Tap In block's bar and heading colour, as the plugin prints them (text.mjs's TONE). */
const TONE = { blue: 'text-terminal-blue', magenta: 'text-terminal-magenta' } as const

/**
 * Sam's Claude Code, drawn (#91): dark in both themes, in Geist Mono, laid
 * out like Claude Code: the conversation above (Sam's prompts after "›",
 * Claude's tool calls after "⏺" with their result under "⎿", Claude's words,
 * and Tap In's coloured blocks as the plugin prints them), and the input box
 * at the bottom, where Sam types.
 */
export default function ClaudeCode({ decision, phase }: { decision: SceneDecision; phase: Phase }) {
  const lines = conversationFor(decision).filter((line) => reached(phase, line.from))
  const typing = typingIn(decision, phase)
  return (
    <div className="flex h-full flex-col overflow-hidden rounded-card border border-terminal-border bg-terminal font-mono text-sm/5 text-terminal-foreground shadow-xl">
      <div className="flex h-9 shrink-0 items-center gap-2 px-4 text-xs text-terminal-muted">
        <span className="text-claude">✻</span>
        Claude Code
        <span className="truncate">· ~/acme-web</span>
      </div>
      {/* The conversation, pinned to the bottom, older lines fading out at the top. */}
      <div className="flex min-h-0 flex-1 flex-col justify-end gap-2.5 overflow-hidden px-4 pb-3 mask-t-from-80%">
        <AnimatePresence initial={false}>
          {lines.map((line) => (
            <motion.div
              key={line.key}
              layout="position"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              // The lines above slide up first, then the new one fades in;
              // the answer arrives a beat after what Claude did meanwhile.
              transition={{
                layout: { duration: 0.3, ease: 'easeOut' },
                default: { duration: 0.25, ease: 'easeOut', delay: delayFor(line) },
              }}
            >
              <Row line={line} />
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
      {/* The input box, where Sam types. */}
      <div className="shrink-0 px-3 pb-3">
        <div className="flex min-h-10 items-center rounded-control border border-terminal-muted/40 px-3 py-2">
          <span className="mr-2 text-terminal-muted">›</span>
          <span className="min-w-0 break-words">{typing && <Typed key={typing} text={typing} />}</span>
          {!typing && <Cursor />}
        </div>
      </div>
    </div>
  )
}

/** Lines that come in together come in one after another. */
function delayFor(line: Line): number {
  if (line.key === 'answer') return 1.1
  if (line.key === 'sent' || line.key === 'work-1') return 0.9
  if (line.key === 'ask' || line.key === 'work-0') return 0.6
  return 0.3
}

function Row({ line }: { line: Line }) {
  if (line.kind === 'you') {
    return (
      <p className="rounded-md bg-terminal-muted/10 px-2 py-1 break-words text-terminal-muted">
        <span className="mr-2">›</span>
        {line.text}
      </p>
    )
  }
  if (line.kind === 'tool') {
    return (
      <div className="break-words">
        <p>
          <span className="mr-2 text-terminal-green">⏺</span>
          {line.call}
        </p>
        <p className="pl-6 text-terminal-muted">⎿ {line.result}</p>
      </div>
    )
  }
  if (line.kind === 'claude') {
    return (
      <p className="flex break-words">
        <span className="mr-2 shrink-0">⏺</span>
        <span>{line.text}</span>
      </p>
    )
  }
  return (
    <div className={`ml-1 border-l-2 border-current pl-3 ${TONE[line.tone]}`}>
      <p className="font-semibold break-words">{line.heading}</p>
      {line.lines.map((text) => (
        <p key={text} className="break-words text-terminal-foreground">
          {text}
        </p>
      ))}
    </div>
  )
}

/** What Sam types, a letter at a time. */
function Typed({ text }: { text: string }) {
  const [shown, setShown] = useState(0)
  useEffect(() => {
    if (shown >= text.length) return
    const timer = setTimeout(() => setShown((n) => n + 1), 32)
    return () => clearTimeout(timer)
  }, [shown, text])
  return (
    <>
      {text.slice(0, shown)}
      <Cursor />
    </>
  )
}

function Cursor() {
  return <span className="ml-px inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse bg-terminal-foreground" />
}
