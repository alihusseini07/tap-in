import type { Item, Section } from '../../lib/whatTapInDoes.ts'
import { SECTIONS } from '../../lib/whatTapInDoes.ts'
import { Icon } from '../session/icons.tsx'
import { Summary } from '../session/parts.tsx'

/**
 * "What Tap In does" (#98): each section a title and one plain sentence,
 * folding open for the detail. The section viewers' powers are in starts
 * open, and is marked: it's the one to read carefully. Shared by the public
 * page, the Agree step on /welcome and the account page.
 */
export default function Sections({ sections = SECTIONS }: { sections?: Section[] }) {
  return (
    <div className="divide-y divide-border border-y border-border">
      {sections.map((section) => (
        <details key={section.id} className="group" open={section.important}>
          <summary className="flex cursor-pointer list-none items-start gap-3 rounded-control py-4 transition-colors duration-150 hover:text-brand-text [&::-webkit-details-marker]:hidden">
            <Icon name="chevron" className="mt-1 size-4 shrink-0 text-subtle transition-transform duration-150 group-open:rotate-90" />
            <span className="min-w-0 flex-1">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium text-balance">{section.title}</span>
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
  )
}

function Lines({ items, className = '' }: { items: (Item | string)[]; className?: string }) {
  return (
    <ul className={`space-y-2 text-pretty ${className}`}>
      {items.map((item, i) => (
        <li key={i} className="relative pl-4 before:absolute before:top-[0.6em] before:left-0 before:size-1.5 before:rounded-full before:bg-border-strong">
          {typeof item === 'string' ? (
            <Summary text={item} />
          ) : (
            <>
              <Summary text={item.text} />
              <Lines items={item.items} className="mt-2 text-muted" />
            </>
          )}
        </li>
      ))}
    </ul>
  )
}
