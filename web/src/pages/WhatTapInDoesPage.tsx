import { Link } from 'react-router'
import { TERMS_VERSION } from '../lib/whatTapInDoes.ts'
import Sections from './agree/Sections.tsx'
import { primaryButton } from './home/styles.ts'
import Layout from './Layout.tsx'
import SignedInAware from './SignedInAware.tsx'
import { Summary } from './session/parts.tsx'

/**
 * /what-tap-in-does (#98): the Agree page, readable without signing in. No
 * Agree button here: agreeing needs an account, and happens while setting up
 * (/welcome) or on the account page. #91's homepage and the README link here.
 */
export default function WhatTapInDoesPage() {
  // #60: signed in, the top bar has the signed-in pages' links (this page is under More).
  return <SignedInAware>{(signedIn) => <Page nav={signedIn} />}</SignedInAware>
}

function Page({ nav }: { nav: boolean | null }) {
  return (
    <Layout title="What Tap In does" nav={nav}>
      <p className="text-muted">
        Tap In is a Claude Code plugin. It lets you share a session live with a link, and ask a teammate for one decision
        while Claude keeps working. This is everything it does on your laptop, and everything it sends. For the
        commands and what to type,{' '}
        <Link to="/how-to-use" className="font-medium text-brand-text underline">
          see How to use Tap In
        </Link>
        .
      </p>
      <p className="text-sm text-muted">
        <Summary wrap="words" text="Agreeing records that you’ve read it. It isn’t a lock: the plugin is public on GitHub, so anyone can install it without this page. Sharing still starts only when you choose: when you type `/tap-in:collaborate`, or when you approve Claude’s `ask_teammate` starting it." />
      </p>
      <div className="pt-4">
        <Sections />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 pt-6">
        <Link to="/welcome" className={`${primaryButton} inline-flex items-center`}>
          Set up Tap In
        </Link>
        <p className="text-sm text-subtle tabular-nums">Page version {TERMS_VERSION}</p>
      </div>
    </Layout>
  )
}
