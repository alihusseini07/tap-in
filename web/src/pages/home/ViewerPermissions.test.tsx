import type { SupabaseClient } from '@supabase/supabase-js'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import type { Database } from '../../lib/database.types.ts'
import ViewerPermissions from './ViewerPermissions.tsx'

// The account page's "What viewers can do" (#71) with a fake client. All data is fake.
afterEach(cleanup)

function fakeClient(row: unknown, write: { code: string } | null = null) {
  const saved: unknown[] = []
  const client = {
    from: () => {
      const query = { select: () => query, maybeSingle: async () => ({ data: row, error: null }) }
      return query
    },
    rpc: async (_fn: string, args: unknown) => {
      saved.push(args)
      return write ? { data: null, error: write } : { data: {}, error: null }
    },
  }
  return { client: client as unknown as SupabaseClient<Database>, saved }
}

const toggle = (name: string) => screen.getByRole('switch', { name: new RegExp(name) }) as HTMLInputElement

test('no row yet: every switch is on', async () => {
  render(<ViewerPermissions client={fakeClient(null).client} />)
  await waitFor(() => expect(toggle('Answer permission prompts').checked).toBe(true))
  expect(toggle("Answer Claude's questions").checked).toBe(true)
  expect(toggle('Send notes to Claude').checked).toBe(true)
  expect(screen.getByText('Decision briefs you send can always be answered.')).toBeTruthy()
})

test("shows the account's switches, and a flip saves all three", async () => {
  const { client, saved } = fakeClient({ answer_prompts: true, answer_questions: false, send_notes: true })
  render(<ViewerPermissions client={client} />)
  await waitFor(() => expect(toggle("Answer Claude's questions").checked).toBe(false))
  fireEvent.click(toggle('Answer permission prompts'))
  expect(toggle('Answer permission prompts').checked).toBe(false)
  await waitFor(() =>
    expect(saved).toEqual([{ p_answer_prompts: false, p_answer_questions: false, p_send_notes: true }]),
  )
  // Said once it's saved; the switches are usable again.
  await waitFor(() => expect(screen.getByText("Saved. Sessions you're sharing now follow it.")).toBeTruthy())
  expect(toggle('Send notes to Claude').disabled).toBe(false)
})

test('a switch is named by its label alone, with its hint as its description', async () => {
  render(<ViewerPermissions client={fakeClient(null).client} />)
  const prompts = await screen.findByRole('switch', { name: 'Answer permission prompts' })
  expect(prompts.getAttribute('aria-describedby')).toBeTruthy()
  expect(document.getElementById(prompts.getAttribute('aria-describedby')!)?.textContent).toContain('Approve or deny')
})

test('while one switch saves, the others wait', async () => {
  let finish = () => {}
  const client = {
    from: () => {
      const query = { select: () => query, maybeSingle: async () => ({ data: null, error: null }) }
      return query
    },
    rpc: () => new Promise((resolve) => (finish = () => resolve({ data: {}, error: null }))),
  } as unknown as SupabaseClient<Database>
  render(<ViewerPermissions client={client} />)
  await waitFor(() => expect(toggle('Send notes to Claude').checked).toBe(true))
  fireEvent.click(toggle('Send notes to Claude'))
  expect(toggle('Answer permission prompts').disabled).toBe(true)
  finish()
  await waitFor(() => expect(toggle('Answer permission prompts').disabled).toBe(false))
})

test("a save that fails puts the switch back and says why", async () => {
  render(<ViewerPermissions client={fakeClient(null, { code: 'XX000' }).client} />)
  await waitFor(() => expect(toggle('Send notes to Claude').checked).toBe(true))
  fireEvent.click(toggle('Send notes to Claude'))
  await waitFor(() => expect(screen.getByRole('alert').textContent).toContain("Couldn't save that"))
  expect(toggle('Send notes to Claude').checked).toBe(true)
})
