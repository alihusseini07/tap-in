function minutes(totalSeconds: number): string {
  return `${Math.floor(totalSeconds / 60)} min ${totalSeconds % 60} s`
}

/** A finished step's duration: "<0.1 s", "0.4 s", "5.0 s", "12 s", "1 min 5 s". */
export function formatDuration(ms: number): string {
  if (ms < 100) return '<0.1 s'
  if (ms < 10_000) return `${(Math.floor(ms / 100) / 10).toFixed(1)} s`
  const seconds = Math.floor(ms / 1000)
  return seconds < 60 ? `${seconds} s` : minutes(seconds)
}

/** A running step's time so far, in whole seconds: "3 s", "1 min 5 s". */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  return seconds < 60 ? `${seconds} s` : minutes(seconds)
}
