import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react'
import type { Database } from '../../lib/database.types.ts'
import {
  commandsText,
  MAX_COMMAND_LENGTH,
  MAX_COMMANDS,
  myPluginSettings,
  parseCommands,
  setPluginSettings,
  TAP_IN_LIST,
  type CommandsProblem,
  type PluginSettings as Settings,
} from '../../lib/pluginSettings.ts'
import { Icon } from '../session/icons.tsx'
import { inlineCode, primaryButton, quietButton, textInput } from '../ui/styles.ts'
import Switch from '../ui/Switch.tsx'

// One line each: a setting's name or a command reads as one word (they're short).
const code = (text: string) => (
  <code translate="no" className={`${inlineCode} whitespace-nowrap`}>
    {text}
  </code>
)

type SwitchKey = 'filesOff' | 'wakeOff' | 'askEveryBrief' | 'gatedDefault'

/** Where a save's line shows: under the group that changed (clean-ui review). */
type Group = 'general' | 'commands'
const groupOf = (what: SwitchKey | 'commands'): Group => (what === 'commands' || what === 'gatedDefault' ? 'commands' : 'general')

/** The switches, worded as How to use words the settings they tighten. */
const SWITCHES: { key: Exclude<SwitchKey, 'gatedDefault'>; label: string; hint: ReactNode }[] = [
  {
    key: 'filesOff',
    label: 'Don’t send file contents',
    hint: <>Viewers see only line counts for the files Claude changes, not the changes or the files. Like {code('share_files')} off.</>,
  },
  {
    key: 'wakeOff',
    label: 'Notes wait for my next prompt',
    hint: <>A viewer’s note or a teammate’s answer doesn’t wake Claude when it’s idle. Like {code('wake_on_notes')} off.</>,
  },
  {
    key: 'askEveryBrief',
    label: 'Ask me before every brief',
    hint: <>Not only when a brief would start sharing. Like telling Claude “ask me before every brief”.</>,
  },
]

const PROBLEM: Record<CommandsProblem, string> = {
  'too-many': `Use at most ${MAX_COMMANDS} commands.`,
  'too-long': `Keep each command to ${MAX_COMMAND_LENGTH} characters.`,
  repeated: 'Each command once.',
}

/**
 * Claude Code settings (#117): what the plugin does while you share, set
 * here for every Claude Code linked to the account. Each can only make Tap
 * In stricter than Claude Code's own setting under /plugin (Ali, Dec 13: the
 * stricter wins), and applies from the next share. Switches save as they're
 * flipped; the extra commands save with a button, like the name.
 */
