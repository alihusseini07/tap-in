// Every page's shared control styles (#59; shared by every page since #87),
// from the theme's tokens.
// Hover is a light Pool, as on the live page (#89).
// Buttons are at least 44 px tall, so they're easy to tap on phones.

/**
 * The Pool fill of a filled button, with its hover (#89). Its focus ring is
 * the text colour, not Pool: a Pool ring around a Pool fill showed only
 * through the 2 px gap (#87; WCAG 2.4.7). Buttons with their own size or
 * disabled look (the live page's) take this and add the rest.
 */
export const accentFill =
  'bg-accent text-accent-foreground transition-colors duration-150 hover:bg-accent-hover focus-visible:outline-foreground'

export const primaryButton = `min-h-11 rounded-control px-4 py-2 font-semibold ${accentFill} disabled:cursor-not-allowed disabled:opacity-50`

export const secondaryButton =
  'min-h-11 rounded-control border border-border-strong px-4 py-2 font-medium text-foreground transition-colors duration-150 hover:bg-brand-soft/50 active:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-50'

export const quietButton =
  'min-h-11 rounded-control px-3 py-2 font-medium text-muted transition-colors duration-150 hover:bg-brand-soft/50 hover:text-foreground active:bg-brand-soft disabled:cursor-not-allowed disabled:opacity-50'

export const dangerButton =
  'min-h-11 rounded-control border border-danger-border px-4 py-2 font-semibold text-danger-text transition-colors duration-150 hover:bg-danger-soft disabled:cursor-not-allowed disabled:opacity-50'

export const textInput =
  'mt-1.5 block w-full rounded-control border border-border-input bg-surface px-3 py-2 text-base placeholder:text-subtle'

/** Inline code, e.g. a command to type (#50: inline code keeps a small radius). */
export const inlineCode = 'rounded-md bg-fill px-1.5 py-0.5 font-mono text-sm break-words'

/** A card: a soft outline, no fill (the house style, #50; #60's dashboard). */
export const card = 'rounded-card border border-border'
