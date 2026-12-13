import { useEffect, useId, useState, type MouseEvent, type ReactNode } from 'react'
import { Link } from 'react-router'
import { SECTIONS, type Entry } from '../lib/howToUse.ts'
import { useReveal } from '../lib/useReveal.ts'
import CommandBox from './home/CommandBox.tsx'
import Layout from './Layout.tsx'
import SignedInAware from './SignedInAware.tsx'
import { Summary } from './session/parts.tsx'

/**
 * /how-to-use (#60, Stage 5; Ali, Dec 12): every command, what to type after
 * it, what happens, and what teammates do on the live page. Readable signed
 * out, like "What Tap In does" (what's sent). A legend says how commands,
 * fields and notes look. On wide screens an "On this page" list stays beside
 * the text, split off by a rule, and marks the section you're reading; on
 * phones it sits on top. Signed in, the top bar has the signed-in pages' links.
 */
export default function HowToUsePage() {
  return <SignedInAware>{(signedIn) => <Page nav={signedIn} />}</SignedInAware>
}

/** A field to fill in, like `<who>`: a light outline, so it reads apart from what you type as is. */
const field = 'rounded-md border border-brand-border px-1 font-mono text-brand-text'
/** A command or an example, as you'd type it. */
const commandBlock = 'rounded-control bg-fill px-3 py-2 font-mono text-base break-words'