export default function PluginSettings({ client }: { client: SupabaseClient<Database> }) {
  // undefined: loading; null: the read failed.
  const [saved, setSaved] = useState<Settings | null | undefined>(undefined)
  const [saving, setSaving] = useState<SwitchKey | 'commands' | null>(null)
  // The last save's outcome, shown under its group: done, or why it failed.
  const [outcome, setOutcome] = useState<{ group: Group; error: string | null } | null>(null)
  const [attempt, setAttempt] = useState(0)
  // What's typed in "Also ask before"; null until you type, so it follows the saved list.
  const [draft, setDraft] = useState<string | null>(null)
  const commandsId = useId()

  useEffect(() => {
    let live = true
    void myPluginSettings(client).then((result) => {
      if (live) setSaved(result.ok ? result.settings : null)
    })
    return () => {
      live = false
    }
  }, [client, attempt])

  const save = async (next: Settings, what: SwitchKey | 'commands') => {
    if (!saved || saving) return false
    const before = saved
    setSaved(next)
    setSaving(what)
    setOutcome(null)
    const result = await setPluginSettings(client, next)
    setSaving(null)
    if (result.ok) {
      setOutcome({ group: groupOf(what), error: null })
      return true
    }
    setSaved(before)
    setOutcome({
      group: groupOf(what),
      error:
        result.reason === 'signed-out'
          ? 'You were signed out. Sign in again to change these settings.'
          : result.reason === 'invalid'
            ? 'Those commands weren’t accepted. Use commas between them, each at most 80 characters.'
            : 'Couldn’t save that. Check your connection and try again.',
    })
    return false
  }

  const flip = (key: SwitchKey) => saved && void save({ ...saved, [key]: !saved[key] }, key)

  const typed = draft ?? commandsText(saved?.gatedExtra ?? [])
  const parsed = parseCommands(typed)
  const changed = saved && draft !== null && (!parsed.ok || commandsText(parsed.commands) !== commandsText(saved.gatedExtra))
  const problem = draft !== null && !parsed.ok ? PROBLEM[parsed.reason] : null

  const saveCommands = async (event: FormEvent) => {
    event.preventDefault()
    if (!saved || !parsed.ok || !changed) return
    if (await save({ ...saved, gatedExtra: parsed.commands }, 'commands')) setDraft(null)
  }

  return (
    <section aria-labelledby="plugin-settings-heading" className="space-y-4 py-8">
      <div className="space-y-1">
        <h2 id="plugin-settings-heading" className="text-lg font-semibold text-balance text-brand-text">
          Claude Code settings
        </h2>
        <p className="text-pretty text-muted">
          For every Claude Code linked to your account, from the next time you start sharing. These can only make Tap In
          stricter than the settings under {code('/plugin')} in Claude Code, never looser.
        </p>
      </div>
      {saved === undefined ? (
        <p className="text-muted">Loading your Claude Code settings…</p>
      ) : saved === null ? (
        <div className="space-y-2">
          <p role="alert" className="font-medium text-danger-text">
            Couldn’t load your Claude Code settings.
          </p>
          <button type="button" className={quietButton} onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      ) : (
        <>
          <ul className="divide-y divide-border">
            {SWITCHES.map(({ key, label, hint }) => (
              <li key={key}>
                <Switch
                  label={label}
                  hint={hint}
                  checked={saved[key]}
                  busy={saving === key}
                  disabled={saving !== null}
                  onChange={() => flip(key)}
                />
              </li>
            ))}
          </ul>
          <SaveStatus group="general" outcome={outcome} />

          <div className="space-y-2 pt-4">
            <h3 className="font-semibold text-balance">Commands that always ask you first</h3>
            <p className="text-sm text-pretty text-muted">
              While you share, a Bash command containing one of these asks you before it runs, even in auto mode, and you or a
              viewer can answer. They’re added to {code('gated_commands')} in Claude Code.
            </p>
          </div>
          <ul className="divide-y divide-border">
            <li>
              <Switch
                label="Always use Tap In’s hard-to-undo list"
                hint={<>Asks even if {code('gated_commands')} is {code('none')} in Claude Code.</>}
                checked={saved.gatedDefault}
                busy={saving === 'gatedDefault'}
                disabled={saving !== null}
                onChange={() => flip('gatedDefault')}
              />
              <details className="group pb-3">
                <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-control text-sm font-medium text-brand-text [&::-webkit-details-marker]:hidden">
                  <Icon name="chevron" className="size-4 transition-transform duration-150 group-open:rotate-90 motion-reduce:transition-none" />
                  See the list
                </summary>
                <ul aria-label="Tap In’s hard-to-undo list" className="flex flex-wrap gap-1.5 pt-1">
                  {TAP_IN_LIST.map((command) => (
                    <li key={command} className={inlineCode}>
                      {command}
                    </li>
                  ))}
                </ul>
              </details>
            </li>
            <li className="py-3">
              <form onSubmit={saveCommands} className="space-y-3">
                <label className="block">
                  <span className="font-medium">Also ask before</span>
                  <input
                    className={`${textInput} font-mono`}
                    name="extra-commands"
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={typed}
                    placeholder="e.g. fly deploy, make release"
                    disabled={saving !== null && saving !== 'commands'}
                    aria-invalid={problem ? true : undefined}
                    aria-describedby={`${commandsId}-hint${problem ? ` ${commandsId}-problem` : ''}`}
                    onChange={(event) => setDraft(event.target.value)}
                  />
                </label>
                <p id={`${commandsId}-hint`} className="text-sm text-pretty text-subtle">
                  Commas between commands, up to {MAX_COMMANDS}. A command asks if it contains one of these anywhere.
                </p>
                {problem && (
                  <p id={`${commandsId}-problem`} aria-live="polite" className="text-sm font-medium text-danger-text">
                    {problem}
                  </p>
                )}
                {changed && (
                  <div className="flex flex-wrap gap-2">
                    <button type="submit" disabled={saving !== null || !parsed.ok} className={primaryButton}>
                      {saving === 'commands' ? 'Saving…' : 'Save commands'}
                    </button>
                    <button type="button" disabled={saving !== null} className={quietButton} onClick={() => setDraft(null)}>
                      Cancel
                    </button>
                    {saving !== 'commands' && <p className="self-center text-sm text-subtle">Not saved yet</p>}
                  </div>
                )}
              </form>
            </li>
          </ul>

          <SaveStatus group="commands" outcome={outcome} />
        </>
      )}
    </section>
  )
}

/**
 * A save's outcome under the group it changed (clean-ui review: at the end
 * of the section it was off screen on phones). Always rendered, so the live
 * region exists before its text arrives.
 */
function SaveStatus({ group, outcome }: { group: Group; outcome: { group: Group; error: string | null } | null }) {
  const mine = outcome?.group === group ? outcome : null
  return (
    <>
      {mine?.error && (
        <p role="alert" className="text-sm font-medium text-danger-text">
          {mine.error}
        </p>
      )}
      <p aria-live="polite" className="text-sm text-pretty text-success-text empty:hidden">
        {mine && !mine.error ? (
          <>
            Saved. It applies the next time you start sharing; to apply it to a session you’re sharing now, type{' '}
            {code('/tap-in:collaborate')} in it again.
          </>
        ) : (
          ''
        )}
      </p>
    </>
  )
}
