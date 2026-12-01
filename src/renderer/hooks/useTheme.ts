import { useEffect, useCallback, useState } from 'react'

export type ThemeMode = 'light' | 'dark' | 'system'
export type EffectiveTheme = Exclude<ThemeMode, 'system'>

const THEME_KEY = 'theme-preference'
const THEME_CHANGE_EVENT = 'saywave:theme-change'

const isThemeMode = (value: unknown): value is ThemeMode =>
  value === 'light' || value === 'dark' || value === 'system'

const readStoredTheme = (): ThemeMode => {
  if (typeof window === 'undefined') return 'light'
  const stored = localStorage.getItem(THEME_KEY)
  return isThemeMode(stored) ? stored : 'system'
}

const resolveTheme = (mode: ThemeMode): EffectiveTheme => {
  if (mode === 'light' || mode === 'dark') return mode
  if (typeof window === 'undefined') return 'light'
  return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
}

/**
 * useTheme hook manages the app theme (light, dark, or system).
 * It toggles the `dark` class on <html>, persists user choice, and exposes theme state.
 */
export function useTheme(): [ThemeMode, (mode: ThemeMode) => void, EffectiveTheme] {
  const [theme, setThemeState] = useState<ThemeMode>(readStoredTheme)
  const [effectiveTheme, setEffectiveTheme] = useState<EffectiveTheme>(() =>
    resolveTheme(readStoredTheme())
  )

  const applyTheme = useCallback((mode: ThemeMode) => {
    const root = document.documentElement
    const resolved = resolveTheme(mode)
    root.classList.toggle('dark', resolved === 'dark')
    setEffectiveTheme(resolved)
  }, [])

  // Set theme, persist, and APPLY the change
  const setTheme = useCallback(
    (mode: ThemeMode) => {
      localStorage.setItem(THEME_KEY, mode)
      applyTheme(mode)
      setThemeState(mode)
      window.dispatchEvent(new CustomEvent<ThemeMode>(THEME_CHANGE_EVENT, { detail: mode }))

      void window.api
        .setThemePreference(mode)
        .then((response) => {
          if (response.status !== 'success') {
            console.error('[Theme] Main process rejected theme change')
          }
        })
        .catch(() => {
          console.error('[Theme] Failed to notify main process of theme change')
        })
    },
    [applyTheme]
  )

  useEffect(() => {
    applyTheme(theme)
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const handler = (): void => {
      if (theme === 'system') applyTheme('system')
    }
    mq.addEventListener('change', handler)
    return (): void => mq.removeEventListener('change', handler)
  }, [theme, applyTheme])

  // Storage events synchronize windows; the custom event synchronizes hook instances
  // in the same window (browsers do not emit storage events back to the source window).
  useEffect(() => {
    const handleStorage = (event: StorageEvent): void => {
      if (event.key !== THEME_KEY) return
      const nextTheme = event.newValue
      if (isThemeMode(nextTheme)) setThemeState(nextTheme)
    }
    const handleLocalChange = (event: Event): void => {
      const nextTheme = (event as CustomEvent<unknown>).detail
      if (isThemeMode(nextTheme)) setThemeState(nextTheme)
    }
    window.addEventListener('storage', handleStorage)
    window.addEventListener(THEME_CHANGE_EVENT, handleLocalChange)
    return (): void => {
      window.removeEventListener('storage', handleStorage)
      window.removeEventListener(THEME_CHANGE_EVENT, handleLocalChange)
    }
  }, [])

  return [theme, setTheme, effectiveTheme]
}
