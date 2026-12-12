import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { didNotFinish, groupLabel, stepIcon, stepWords } from '../../lib/steps.ts'
import type { Step } from '../../lib/timeline.ts'
import { formatDuration, formatElapsed } from './format.ts'
import { Icon } from './icons.tsx'
import Markdown from './Markdown.tsx'
import { useFileLinks } from './filesContext.ts'
import { Folded, Summary } from './parts.tsx'
import SharingLine from './SharingLine.tsx'
import { useNow } from './useNow.ts'

/**
 * One step (#13, restyled in #50): the host's prompt as a bubble on the
 * right, Claude's reply full width on the left, a notice as a quiet line, a
 * start or stop of sharing as a line across with its time (#79), or one of
 * Claude's actions as a row. `stopped`: sharing has stopped, so a
 * running step will get no more updates.
 */
export default function StepItem({ step, stopped = false, host }: { step: Step; stopped?: boolean; host: string }) {
  if (step.kind === 'notice') {
    return (
      <p className="py-1 text-center text-xs text-subtle">
        <Summary text={step.summary} />
      </p>
    )
  }
  if (step.kind === 'sharing') return <SharingLine text={step.summary} at={step.started_at} />
  if (step.kind === 'prompt') return <Prompt step={step} host={host} />
  if (step.kind === 'reply') return <Reply step={step} />
  return <ActionRow step={step} stopped={stopped} />
}

/** Text worth showing in full: the content, else the summary. */
const fullText = (step: Step) => (step.content?.trim() ? step.content : step.summary)

function Prompt({ step, host }: { step: Step; host: string }) {
  return (
    <div className="flex flex-col items-end gap-1 pt-2">
      <p className="px-1 text-xs text-subtle">{host}</p>
      {/* Grey like before, with a Pool edge like viewers' notes (#89, Ali). */}
      <div className="max-w-[85%] rounded-card border border-brand-border bg-fill px-4 py-2.5 break-words whitespace-pre-wrap sm:max-w-[75%]">
        {fullText(step)}
      </div>
    </div>
  )
}

function Reply({ step }: { step: Step }) {
  return (
    <div className="space-y-1 pt-1 pb-2">
      <p className="flex items-center gap-2 text-xs text-subtle">
        <span aria-hidden className="size-2 rounded-full bg-claude" />
        Claude
      </p>
      {/* #80: Markdown, a safe subset (Markdown.tsx); host prompts and notes stay plain text. */}
      {/* Wider than a reading column (Ali, Dec 11: lines went on too short). */}
      <div className="max-w-[110ch]">
        <Markdown text={fullText(step)} />
      </div>
    </div>
  )
}

function ActionRow({ step, stopped }: { step: Step; stopped: boolean }) {
  const frozen = stopped && step.status === 'running'
  const status = frozen ? 'unknown' : didNotFinish(step) ? 'unfinished' : (step.status ?? 'unknown')
  const quiet = status === 'done' || status === 'unfinished'
  // #100: a Write's or Edit's file name opens its change in the file panel.
  const files = useFileLinks()
  const path = files?.stepFile(step.id) ?? null
  const link = path && files ? { label: `Open the change to ${path}`, onClick: () => files.open(path) } : undefined
  return (
    <div className="flex items-start gap-3 rounded-control px-2 py-1.5 transition-colors duration-150 hover:bg-brand-soft/50">
      <span className="mt-px flex size-6 shrink-0 items-center justify-center rounded-control text-subtle">
        <Icon name={stepIcon(step)} />
      </span>
      <div className="min-w-0 flex-1">
        {/* The result follows the words, not the far edge, on wide screens (Ali, Dec 9). */}
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <p className={`min-w-0 text-sm/6 break-words ${quiet ? 'text-muted' : 'text-foreground'}`}>
            <Summary text={stepWords(step)} link={link} />
            {step.agent_id && (
              <span className="ml-2 inline-block rounded-full border border-border px-2 align-[1px] text-xs text-subtle">
                Subagent
              </span>
            )}
          </p>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={status}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15, ease: 'easeOut' }}
              className="flex shrink-0 items-center gap-2 self-center text-xs text-subtle tabular-nums"
            >
              <Meta step={step} status={status} />
              <StatusMark status={status} />
            </motion.span>
          </AnimatePresence>
        </div>
        {step.content && (
          <Folded
            label={step.status === 'failed' ? 'Error' : 'Output'}
            text={step.content}
            open={status === 'failed'}
          />
        )}
      </div>
    </div>
  )
}

