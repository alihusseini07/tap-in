import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, test } from 'vitest'
import type { Database } from './database.types.ts'
import { CAN_ALL, mayAnswer, myViewerPermissions, offLine, setViewerPermissions, viewerCan } from './permissions.ts'

// What a viewer may do (#71). All data is fake.
const on = { viewers_answer_prompts: true, viewers_answer_questions: true, viewers_send_notes: true }

describe('viewerCan', () => {
  test("reads the session's switches", () => {
    expect(viewerCan({ ...on, viewers_answer_prompts: false }, false)).toEqual({ prompts: false, questions: true, notes: true })
    expect(viewerCan({ ...on, viewers_send_notes: false }, false)).toEqual({ prompts: true, questions: true, notes: false })
  })

  test("the host's own account may do everything", () => {
    expect(viewerCan({ viewers_answer_prompts: false, viewers_answer_questions: false, viewers_send_notes: false }, true)).toEqual(CAN_ALL)
  })

  test('before the session loads, nothing is off (the server still decides)', () => {
    expect(viewerCan(null, false)).toEqual(CAN_ALL)
  })
})

describe('mayAnswer and offLine', () => {
  const off = { prompts: false, questions: false, notes: false }

  test('a permission prompt and a question follow their switches', () => {
    expect(mayAnswer('approval', off)).toBe(false)
    expect(mayAnswer('question', off)).toBe(false)
    expect(mayAnswer('approval', { ...off, prompts: true })).toBe(true)
    expect(mayAnswer('question', { ...off, questions: true })).toBe(true)
  })

  test('a decision brief is always answerable', () => {
    expect(mayAnswer('choice', off)).toBe(true)
    expect(mayAnswer(null, off)).toBe(true)
    expect(offLine('choice', off)).toBeNull()
  })

  test('says who answers instead', () => {
    expect(offLine('approval', off)).toContain('turned off answering permission prompts')
    expect(offLine('question', off)).toContain("turned off answering Claude's questions")
    expect(offLine('approval', CAN_ALL)).toBeNull()
  })
})

describe("the account's switches", () => {
  function fakeClient(row: unknown, errors: { read?: { code: string }; write?: { code: string } } = {}) {
    const calls: unknown[] = []
    const client = {
      from: (table: string) => {
        calls.push(table)
        const builder = {
          select: () => builder,
          maybeSingle: async () => (errors.read ? { data: null, error: errors.read } : { data: row, error: null }),
        }
        return builder
      },
      rpc: async (fn: string, args: unknown) => {
        calls.push({ fn, args })
        return errors.write ? { data: null, error: errors.write } : { data: {}, error: null }
      },
    }
    return { client: client as unknown as SupabaseClient<Database>, calls }
  }

  test('no row yet: everything on', async () => {
    expect(await myViewerPermissions(fakeClient(null).client)).toEqual({ ok: true, can: CAN_ALL })
  })

  test("reads the account's row", async () => {
    const { client } = fakeClient({ answer_prompts: false, answer_questions: true, send_notes: false })
    expect(await myViewerPermissions(client)).toEqual({ ok: true, can: { prompts: false, questions: true, notes: false } })
  })

  test('a failed read says so', async () => {
    expect(await myViewerPermissions(fakeClient(null, { read: { code: '42501' } }).client)).toEqual({ ok: false })
  })

  test('saves all three, and words a signed-out account', async () => {
    const { client, calls } = fakeClient(null)
    expect(await setViewerPermissions(client, { prompts: false, questions: true, notes: true })).toEqual({ ok: true })
    expect(calls).toEqual([
      { fn: 'set_viewer_permissions', args: { p_answer_prompts: false, p_answer_questions: true, p_send_notes: true } },
    ])
    expect(await setViewerPermissions(fakeClient(null, { write: { code: '28000' } }).client, CAN_ALL)).toEqual({
      ok: false,
      reason: 'signed-out',
    })
    expect(await setViewerPermissions(fakeClient(null, { write: { code: 'XX000' } }).client, CAN_ALL)).toEqual({
      ok: false,
      reason: 'failed',
    })
  })
})
