import { useState } from 'react'
import type { Item, Section } from '../../lib/whatTapInDoes.ts'
import { SECTIONS } from '../../lib/whatTapInDoes.ts'
import { Icon } from '../session/icons.tsx'
import { Summary } from '../session/parts.tsx'

/**
 * "What Tap In does" (#98): each section a title and one plain sentence,
 * folding open for the detail, with "Open all" to read the whole page. The
 * section viewers' powers are in starts open, and is marked: it's the one to
 * read carefully. Shared by the public page, the Agree step on /welcome and
 * the account page.
 */
export default function Sections({
  sections = SECTIONS,
  headingLevel = 2,
}: {
  sections?: Section[]
  /** Deeper where the sections sit under other headings (#98's setup steps and the account page's notice). */
  headingLevel?: 2 | 3 | 4
}) {
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4'
  const [opened, setOpened] = useState(() => new Set(sections.filter((s) => s.important).map((s) => s.id)))
  const allOpen = sections.every((s) => opened.has(s.id))

  return (
    <div>
      <div className="flex justify-end pb-1">
        <button
          type="button"
          className="min-h-11 rounded-control px-2 text-sm font-medium text-brand-text underline-offset-4 hover:underline"
          onClick={() => setOpened(allOpen ? new Set() : new Set(sections.map((s) => s.id)))}
        >
          {allOpen ? 'Close all' : 'Open all'}
        </button>
      </div>
      <div className="divide-y divide-border border-y border-border">
        {sections.map((section) => (
          <details
            key={section.id}
            className="group"
            open={opened.has(section.id)}
            onToggle={(event) => {
              const open = event.currentTarget.open
              setOpened((current) => {
                if (open === current.has(section.id)) return current
                const next = new Set(current)
                if (open) next.add(section.id)
                else next.delete(section.id)
                return next
              })
            }}
          >
            <summary className="flex cursor-pointer list-none items-start gap-3 rounded-control py-4 transition-colors duration-150 hover:text-brand-text [&::-webkit-details-marker]:hidden">
              <Icon name="chevron" className="mt-1 size-4 shrink-0 text-subtle transition-transform duration-150 group-open:rotate-90" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  {/* A heading, so screen readers can move section by section. */}
                  <Heading className="text-base font-medium text-balance">{section.title}</Heading>
                  {section.important && (
                    <span className="rounded-full border border-attention-border bg-attention-soft px-2 py-0.5 text-xs font-medium text-attention-text">
                      Read carefully
                    </span>
                  )}
                </span>
                <span className="mt-0.5 block text-sm text-pretty text-muted">{section.summary}</span>
              </span>
            </summary>
            <Lines items={section.items} className="pb-5 pl-7" />
          </details>
        ))}
      </div>
    </div>
  )
}

function Lines({ items, className = '' }: { items: Item[]; className?: string }) {
  return (
    // role="list": Tailwind's reset removes list markers, and Safari's
    // VoiceOver then stops announcing the list.
    <ul role="list" className={`space-y-2 text-pretty ${className}`}>
      {items.map((item, i) => (
        <li key={i} className="relative pl-4 before:absolute before:top-[0.6em] before:left-0 before:size-1.5 before:rounded-full before:bg-border-strong">
          {typeof item === 'string' ? (
            <Summary text={item} wrap="words" />
          ) : (
            <>
              <Summary text={item.text} wrap="words" />
              <Lines items={item.items} className="mt-2 text-muted" />
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
