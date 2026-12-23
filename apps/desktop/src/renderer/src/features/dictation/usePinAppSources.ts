import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { InstalledAppInfo } from '@shared/types'

let cachedInstalledApps: InstalledAppInfo[] | null = null
let installedAppsInFlight: Promise<InstalledAppInfo[]> | null = null
let cacheEpoch = 0

/** Clear the in-module installed apps cache (for tests). */
export function resetInstalledAppsCache(): void {
  cacheEpoch += 1
  cachedInstalledApps = null
  installedAppsInFlight = null
}

function getKestrel(): Window['kestrel'] | undefined {
  return typeof window === 'undefined' ? undefined : window.kestrel
}

/** Case-insensitive, trimmed, prototype-safe lookup for an app's icon data URL. */
export function resolveAppIcon(
  appIcons: Record<string, string> | undefined,
  appName: string
): string | undefined {
  const trimmed = appName?.trim() ?? ''
  if (!appIcons || !trimmed) return undefined
  if (Object.hasOwn(appIcons, appName) && appIcons[appName]) {
    return appIcons[appName]
  }
  if (Object.hasOwn(appIcons, trimmed) && appIcons[trimmed]) {
    return appIcons[trimmed]
  }
  const lower = trimmed.toLowerCase()
  for (const [key, value] of Object.entries(appIcons)) {
    if (value && key.trim().toLowerCase() === lower) {
      return value
    }
  }
  return undefined
}

/** Copy non-empty icon entries into a null-prototype map so keys like `toString` / `__proto__` are safe. */
export function toSafeIconMap(
  icons: Record<string, string> | null | undefined
): Record<string, string> {
  const safe = Object.create(null) as Record<string, string>
  if (!icons || typeof icons !== 'object' || Array.isArray(icons)) {
    return safe
  }
  for (const [name, icon] of Object.entries(icons)) {
    if (!icon || !name.trim()) continue
    safe[name] = icon
  }
  return safe
}

/** Merge DB icons over installed-app icons into a null-prototype map (DB takes precedence). */
export function mergeAppIcons(
  dbIcons: Record<string, string>,
  installedApps: readonly InstalledAppInfo[]
): Record<string, string> {
  const merged = Object.create(null) as Record<string, string>
  const seenKeysLower = new Set<string>()

  for (const [name, icon] of Object.entries(dbIcons)) {
    const trimmed = name.trim()
    if (!icon || !trimmed) continue
    merged[name] = icon
    seenKeysLower.add(trimmed.toLowerCase())
  }

  for (const app of installedApps) {
    const trimmed = app.name?.trim() ?? ''
    if (!app.icon || !trimmed) continue
    const lower = trimmed.toLowerCase()
    if (!Object.hasOwn(merged, app.name) && !seenKeysLower.has(lower)) {
      merged[app.name] = app.icon
      seenKeysLower.add(lower)
    }
  }

  return merged
}

async function fetchInstalledAppsCached(
  getInstalledApps: () => Promise<InstalledAppInfo[]>
): Promise<InstalledAppInfo[]> {
  if (cachedInstalledApps && cachedInstalledApps.length > 0) {
    return cachedInstalledApps
  }
  if (installedAppsInFlight) {
    return installedAppsInFlight
  }

  const epochAtStart = cacheEpoch
  installedAppsInFlight = getInstalledApps()
    .then((apps) => {
      const normalized = Array.isArray(apps) ? apps : []
      if (epochAtStart === cacheEpoch && normalized.length > 0) {
        cachedInstalledApps = normalized
      }
      return normalized
    })
    .catch((error: unknown) => {
      console.error('Failed to load installed apps', error)
      return []
    })
    .finally(() => {
      if (epochAtStart === cacheEpoch) {
        installedAppsInFlight = null
      }
    })

  return installedAppsInFlight
}

export interface UsePinAppSourcesResult {
  usedApps: string[]
  installedApps: InstalledAppInfo[]
  appIcons: Record<string, string>
  refresh: () => void
}

/**
 * Loads recently used apps, installed apps (cached once non-empty), and merged
 * app icons (DB icons take precedence over installed app icons).
 */
export function usePinAppSources(): UsePinAppSourcesResult {
  const [usedApps, setUsedApps] = useState<string[]>([])
  const [installedApps, setInstalledApps] = useState<InstalledAppInfo[]>(
    () => cachedInstalledApps ?? []
  )
  const [dbIcons, setDbIcons] = useState<Record<string, string>>({})

  const mountedRef = useRef(true)
  const usedAppsSeqRef = useRef(0)
  const appIconsSeqRef = useRef(0)

  const refresh = useCallback((): void => {
    const kestrel = getKestrel()
    if (!kestrel) return

    if (kestrel.getUsedApps) {
      const seq = ++usedAppsSeqRef.current
      void kestrel
        .getUsedApps()
        .then((apps) => {
          if (!mountedRef.current || seq !== usedAppsSeqRef.current) return
          if (Array.isArray(apps)) {
            setUsedApps(apps)
          }
        })
        .catch((error: unknown) => {
          console.error('Failed to load used apps', error)
        })
    }

    if (kestrel.getAppIcons) {
      const seq = ++appIconsSeqRef.current
      void kestrel
        .getAppIcons()
        .then((icons) => {
          if (!mountedRef.current || seq !== appIconsSeqRef.current) return
          if (icons && typeof icons === 'object' && !Array.isArray(icons)) {
            setDbIcons(icons)
          }
        })
        .catch((error: unknown) => {
          console.error('Failed to load app icons', error)
        })
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    refresh()

    const kestrel = getKestrel()
    if (kestrel?.getInstalledApps && (!cachedInstalledApps || cachedInstalledApps.length === 0)) {
      void fetchInstalledAppsCached(kestrel.getInstalledApps).then((apps) => {
        if (!mountedRef.current) return
        setInstalledApps(apps)
      })
    }

    const unsubscribe = kestrel?.onHistoryChanged?.(() => {
      refresh()
    })

    return () => {
      mountedRef.current = false
      unsubscribe?.()
    }
  }, [refresh])

  const appIcons = useMemo(
    () => mergeAppIcons(dbIcons, installedApps),
    [dbIcons, installedApps]
  )

  return { usedApps, installedApps, appIcons, refresh }
}
