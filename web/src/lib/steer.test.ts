import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, test } from 'vitest'
import type { Database } from './database.types.ts'
import { sendSteer, STEER_MAX } from './steer.ts'

// sendSteer with a fake client that records each rpc call. All data is fake.
const SESSION_ID = '00000000-0000-4000-8000-0000000000a1'

type Err = { code: string; message: string }
function fakeClient(errors: { join?: Err; steer?: Err } = {}) {
  const calls: { fn: string; args: unknown }[] = []
  const client = {
    rpc: async (fn: string, args: unknown) => {
      calls.push({ fn, args })
      const error = fn === 'join_session' ? errors.join : errors.steer
      return error ? { data: null, error } : { data: fn === 'join_session' ? [{}] : {}, error: null }
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, calls }
}

const base = { token: 'fake-token', sessionId: SESSION_ID, name: null, body: 'Use the existing button styles' }

describe('sendSteer', () => {
  test('a known name: sends the note straight away, trimmed', async () => {
    const { client, calls } = fakeClient()
    expect(await sendSteer(client, { ...base, body: '  Use the existing button styles \n' })).toEqual({ ok: true })
    expect(calls).toEqual([{ fn: 'send_steer', args: { p_session_id: SESSION_ID, p_body: 'Use the existing button styles' } }])
  })

  test('a name given at send time: joins again with it first, so the note carries it', async () => {
    const { client, calls } = fakeClient()
    expect(await sendSteer(client, { ...base, name: '  Noor ' })).toEqual({ ok: true })
    expect(calls.map((c) => c.fn)).toEqual(['join_session', 'send_steer'])
    expect(calls[0]?.args).toEqual({ p_token: 'fake-token', p_display_name: 'Noor' })
  })

  test('an empty or too long note is refused before anything is sent', async () => {
    const { client, calls } = fakeClient()
    expect(await sendSteer(client, { ...base, body: '  \n ' })).toEqual({ ok: false, reason: 'empty' })
    expect(await sendSteer(client, { ...base, body: 'x'.repeat(STEER_MAX + 1) })).toEqual({ ok: false, reason: 'too-long' })
    expect(calls).toEqual([])
  })

  test('#78: a skill request needs no note, and carries the skill', async () => {
    const { client, calls } = fakeClient()
    expect(await sendSteer(client, { ...base, body: '  ', skill: 'pre-pr-audit' })).toEqual({ ok: true })
    expect(calls).toEqual([{ fn: 'send_steer', args: { p_session_id: SESSION_ID, p_body: '', p_skill: 'pre-pr-audit' } }])
  })

  test('#71: notes turned off by the host (TI403) is "off"', async () => {
    const { client } = fakeClient({ steer: { code: 'TI403', message: 'the host turned off notes to Claude from the live page' } })
    expect(await sendSteer(client, { ...base, body: 'Fake note' })).toEqual({ ok: false, reason: 'off' })
  })

  test('#78: a skill the session no longer lists (22023) is "not-a-skill"', async () => {
    const { client } = fakeClient({ steer: { code: '22023', message: "not one of the project's skills" } })
    expect(await sendSteer(client, { ...base, skill: 'gone' })).toEqual({ ok: false, reason: 'not-a-skill' })
  })

  test('each error becomes a reason the page can word', async () => {
    const cases: [Parameters<typeof fakeClient>[0], string][] = [
      [{ steer: { code: 'P0002', message: 'no such session' } }, 'stopped'],
      [{ join: { code: 'P0002', message: 'invalid or revoked link' } }, 'stopped'],
      [{ steer: { code: '23514', message: 'check violation' } }, 'too-long'],
      [{ steer: { code: '08006', message: 'connection failure' } }, 'failed'],
    ]
    for (const [errors, reason] of cases) {
      const { client } = fakeClient(errors)
      expect(await sendSteer(client, { ...base, name: errors?.join ? 'Noor' : null })).toEqual({ ok: false, reason })
    }
  })

  test('a failed join stops before sending', async () => {
    const { client, calls } = fakeClient({ join: { code: 'P0002', message: 'invalid or revoked link' } })
    await sendSteer(client, { ...base, name: 'Noor' })
    expect(calls.map((c) => c.fn)).toEqual(['join_session'])
  })

  test('a thrown error (the network) is "failed"', async () => {
    const client = {
      rpc: async () => {
        throw new Error('offline')
      },
    } as unknown as SupabaseClient<Database>
    expect(await sendSteer(client, base)).toEqual({ ok: false, reason: 'failed' })
  })
})
