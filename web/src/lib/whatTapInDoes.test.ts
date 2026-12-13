import { describe, expect, test } from 'vitest'
import { CHANGES, changesSince, isCurrent, PINNED, pageText, SECTIONS, TERMS_VERSION } from './whatTapInDoes.ts'

// The Agree page is pinned to the plugin (#98): these read the plugin's own
// files, so a new hook event, setting, tool, command or local file the page
// doesn't name fails here. When one does: say what it does on the page
// (whatTapInDoes.ts), add it to PINNED, and if it adds to what the plugin
// does or sends, raise TERMS_VERSION and say so in CHANGES.

const raw = (files: Record<string, unknown>) => files as Record<string, string>
const hooksJson = raw(import.meta.glob('../../../plugin/hooks/hooks.json', { query: '?raw', import: 'default', eager: true }))
const pluginJson = raw(
  import.meta.glob('../../../plugin/.claude-plugin/plugin.json', { query: '?raw', import: 'default', eager: true }),
)
const scripts = raw(import.meta.glob('../../../plugin/scripts/*.mjs', { query: '?raw', import: 'default', eager: true }))
const skills = raw(import.meta.glob('../../../plugin/skills/*/SKILL.md', { query: '?raw', import: 'default', eager: true }))

const only = (files: Record<string, string>) => {
  const values = Object.values(files)
  expect(values).toHaveLength(1)
  return values[0] ?? ''
}
const sorted = (values: Iterable<string>) => [...new Set(values)].sort()

/** What the plugin has today, read from its files. */
const plugin = {
  hookEvents: sorted(Object.keys((JSON.parse(only(hooksJson)) as { hooks: object }).hooks)),
  settings: sorted([
    ...Object.keys((JSON.parse(only(pluginJson)) as { userConfig: object }).userConfig),
    // Not a userConfig key, but a setting the host controls (through Claude).
    'set_ask_prompt',
  ]),
  // The MCP tools' schemas (brief.mjs): `name: "…"` in a tool definition.
  tools: sorted(
    [...(scripts['../../../plugin/scripts/brief.mjs'] ?? '').matchAll(/^\s+name:\s*"([a-z_]+)",/gm)].map((m) => m[1] ?? ''),
  ),
  commands: sorted(Object.keys(skills).map((path) => `/tap-in:${path.split('/').at(-2)}`)),
  // Everything under ~/.claude/tap-in/: per-call folders (callFiles("…")) and
  // files or folders joined onto tapInDir() directly.
  localFiles: sorted(
    Object.values(scripts).flatMap((source) => [
      ...[...source.matchAll(/callFiles\("([\w-]+)"\)/g)].map((m) => `${m[1]}/`),
      ...[...source.matchAll(/join\(tapInDir\(\),\s*"([\w.-]+)"/g)].map((m) => (m[1]?.includes('.') ? m[1] : `${m[1]}/`)),
    ]),
  ),
}

describe('the plugin, as read here', () => {
  // So a broken read can't make every check below pass by finding nothing.
  test('finds what is there today', () => {
    expect(plugin.hookEvents).toContain('PreToolUse')
    expect(plugin.settings).toContain('server_url')
    expect(plugin.tools).toContain('ask_teammate')
    expect(plugin.commands).toContain('/tap-in:collaborate')
    expect(plugin.localFiles).toEqual(expect.arrayContaining(['sharing/', 'calls/', 'device.json']))
  })
})

describe('the Agree page names everything the plugin has (#98)', () => {
  const text = pageText()

  test.each([
    ['hook events', 'hookEvents'],
    ['settings', 'settings'],
    ['MCP tools', 'tools'],
    ['slash commands', 'commands'],
    ['local files', 'localFiles'],
  ] as const)('%s: PINNED lists exactly what the plugin has', (_label, key) => {
    const pinned = key === 'hookEvents' ? Object.keys(PINNED.hookEvents) : PINNED[key]
    expect(sorted(pinned), `Name it on the page, add it to PINNED.${key}, and raise TERMS_VERSION if it adds to what's done or sent`).toEqual(
      plugin[key],
    )
  })

  test('each hook event’s words are on the page', () => {
    for (const words of Object.values(PINNED.hookEvents)) expect(text).toContain(words)
  })

  test.each(['settings', 'tools', 'commands', 'localFiles'] as const)('each of %s is named on the page as code', (key) => {
    for (const name of PINNED[key]) expect(text).toContain(`\`${name}\``)
  })
})

describe('versions', () => {
  test('every version says what changed', () => {
    for (let v = 1; v <= TERMS_VERSION; v++) expect(CHANGES[v]?.length, `CHANGES[${v}]`).toBeGreaterThan(0)
  })

  test('isCurrent: agreed to this version or a later one', () => {
    expect(isCurrent(TERMS_VERSION)).toBe(true)
    expect(isCurrent(TERMS_VERSION + 1)).toBe(true)
    expect(isCurrent(TERMS_VERSION - 1)).toBe(false)
    expect(isCurrent(null)).toBe(false)
    expect(isCurrent(undefined)).toBe(false)
  })

  test('changesSince lists only the newer versions’ changes', () => {
    expect(changesSince(TERMS_VERSION)).toEqual([])
    expect(changesSince(0)).toEqual(Object.keys(CHANGES).flatMap((v) => CHANGES[Number(v)] ?? []))
  })

  test("#117: “What Tap In doesn’t do” is the last section", () => {
    expect(SECTIONS.at(-1)?.id).toBe('doesnt-do')
  })

  test('sections have unique ids, a summary and lines', () => {
    expect(new Set(SECTIONS.map((s) => s.id)).size).toBe(SECTIONS.length)
    for (const s of SECTIONS) {
      expect(s.summary.length).toBeGreaterThan(0)
      expect(s.items.length).toBeGreaterThan(0)
    }
  })
})
