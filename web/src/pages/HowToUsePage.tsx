import type { SupabaseClient } from '@supabase/supabase-js'
import type { ReactNode } from 'react'
import { Link } from 'react-router'
import type { Database } from '../lib/database.types.ts'
import { SECTIONS, type Entry } from '../lib/howToUse.ts'
import { getSupabase } from '../lib/supabase.ts'
import { useAccount } from '../lib/useAccount.ts'
import CommandBox from './home/CommandBox.tsx'
import Layout from './Layout.tsx'
import { Summary } from './session/parts.tsx'

/**
 * /how-to-use (#60, Stage 5; Ali, Dec 12): every command, what to type after
 * it, what happens, and what teammates do on the live page. Readable signed
 * out, like "What Tap In does" (what's sent). On wide screens an "On this
 * page" list stays beside the text; on phones it sits on top. Signed in, the
 * top bar has the signed-in pages' links, as the dashboard does.
 */
export default function HowToUsePage() {
  const client = getSupabase()
  if ('missing' in client) return <Page nav={false} />
  return <WithAccount client={client} />
}

function WithAccount({ client }: { client: SupabaseClient<Database> }) {
  const [account] = useAccount(client)
  return <Page nav={account.status === 'signed-in'} />
}

function Page({ nav }: { nav: boolean }): ReactNode {
  return (
    <Layout title="How to use Tap In" wide nav={nav}>
      <div className="grid grid-cols-1 gap-x-12 gap-y-8 lg:grid-cols-[12rem_minmax(0,46rem)]">
        <nav aria-label="On this page" className="lg:sticky lg:top-24 lg:self-start">
          <p className="text-sm font-medium text-muted">On this page</p>
          <ul className="mt-2 flex flex-wrap gap-2 lg:flex-col lg:gap-0.5">
            {SECTIONS.map((section) => (
              <li key={section.id}>
                <a
                  href={`#${section.id}`}
                  className="flex min-h-9 items-center rounded-control border border-border px-3 text-sm text-foreground transition-colors duration-150 hover:bg-brand-soft/50 lg:border-0 lg:px-2"
                >
                  {section.title}
                </a>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-12">
          <p className="text-pretty text-muted">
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

          {SECTIONS.map((section) => (
            <section key={section.id} aria-labelledby={section.id} className="space-y-5">
              <div className="space-y-1">
                {/* The "On this page" links land here, clear of the sticky top bar. */}
                <h2 id={section.id} className="scroll-mt-24 text-xl font-semibold text-balance">
                  {section.title}
                </h2>
                <p className="text-pretty text-muted">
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
    </Layout>
  )
}

/** One thing to do: its name, what to type, what it does, the fields, examples to copy, notes. */
function EntryItem({ entry }: { entry: Entry }) {
  return (
    <li className="space-y-3 py-5">
      <div className="space-y-1.5">
        <h3 className="font-semibold text-balance">
          <Summary text={entry.title} wrap="words" />
        </h3>
        {entry.usage && (
          <p>
            <code translate="no" className="rounded-md bg-fill px-2 py-1 font-mono text-sm break-words text-foreground">
              {entry.usage}
            </code>
          </p>
        )}
      </div>
      <p className="text-pretty">
        <Summary text={entry.does} wrap="words" />
      </p>
      {entry.fields && (
        <dl className="space-y-2">
          {entry.fields.map((field) => (
            <div key={field.name} className="grid gap-1 sm:grid-cols-[7rem_minmax(0,1fr)] sm:gap-3">
              <dt>
                <code translate="no" className="font-mono text-sm text-brand-text">
                  {field.name}
                </code>
              </dt>
              <dd className="text-sm text-pretty text-muted">
                <Summary text={field.means} wrap="words" />
              </dd>
            </div>
          ))}
        </dl>
      )}
      {entry.examples && (
        <div className="space-y-2">
          <p className="text-sm font-medium text-muted">{entry.examples.length === 1 ? 'Example' : 'Examples'}</p>
          {entry.examples.map((example) => (
            <CommandBox key={example} command={example} copiedMessage={`Copied: ${example}`} />
          ))}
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