function Page({ nav }: { nav: boolean | null }): ReactNode {
  const ids = SECTIONS.map((s) => s.id)
  const [active, setActive] = useActiveSection(ids)

  return (
    // Centred and wider, as Settings is (#87, Ali, Dec 13): the title, the
    // list and the text as one block, the text filling its column. The page
    // places its own <h1>, so it lines up with the block.
    <Layout title="How to use Tap In" wide bare nav={nav}>
      <div className="mx-auto w-full max-w-[76rem]">
        <h1 className="text-2xl font-semibold text-balance break-words sm:text-3xl">How to use Tap In</h1>
        <div className="mt-8 grid grid-cols-1 gap-y-8 lg:grid-cols-[13rem_minmax(0,1fr)]">
          <nav aria-label="On this page" className="lg:sticky lg:top-24 lg:self-start lg:pr-8">
            <p className="text-sm font-medium text-muted">On this page</p>
            <ul className="mt-2 flex flex-wrap gap-2 lg:flex-col lg:gap-0.5">
              {SECTIONS.map((section) => {
                const here = section.id === active
                return (
                  <li key={section.id}>
                    <a
                      href={`#${section.id}`}
                      aria-current={here ? 'location' : undefined}
                      onClick={() => setActive(section.id)}
                      className={`flex min-h-9 items-center rounded-control border px-3 text-sm transition-colors duration-150 lg:border-0 lg:px-2.5 ${
                        here
                          ? 'border-brand-border bg-brand-soft font-medium text-brand-text'
                          : 'border-border text-muted hover:bg-brand-soft/50 hover:text-foreground'
                      }`}
                    >
                      {section.title}
                    </a>
                  </li>
                )
              })}
            </ul>
          </nav>

          {/* The rule between the list and the text (Ali, Dec 12). */}
          <div className="min-w-0 space-y-12 lg:border-l lg:border-border lg:pl-12">
            <div className="space-y-5">
              {/* Prose keeps a readable line length; the entries below use the width. */}
              <p className="max-w-[46rem] text-pretty text-muted">
                Every command, what to type after it, and what teammates can do on the live page. For what Tap In sends, and
                when, see{' '}
                <Link to="/what-tap-in-does" className="font-medium text-brand-text underline">
                  What Tap In does
                </Link>
                . New here?{' '}
                <Link to="/welcome" className="font-medium text-brand-text underline">
                  Set up Tap In
                </Link>
                .
              </p>
              <Legend />
            </div>

            {SECTIONS.map((section) => (
              <section key={section.id} aria-labelledby={section.id} className="space-y-5">
                <div className="space-y-1.5">
                  {/* The "On this page" links land here, clear of the sticky top bar. */}
                  <h2 id={section.id} className="scroll-mt-24 text-2xl font-semibold text-balance text-brand-text">
                    {section.title}
                  </h2>
                  <p className="max-w-[46rem] text-pretty text-muted">
                    <Summary text={section.intro} wrap="words" />
                  </p>
                </div>
                <ul className="divide-y divide-border border-y border-border">
                  {section.entries.map((entry) => (
                    <EntryItem key={entry.title} entry={entry} />
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </div>
      </div>
    </Layout>
  )
}

/** How to read the page (Ali, Dec 12): what a command, a field and a note look like. */
function Legend() {
  const row = 'grid items-center gap-1.5 sm:grid-cols-[13rem_minmax(0,1fr)] sm:gap-4'
  return (
    <section aria-label="How to read this page" className="rounded-card border border-border p-4">
      <p className="text-sm font-medium text-muted">How to read this page</p>
      <dl className="mt-3 space-y-3 text-sm">
        <div className={row}>
          <dt>
            <code translate="no" className={`${commandBlock} inline-block py-1 text-sm whitespace-nowrap`}>
              /tap-in:collaborate
            </code>
          </dt>
          <dd className="text-pretty text-muted">A command or an example: what you type in Claude Code.</dd>
        </div>
        <div className={row}>
          <dt>
            <code translate="no" className={`${field} text-sm`}>
              &lt;who&gt;
            </code>
          </dt>
          <dd className="text-pretty text-muted">
            A field: put your own words in its place. In <span className="font-mono">[ ]</span> it’s optional.
          </dd>
        </div>
        <div className={row}>
          <dt className="flex items-center gap-2 text-muted">
            <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-subtle" />A note
          </dt>
          <dd className="text-pretty text-muted">Worth knowing: limits, and what happens around it.</dd>
        </div>
      </dl>
    </section>
  )
}

/**
 * A command line with its fields outlined: `/tap-in:collaborate [<who>]`. A
 * field that's explained below is a link to its explanation (Ali, Dec 12).
 */
function Usage({
  text,
  explained,
  hrefFor,
  onField,
}: {
  text: string
  explained: string[]
  hrefFor: (name: string) => string
  onField: (name: string, event: MouseEvent) => void
}) {
  return (
    <code translate="no" className={`${commandBlock} inline-block text-sm`}>
      {text.split(/(<[^>]+>)/).map((part, i) =>
        !part.startsWith('<') ? (
          part
        ) : explained.includes(part) ? (
          <a
            key={i}
            href={hrefFor(part)}
            onClick={(event) => onField(part, event)}
            className={`${field} transition-colors duration-150 hover:bg-brand-soft`}
          >
            {part}
            <span className="sr-only"> (what it means)</span>
          </a>
        ) : (
          <span key={i} className={field}>
            {part}
          </span>
        ),
      )}
    </code>
  )
}

/** One thing to do: its name, what to type, what it does, the fields, commands to copy, examples, notes. */
function EntryItem({ entry }: { entry: Entry }) {
  const examples = entry.examples ?? []
  const prefix = useId()
  const fieldId = (name: string) => `${prefix}-field-${name.replace(/[<>]/g, '')}`
  const [flashing, reveal] = useReveal<string>()
  // A field in the command line jumps to its explanation, focuses it and
  // rings it briefly, as the dashboard's Need you tile does.
  const showField = (name: string, event: MouseEvent) => {
    event.preventDefault()
    reveal(name, { scroll: document.getElementById(fieldId(name)), block: 'nearest' })
  }
  // A command with no fields that's also there to copy shows once, with Copy.
  const usage = entry.usage && !entry.copy?.includes(entry.usage) ? entry.usage : null
  return (
    <li className="space-y-3 py-6">
      <div className="space-y-2">
        <h3 className="text-xl font-semibold text-balance">
          <Summary text={entry.title} wrap="words" />
        </h3>
        {usage && (
          <p>
            <Usage
              text={usage}
              explained={(entry.fields ?? []).map((f) => f.name)}
              hrefFor={(name) => `#${fieldId(name)}`}
              onField={showField}
            />
          </p>
        )}
      </div>
      <p className="text-pretty">
        <Summary text={entry.does} wrap="words" />
      </p>
      {entry.fields && (
        <dl className="space-y-2">
          {entry.fields.map((f) => (
            <div
              key={f.name}
              id={fieldId(f.name)}
              tabIndex={-1}
              className={`-mx-2 grid scroll-mt-24 gap-1 rounded-control px-2 py-1 transition-shadow duration-700 ease-out sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-3 ${
                flashing === f.name ? 'ring-2 ring-brand' : ''
              }`}
            >
              <dt>
                <code translate="no" className={`${field} text-sm`}>
                  {f.name}
                </code>
              </dt>
              <dd className="text-sm text-pretty text-muted">
                <Summary text={f.means} wrap="words" />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {/* Run as it is: with Copy. */}
      {entry.copy?.map((command) => (
        <CommandBox key={command} command={command} copiedMessage={`Copied: ${command}`} copyName={`Copy ${command}`} />
      ))}
      {/* Made-up names, roles or codes: shown, not copied (Ali, Dec 12). */}
      {examples.length > 0 && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-muted">{examples.length === 1 ? 'For example' : 'For example, any of'}</p>
          <ul className="space-y-2">
            {examples.map((example) => (
              <li key={example}>
                <code translate="no" className={`${commandBlock} block`}>
                  {example}
                </code>
              </li>
            ))}
          </ul>
        </div>
      )}
      {entry.notes && (
        <ul className="list-disc space-y-1 pl-5 text-sm text-pretty text-muted marker:text-subtle">
          {entry.notes.map((note) => (
            <li key={note}>
              <Summary text={note} wrap="words" />
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/**
 * Which section you're reading, for "On this page": the last one whose
 * heading has scrolled up near the top bar (the first until then, the last
 * at the bottom of the page). A click sets it at once.
 */
function useActiveSection(ids: string[]): [string, (id: string) => void] {
  const [active, setActive] = useState(ids[0] ?? '')
  const key = ids.join(' ')
  useEffect(() => {
    const list = key.split(' ')
    let frame = 0
    const update = () => {
      frame = 0
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4
      if (atBottom) return setActive(list.at(-1) ?? '')
      let current = list[0] ?? ''
      for (const id of list) {
        const heading = document.getElementById(id)
        if (heading && heading.getBoundingClientRect().top <= 140) current = id
      }
      setActive(current)
    }
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('resize', onScroll)
    onScroll()
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('resize', onScroll)
      if (frame) cancelAnimationFrame(frame)
    }
  }, [key])
  return [active, setActive]
}
