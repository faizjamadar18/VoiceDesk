import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import type { JSX, ReactNode } from 'react'
import {
  normalizeAppearanceTheme,
  type AppearanceTheme,
  type EffectiveTheme
} from '../../../shared/types'

export type Theme = AppearanceTheme
export { normalizeAppearanceTheme }

export interface ThemeContextValue {
  theme: Theme
  systemTheme: EffectiveTheme
  isDarkMode: boolean
  setTheme: (theme: Theme) => void
}

export const THEME_STORAGE_KEY = 'voiceos_appearance_theme'

export function resolveIsDarkMode(theme: Theme, systemPrefersDark: boolean): boolean {
  return theme === 'system' ? systemPrefersDark : theme === 'dark'
}

export function resolveEffectiveTheme(theme: Theme, systemPrefersDark: boolean): EffectiveTheme {
  return resolveIsDarkMode(theme, systemPrefersDark) ? 'dark' : 'light'
}

export function applyThemeToDocument(theme: EffectiveTheme): void {
  if (typeof document === 'undefined') return
  if (theme === 'dark') {
    document.documentElement.classList.add('dark')
    document.documentElement.classList.remove('light')
  } else {
    document.documentElement.classList.add('light')
    document.documentElement.classList.remove('dark')
  }
}

export function getSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) {
    return false
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches
}

function readStoredTheme(): Theme | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY)
    return stored ? normalizeAppearanceTheme(stored) : null
  } catch {
    return null
  }
}

function writeStoredTheme(theme: Theme): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(THEME_STORAGE_KEY, theme)
  } catch {
    // Ignore localStorage write errors
  }
}

const ThemeContext = createContext<ThemeContextValue | null>(null)
const DocumentThemeOverrideContext = createContext<
  ((id: symbol, override: EffectiveTheme) => () => void) | null
>(null)

export interface ThemeProviderProps {
  children: ReactNode
  defaultTheme?: Theme
}

export function ThemeProvider({
  children,
  defaultTheme
}: ThemeProviderProps): JSX.Element {
  const [theme, setThemeState] = useState<Theme>(() => {
    if (defaultTheme) return defaultTheme
    return readStoredTheme() ?? 'system'
  })

  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(getSystemPrefersDark)
  const [documentOverrides, setDocumentOverrides] = useState<
    Array<{ id: symbol; theme: EffectiveTheme }>
  >([])
  const userChangedThemeRef = useRef(false)

  // Listen to Electron nativeTheme IPC and system media query changes
  useEffect(() => {
    let active = true
    const cleanups: Array<() => void> = []

    if (typeof window !== 'undefined' && window.matchMedia) {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)')
      const update = (e: MediaQueryListEvent | MediaQueryList): void => {
        setSystemPrefersDark(e.matches)
      }
      setSystemPrefersDark(mediaQuery.matches)

      if (mediaQuery.addEventListener) {
        mediaQuery.addEventListener('change', update)
        cleanups.push(() => mediaQuery.removeEventListener('change', update))
      }
    }

    const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined
    if (kestrel?.getSystemTheme) {
      void kestrel
        .getSystemTheme()
        .then((resolved) => {
          if (active) {
            setSystemPrefersDark(resolved === 'dark')
          }
        })
        .catch(() => undefined)
    }
    if (kestrel?.onSystemThemeChanged) {
      const unsubscribe = kestrel.onSystemThemeChanged((resolved) => {
        setSystemPrefersDark(resolved === 'dark')
      })
      if (unsubscribe) cleanups.push(unsubscribe)
    }

    return () => {
      active = false
      for (const cleanup of cleanups) {
        cleanup()
      }
    }
  }, [])

  // Sync persisted appearanceTheme from main-process settings
  useEffect(() => {
    if (defaultTheme) return undefined
    const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined
    if (!kestrel) return undefined

    let active = true
    if (kestrel.getSettings) {
      void kestrel
        .getSettings()
        .then((loaded) => {
          if (!active || userChangedThemeRef.current) return
          if (loaded?.appearanceTheme !== undefined) {
            const normalized = normalizeAppearanceTheme(loaded.appearanceTheme)
            setThemeState(normalized)
            writeStoredTheme(normalized)
          }
        })
        .catch(() => undefined)
    }

    const unsubscribe = kestrel.onSettingsChanged?.((next) => {
      if (next?.appearanceTheme !== undefined) {
        const normalized = normalizeAppearanceTheme(next.appearanceTheme)
        setThemeState(normalized)
        writeStoredTheme(normalized)
      }
    })

    return () => {
      active = false
      unsubscribe?.()
    }
  }, [defaultTheme])

  const isDarkMode = resolveIsDarkMode(theme, systemPrefersDark)
  const effectiveTheme = resolveEffectiveTheme(theme, systemPrefersDark)

  const registerDocumentOverride = useCallback(
    (id: symbol, override: EffectiveTheme) => {
      setDocumentOverrides((prev) => [
        ...prev.filter((item) => item.id !== id),
        { id, theme: override }
      ])
      return () => {
        setDocumentOverrides((prev) => prev.filter((item) => item.id !== id))
      }
    },
    []
  )

  const activeDocumentOverride =
    documentOverrides.length > 0 ? documentOverrides[documentOverrides.length - 1].theme : null
  const documentTheme = activeDocumentOverride ?? effectiveTheme

  // Apply active theme class (or view override) to document.documentElement
  useEffect(() => {
    applyThemeToDocument(documentTheme)
  }, [documentTheme])

  const setTheme = useCallback((newTheme: Theme) => {
    const normalized = normalizeAppearanceTheme(newTheme)
    userChangedThemeRef.current = true
    setThemeState(normalized)
    writeStoredTheme(normalized)
    if (typeof window !== 'undefined') {
      void window.kestrel
        ?.saveSettings?.({ appearanceTheme: normalized })
        ?.catch(() => undefined)
    }
  }, [])

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme,
      systemTheme: effectiveTheme,
      isDarkMode,
      setTheme
    }),
    [theme, effectiveTheme, isDarkMode, setTheme]
  )

  return (
    <DocumentThemeOverrideContext.Provider value={registerDocumentOverride}>
      <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
    </DocumentThemeOverrideContext.Provider>
  )
}

/**
 * Temporarily force `document.documentElement` to `'light'` or `'dark'` while a
 * view (such as Login or Onboarding) is mounted, restoring the active theme on unmount.
 */
export function useDocumentThemeOverride(override: EffectiveTheme | null): void {
  const register = useContext(DocumentThemeOverrideContext)

  useEffect(() => {
    if (!override) return undefined
    if (register) {
      const id = Symbol('document-theme-override')
      return register(id, override)
    }
    applyThemeToDocument(override)
    return () => {
      applyThemeToDocument(getSystemPrefersDark() ? 'dark' : 'light')
    }
  }, [override, register])
}

export function useTheme(): ThemeContextValue {
  const context = useContext(ThemeContext)
  if (!context) {
    throw new Error('useTheme must be used within a ThemeProvider')
  }
  return context
}

export interface UseSystemThemeOptions {
  forceLight?: boolean
}

export function useSystemTheme(options: UseSystemThemeOptions = {}): ThemeContextValue {
  const context = useContext(ThemeContext)
  const { forceLight = false } = options

  if (!context) {
    const isDark = forceLight ? false : getSystemPrefersDark()
    return {
      theme: 'system',
      systemTheme: isDark ? 'dark' : 'light',
      isDarkMode: isDark,
      setTheme: () => {}
    }
  }

  if (forceLight) {
    return {
      ...context,
      systemTheme: 'light',
      isDarkMode: false
    }
  }

  return context
}
