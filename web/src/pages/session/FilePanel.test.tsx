import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, test, vi } from 'vitest'
import type { Database } from '../../lib/database.types.ts'
import type { FileRow } from '../../lib/files.ts'
import { emptyTimeline, merge, type Step, type Timeline } from '../../lib/timeline.ts'
import FilePanel from './FilePanel.tsx'

// The file panel (#100): what it shows for each state of a file's text.
// All data is fake.

afterEach(cleanup)

const SESSION = '00000000-0000-4000-8000-000000000001'
const TEXT = 'one\nTWO\n<b>three</b>\n'
const HUNKS = [{ oldStart: 1, oldLines: 3, newStart: 1, newLines: 3, lines: [' one', '-two', '+TWO', ' <b>three</b>'] }]

function step(id: number): Step {
  return {
    id,
    session_id: SESSION,
    kind: 'tool',
    tool_use_id: `toolu_fake_${id}`,
    tool_name: 'Edit',
    agent_id: null,
    summary: 'Editing `src/app.ts`',
    detail: '+1 −1',
    content: null,
    status: 'done',
    prompt_id: null,
    started_at: '2026-12-11T10:00:00.000Z',
    finished_at: '2026-12-11T10:00:01.000Z',
    duration_ms: 1000,
  }
}

function file(id: number, patch: Partial<FileRow> = {}): FileRow {
  return { id, session_id: SESSION, step_id: id, decision_id: null, path: 'src/app.ts', created: false, too_big: false, created_at: '2026-12-11T10:00:02.000Z', ...patch }
}

function timelineOf(files: FileRow[]): Timeline {
  let t = emptyTimeline
  for (const f of files) {
    if (f.step_id !== null) t = merge(t, 'steps', step(f.step_id))
    t = merge(t, 'files', f)
  }
  return t
}

/** A client whose `file_texts` holds `rows` (or fails). */
function fakeClient(rows: { file_id: number; hunks: unknown; text: string | null }[], fail = false) {
  const query = {
    select: () => query,
    in: async () => (fail ? { data: null, error: { message: 'fake failure' } } : { data: rows, error: null }),
  }
  return { from: vi.fn(() => query) } as unknown as SupabaseClient<Database>
}

function show(path: string, files: FileRow[], client: SupabaseClient<Database>, { stopped = false, onOpen = vi.fn(), onClose = vi.fn() } = {}) {
  return render(<FilePanel client={client} timeline={timelineOf(files)} path={path} stopped={stopped} onOpen={onOpen} onClose={onClose} />)
}

