import { describe, expect, test } from 'vitest'
import { pageText, SECTIONS } from './howToUse.ts'

// "How to use Tap In" (#60, Stage 5) is pinned to the plugin, as "What Tap In
// does" is: these read the plugin's own files, so a new slash command or
// setting the page doesn't name fails here. Say how to use it on the page
// (howToUse.ts).

const raw = (files: Record<string, unknown>) => files as Record<string, string>
const pluginJson = Object.values(
  raw(import.meta.glob('../../../plugin/.claude-plugin/plugin.json', { query: '?raw', import: 'default', eager: true })),
)[0]
const skills = raw(import.meta.glob('../../../plugin/skills/*/SKILL.md', { query: '?raw', import: 'default', eager: true }))

const commands = Object.keys(skills).map((path) => `/tap-in:${path.split('/').at(-2)}`)
const settings = [
  ...Object.keys((JSON.parse(pluginJson ?? '{}') as { userConfig: object }).userConfig),
  // Not a userConfig key, but a setting the host controls (through Claude).
  'set_ask_prompt',
]

describe('How to use Tap In names everything a host types or sets', () => {
  const text = pageText()

  test('it finds what the plugin has today', () => {
    expect(commands).toContain('/tap-in:collaborate')
    expect(settings).toContain('share_files')
  })

  test.each(commands)('the command %s has an entry showing how to type it', (command) => {
    const usages = SECTIONS.flatMap((s) => s.entries.map((e) => e.usage ?? ''))
    expect(usages.some((usage) => usage === command || usage.startsWith(`${command} `))).toBe(true)
  })

  test.each(settings)('the setting %s is named, as code', (setting) => {
    expect(text).toContain(`\`${setting}\``)
  })

  test('only commands to run as they are have Copy: no made-up names, roles or codes', () => {
    const copies = SECTIONS.flatMap((s) => s.entries.flatMap((e) => e.copy ?? []))
    expect(copies).toContain('/tap-in:collaborate')
    for (const command of copies) expect(command).not.toMatch(/Noor|designer|Design|ABCD/)
  })

  test('every section and entry has words, and ids are unique', () => {
    expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length)
    for (const section of SECTIONS) {
      expect(section.entries.length).toBeGreaterThan(0)
      for (const entry of section.entries) expect(entry.does.trim()).not.toBe('')
    }
  })
})
