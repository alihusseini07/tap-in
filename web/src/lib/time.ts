import { formatClock } from './brief.ts'

/** "just now", "5 min ago", "3 h ago", then a clock time or weekday (#84: the home page's cards). */
export function timeAgo(iso: string, now: number): string {
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return ''
  const minutes = Math.floor((now - at) / 60_000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 12) return `${hours} h ago`
  return formatClock(iso, now)
}

/** "in 6 days", "in 5 h", "in 20 min": how long an invite has left. */
export function timeLeft(iso: string, now: number): string {
  const left = Date.parse(iso) - now
  if (Number.isNaN(left) || left <= 0) return 'expired'
  const minutes = Math.ceil(left / 60_000)
  if (minutes < 60) return `in ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 48) return `in ${hours} h`
  return `in ${Math.round(hours / 24)} days`
}
