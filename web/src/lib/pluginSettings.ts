// Claude Code settings on the Settings page (#117). A linked host's account
// keeps them (plugin_settings); the plugin gets them with `start`, so they
// apply from the next share. Each only makes the plugin stricter than Claude
// Code's own setting under /plugin (Ali, Dec 13): the stricter of the two
// wins, so the defaults (nothing on, no extra commands) change nothing.
// Plan: docs/plans/2026-12-13-117-settings-page.md.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

type Client = SupabaseClient<Database>

export type PluginSettings = {
  /** No file contents while shared: line counts only (`share_files` off). */
  filesOff: boolean
  /** Notes and answers wait for the host's next prompt (`wake_on_notes` off). */
  wakeOff: boolean
  /** The host is asked before every brief (`set_ask_prompt` always). */
  askEveryBrief: boolean
  /** Tap In's hard-to-undo list asks first, even if `gated_commands` is `none`. */
  gatedDefault: boolean
  /** More commands that always ask first, added to Claude Code's list. */
  gatedExtra: string[]
}

export const PLUGIN_DEFAULTS: PluginSettings = {
  filesOff: false,
  wakeOff: false,
  askEveryBrief: false,
  gatedDefault: false,
  gatedExtra: [],
}

/**
 * Tap In's hard-to-undo list, as the plugin has it (`DEFAULT_GATED` in
 * plugin/scripts/gate.mjs; a test keeps the two the same).
 */
export const TAP_IN_LIST = [
  'git push',
  'git reset --hard',
  'git clean -f',
  'git branch -D',
  'rm -r',
  'rm -rf',
  'rm -fr',
  'drop table',
  'drop database',
  'drop schema',
  'truncate',
  'supabase db push',
  'supabase db reset',
  'prisma migrate',
  'db:migrate',
  'npm publish',
  'terraform apply',
  'terraform destroy',
  'kubectl delete',
  'gh pr merge',
  'gh release create',
  'gh repo delete',
]

/** The server's limits on extra commands (set_plugin_settings). */
export const MAX_COMMANDS = 20
export const MAX_COMMAND_LENGTH = 80

export type CommandsProblem = 'too-many' | 'too-long' | 'repeated'

/** Extra commands as typed: comma-separated, as `gated_commands` is in Claude Code. */
export function parseCommands(text: string): { ok: true; commands: string[] } | { ok: false; reason: CommandsProblem } {
  const commands = text
    .split(',')
    .map((c) => c.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
  if (commands.length > MAX_COMMANDS) return { ok: false, reason: 'too-many' }
  if (commands.some((c) => c.length > MAX_COMMAND_LENGTH)) return { ok: false, reason: 'too-long' }
  if (new Set(commands.map((c) => c.toLowerCase())).size !== commands.length) return { ok: false, reason: 'repeated' }
  return { ok: true, commands }
}

/** The saved commands, as the field shows them. */
export const commandsText = (commands: string[]) => commands.join(', ')

/** The account's settings; nothing made stricter until it changes one (no row). */
export async function myPluginSettings(client: Client): Promise<{ ok: true; settings: PluginSettings } | { ok: false }> {
  try {
    const { data, error } = await client
      .from('plugin_settings')
      .select('files_off, wake_off, ask_every_brief, gated_default, gated_extra')
      .maybeSingle()
    if (error) return { ok: false }
    if (!data) return { ok: true, settings: PLUGIN_DEFAULTS }
    return {
      ok: true,
      settings: {
        filesOff: data.files_off,
        wakeOff: data.wake_off,
        askEveryBrief: data.ask_every_brief,
        gatedDefault: data.gated_default,
        gatedExtra: data.gated_extra,
      },
    }
  } catch {
    return { ok: false }
  }
}

/**
 * Saves every setting (set_plugin_settings): `signed-out` when the account's
 * session is gone, `invalid` when the server refused the commands.
 */
export async function setPluginSettings(
  client: Client,
  settings: PluginSettings,
): Promise<{ ok: true } | { ok: false; reason: 'signed-out' | 'invalid' | 'failed' }> {
  try {
    const { error } = await client.rpc('set_plugin_settings', {
      p_files_off: settings.filesOff,
      p_wake_off: settings.wakeOff,
      p_ask_every_brief: settings.askEveryBrief,
      p_gated_default: settings.gatedDefault,
      p_gated_extra: settings.gatedExtra,
    })
    if (!error) return { ok: true }
    return { ok: false, reason: error.code === '28000' ? 'signed-out' : error.code === '22023' ? 'invalid' : 'failed' }
  } catch {
    return { ok: false, reason: 'failed' }
  }
}
