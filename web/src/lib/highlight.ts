// Syntax colours for the file panel's code (#100, Ali, Dec 11): Prism
// (through prism-react-renderer) turns text into tokens, which the panel
// renders as React text with the theme's syntax-* colours, never as HTML.
// Imported only by the file panel, which loads on its own when it first
// opens, so the live page doesn't download Prism until then.
import { normalizeTokens, Prism } from 'prism-react-renderer'
import { linesOf } from './files.ts'

export interface CodeToken {
  types: string[]
  content: string
}

/** File extensions to the Prism languages prism-react-renderer bundles. */
const BY_EXTENSION: Record<string, string> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  json: 'json',
  css: 'css',
  scss: 'css',
  html: 'markup',
  htm: 'markup',
  svg: 'markup',
  xml: 'markup',
  md: 'markdown',
  mdx: 'markdown',
  yml: 'yaml',
  yaml: 'yaml',
  sql: 'sql',
  graphql: 'graphql',
  gql: 'graphql',
  py: 'python',
  go: 'go',
  rs: 'rust',
  swift: 'swift',
  kt: 'kotlin',
  kts: 'kotlin',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  hpp: 'cpp',
  m: 'objectivec',
}

/** The Prism language for a path, or null for plain text. */
export function languageFor(path: string): string | null {
  const name = path.split('/').pop() ?? ''
  const dot = name.lastIndexOf('.')
  if (dot <= 0) return null
  const language = BY_EXTENSION[name.slice(dot + 1).toLowerCase()]
  return language && Prism.languages[language] ? language : null
}

const plain = (lines: string[]): CodeToken[][] => lines.map((content) => [{ types: ['plain'], content }])

/**
 * A text's lines as tokens, one list per line (lines as `linesOf` counts
 * them). Tokenized whole, so a comment or string over several lines is
 * coloured on each. Plain text for an unknown language, or if Prism fails.
 */
export function highlightLines(text: string, language: string | null): CodeToken[][] {
  const lines = linesOf(text)
  const grammar = language ? Prism.languages[language] : undefined
  if (!grammar) return plain(lines)
  try {
    const tokens = normalizeTokens(Prism.tokenize(text, grammar)).slice(0, lines.length)
    return tokens.length === lines.length ? tokens : plain(lines)
  } catch {
    return plain(lines)
  }
}

/** One line on its own (a removed line, or a file too big to have whole). */
export function highlightLine(line: string, language: string | null): CodeToken[] {
  return highlightLines(`${line}\n`, language)[0] ?? [{ types: ['plain'], content: line }]
}

/** Prism token types to the theme's syntax colours; the first that matches wins. */
const CLASSES: [string[], string][] = [
  [['comment', 'prolog', 'doctype', 'cdata'], 'text-syntax-comment'],
  [['string', 'char', 'attr-value', 'template-string', 'regex', 'url', 'inserted'], 'text-syntax-string'],
  [['keyword', 'boolean', 'important', 'atrule', 'rule', 'module', 'control-flow'], 'text-syntax-keyword'],
  [['number', 'constant', 'symbol', 'hexcode', 'unit'], 'text-syntax-number'],
  [['function', 'function-variable', 'method'], 'text-syntax-function'],
  [['class-name', 'builtin', 'maybe-class-name', 'namespace', 'type'], 'text-syntax-type'],
  [['tag', 'property', 'attr-name', 'selector', 'key', 'deleted', 'variable'], 'text-syntax-tag'],
  [['punctuation', 'operator'], 'text-syntax-punctuation'],
]

/** The class for a token's types, or undefined for plain text. */
export function tokenClass(types: readonly string[]): string | undefined {
  for (const [names, className] of CLASSES) if (types.some((t) => names.includes(t))) return className
  return undefined
}
