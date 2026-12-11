import type { ComponentProps, ReactNode } from 'react'
import ReactMarkdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'

/**
 * Claude's reply as Markdown (#80): paragraphs, bold, italic, inline code
 * and code blocks, lists, tables, and links. Replies come from the host's
 * laptop but can quote anything Claude read, so they're untrusted:
 * - **never HTML:** react-markdown builds React elements, never innerHTML,
 *   and `htmlAsText` turns raw HTML into its own text, so a quoted `<div>`
 *   shows rather than disappearing;
 * - **links only if http(s):** anything else (`javascript:`, `data:`, a
 *   relative path, `mailto:`) shows as plain text; links open in a new tab
 *   with no opener and no referrer;
 * - **no images:** a remote image is a tracker. An http(s) one shows as a
 *   link to it, named by its alt text; any other, as the alt text.
 * Headings are bold lines, not page headings: the page has its own outline.
 * A single line break shows as one, as in the terminal (Ali, Dec 11).
 */
export default function Markdown({ text }: { text: string }) {
  return (
    <div className="min-w-0 space-y-3 break-words text-pretty [&_li>ul]:mt-1 [&_li>ol]:mt-1">
      <ReactMarkdown remarkPlugins={[remarkGfm, htmlAsText, lineBreaks]} urlTransform={safeUrl} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  )
}

/** Only http(s) URLs survive; anything else becomes '', which `a` and `img` show as text. */
function safeUrl(url: string): string {
  return /^https?:\/\//i.test(url.trim()) ? url : ''
}

type MdNode = { type: string; value?: string; children?: MdNode[] }

/**
 * A remark step: raw HTML becomes its own text. A block of HTML (a node of
 * the document's own) becomes a paragraph of that text; inline HTML, text
 * where it stands.
 */
function htmlAsText() {
  const walk = (node: MdNode, top: boolean) => {
    node.children = node.children?.map((child) => {
      if (child.type !== 'html') {
        walk(child, false)
        return child
      }
      const textNode = { type: 'text', value: child.value ?? '' }
      return top ? { type: 'paragraph', children: [textNode] } : textNode
    })
  }
  return (tree: MdNode) => walk(tree, true)
}

/**
 * A remark step: a single line break in text shows as one (Markdown would
 * join the lines), as Claude's replies read in the terminal. Code keeps its
 * own: inline and block code aren't text nodes.
 */
function lineBreaks() {
  const walk = (node: MdNode) => {
    node.children = node.children?.flatMap((child) => {
      if (child.type !== 'text' || !child.value?.includes('\n')) {
        walk(child)
        return [child]
      }
      return child.value.split('\n').flatMap((part, i) => [
        ...(i > 0 ? [{ type: 'break' }] : []),
        ...(part ? [{ type: 'text', value: part }] : []),
      ])
    })
  }
  return (tree: MdNode) => walk(tree)
}

/** Opens in a new tab, with no opener and no referrer; a real link, so Pool and underlined. */
function SafeLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="text-brand-text underline underline-offset-2 transition-colors duration-150 hover:text-foreground"
    >
      {children}
      {/* Said, not shown: a new tab shouldn't surprise anyone (#80 review). */}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

/** A heading as a bold line, whatever its level. */
const BoldLine = ({ children }: { children?: ReactNode }) => <p className="font-semibold text-foreground">{children}</p>

const COMPONENTS: Components = {
  a: ({ href, children }) => (href ? <SafeLink href={href}>{children}</SafeLink> : <span>{children}</span>),
  img: ({ src, alt }) => {
    // Named as an image, so its link isn't mistaken for a page (#80 review).
    const label = `Image: ${alt?.trim() || (typeof src === 'string' ? src : '') || 'no description'}`
    return typeof src === 'string' && src ? <SafeLink href={src}>{label}</SafeLink> : <span>{label}</span>
  },
  h1: BoldLine,
  h2: BoldLine,
  h3: BoldLine,
  h4: BoldLine,
  h5: BoldLine,
  h6: BoldLine,
  ul: ({ children }) => <ul className="list-disc space-y-1 pl-5 marker:text-subtle">{children}</ul>,
  ol: ({ children }) => <ol className="list-decimal space-y-1 pl-5 marker:text-subtle">{children}</ol>,
  blockquote: ({ children }) => <blockquote className="space-y-3 border-l-2 border-border pl-3 text-muted">{children}</blockquote>,
  hr: () => <hr className="border-border" />,
  // Inline code is a small chip, as in the rest of the page; code in a block is plain inside its <pre>.
  code: ({ children }) => (
    <code className="rounded-md bg-fill px-1 py-0.5 font-mono text-[0.9em] wrap-anywhere [pre_&]:bg-transparent [pre_&]:p-0 [pre_&]:text-xs/5">
      {children}
    </code>
  ),
  // Focusable, so the keyboard can scroll a long one in every browser (#80 review: Safari doesn't otherwise).
  pre: ({ children }) => (
    <pre
      tabIndex={0}
      role="region"
      aria-label="Code"
      className="max-h-96 overflow-auto rounded-control border border-border bg-inset p-3 font-mono text-xs/5 whitespace-pre-wrap break-words text-foreground">
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div tabIndex={0} role="region" aria-label="Table" className="w-fit max-w-full overflow-x-auto rounded-md">
      {/* As wide as its content, not the column: a short table stays compact (Ali, Dec 11). */}
      <table className="border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children, style }: ComponentProps<'th'>) => (
    <th style={style} className="border-b border-border-strong px-2 py-1.5 text-left font-medium">
      {children}
    </th>
  ),
  td: ({ children, style }: ComponentProps<'td'>) => (
    <td style={style} className="border-b border-border px-2 py-1.5 align-top">
      {children}
    </td>
  ),
}
