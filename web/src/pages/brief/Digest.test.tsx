import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, test } from 'vitest'
import type { Decision } from '../../lib/timeline.ts'
import { Claim, DigestInfo } from './Digest.tsx'

// #80, #105: Claude's own words on an ask ("What it does", an approval's
// "Why"), folded after 300 characters. All data is fake.

afterEach(cleanup)

const long = `${'Push the fake sign-up commits to origin. '.repeat(10)}The end.`

test('a long claim shows its first part, and its "…" shows the rest', () => {
  render(<Claim text={long} more="Show the whole reason" />)
  expect(screen.queryByText(/The end\./)).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Show the whole reason' }))
  expect(screen.getByText(/The end\./)).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Show the whole reason' })).toBeNull()
})

test('the "…" hands keyboard focus to the text it unfolds, not the page (#105 review, WCAG 2.4.3)', () => {
  render(<Claim text={long} more="Show the full description" />)
  const button = screen.getByRole('button', { name: 'Show the full description' })
  button.focus()
  fireEvent.click(button)
  const text = screen.getByText(/The end\./).closest('p')
  expect(document.activeElement).toBe(text)
})

test('a short claim has no "…"', () => {
  render(<Claim text="Push main to origin." more="Show the full description" />)
  expect(screen.queryByRole('button')).toBeNull()
})

// #112: an approval's Why leads with Tap In's reason (why you're asked), then
// Claude's own why, each said once. Briefs keep their small "why you" line.
describe('an approval’s Why (#112)', () => {
  const LISTED = "It’s on Tap In’s list (matched `rm -rf`), so the host is asked even in auto mode."
  const CLAUDES = 'Clear out the fake tmp folder before the tests run.'
  const DOES = 'Delete the tmp folder (a.log, b.log). Can’t be undone: the files are untracked.'

  function card(patch: Partial<Decision>) {
    const decision = {
      id: '00000000-0000-4000-8000-0000000000d2',
      session_id: '00000000-0000-4000-8000-0000000000a1',
      kind: 'approval',
      question: 'Run `rm -rf tmp`?',
      options: [],
      status: 'open',
      deadline: null,
      note: null,
      call_id: null,
      brief: {},
      ...patch,
    } as unknown as Decision
    render(<DigestInfo decision={decision} stopped={false} hostName="Sam" />)
  }
  const before = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

  test('a listed command: hard to undo and Tap In’s list first, then Claude’s why, then what it does', () => {
    card({ brief: { why_you: LISTED, undo: 'hard', why: CLAUDES, does: DOES, evidence: [{ title: 'Command', body: 'rm -rf tmp' }] } })
    const why = screen.getByRole('heading', { name: 'Why' })
    const asked = screen.getByText('Why it’s asked')
    const hard = screen.getByText('Hard to undo')
    const reason = screen.getByText(/on Tap In’s list/)
    const says = screen.getByText('Claude says')
    const claudes = screen.getByText(CLAUDES)
    const does = screen.getByRole('heading', { name: 'What it does' })
    for (const [a, b] of [[why, asked], [asked, hard], [hard, reason], [reason, says], [says, claudes], [claudes, does]] as const) {
      expect(before(a, b)).toBe(true)
    }
    expect(screen.getAllByText('Hard to undo')).toHaveLength(1)
    expect(screen.getAllByText(/hard to undo/i)).toHaveLength(1)
    expect(screen.queryByRole('heading', { name: 'What it affects' })).toBeNull()
  })

  test('a prompt from the host’s settings, with no why from Claude: the reason alone', () => {
    const MODE = "Claude Code asks the host before anything they haven’t allowed (its default mode)."
    card({ question: 'Edit `src/fake.tsx`?', brief: { why_you: MODE } })
    expect(screen.getByRole('heading', { name: 'Why' })).toBeTruthy()
    expect(screen.getAllByText(MODE)).toHaveLength(1)
    expect(screen.queryByText('Hard to undo')).toBeNull()
    expect(screen.queryByText('Claude says')).toBeNull()
  })

  test('an approval from an older plugin reads the same way', () => {
    const OLD = "It's on this session's list of hard-to-undo commands (matched `git push`)."
    card({ question: 'Run `git push`?', brief: { why_you: OLD, undo: 'hard' } })
    expect(screen.getByText('Why it’s asked')).toBeTruthy()
    // Summary shows `git push` as code, so match the words around it.
    expect(screen.getAllByText(/on this session's list of hard-to-undo commands/)).toHaveLength(1)
    expect(OLD).toContain('`git push`')
    expect(screen.getAllByText('Hard to undo')).toHaveLength(1)
  })

  test('Claude’s why starts with a capital, whatever Claude wrote (Ali’s real test, Dec 13)', () => {
    card({ brief: { why_you: LISTED, undo: 'hard', why: 'to see whether the fake tmp folder holds scratch output.' } })
    expect(screen.getByText('To see whether the fake tmp folder holds scratch output.')).toBeTruthy()
  })

  test('a brief keeps its small “why you” line and its Undo row', () => {
    card({ kind: 'choice', question: 'One table or two?', brief: { why_you: 'You own the fake data model.', undo: 'hard' } })
    expect(screen.queryByText('Why it’s asked')).toBeNull()
    expect(screen.queryByRole('heading', { name: 'Why' })).toBeNull()
    expect(screen.getByText('You own the fake data model.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'What it affects' })).toBeTruthy()
    expect(screen.getByText('Hard to undo')).toBeTruthy()
  })
})
