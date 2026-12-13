import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, test } from 'vitest'
import { sendAnswer } from './answer.ts'
import type { Database } from './database.types.ts'

// sendAnswer with a fake client that records each rpc call. All data is fake.
const DECISION_ID = '00000000-0000-4000-8000-0000000000d1'

function fakeClient(errors: { join?: { code: string; message: string }; answer?: { code: string; message: string } } = {}) {
  const calls: { fn: string; args: unknown }[] = []
  const client = {
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args })
      const error = fn === 'join_session' ? errors.join : errors.answer
      return error ? { data: null, error } : { data: fn === 'join_session' ? [{}] : {}, error: null }
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, calls }
}

const base = { token: 'fake-token', decisionId: DECISION_ID, answer: 'Two tables', note: '' }

describe('sendAnswer', () => {
  test("#17: Claude's question is answered with its picks, through answer_question", async () => {
    const { client, calls } = fakeClient()
    expect(await sendAnswer(client, { ...base, name: null, answer: ['Name', 'Company'], note: ' Short form ' })).toEqual({ ok: true })
    expect(calls).toEqual([
      { fn: 'answer_question', args: { p_decision_id: DECISION_ID, p_picks: ['Name', 'Company'], p_note: 'Short form' } },
    ])
  })

  test('#71: the host turned this off (TI403) is "off"', async () => {
    const { client } = fakeClient({ answer: { code: 'TI403', message: 'the host turned off answering permission prompts from the live page' } })
    expect(await sendAnswer(client, { ...base, name: null, answer: 'approve' })).toEqual({ ok: false, reason: 'off' })
  })

  test('a known name: answers straight away, with the note trimmed or left out', async () => {
    const { client, calls } = fakeClient()
    expect(await sendAnswer(client, { ...base, name: null, note: '  Keep it simple  ' })).toEqual({ ok: true })
    expect(await sendAnswer(client, { ...base, name: null })).toEqual({ ok: true })
    expect(calls).toEqual([
      { fn: 'answer_decision', args: { p_decision_id: DECISION_ID, p_answer: 'Two tables', p_note: 'Keep it simple' } },
      { fn: 'answer_decision', args: { p_decision_id: DECISION_ID, p_answer: 'Two tables' } },
    ])
  })

  test('a name given at answer time: joins again with it first, so the answer carries it', async () => {
    const { client, calls } = fakeClient()
    expect(await sendAnswer(client, { ...base, name: '  Priya ' })).toEqual({ ok: true })
    expect(calls.map((c) => c.fn)).toEqual(['join_session', 'answer_decision'])
    expect(calls[0]?.args).toEqual({ p_token: 'fake-token', p_display_name: 'Priya' })
  })

  test('each error becomes a reason the page can word', async () => {
    const cases: [Parameters<typeof fakeClient>[0], string][] = [
      [{ answer: { code: 'P0001', message: 'this decision is already answered' } }, 'taken'],
      [{ answer: { code: 'P0002', message: 'no such decision' } }, 'stopped'],
      [{ join: { code: 'P0002', message: 'invalid or revoked link' } }, 'stopped'],
      [{ answer: { code: '23514', message: 'note too long' } }, 'note-too-long'],
      [{ answer: { code: '22023', message: 'not an option' } }, 'invalid'],
      [{ answer: { code: '08006', message: 'connection failure' } }, 'failed'],
    ]
    for (const [errors, reason] of cases) {
      const { client } = fakeClient(errors)
      expect(await sendAnswer(client, { ...base, name: errors?.join ? 'Priya' : null })).toEqual({ ok: false, reason })
    }
  })

  test('a failed join stops before answering', async () => {
    const { client, calls } = fakeClient({ join: { code: 'P0002', message: 'invalid or revoked link' } })
    await sendAnswer(client, { ...base, name: 'Priya' })
    expect(calls.map((c) => c.fn)).toEqual(['join_session'])
  })

  test('a thrown error (network) is a failure, not a crash', async () => {
    const client = {
      rpc: async () => {
        throw new Error('fetch failed')
      },
    } as unknown as SupabaseClient<Database>
    expect(await sendAnswer(client, { ...base, name: null })).toEqual({ ok: false, reason: 'failed' })
  })
})
