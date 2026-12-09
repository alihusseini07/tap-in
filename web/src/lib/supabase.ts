// The browser's Supabase client: the publishable key only (docs/data-model.md).
// Made on first use, not at import, so tests and the CI build run without
// the VITE_ settings.
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import type { Database } from './database.types.ts'

let client: SupabaseClient<Database> | undefined

/** The client, or the names of the missing settings. */
export function getSupabase(): SupabaseClient<Database> | { missing: string[] } {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined
  if (!url || !key) {
    return {
      missing: [!url && 'VITE_SUPABASE_URL', !key && 'VITE_SUPABASE_PUBLISHABLE_KEY'].filter(
        (name): name is string => !!name,
      ),
    }
  }
  // The anonymous session is kept in localStorage (the default), so a refresh
  // or a second tab reuses this browser's user rather than signing in again.
  client ??= createClient<Database>(url, key)
  return client
}
