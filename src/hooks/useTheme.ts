import { useEffect } from 'react'
import { useSettingsStore } from '@/store/settingsStore'

export type ThemePref = 'light' | 'night' | 'system'

// Mirror of the saved preference, read before React mounts so the first paint has the right theme
// (settings load from the database asynchronously).
const CACHE_KEY = 'otaku-theme'

/** Player and reader routes are always night, whatever the app theme is. */
export const isImmersivePath = (pathname: string) => pathname === '/watch' || pathname === '/read'

function resolve(pref: ThemePref): 'light' | 'night' {
  if (pref !== 'system') return pref
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'night' : 'light'
}

export function applyTheme(pref: ThemePref) {
  document.documentElement.dataset.theme = resolve(pref)
  try {
    localStorage.setItem(CACHE_KEY, pref)
  } catch {
    // storage unavailable: the theme still applies for this session
  }
}

export function cachedThemePref(): ThemePref {
  try {
    const v = localStorage.getItem(CACHE_KEY)
    if (v === 'light' || v === 'night' || v === 'system') return v
  } catch {
    // fall through
  }
  return 'system'
}

/** Keeps <html data-theme> in sync with Settings > Appearance > Theme and, for System, the OS. */
export function useThemeSync() {
  const theme = useSettingsStore((s) => s.theme)
  const initialized = useSettingsStore((s) => s._initialized)

  useEffect(() => {
    if (!initialized) return
    applyTheme(theme)
    if (theme !== 'system' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => applyTheme('system')
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [theme, initialized])
}
