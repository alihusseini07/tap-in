import { useEffect, useState } from 'react'

// Light and dark mode (#50). index.html sets the theme before first paint
// with the same key and values; this keeps it in step after that.

export type Theme = 'light' | 'dark'

/** The viewer's saved choice. Without one, the page follows the system. */
export const THEME_KEY = 'tap-in:theme'

const DARK_QUERY = '(prefers-color-scheme: dark)'

function saved(): Theme | null {
  try {
    const value = localStorage.getItem(THEME_KEY)
    return value === 'light' || value === 'dark' ? value : null
  } catch {
    return null
  }
}

function system(): Theme {
  // matchMedia is missing in jsdom (tests), hence the `?.`.
  return window.matchMedia?.(DARK_QUERY).matches ? 'dark' : 'light'
}

/** The browser bar's colour for each theme: the top bar's Pool tint at its end, --brand-wash-bar (index.css, #89, #87). */
export const THEME_COLORS: Record<Theme, string> = { light: '#d8f2fe', dark: '#002332' }

function apply(theme: Theme) {
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme
  for (const meta of document.querySelectorAll('meta[name="theme-color"]')) meta.setAttribute('content', THEME_COLORS[theme])
}

/** The current theme, and a setter that applies and remembers the choice. */
export function useTheme(): [Theme, (theme: Theme) => void] {
  const [theme, setTheme] = useState<Theme>(() => saved() ?? system())

  useEffect(() => {
    // Follow the system's changes until the viewer picks a theme.
    const query = window.matchMedia?.(DARK_QUERY)
    if (!query) return
    const onChange = () => {
      if (saved()) return
      const next = system()
      apply(next)
      setTheme(next)
    }
    query.addEventListener('change', onChange)
    return () => query.removeEventListener('change', onChange)
  }, [])

  const choose = (next: Theme) => {
    apply(next)
    try {
      localStorage.setItem(THEME_KEY, next)
    } catch {
      // Private mode: the choice lasts until the page is closed.
    }
    setTheme(next)
  }

  return [theme, choose]
}
