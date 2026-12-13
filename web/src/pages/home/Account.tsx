import type { SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { motion, useReducedMotion } from 'motion/react'
import { Link, useSearchParams } from 'react-router'
import { agreedVersion, NAME_MAX, setAccountName, signOut, type Account as AccountInfo } from '../../lib/account.ts'
import type { Database } from '../../lib/database.types.ts'
import { isCurrent, TERMS_VERSION } from '../../lib/whatTapInDoes.ts'
import SetupSteps, { AgreeStep } from '../agree/SetupSteps.tsx'
import { NAME_KEY } from '../connection.tsx'
import { Initials } from '../session/Avatar.tsx'
import AccountTeams from './AccountTeams.tsx'
import ConfirmDialog from '../ui/ConfirmDialog.tsx'
import ConnectCode from './ConnectCode.tsx'
import Devices from './Devices.tsx'
import NotificationSettings from './NotificationSettings.tsx'
import PluginSettings from './PluginSettings.tsx'
import { SETTINGS_SECTIONS, type SettingsSection } from './settingsSections.ts'
import ViewerPermissions from './ViewerPermissions.tsx'
import { dangerButton, primaryButton, quietButton, secondaryButton, textInput } from '../ui/styles.ts'

/**
 * The account page (#59; Ali, Dec 10, after a Mobbin look: the name edited
 * in place, connecting inline), in categories since #87:
 * - Account: Profile and signing out;
 * - Claude Code: the linked ones (or setting up) and Claude Code's settings
 *   (#117, once one is linked);
 * - Live sessions: what viewers can do (#71);
 * - Teams;
 * - Notifications: desktop notifications (#121).
 * Every category stays mounted while hidden, so moving between them keeps
 * what's loaded and typed (and the count of linked Claude Code, which
 * Viewers needs).
 */
export default function Account({
  client,
  account,
  notice,
  onChange,
  onSignOut,
}: {
  client: SupabaseClient<Database>
  account: AccountInfo
  /** A one-time line about what just happened, e.g. the joins that came along. */
  notice: string | null
  onChange: () => Promise<void>
  onSignOut: () => void
}) {
  // How many Claude Code are linked, from the Claude Code section's list
  // (undefined: loading; null: it couldn't load). #117: kept here, so their
  // settings show only once there's one to apply to (architecture review:
  // one owner, not a copy synced by a callback).
  const [count, setCount] = useState<number | null | undefined>(undefined)
  // An agreement waiting in the Claude Code category, marked in the list (#87).
  const [agreeWaiting, setAgreeWaiting] = useState(false)
  const [params] = useSearchParams()
  const asked = params.get('section')
  const current = SETTINGS_SECTIONS.find((s) => s.id === asked)?.id ?? 'account'
  const panel = (id: SettingsSection, children: ReactNode) => (
    <div id={`settings-${id}`} hidden={current !== id} className="divide-y divide-border [&>section:first-child]:pt-0">
      {children}
    </div>
  )
  return (
    // As How to use is laid out (Ali, Dec 13): the title and the categories
    // stay together on the left as the page scrolls, a rule between them and
    // the settings. The two are centred as one block (Ali: not everything
    // to the left with empty space on the right), the settings filling it.
    <div className="mx-auto grid w-full max-w-[76rem] grid-cols-1 gap-y-6 lg:grid-cols-[14rem_minmax(0,1fr)]">
      <div className="lg:sticky lg:top-24 lg:self-start lg:pr-8">
        <h1 className="text-2xl font-semibold">Settings</h1>
        <SectionList current={current} marked={agreeWaiting ? 'claude-code' : null} />
      </div>
      <div className="min-w-0 lg:border-l lg:border-border lg:pl-12">
        {notice && (
          <p role="status" className="pb-6 text-pretty">
            {notice}
          </p>
        )}
        {panel(
          'account',
          <>
            <Profile client={client} account={account} onSaved={onChange} />
            <SignOut client={client} onSignedOut={onSignOut} />
          </>,
        )}
        {panel(
          'claude-code',
          <>
            <ClaudeCode client={client} userId={account.userId} count={count} setCount={setCount} onWaiting={setAgreeWaiting} />
            {typeof count === 'number' && count > 0 && <PluginSettings client={client} />}
          </>,
        )}
        {panel('viewers', <ViewerPermissions client={client} linked={count === 0 ? false : count === undefined ? undefined : true} />)}
        {panel('teams', <AccountTeams client={client} />)}
        {panel('notifications', <NotificationSettings client={client} />)}
      </div>
    </div>
  )
}

/**
 * The categories (#87): a list beside the page from 1024 px, and a row of
 * tabs above it on smaller screens, scrolling sideways if it must. Each is a
 * link (`?section=`), so Back, a new tab and a shared link all work.
 */
function SectionList({ current, marked }: { current: SettingsSection; marked: SettingsSection | null }) {
  // On phones the row scrolls sideways: keep the current tab in view.
  const currentLink = useRef<HTMLAnchorElement>(null)
  useEffect(() => {
    currentLink.current?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }, [current])
  return (
    <nav aria-label="Settings sections" className="-mx-4 mt-4 overflow-x-auto px-4 sm:-mx-6 sm:px-6 lg:mx-0 lg:mt-6 lg:px-0">
      <ul className="flex gap-1 lg:flex-col">
        {SETTINGS_SECTIONS.map(({ id, label }) => {
          const here = id === current
          return (
            <li key={id}>
              <Link
                ref={id === current ? currentLink : undefined}
                to={{ search: `?section=${id}` }}
                aria-current={here ? 'page' : undefined}
                className={`relative flex min-h-11 items-center gap-2 rounded-control border px-3 text-sm whitespace-nowrap transition-colors duration-150 lg:min-h-10 ${
                  here
                    ? 'border-brand-border bg-brand-selection font-semibold text-foreground'
                    : 'border-transparent font-medium text-muted hover:border-brand-border hover:text-foreground'
                }`}
              >
                {/* Something waits for you there: the agreement (#87, Ali, Dec 13: a dot on the left, pulsing). */}
                {id === marked && <PulseDot />}
                {label}
                {id === marked && <span className="sr-only">, needs you</span>}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}

/**
 * An amber dot with a ring that grows and fades every few seconds (Ali,
 * Dec 13), so a waiting agreement catches the eye without nagging. Still
 * under reduced motion.
 */
function PulseDot() {
  const reduced = useReducedMotion()
  return (
    <span aria-hidden className="relative flex size-2 shrink-0">
      {!reduced && (
        <motion.span
          className="absolute inset-0 rounded-full bg-attention"
          initial={{ scale: 1, opacity: 0.7 }}
          animate={{ scale: 2.6, opacity: 0 }}
          transition={{ duration: 1.2, ease: 'easeOut', repeat: Infinity, repeatDelay: 2.4 }}
        />
      )}
      <span className="relative size-2 rounded-full bg-attention" />
    </span>
  )
}

/**
 * Sign out, with a confirm first (Ali, Dec 10): a pop-up over the page.
 */
function SignOut({ client, onSignedOut }: { client: SupabaseClient<Database>; onSignedOut: () => void }) {
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  return (
    <section className="space-y-3 py-8">
      {/* A button with a red accent (Ali, Dec 10), from the danger tokens. */}
      <button type="button" className={dangerButton} aria-haspopup="dialog" onClick={() => setAsking(true)}>
        Sign out
      </button>
      <p className="text-sm text-subtle">Signs out of this browser. Links you open still work without an account.</p>
      <ConfirmDialog
        open={asking}
        title="Sign out of this browser?"
        confirmLabel={busy ? 'Signing out…' : 'Sign out'}
        cancelLabel="Stay signed in"
        busy={busy}
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setBusy(true)
          void signOut(client).then(onSignedOut)
        }}
      >
        Links you open still work without an account, and you can sign in again any time.
      </ConfirmDialog>
    </section>
  )
}

/** Your name, edited in place (Save shows once it changes), and your sign-in email. */
function Profile({
  client,
  account,
  onSaved,
}: {
  client: SupabaseClient<Database>
  account: AccountInfo
  onSaved: () => Promise<void>
}) {
  const saved = account.name ?? ''
  // What's typed; null until you type, so the field follows the saved name
  // (which can arrive after the page loads). An account with no name yet
  // starts from the name this browser used.
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const value = draft ?? (account.name ?? localStorage.getItem(NAME_KEY) ?? '')
  const changed = value.trim() !== '' && value.trim() !== saved

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !changed) return
    setBusy(true)
    setError(null)
    const result = await setAccountName(client, value)
    setBusy(false)
    if (!result.ok) {
      setError(
        result.reason === 'invalid'
          ? `Use 1 to ${NAME_MAX} characters.`
          : result.reason === 'signed-out'
            ? 'You were signed out. Sign in again to change your name.'
            : "Couldn't save your name. Check your connection and try again.",
      )
      return
    }
    localStorage.setItem(NAME_KEY, value.trim())
    setDraft(null)
    await onSaved()
  }

  return (
    <section aria-labelledby="profile-heading" className="space-y-5 py-8 first:pt-0">
      <h2 id="profile-heading" className="text-lg font-semibold text-brand-text">
        Profile
      </h2>
      <form onSubmit={save} className="flex items-start gap-4">
        <Initials name={value || account.email} className="mt-7 size-12 text-base" />
        <div className="min-w-0 flex-1 space-y-3">
          {/* A name's width, not the column's (#87, Ali, Dec 13). */}
          <label className="block max-w-md">
            <span className="text-sm font-medium">Full name</span>
            <input
              className={textInput}
              name="display-name"
              autoComplete="name"
              maxLength={NAME_MAX}
              value={value}
              placeholder="e.g. Noor Khan"
              aria-invalid={error ? true : undefined}
              aria-describedby={`name-hint${error ? ' name-error' : ''}`}
              onChange={(event) => setDraft(event.target.value === saved ? null : event.target.value)}
            />
          </label>
          <p id="name-hint" className="text-sm text-subtle">
            {account.name === null
              ? 'Add your full name so teammates know who is watching or answering, and can send you sessions and briefs by it.'
              : 'Teammates see it when you watch a session or answer a decision, and send you sessions and briefs by it.'}
          </p>
          {error && (
            <p id="name-error" role="alert" className="text-sm font-medium text-danger-text">
              {error}
            </p>
          )}
          {changed && (
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={busy} className={primaryButton}>
                {busy ? 'Saving…' : 'Save name'}
              </button>
              {account.name !== null && (
                <button
                  type="button"
                  disabled={busy}
                  className={quietButton}
                  onClick={() => {
                    setDraft(null)
                    setError(null)
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          )}
          <div className="pt-2">
            <p className="text-sm font-medium">Sign-in email</p>
            <p className="mt-1 break-words text-muted">{account.email}</p>
          </div>
        </div>
      </form>
    </section>
  )
}

/** Where "Not now" on the agree notice is kept, per account and page version (#98). */
const laterKey = (userId: string) => `tap-in:agree-later:${userId}:${TERMS_VERSION}`

/**
 * The Claude Code section (#59; #98):
 * - none linked: the setup steps (agree, install, connect), so a setup
 *   skipped on /welcome is finished here;
 * - linked: the list, with Connect another at the top right and its code
 *   inline; and, while the account hasn't agreed to this version of "What
 *   Tap In does", a notice asking it to (Ali, Dec 11: "Not now" hides it in
 *   this browser for this version; nothing stops working meanwhile).
 */
function ClaudeCode({
  client,
  userId,
  count,
  setCount,
  onWaiting,
}: {
  client: SupabaseClient<Database>
  userId: string
  /** How many are linked, from the list; the page owns it (#117). */
  count: number | null | undefined
  setCount: (count: number | null | undefined) => void
  /** Whether an agreement waits here, for the list's mark (#87). */
  onWaiting: (waiting: boolean) => void
}) {
  const [connecting, setConnecting] = useState(false)
  // Bumped when the page links a Claude Code, so the list loads again.
  const [linked, setLinked] = useState(0)
  const reload = useCallback(() => setLinked((n) => n + 1), [])
  // The version agreed to (null: never; undefined: loading). A count of null
  // means the list couldn't load (it offers Try again; Connect stays, as before #98).
  const [agreed, setAgreed] = useState<number | null | undefined>(undefined)
  const [agreedFailed, setAgreedFailed] = useState(false)
  const [later, setLater] = useState(() => localStorage.getItem(laterKey(userId)) === 'yes')
  const [justAgreed, setJustAgreed] = useState(false)
  // Where focus goes when the notice's button disappears with it (clean-ui review).
  const heading = useRef<HTMLHeadingElement>(null)
  const thanks = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (justAgreed) thanks.current?.focus()
  }, [justAgreed])
  // None linked: the steps stay folded until asked for (Ali, Dec 11: open, they crowd the page).
  const [settingUp, setSettingUp] = useState(false)

  useEffect(() => {
    let live = true
    void agreedVersion(client).then((result) => {
      if (!live) return
      setAgreed(result.ok ? result.version : null)
      setAgreedFailed(!result.ok)
    })
    return () => {
      live = false
    }
  }, [client])

  const onAgreed = (version: number) => {
    setAgreed(version)
    setJustAgreed(true)
  }
  const upToDate = isCurrent(agreed)
  // A failed read never nags a host who's set up: the notice waits for a real answer.
  const notAgreed = typeof count === 'number' && count > 0 && agreed !== undefined && !agreedFailed && !upToDate
  const asking = notAgreed && !later
  useEffect(() => onWaiting(notAgreed), [notAgreed, onWaiting])

  // None linked: the setup steps (folded) replace the list and Connect.
  const none = count === 0

  return (
    <section aria-labelledby="claude-code-heading" className="space-y-4 py-8">
      <div className="space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 ref={heading} tabIndex={-1} id="claude-code-heading" className="text-lg font-semibold text-brand-text outline-none">
            Claude Code
          </h2>
          {!none && !connecting && count !== undefined && (
            <button type="button" className={secondaryButton} onClick={() => setConnecting(true)}>
              Connect Claude Code
            </button>
          )}
        </div>
        {!(none && agreed === undefined) && (
          <p className="text-pretty text-muted">
            {none
              ? 'None linked yet. Set up Tap In to share your Claude Code sessions; sessions you share from a linked Claude Code show your name as the host.'
              : 'Sessions you share from a linked Claude Code show your name as the host.'}
          </p>
        )}
      </div>
      {none ? (
        agreed === undefined ? (
          <p className="text-muted">Checking what's set up…</p>
        ) : (
          <>
            <button
              type="button"
              aria-expanded={settingUp}
              aria-controls="claude-code-setup"
              className={settingUp ? quietButton : secondaryButton}
              onClick={() => setSettingUp((open) => !open)}
            >
              {settingUp ? 'Hide setup' : upToDate ? 'Finish setting up' : 'Set up Claude Code'}
            </button>
            {settingUp && (
              <div id="claude-code-setup">
                <SetupSteps
                  client={client}
                  headingLevel={3}
                  userId={userId}
                  agreed={agreed}
                  linked={false}
                  onAgreed={onAgreed}
                  onLinked={() => {
                    setCount(undefined)
                    reload()
                  }}
                />
              </div>
            )}
          </>
        )
      ) : (
        <>
          {asking && (
            <div role="region" aria-labelledby="agree-notice-heading" className="space-y-4 rounded-card border border-brand-border p-4 sm:p-5">
              <h3 id="agree-notice-heading" className="text-lg font-semibold">
                {agreed === null ? 'Agree to what Tap In does' : 'What Tap In does has changed'}
              </h3>
              <AgreeStep
                client={client}
                sectionsLevel={4}
                folded
                agreed={agreed ?? null}
                onAgreed={onAgreed}
                intro="Tap In now asks every host to read what the plugin does on their laptop and what it sends, and agree. Your Claude Code keeps working meanwhile."
                skipLabel="Not now"
                skip={() => {
                  localStorage.setItem(laterKey(userId), 'yes')
                  setLater(true)
                  heading.current?.focus()
                }}
              />
            </div>
          )}
          {/* After Not now, one quiet line, so it can be found again (clean-ui review). */}
          {notAgreed && later && (
            <p className="text-sm text-pretty text-muted">
              {agreed === null
                ? 'You haven’t agreed to what Tap In does yet.'
                : 'What Tap In does has changed since you agreed.'}{' '}
              <button
                type="button"
                className="font-medium text-brand-text underline-offset-4 hover:underline"
                onClick={() => {
                  localStorage.removeItem(laterKey(userId))
                  setLater(false)
                }}
              >
                Read and agree
              </button>
            </p>
          )}
          {/* Focused once agreeing worked, so it's read out (clean-ui review). */}
          {justAgreed && (
            <p ref={thanks} tabIndex={-1} role="status" className="text-sm text-muted outline-none">
              Thanks: you agreed to page version {TERMS_VERSION} of what Tap In does.
            </p>
          )}
          <Devices key={linked} client={client} onLoaded={setCount} />
          {connecting && <ConnectCode client={client} onConnected={reload} onClose={() => setConnecting(false)} />}
        </>
      )}
    </section>
  )
}