function Meta({ step, status }: { step: Step; status: string }) {
  if (status === 'running') return <RunningFor since={step.started_at} />
  if (step.status === 'running') return <span>Still running when sharing stopped</span>
  const duration = step.duration_ms !== null && status !== 'unfinished' ? formatDuration(step.duration_ms) : null
  // A file change's "+24 −6", or a new file's "+38": added lines green,
  // removed lines red (Ali, Dec 9).
  const lines = step.detail ? /^\+(\d+)(?: [−-](\d+))?$/.exec(step.detail) : null
  if (lines) {
    return (
      <span>
        <span className="text-success-text">+{lines[1]}</span>
        {lines[2] !== undefined && (
          <>
            {' '}
            <span className="text-danger-text">−{lines[2]}</span>
          </>
        )}
        {duration && ` · ${duration}`}
      </span>
    )
  }
  const text = [step.detail, duration].filter(Boolean).join(' · ')
  return text ? <span className={status === 'failed' ? 'text-danger-text' : undefined}>{text}</span> : null
}

function RunningFor({ since }: { since: string }) {
  const now = useNow(1000)
  return <span>{formatElapsed(now - Date.parse(since))}</span>
}

function StatusMark({ status }: { status: string }) {
  const box = 'flex size-4 shrink-0 items-center justify-center rounded-full'
  switch (status) {
    case 'running':
      return <span aria-label="Running" role="img" className={`${box} animate-spin border-[1.5px] border-border-strong border-t-foreground`} />
    case 'done':
      return (
        <span aria-label="Done" role="img" className={`${box} text-success`}>
          <svg aria-hidden viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3.5 8.5l3 3 6-7" />
          </svg>
        </span>
      )
    case 'failed':
      return (
        <span aria-label="Failed" role="img" className={`${box} bg-danger-soft text-danger-text`}>
          <svg aria-hidden viewBox="0 0 16 16" className="size-2.5" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </span>
      )
    case 'unfinished':
      return <span aria-label="Didn't finish" role="img" className={`${box} border-[1.5px] border-neutral`} />
    default:
      return (
        <span aria-label="Unknown" role="img" className={`${box} text-neutral`}>
          –
        </span>
      )
  }
}

/** Two or more finished reads and searches, folded into one row (Ali, Dec 9). */
export function StepGroup({ rows }: { rows: Step[] }) {
  const [open, setOpen] = useState(false)
  const ms = rows.reduce((sum, r) => sum + (r.duration_ms ?? 0), 0)
  return (
    <div>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-start gap-3 rounded-control px-2 py-1.5 text-left transition-colors duration-150 hover:bg-brand-soft/50"
      >
        <span className="mt-px flex size-6 shrink-0 items-center justify-center rounded-control text-subtle">
          <Icon name="group" />
        </span>
        <span className="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-3 gap-y-0.5">
          <span className="min-w-0 text-sm/6 text-muted">
            {groupLabel(rows)}
            <Icon name="chevron" className={`ml-1 inline size-3.5 align-[-2px] text-subtle transition-transform duration-150 ${open ? 'rotate-90' : ''}`} />
          </span>
          <span className="flex shrink-0 items-center gap-2 self-center text-xs text-subtle tabular-nums">
            {ms > 0 && formatDuration(ms)}
            <StatusMark status="done" />
          </span>
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.ol
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15, ease: 'easeOut' }}
            className="ml-5 border-l border-border pl-2"
          >
            {rows.map((row) => (
              <li key={row.id}>
                <ActionRow step={row} stopped={false} />
              </li>
            ))}
          </motion.ol>
        )}
      </AnimatePresence>
    </div>
  )
}
