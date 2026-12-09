import type { Step } from '../../lib/timeline.ts'
import { formatDuration, formatElapsed } from './format.ts'
import { Folded, Summary } from './parts.tsx'
import { useNow } from './useNow.ts'

/**
 * One step: the host's prompt, Claude's reply, a notice, or a tool call.
 * `stopped`: sharing has stopped, so a running step will get no more updates.
 */
export default function StepItem({ step, stopped = false }: { step: Step; stopped?: boolean }) {
  if (step.kind === 'notice') {
    return (
      <li className="text-sm text-muted italic">
        <Summary text={step.summary} />
      </li>
    )
  }

  if (step.kind === 'prompt' || step.kind === 'reply') {
    const host = step.kind === 'prompt'
    return (
      <li className={`rounded-lg p-3 ${host ? 'bg-accent-soft' : 'bg-fill'}`}>
        <p className={`text-xs font-semibold tracking-wide uppercase ${host ? 'text-accent-text' : 'text-muted'}`}>
          {host ? 'Host' : 'Claude'}
        </p>
        <p className="mt-0.5 font-medium break-words">
          <Summary text={step.summary} />
        </p>
        {step.content && step.content.trim() !== step.summary.trim() && (
          <Folded label={host ? 'Full prompt' : 'Full reply'} text={step.content} />
        )}
      </li>
    )
  }

  const frozen = stopped && step.status === 'running'
  return (
    <li className="flex gap-3">
      <StatusMark status={frozen ? null : step.status} />
      <div className="min-w-0 flex-1">
        <p className="break-words">
          <Summary text={step.summary} />
          {step.agent_id && (
            <span className="ml-2 rounded-md bg-fill px-1.5 py-0.5 text-xs font-medium text-muted">
              Subagent
            </span>
          )}
        </p>
        <p className="text-sm text-muted">
          {frozen ? (
            'Still running when sharing stopped'
          ) : step.status === 'running' ? (
            <RunningFor since={step.started_at} />
          ) : (
            result(step)
          )}
        </p>
        {step.content && <Folded label={step.status === 'failed' ? 'Error' : 'Output'} text={step.content} />}
      </div>
    </li>
  )
}

function result(step: Step): string {
  return [step.detail, step.duration_ms !== null && formatDuration(step.duration_ms)].filter(Boolean).join(' · ')
}

function RunningFor({ since }: { since: string }) {
  const now = useNow(1000)
  return <>Running for {formatElapsed(now - Date.parse(since))}</>
}

function StatusMark({ status }: { status: string | null }) {
  const box = 'mt-1 flex size-4 shrink-0 items-center justify-center rounded-full text-[10px] font-bold'
  if (status === 'running') {
    return (
      <span
        aria-label="Running"
        role="img"
        className={`${box} animate-spin border-2 border-accent-border border-t-accent`}
      />
    )
  }
  if (status === null) {
    return (
      <span aria-label="Unknown" role="img" className={`${box} bg-fill text-muted`}>
        –
      </span>
    )
  }
  if (status === 'failed') {
    return (
      <span aria-label="Failed" role="img" className={`${box} bg-danger-soft text-danger-text`}>
        ✕
      </span>
    )
  }
  return (
    <span aria-label="Done" role="img" className={`${box} bg-success-soft text-success-text`}>
      ✓
    </span>
  )
}
