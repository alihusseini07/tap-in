import { describe, expect, test } from 'vitest'
import { highlightLine, highlightLines, languageFor, tokenClass } from './highlight.ts'

// Syntax colours for the file panel (#100). All data is fake.

describe('languageFor', () => {
  test('by extension, or null for plain text', () => {
    expect(languageFor('src/app.tsx')).toBe('tsx')
    expect(languageFor('api/users.ts')).toBe('typescript')
    expect(languageFor('supabase/migrations/0001.SQL')).toBe('sql')
    expect(languageFor('README.md')).toBe('markdown')
    expect(languageFor('notes.txt')).toBeNull()
    expect(languageFor('Makefile')).toBeNull()
    expect(languageFor('.gitignore')).toBeNull()
  })
})

describe('highlightLines', () => {
  test('one list of tokens per line, with the text kept exactly', () => {
    const text = 'const a = "x" // hi\nf(1)\n'
    const lines = highlightLines(text, 'typescript')
    expect(lines).toHaveLength(2)
    expect(lines.map((l) => l.map((t) => t.content).join(''))).toEqual(['const a = "x" // hi', 'f(1)'])
    expect(lines[0]?.find((t) => t.content === 'const')?.types).toContain('keyword')
    expect(lines[0]?.find((t) => t.content.startsWith('//'))?.types).toContain('comment')
  })

  test('a comment over several lines is coloured on each', () => {
    const lines = highlightLines('/* one\ntwo */ x\n', 'javascript')
    expect(lines[1]?.[0]).toEqual({ types: ['comment'], content: 'two */' })
  })

  test('plain text for an unknown language; markup stays text', () => {
    expect(highlightLines('<b>hi</b>\n', null)).toEqual([[{ types: ['plain'], content: '<b>hi</b>' }]])
    expect(highlightLine('<script>x</script>', 'markup').map((t) => t.content).join('')).toBe('<script>x</script>')
  })

  test('no final newline, or an empty text', () => {
    expect(highlightLines('a\nb', 'javascript')).toHaveLength(2)
    expect(highlightLines('', 'javascript')).toEqual([])
  })
})

describe('tokenClass', () => {
  test("a token's types to the theme's syntax colours", () => {
    expect(tokenClass(['keyword'])).toBe('text-syntax-keyword')
    expect(tokenClass(['string'])).toBe('text-syntax-string')
    expect(tokenClass(['template-string', 'string'])).toBe('text-syntax-string')
    expect(tokenClass(['punctuation'])).toBe('text-syntax-punctuation')
    expect(tokenClass(['plain'])).toBeUndefined()
  })
})