describe('FilePanel', () => {
  test('Changes: the diff with line numbers; markup stays text', async () => {
    const { container } = show('src/app.ts', [file(1)], fakeClient([{ file_id: 1, hunks: HUNKS, text: TEXT }]))
    await screen.findByText('TWO')
    expect(screen.getByText('Removed')).toBeTruthy()
    expect(screen.getByText('Added')).toBeTruthy()
    expect(container.querySelector('b')).toBeNull()
    // Coloured in pieces (Ali, Dec 11), but still the text as written.
    expect([...container.querySelectorAll('tbody tr')].some((tr) => tr.textContent?.includes('<b>three</b>'))).toBe(true)
    expect(container.querySelector('.text-syntax-keyword, .text-syntax-tag, .text-syntax-punctuation')).not.toBeNull()
    expect(screen.getByRole('heading', { name: 'app.ts' })).toBeTruthy()
  })

  test('File: the whole file, with the added line marked', async () => {
    show('src/app.ts', [file(1)], fakeClient([{ file_id: 1, hunks: HUNKS, text: TEXT }]))
    await screen.findByText('TWO')
    fireEvent.click(screen.getByRole('button', { name: 'File' }))
    expect(screen.getByText(/Lines this change added are marked/)).toBeTruthy()
    const rows = document.querySelectorAll('tbody tr')
    expect(rows).toHaveLength(3)
    expect(rows[1]?.className).toContain('bg-success-soft')
    expect(rows[0]?.className ?? '').not.toContain('bg-success-soft')
  })

  test('a file too big to show whole says so under File', async () => {
    show('src/app.ts', [file(1, { too_big: true })], fakeClient([{ file_id: 1, hunks: HUNKS, text: null }]))
    await screen.findByText('TWO')
    fireEvent.click(screen.getByRole('button', { name: 'File' }))
    expect(screen.getByText(/too big to show whole/)).toBeTruthy()
  })

  test('no text on the server: says why, and after a stop that it was removed', async () => {
    show('src/app.ts', [file(1)], fakeClient([]))
    expect(await screen.findByText(/doesn't have this file's text/)).toBeTruthy()
    cleanup()
    show('src/app.ts', [file(1)], fakeClient([]), { stopped: true })
    expect(await screen.findByText(/removed with it/)).toBeTruthy()
  })

  test('a failed fetch offers to try again', async () => {
    const client = fakeClient([], true)
    show('src/app.ts', [file(1)], client)
    fireEvent.click(await screen.findByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(client.from).toHaveBeenCalledTimes(2))
  })

  test("a brief's copy opens on File, and the list names every file", async () => {
    const attached = file(5, { step_id: null, decision_id: '00000000-0000-4000-8000-0000000000d1', path: 'api/users.ts' })
    show('api/users.ts', [attached], fakeClient([{ file_id: 5, hunks: null, text: 'export const users = []\n' }]))
    expect(await screen.findByText(/As it was when the brief was written/)).toBeTruthy()
    cleanup()
    const onOpen = vi.fn()
    show('', [file(1), attached], fakeClient([]), { onOpen })
    expect(screen.getByRole('heading', { name: 'Files' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /api\/users\.ts/ }))
    expect(onOpen).toHaveBeenCalledWith('api/users.ts')
  })

  test('review, Dec 12: tables say what they are, with column headers, for screen readers', async () => {
    show('src/app.ts', [file(1)], fakeClient([{ file_id: 1, hunks: HUNKS, text: TEXT }]))
    expect(await screen.findByRole('table', { name: 'Changes to src/app.ts' })).toBeTruthy()
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Old line', 'New line', 'Change', 'Code'])
  })

  test('review, Dec 12: a wrapped line hangs under its own indent, plus two', async () => {
    const indented = [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines: ['-x', '+    deep()'] }]
    show('src/app.ts', [file(1)], fakeClient([{ file_id: 1, hunks: indented, text: '    deep()\n' }]))
    const cell = (await screen.findByText('deep')).closest('td')
    expect(cell?.style.paddingLeft).toBe('6ch')
    expect(cell?.style.textIndent).toBe('-6ch')
  })

  test('review, Dec 12: a long file shows its first 500 lines, then Show all; an empty one says so', async () => {
    const long = Array.from({ length: 700 }, (_, i) => `line ${i + 1}`).join('\n') + '\n'
    show('notes.txt', [file(1, { path: 'notes.txt', created: true })], fakeClient([{ file_id: 1, hunks: null, text: long }]))
    fireEvent.click(await screen.findByRole('button', { name: 'File' }))
    expect(document.querySelectorAll('tbody tr')).toHaveLength(500)
    fireEvent.click(screen.getByRole('button', { name: 'Show all 700 lines' }))
    expect(document.querySelectorAll('tbody tr')).toHaveLength(700)
    cleanup()
    show('empty.txt', [file(2, { path: 'empty.txt', created: true })], fakeClient([{ file_id: 2, hunks: null, text: '' }]))
    expect(await screen.findByText('This file is empty.')).toBeTruthy()
  })

  test('review, Dec 12: the list says "Edited", as the chat\'s rows do', () => {
    show('', [file(1)], fakeClient([]))
    expect(screen.getByText(/Edited once/)).toBeTruthy()
  })

  test('Escape closes it', () => {
    const onClose = vi.fn()
    show('', [file(1)], fakeClient([]), { onClose })
    fireEvent.keyDown(window, { key: 'Escape' })
    expect(onClose).toHaveBeenCalled()
  })
})
