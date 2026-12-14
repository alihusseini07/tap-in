import type { SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { agreeToTerms } from '../../lib/account.ts'
import type { Database } from '../../lib/database.types.ts'
import { changesSince, isCurrent, TERMS_VERSION } from '../../lib/whatTapInDoes.ts'
import CommandBox from '../home/CommandBox.tsx'
import ConnectCode from '../home/ConnectCode.tsx'
import { primaryButton, quietButton } from '../ui/styles.ts'
import { Icon } from '../session/icons.tsx'
import { Summary } from '../session/parts.tsx'
import Sections from './Sections.tsx'

/**
 * Installing the plugin (#98, decided: the plain `claude plugin` commands,
 * never a downloaded script). This form works on every Claude Code version;
 * a link into Claude Code can't install plugins (Stage 1: "Plugin install
 * links are turned off").
 */
export const INSTALL_COMMAND = 'claude plugin marketplace add alihusseini07/tap-in && claude plugin install tap-in@tap-in'

type StepId = 'agree' | 'install' | 'connect' | 'try'

const TITLES: Record<StepId, string> = {
  agree: 'Agree to what Tap In does',
  install: 'Install the plugin',
  connect: 'Connect Claude Code',
  try: 'Try it',
}

/** What a step waiting on another says. */
const LOCKED: Partial<Record<StepId, string>> = {
  install: 'Opens once you agree.',
  connect: 'Opens once the plugin is installed.',
  try: 'Opens once Claude Code is connected.',
}

/** Where this browser remembers "I've installed it", per account, until Claude Code is connected. */
const installedKey = (userId: string) => `tap-in:installed:${userId}`

/**
 * Setting up Claude Code (#98): agree to what Tap In does, install the plugin,
 * connect it to this account, then try it. Each step opens once the one
 * before it is done. Shared by /welcome (with Skip and Try it) and the
 * account page (without either).
 */
export default function SetupSteps({
  client,
  userId,
  agreed: agreedAtStart,
  linked: linkedAtStart,
  onAgreed,
  onLinked,
  onSkip,
  finish,
  headingLevel = 2,
}: {
  client: SupabaseClient<Database>
  /** The account's id: "I've installed it" is remembered for it in this browser. */
  userId: string
  /** The version of the Agree page the account agreed to, or null. */
  agreed: number | null
  /** Has a linked Claude Code already. */
  linked: boolean
  onAgreed?: (version: number) => void
  onLinked?: () => void
  /** Shown as "Skip for now" in every step (/welcome). */
  onSkip?: () => void
  /** The last step, Try it, ends with this (/welcome); without it there's no Try it step. */
  finish?: ReactNode
  /** The steps' heading level: 2 on /welcome, 3 under the account page's "Claude Code" (clean-ui review). */
  headingLevel?: 2 | 3
}) {
  const StepHeading = headingLevel === 3 ? 'h3' : 'h2'
  const sectionsLevel = headingLevel === 3 ? 4 : 3
  const [agreed, setAgreed] = useState(agreedAtStart)
  // Remembered in this browser, so a reload doesn't ask to install again (clean-ui review).
  const [installed, setInstalled] = useState(() => localStorage.getItem(installedKey(userId)) === 'yes')
  const [linked, setLinked] = useState(linkedAtStart)
  const markInstalled = () => {
    localStorage.setItem(installedKey(userId), 'yes')
    setInstalled(true)
  }
  // Connected: the install note has done its job.
  useEffect(() => {
    if (linked) localStorage.removeItem(installedKey(userId))
  }, [linked, userId])
  // Stable, so ConnectCode doesn't restart its polling on every render.
  const connected = useCallback(() => setLinked(true), [])
  // Tell the page once, when this flow links a Claude Code.
  const told = useRef(false)
  useEffect(() => {
    if (!linked || linkedAtStart || told.current) return
    told.current = true
    onLinked?.()
  }, [linked, linkedAtStart, onLinked])
  const steps: StepId[] = finish ? ['agree', 'install', 'connect', 'try'] : ['agree', 'install', 'connect']

  const done: Record<StepId, boolean> = {
    agree: isCurrent(agreed),
    install: installed || linked,
    connect: linked,
    try: false,
  }
  const current = steps.find((step) => !done[step]) ?? null

  // When a step is done, move focus to the next one's heading, so it isn't
  // lost with the button that was pressed.
  const headings = useRef<Partial<Record<StepId, HTMLHeadingElement | null>>>({})
  const first = useRef(true)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    if (current) headings.current[current]?.focus()
  }, [current])

  return (
    // role="list": Tailwind's reset removes list markers, and Safari's
    // VoiceOver then stops announcing the list (clean-ui review).
    <ol role="list" className="space-y-3">
      {steps.map((step, i) => {
        const state = done[step] ? 'done' : step === current ? 'current' : 'locked'
        return (
          <li
            key={step}
            aria-current={state === 'current' ? 'step' : undefined}
            className={`rounded-card border p-4 sm:p-5 ${state === 'current' ? 'border-brand-border' : 'border-border'}`}
          >
            <div className="flex items-center gap-3">
              <StepMark number={i + 1} state={state} />
              <StepHeading
                ref={(element) => {
                  headings.current[step] = element
                }}
                tabIndex={-1}
                className={`min-w-0 flex-1 font-semibold text-balance outline-none ${state === 'locked' ? 'text-subtle' : ''}`}
              >
                {TITLES[step]}
                {state === 'done' && <span className="sr-only"> (done)</span>}
              </StepHeading>
            </div>
            {/* The same space on both sides: the left lines up under the step's title (Ali, Dec 11). */}
            <div className="sm:px-11">
              {state === 'locked' && <p className="mt-1 text-sm text-subtle">{LOCKED[step]}</p>}
              {state === 'done' && <DoneLine step={step} sectionsLevel={sectionsLevel} />}
              {state === 'current' && (
                <div className="mt-3 space-y-4">
                  {step === 'agree' && (
                    <AgreeStep
                      client={client}
                      sectionsLevel={sectionsLevel}
                      agreed={agreed}
                      onAgreed={(version) => {
                        setAgreed(version)
                        onAgreed?.(version)
                      }}
                      skip={onSkip}
                    />
                  )}
                  {step === 'install' && <InstallStep onInstalled={markInstalled} skip={onSkip} />}
                  {step === 'connect' && (
                    <ConnectStep client={client} onConnected={connected} skip={onSkip} />
                  )}
                  {step === 'try' && <TryStep finish={finish} />}
                </div>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** The step's number, or a tick once it's done (with a word for screen readers on the heading). */
function StepMark({ number, state }: { number: number; state: 'done' | 'current' | 'locked' }) {
  const look =
    state === 'done'
      ? 'bg-success-soft text-success-text border-success-border'
      : state === 'current'
        ? 'bg-accent text-accent-foreground border-transparent'
        : 'bg-fill text-subtle border-border'
  return (
    <span aria-hidden className={`flex size-8 shrink-0 items-center justify-center rounded-full border text-sm font-semibold tabular-nums ${look}`}>
      {state === 'done' ? <TickIcon /> : number}
    </span>
  )
}

function DoneLine({ step, sectionsLevel }: { step: StepId; sectionsLevel: 3 | 4 }) {
  if (step === 'agree') return <AgreedLine sectionsLevel={sectionsLevel} />

  if (step === 'install') return <p className="mt-1 text-sm text-muted">Installed.</p>
  return <p className="mt-1 text-sm text-muted">Connected: sessions you share show your name as host.</p>
}

/** The Agree step once done: "Read it again" opens the sections right here (Ali, Dec 11), not on another page. */
function AgreedLine({ sectionsLevel }: { sectionsLevel: 3 | 4 }) {
  const [reading, setReading] = useState(false)
  return (
    <>
      <p className="mt-1 text-sm text-muted">
        You agreed to page version {TERMS_VERSION}.{' '}
        <button
          type="button"
          aria-expanded={reading}
          className="font-medium text-brand-text underline-offset-4 hover:underline"
          onClick={() => setReading((open) => !open)}
        >
          {reading ? 'Hide it' : 'Read it again'}
        </button>
      </p>
      {reading && (
        <div className="mt-3">
          <Sections headingLevel={sectionsLevel} />
        </div>
      )}
    </>
  )
}

function Actions({
  children,
  skip,
  skipLabel = 'Skip for now',
}: {
  children?: ReactNode
  skip?: () => void
  skipLabel?: string
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      {children}
      {skip && (
        <button type="button" className={quietButton} onClick={skip}>
          {skipLabel}
        </button>
      )}
    </div>
  )
}

/**
 * Agreeing: what changed since the account agreed (if it did), the sections,
 * then I agree. Also the account page's notice for a linked account that
 * hasn't agreed to this version (#98), with its own `intro` and "Not now".
 */
export function AgreeStep({
  client,
  agreed,
  onAgreed,
  skip,
  skipLabel = 'Skip for now',
  sectionsLevel = 3,
  intro = 'Read what the plugin does on your laptop and what it sends while you share. Install and connect open once you agree.',
  folded = false,
}: {
  client: SupabaseClient<Database>
  agreed: number | null
  onAgreed: (version: number) => void
  skip?: () => void
  skipLabel?: string
  /** The sections' heading level, one below the heading this sits under. */
  sectionsLevel?: 3 | 4
  intro?: string
  /**
   * The sections start folded behind "Read what Tap In does" (#87, Ali,
   * Dec 13: on the Settings page they pushed the linked Claude Code a long
   * way down). /welcome shows them open.
   */
  folded?: boolean
}) {
  const [reading, setReading] = useState(!folded)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const changes = agreed === null ? [] : changesSince(agreed)

  const agree = async () => {
    setBusy(true)
    setError(null)
    const result = await agreeToTerms(client, TERMS_VERSION)
    setBusy(false)
    if (result.ok) return onAgreed(result.version)
    setError(
      result.reason === 'signed-out'
        ? 'You were signed out. Sign in again to agree.'
        : "Couldn't save that. Check your connection and try again.",
    )
  }

  return (
    <>
      {changes.length > 0 ? (
        <div className="space-y-2">
          {/* A small label under the notice's title, so the two read apart (#87, Ali, Dec 13). */}
          <p className="text-sm font-medium text-muted">New since you last agreed</p>
          <ul role="list" className="space-y-1.5 text-pretty">
            {changes.map((line, i) => (
              <li key={i} className="relative pl-4 before:absolute before:top-[0.6em] before:left-0 before:size-1.5 before:rounded-full before:bg-border-strong">
                <Summary text={line} wrap="words" />
              </li>
            ))}
          </ul>
        </div>
      ) : (
        <p className="text-pretty text-muted">{intro}</p>
      )}
      {reading ? (
        <Sections headingLevel={sectionsLevel} />
      ) : (
        <button
          type="button"
          aria-expanded={false}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-control font-medium text-brand-text underline-offset-4 hover:underline"
          onClick={() => setReading(true)}
        >
          <Icon name="chevron" className="size-4" />
          Read what Tap In does
        </button>
      )}
      <p className="text-sm text-pretty text-muted">
        <Summary
          wrap="words"
          text="Agreeing records that you’ve read it; it isn’t a lock. Sharing still starts only when you choose: when you type `/tap-in:collaborate`, or when you approve Claude’s `ask_teammate` starting it."
        />
      </p>
      {error && (
        <p role="alert" className="text-sm font-medium text-danger-text">
          {error}
        </p>
      )}
      <Actions skip={skip} skipLabel={skipLabel}>
        <button type="button" disabled={busy} className={primaryButton} onClick={() => void agree()}>
          {busy ? 'Saving…' : 'I agree'}
        </button>
      </Actions>
    </>
  )
}

function InstallStep({ onInstalled, skip }: { onInstalled: () => void; skip?: () => void }) {
  return (
    <>
      {/* What the command does, before asking anyone to run it (Ali, Dec 11). */}
      <p className="text-pretty text-muted">
        <Summary
          wrap="words"
          text="The command does two things: it adds Tap In’s public GitHub repository to Claude Code as a plugin source (a “marketplace”), then installs the Tap In plugin from it, for all your projects. Nothing runs until you next start Claude Code, and `/plugin uninstall tap-in@tap-in` removes it."
        />
      </p>
      <p className="font-medium">In a terminal, run:</p>
      <CommandBox command={INSTALL_COMMAND} />
      <p className="text-sm text-pretty text-muted">
        Tap In needs Node 20 or later. If Claude Code is already open, start a new session afterwards so it loads Tap In.
      </p>
      <p className="text-sm text-pretty text-muted">
        <Summary
          wrap="words"
          text="Tap In then turns on auto-update for itself, so you get its fixes without reinstalling; turn it off under `/plugin`, Marketplaces, `tap-in`."
        />
      </p>
      <Actions skip={skip}>
        <button type="button" className={primaryButton} onClick={onInstalled}>
          I’ve installed it
        </button>
      </Actions>
    </>
  )
}

function ConnectStep({
  client,
  onConnected,
  skip,
}: {
  client: SupabaseClient<Database>
  onConnected: () => void
  skip?: () => void
}) {
  return (
    <>
      <p className="text-pretty text-muted">Link this account to your Claude Code, so sessions you share show your name.</p>
      <ConnectCode client={client} onConnected={onConnected} />
      {skip && <Actions skip={skip} />}
    </>
  )
}

function TryStep({ finish }: { finish: ReactNode }) {
  return (
    <>
      <p className="text-pretty">
        <Summary
          wrap="words"
          text="In a Claude Code session, type `/tap-in:collaborate`. Tap In shares that session and prints its link: open it to watch along, or pass it to a teammate."
        />
      </p>
      <Actions>{finish}</Actions>
    </>
  )
}

function TickIcon() {
  return (
    <svg aria-hidden viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5l4.5 4.5L19 7.5" />
    </svg>
  )
}
