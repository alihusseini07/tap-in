import type { SupabaseClient } from '@supabase/supabase-js'
import { useEffect, useRef, useState } from 'react'
import { connectDashboard, initialDashboard, type Dashboard, type DashboardState } from './dashboard.ts'
import type { Database } from './database.types.ts'

/**
 * The signed-in dashboard's lists, kept live (#60), and a `reload` for
 * "Try again". It also loads again when the tab comes back into view, as the
 * home page did before (#84): a laptop that slept may have missed events.
 */
export function useDashboard(client: SupabaseClient<Database>): [DashboardState, () => void] {
  const [state, setState] = useState<DashboardState>(initialDashboard)
  const dashboard = useRef<Dashboard | null>(null)

  useEffect(() => {
    const connected = connectDashboard(client, setState)
    dashboard.current = connected
    const onVisible = () => {
      if (document.visibilityState === 'visible') connected.reload()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      connected.stop()
      dashboard.current = null
    }
  }, [client])

  return [state, () => dashboard.current?.reload()]
}
