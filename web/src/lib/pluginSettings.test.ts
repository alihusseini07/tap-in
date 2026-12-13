import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, test } from 'vitest'
import type { Database } from './database.types.ts'
import {
  commandsText,
  myPluginSettings,
  parseCommands,
  PLUGIN_DEFAULTS,
  setPluginSettings,
  TAP_IN_LIST,
} from './pluginSettings.ts'

// Claude Code settings on the Settings page (#117). All data is fake.

const gateMjs = Object.values(
  import.meta.glob('../../../plugin/scripts/gate.mjs', { query: '?raw', import: 'default', eager: true }),
)[0] as string

test("TAP_IN_LIST is the plugin's own list (gate.mjs DEFAULT_GATED)", () => {
  const block = gateMjs.match(/export const DEFAULT_GATED = \[([\s\S]*?)\];/)?.[1] ?? ''
  const list = [...block.matchAll(/"([^"]+)"/g)].map((m) => m[1])
  expect(list.length).toBeGreaterThan(5)
  expect(TAP_IN_LIST).toEqual(list)
})

describe('parseCommands', () => {
  test('splits at commas, trims, drops blanks', () => {
    expect(parseCommands(' terraform apply ,, kubectl delete ,')).toEqual({ ok: true, commands: ['terraform apply', 'kubectl delete'] })
    expect(parseCommands('   ')).toEqual({ ok: true, commands: [] })
  })

  test("refuses what the server would: over 20, over 80 characters, the same twice", () => {
    expect(parseCommands(Array.from({ length: 21 }, (_, i) => `cmd ${i}`).join(','))).toEqual({ ok: false, reason: 'too-many' })
    expect(parseCommands('x'.repeat(81))).toEqual({ ok: false, reason: 'too-long' })
    expect(parseCommands('Make deploy, make  deploy')).toEqual({ ok: false, reason: 'repeated' })
  })

  test('commandsText is its inverse', () => {
    expect(commandsText(['terraform apply', 'kubectl delete'])).toBe('terraform apply, kubectl delete')
    expect(parseCommands(commandsText(['a b', 'c']))).toEqual({ ok: true, commands: ['a b', 'c'] })
  })
})

describe("the account's settings", () => {
  function fakeClient(row: unknown, errors: { read?: { code: string }; write?: { code: string } } = {}) {
    const calls: unknown[] = []
    const client = {
      from: (table: string) => {
        calls.push(table)
        const builder = {
          select: () => builder,
          maybeSingle: async () => (errors.read ? { data: null, error: errors.read } : { data: row, error: null }),
        }
        return builder
      },
      rpc: async (fn: string, args: unknown) => {
        calls.push({ fn, args })
        return errors.write ? { data: null, error: errors.write } : { data: {}, error: null }
      },
    }
    return { client: client as unknown as SupabaseClient<Database>, calls }
  }

  test('no row yet: nothing made stricter', async () => {
    expect(await myPluginSettings(fakeClient(null).client)).toEqual({ ok: true, settings: PLUGIN_DEFAULTS })
  })

  test("reads the account's row", async () => {
    const { client } = fakeClient({
      files_off: true,
      wake_off: false,
      ask_every_brief: true,
      gated_default: false,
      gated_extra: ['fly deploy'],
    })
    expect(await myPluginSettings(client)).toEqual({
      ok: true,
      settings: { filesOff: true, wakeOff: false, askEveryBrief: true, gatedDefault: false, gatedExtra: ['fly deploy'] },
    })
  })

  test('a failed read says so', async () => {
    expect(await myPluginSettings(fakeClient(null, { read: { code: '42501' } }).client)).toEqual({ ok: false })
  })

  test('saves every setting, and words each failure', async () => {
    const { client, calls } = fakeClient(null)
    const settings = { ...PLUGIN_DEFAULTS, filesOff: true, gatedExtra: ['fly deploy'] }
    expect(await setPluginSettings(client, settings)).toEqual({ ok: true })
    expect(calls).toEqual([
      {
        fn: 'set_plugin_settings',
        args: { p_files_off: true, p_wake_off: false, p_ask_every_brief: false, p_gated_default: false, p_gated_extra: ['fly deploy'] },
      },
    ])
    const fails = async (code: string) => setPluginSettings(fakeClient(null, { write: { code } }).client, PLUGIN_DEFAULTS)
    expect(await fails('28000')).toEqual({ ok: false, reason: 'signed-out' })
    expect(await fails('22023')).toEqual({ ok: false, reason: 'invalid' })
    expect(await fails('XX000')).toEqual({ ok: false, reason: 'failed' })
  })
})
