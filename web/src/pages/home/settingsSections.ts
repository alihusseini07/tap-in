/**
 * The Settings page's categories (#87, Ali, Dec 13: one long list was hard
 * to use), one shown at a time, chosen from the list beside them (a row of
 * tabs on phones) and kept in the address as `?section=`. Ali, Dec 13: your
 * details first, then sharing (Claude Code, live sessions, teams), then
 * notifications.
 */
export const SETTINGS_SECTIONS = [
  { id: 'account', label: 'Account' },
  { id: 'claude-code', label: 'Claude Code' },
  // Ali, Dec 13: "Viewers" alone didn't say it's about live sessions.
  { id: 'viewers', label: 'Live sessions' },
  { id: 'teams', label: 'Teams' },
  { id: 'notifications', label: 'Notifications' },
] as const
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number]['id']

/** A link to one category of the Settings page. */
export const settingsPath = (section: SettingsSection) => `/settings?section=${section}`
