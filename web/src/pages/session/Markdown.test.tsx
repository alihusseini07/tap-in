import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
import Markdown from './Markdown.tsx'

// #80: Claude's replies render a safe Markdown subset. Replies come from the
// host's laptop but can quote anything Claude read, so they're untrusted:
// never HTML, only http(s) links, no images. All data is fake.

afterEach(cleanup)

const show = (text: string) => render(<Markdown text={text} />).container

describe('hostile input never renders as such', () => {
  test('raw HTML shows as its own text, and makes no element', () => {
    const page = show('Before <script>alert("x")</script> after\n\n<img src=x onerror="alert(1)">\n\n<div onclick="x()">Hi</div>')
    expect(page.querySelector('script, img, [onclick], [onerror]')).toBeNull()
    expect(page.querySelectorAll('div')).toHaveLength(1) // only the component's own wrapper
    expect(page.textContent).toContain('<script>alert("x")</script>')
    expect(page.textContent).toContain('<img src=x onerror="alert(1)">')
    expect(page.textContent).toContain('<div onclick="x()">Hi</div>')
    const handlers = [...page.querySelectorAll('*')].flatMap((el) => [...el.attributes].map((a) => a.name)).filter((n) => n.startsWith('on'))
    expect(handlers).toEqual([])
  })

  test('a javascript:, data: or relative link renders as text, with no link', () => {
    for (const href of ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html,<b>x</b>', '/s/fake-token', 'mailto:fake@example.com']) {
      const page = show(`[click me](${href})`)
      expect(page.querySelector('a')).toBeNull()
      expect(page.textContent).toContain('click me')
      cleanup()
    }
  })

  test('an image never becomes an <img>: an http(s) one is a link to it, named by its alt text', () => {
    const page = show('![a fake chart](https://example.com/chart.png) and ![tracker](javascript:x)')
    expect(page.querySelector('img')).toBeNull()
    const links = page.querySelectorAll('a')
    expect(links).toHaveLength(1)
    expect(links[0]?.getAttribute('href')).toBe('https://example.com/chart.png')
    expect(links[0]?.textContent).toBe('Image: a fake chart (opens in a new tab)')
    expect(page.textContent).toContain('Image: tracker')
  })

  test('an http(s) link opens in a new tab with no opener or referrer', () => {
    const link = show('See [the docs](https://example.com/docs).').querySelector('a')
    expect(link?.getAttribute('href')).toBe('https://example.com/docs')
    expect(link?.getAttribute('target')).toBe('_blank')
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer')
    // Said to screen readers, not shown (#80 review).
    expect(link?.querySelector('.sr-only')?.textContent).toBe(' (opens in a new tab)')
  })

  test('a bare URL becomes the same safe link', () => {
    const link = show('Open https://example.com/fake now').querySelector('a')
    expect(link?.getAttribute('href')).toBe('https://example.com/fake')
    expect(link?.getAttribute('rel')).toBe('noopener noreferrer')
  })

  test('[REDACTED] stays literal text, not a link reference', () => {
    const page = show('The key was [REDACTED] and the token [REDACTED].')
    expect(page.textContent).toBe('The key was [REDACTED] and the token [REDACTED].')
    expect(page.querySelector('a')).toBeNull()
  })
})

describe('the subset renders', () => {
  test('bold, italic and inline code', () => {
    const page = show('A **bold** and *italic* word, and `npm test`.')
    expect(page.querySelector('strong')?.textContent).toBe('bold')
    expect(page.querySelector('em')?.textContent).toBe('italic')
    expect(page.querySelector('code')?.textContent).toBe('npm test')
    expect(page.querySelector('pre')).toBeNull()
  })

  test('a code block is a <pre>, its text exact', () => {
    const pre = show('Run:\n\n```sh\nnpm test\nnpm run build\n```').querySelector('pre')
    expect(pre?.textContent).toBe('npm test\nnpm run build\n')
    // The keyboard can reach it to scroll a long one (#80 review).
    expect(pre?.getAttribute('tabindex')).toBe('0')
    expect(pre?.getAttribute('aria-label')).toBe('Code')
  })

  test('a reply cut inside a code block still renders the rest as code', () => {
    // steps.mjs cuts a long reply and ends it with "…"; the fence never closes.
    const pre = show('Here it is:\n\n```ts\nconst a = 1\nconst b = 2…').querySelector('pre')
    expect(pre?.textContent).toContain('const b = 2…')
  })

  test('lists, ordered and not, nested', () => {
    const page = show('- one\n- two\n  - two a\n\n1. first\n2. second')
    expect(page.querySelectorAll('ul > li')).toHaveLength(3)
    expect(page.querySelector('ul ul li')?.textContent).toBe('two a')
    expect(page.querySelectorAll('ol > li')).toHaveLength(2)
  })

  test('paragraphs stay apart; a heading is a bold line, not a page heading', () => {
    const page = show('## Summary\n\nFirst paragraph.\n\nSecond paragraph.')
    expect(page.querySelector('h1, h2, h3, h4, h5, h6')).toBeNull()
    expect(page.querySelectorAll('p')).toHaveLength(3)
    expect(page.querySelector('p')?.textContent).toBe('Summary')
  })

  test("Claude's single line breaks show as line breaks, as in the terminal (Ali, Dec 11)", () => {
    const page = show('Done.\nTests pass.\n\n- one\n  still one')
    const first = page.querySelector('p')
    expect(first?.querySelectorAll('br')).toHaveLength(1)
    expect(first?.innerHTML).toBe('Done.<br>\nTests pass.')
    expect(page.querySelector('li')?.querySelectorAll('br')).toHaveLength(1)
  })

  test('line breaks in code stay as they are: no <br> in a code block', () => {
    const page = show('```\na\nb\n```')
    expect(page.querySelector('pre br')).toBeNull()
    expect(page.querySelector('pre')?.textContent).toBe('a\nb\n')
  })

  test('a table renders as a table', () => {
    const page = show('| File | Change |\n| --- | --- |\n| `a.ts` | +2 −1 |')
    expect(page.querySelectorAll('th')).toHaveLength(2)
    expect(page.querySelector('td code')?.textContent).toBe('a.ts')
    const region = page.querySelector('[role="region"][aria-label="Table"]')
    expect(region?.getAttribute('tabindex')).toBe('0')
  })
})
