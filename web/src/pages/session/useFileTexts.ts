import type { SupabaseClient } from '@supabase/supabase-js'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Database } from '../../lib/database.types.ts'
import { hunksFrom, type FileText } from '../../lib/files.ts'

export type TextState = FileText | 'loading' | 'error'

/**
 * #100: the text of the files the panel shows, fetched from `file_texts`
 * when they're first needed and kept for the page's life. A file not
 * fetched yet is `loading`; one the server has no text for (deleted at a
 * stop, or not readable) is `missing`; a failed fetch is `error`, and
 * `retry` asks again.
 */
export function useFileTexts(client: SupabaseClient<Database>, ids: readonly number[]) {
  const [texts, setTexts] = useState<ReadonlyMap<number, Exclude<TextState, 'loading'>>>(new Map())
  const mounted = useRef(true)
  /** Ids being fetched, so a re-render doesn't fetch them twice. */
  const fetching = useRef(new Set<number>())
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const key = ids.filter((id) => !texts.has(id)).join(',')
  useEffect(() => {
    const ask = key ? key.split(',').map(Number).filter((id) => !fetching.current.has(id)) : []
    if (ask.length === 0) return
    for (const id of ask) fetching.current.add(id)
    void (async () => {
      const { data, error } = await client.from('file_texts').select('file_id, hunks, text').in('file_id', ask)
      for (const id of ask) fetching.current.delete(id)
      if (!mounted.current) return
      setTexts((held) => {
        const next = new Map(held)
        for (const id of ask) next.set(id, error ? 'error' : 'missing')
        if (!error) for (const row of data ?? []) next.set(row.file_id, { hunks: hunksFrom(row.hunks), text: row.text })
        return next
      })
    })()
  }, [client, key])

  const retry = useCallback(
    (id: number) =>
      setTexts((held) => {
        const next = new Map(held)
        next.delete(id)
        return next
      }),
    [],
  )
  const get = useCallback((id: number): TextState => texts.get(id) ?? 'loading', [texts])
  return { get, retry }
}
