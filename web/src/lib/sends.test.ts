import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, test } from 'vitest'
import type { Database } from './database.types.ts'
import { itemsFrom, sentLine, sentToMe, teamSends } from './sends.ts'

// sends.ts with a fake client (#84). All data is fake.
const SESSION_ROW = {
  send_id: '00000000-0000-4000-8000-0000000084c1',
  kind: 'session',
  token: 'fakeSessionToken840001',
  session_id: '00000000-0000-4000-8000-0000000084a1',
  decision_id: null,
  sender_name: 'Ali (fake)',
  project: 'demo-app',
  question: null,
  created_at: '2026-12-11T15:00:00Z',
}
const DECISION_ROW = {
  ...SESSION_ROW,
  send_id: '00000000-0000-4000-8000-0000000084c2',
  kind: 'decision',
  token: 'fakeDecisionToken84002',
  decision_id: '00000000-0000-4000-8000-0000000084d1',
  question: 'One page or a wizard?',
  created_at: '2026-12-11T15:05:00Z',
}

function fakeClient(result: { data?: unknown; error?: { code?: string; message: string } } | 'throw') {
  const calls: string[] = []
  const client = {
    rpc: async (fn: string) => {
      calls.push(fn)
      if (result === 'throw') throw new Error('network')
      return { data: result.data ?? null, error: result.error ?? null }
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, calls }
}

describe('itemsFrom', () => {
  test('a session opens its /s/ link and a decision its /d/ link', () => {
    const items = itemsFrom([DECISION_ROW, SESSION_ROW])
    expect(items.map((i) => i.path)).toEqual(['/d/fakeDecisionToken84002', '/s/fakeSessionToken840001'])
    expect(items[0]).toMatchObject({ kind: 'decision', senderName: 'Ali (fake)', question: 'One page or a wizard?' })
    expect(items[1]?.question).toBeNull()
  })

  test('rows with a bad kind, token or id drop out; blank names become null', () => {
    const items = itemsFrom([
      { ...SESSION_ROW, kind: 'other' },
      { ...SESSION_ROW, token: '../../evil' },
      { ...SESSION_ROW, send_id: 7 },
      { ...SESSION_ROW, sender_name: '  ', project: null },
      null,
    ])
    expect(items).toHaveLength(1)
    expect(items[0]?.senderName).toBeNull()
    expect(itemsFrom(null)).toEqual([])
  })
})

describe('sentToMe', () => {
  test('lists what the server returns', async () => {
    const { client, calls } = fakeClient({ data: [DECISION_ROW, SESSION_ROW] })
    const result = await sentToMe(client)
    expect(calls).toEqual(['sent_to_me'])
    expect(result.ok && result.items.length).toBe(2)
  })

  test('not an account: signed-out; other errors and throws: failed', async () => {
    expect(await sentToMe(fakeClient({ error: { code: '28000', message: 'x' } }).client)).toEqual({ ok: false, reason: 'signed-out' })
    expect(await sentToMe(fakeClient({ error: { code: '500', message: 'x' } }).client)).toEqual({ ok: false, reason: 'failed' })
    expect(await sentToMe(fakeClient('throw').client)).toEqual({ ok: false, reason: 'failed' })
  })
})

describe('sentLine', () => {
  test('says who sent what', () => {
    const [decision, session] = itemsFrom([DECISION_ROW, SESSION_ROW])
    expect(sentLine(session!)).toEqual({ who: 'Ali (fake)', what: 'shared this live session', question: null })
    expect(sentLine(decision!)).toEqual({ who: 'Ali (fake)', what: 'asked you about', question: 'One page or a wizard?' })
  })

  test('no sender name, or no question', () => {
    const [item] = itemsFrom([{ ...DECISION_ROW, sender_name: null, question: null }])
    expect(sentLine(item!)).toEqual({ who: 'A teammate', what: 'asked you about a decision', question: null })
  })
})

test('a team send carries its team; teamSends reads team_sends_for', async () => {
  const [item] = itemsFrom([{ ...SESSION_ROW, team_name: 'Design (fake)' }])
  expect(item?.teamName).toBe('Design (fake)')
  expect(itemsFrom([SESSION_ROW])[0]?.teamName).toBeNull()
  const { client, calls } = fakeClient({ data: [SESSION_ROW] })
  const result = await teamSends(client, '00000000-0000-4000-8000-0000000084d1')
  expect(calls).toEqual(['team_sends_for'])
  expect(result.ok && result.items.length).toBe(1)
})
