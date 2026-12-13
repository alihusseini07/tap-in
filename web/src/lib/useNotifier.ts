// Desktop notifications for React (#121): mounted once in App. While this
// browser has granted notifications and an account (not an anonymous
// browser) is signed in, one open tab (the leader, by Web Lock) runs the
// notifier and shows each new notice as a system notification; a click
// focuses the tab and opens what it's about. notifications.ts holds the logic.
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { connectNotifier, withLeaderLock, type LockManagerLike, type Notice, type Notifier } from './notifications.ts'
import { getSupabase } from './supabase.ts'
import { useOnVisible } from './useOnVisible.ts'

export type PermissionState = NotificationPermission | 'unsupported'

/** This browser's notification permission, or `unsupported`. */
export function notificationPermission(): PermissionState {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission
}

/** Sent on window after the settings ask the browser, so the notifier starts without a reload. */
export const PERMISSION_EVENT = 'tap-in-notification-permission'

/** Asks the browser (it must follow a click), then tells the notifier. */
export async function askPermission(): Promise<PermissionState> {
  if (typeof Notification === 'undefined') return 'unsupported'
  let result: NotificationPermission
  try {
    result = await Notification.requestPermission()
  } catch {
    result = Notification.permission
  }
  window.dispatchEvent(new Event(PERMISSION_EVENT))
  return result
}

/** This browser's permission, kept current. */
export function usePermission(): PermissionState {
  const [permission, setPermission] = useState<PermissionState>(notificationPermission)
  useEffect(() => {
    const check = () => setPermission(notificationPermission())
    window.addEventListener(PERMISSION_EVENT, check)
    // The browser's own site settings can change it too: look again on return.
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener(PERMISSION_EVENT, check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  return permission
}

export function useNotifier(): void {
  const navigate = useNavigate()
  const go = useRef(navigate)
  useEffect(() => {
    go.current = navigate
  })
  const permission = usePermission()
  const [account, setAccount] = useState<string | null>(null)
  const notifier = useRef<Notifier | null>(null)

  // The signed-in account, if it is one (anonymous browsers get nothing).
  useEffect(() => {
    const client = getSupabase()
    if ('missing' in client) return
    let live = true
    const from = (user: { id: string; is_anonymous?: boolean } | undefined) => (user && !user.is_anonymous ? user.id : null)
    // Notifications are extra: anything failing here leaves the page as it was.
    let unsubscribe = () => {}
    try {
      void client.auth
        .getSession()
        .then(({ data }) => {
          if (live) setAccount(from(data.session?.user))
        })
        .catch(() => {})
      const { data } = client.auth.onAuthStateChange((_event, session) => setAccount(from(session?.user)))
      unsubscribe = () => data.subscription.unsubscribe()
    } catch {
      // No account, no notifications.
    }
    return () => {
      live = false
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const client = getSupabase()
    if ('missing' in client || permission !== 'granted' || !account) return
    const show = (notice: Notice) => {
      try {
        const note = new Notification(notice.title, { body: notice.body, tag: notice.key, icon: '/favicon.svg' })
        note.onclick = () => {
          window.focus()
          go.current(notice.path)
          note.close()
        }
      } catch {
        // Some browsers allow notifications only from a service worker.
      }
    }
    const locks = (navigator as Navigator & { locks?: LockManagerLike }).locks
    return withLeaderLock(locks, () => {
      const connected = connectNotifier(client, show)
      notifier.current = connected
      return () => {
        connected.stop()
        if (notifier.current === connected) notifier.current = null
      }
    })
  }, [permission, account])

  // A laptop that slept may have missed hints.
  useOnVisible(() => notifier.current?.reload())
}
