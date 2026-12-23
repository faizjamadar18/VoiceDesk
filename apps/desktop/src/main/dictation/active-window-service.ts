import { app, screen } from 'electron'
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import * as readline from 'node:readline'
import type { WindowInfo } from './window-context'

export interface RawWindowRect {
  x: number
  y: number
  width: number
  height: number
}

export interface RawActiveWindow {
  appName?: string
  title?: string
  windowClassName?: string
  bundleId?: string | null
  processId?: number
  pid?: number
  windowId?: number
  url?: string
  iconBase64?: string
  processPath?: string
  isFullScreen?: boolean
  position?: RawWindowRect
  x?: number
  y?: number
  width?: number
  height?: number
}

export interface WindowAtPointResult {
  found: boolean
  reason?: string
  pid?: number
  windowId?: number
  appName?: string
  title?: string
  bounds?: RawWindowRect
}

export interface CircledWindowCandidate {
  bounds: RawWindowRect
  appName?: string
  title?: string
  samples: number
  hitCenter: boolean
}

export interface CircledLoopRect {
  x: number
  y: number
  w: number
  h: number
}

export interface ActiveWindowServiceOptions {
  execFile?: typeof execFile
  findBinary?: () => string | null
  now?: () => number
}

export type ActiveWindowSubscriber = (window: WindowInfo) => void

const IGNORED_APPS = new Set(['kestrel', 'electron', 'voiceos', 'voiceos dev', 'voicedesk'])
const MONITOR_RESTART_DELAY_MS = 1_000
const MONITOR_MAX_RESTART_DELAY_MS = 30_000
const LIST_WINDOWS_TIMEOUT_MS = 400
const LIST_WINDOWS_CACHE_MS = 200

function screenToDipPointSafe(point: { x: number; y: number }): { x: number; y: number } {
  try {
    const convert = typeof screen !== 'undefined' ? screen?.screenToDipPoint : undefined
    if (typeof convert === 'function') {
      return convert(point)
    }
    const getDisplay = typeof screen !== 'undefined' ? screen?.getDisplayNearestPoint : undefined
    if (typeof getDisplay === 'function') {
      const display = getDisplay(point)
      const factor = display?.scaleFactor
      if (typeof factor === 'number' && factor > 0 && factor !== 1) {
        return { x: point.x / factor, y: point.y / factor }
      }
    }
  } catch {
    // Fall back to 1:1 DIP coordinates outside Electron.
  }
  return { ...point }
}

export function physicalRectToDip(rect: RawWindowRect): RawWindowRect {
  const topLeft = screenToDipPointSafe({ x: rect.x, y: rect.y })
  const bottomRight = screenToDipPointSafe({
    x: rect.x + rect.width,
    y: rect.y + rect.height
  })
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: Math.max(0, bottomRight.x - topLeft.x),
    height: Math.max(0, bottomRight.y - topLeft.y)
  }
}

/**
 * Pick the circled window with the highest enclosure ratio (`intersection / windowArea`),
 * tie-broken within `0.02` by higher sample count then `hitCenter`.
 */
export function pickCircledWindow<T extends CircledWindowCandidate>(
  candidates: readonly T[],
  loop: CircledLoopRect
): T | null {
  const EPS = 0.02
  const enclosure = (c: T): number => {
    const ix =
      Math.min(c.bounds.x + c.bounds.width, loop.x + loop.w) -
      Math.max(c.bounds.x, loop.x)
    const iy =
      Math.min(c.bounds.y + c.bounds.height, loop.y + loop.h) -
      Math.max(c.bounds.y, loop.y)
    if (ix <= 0 || iy <= 0) return 0
    return (ix * iy) / Math.max(1, c.bounds.width * c.bounds.height)
  }

  let best: T | null = null
  let bestScore = -1
  for (const c of candidates) {
    const score = enclosure(c)
    const tied = best !== null && Math.abs(score - bestScore) <= EPS
    const wins =
      best === null ||
      (!tied && score > bestScore) ||
      (tied &&
        (c.samples > best.samples ||
          (c.samples === best.samples && c.hitCenter && !best.hitCenter)))
    if (wins) {
      best = c
      bestScore = Math.max(bestScore, score)
    }
  }
  return best
}

function normalizeRawWindowEntry(raw: unknown): RawActiveWindow | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const entry = raw as RawActiveWindow
  const pid =
    typeof entry.processId === 'number'
      ? entry.processId
      : typeof entry.pid === 'number'
        ? entry.pid
        : undefined
  const position =
    entry.position &&
    typeof entry.position.x === 'number' &&
    typeof entry.position.y === 'number' &&
    typeof entry.position.width === 'number' &&
    typeof entry.position.height === 'number'
      ? { ...entry.position }
      : typeof entry.x === 'number' &&
          typeof entry.y === 'number' &&
          typeof entry.width === 'number' &&
          typeof entry.height === 'number'
        ? { x: entry.x, y: entry.y, width: entry.width, height: entry.height }
        : undefined

  return {
    ...entry,
    ...(pid !== undefined ? { processId: pid, pid } : {}),
    ...(position !== undefined ? { position } : {})
  }
}

export function formatIconDataUrl(raw?: string | null): string | null {
  if (!raw) return null
  if (raw.startsWith('data:')) return raw
  return `data:image/png;base64,${raw}`
}

export function findActiveWindowListenerBinary(): string | null {
  if (process.platform !== 'win32') {
    return null
  }

  const candidates: Array<string | null> = [
    typeof process.resourcesPath === 'string'
      ? join(process.resourcesPath, 'binaries', 'active-window-listener.exe')
      : null,
    typeof app !== 'undefined' && typeof app.getAppPath === 'function'
      ? join(app.getAppPath(), 'resources', 'binaries', 'active-window-listener.exe')
      : null,
    join(__dirname, '../../resources/binaries/active-window-listener.exe'),
    join(__dirname, '../../../resources/binaries/active-window-listener.exe'),
    resolve(process.cwd(), 'apps/desktop/resources/binaries/active-window-listener.exe'),
    resolve(process.cwd(), 'resources/binaries/active-window-listener.exe')
  ]

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate
    }
  }

  return null
}

function getHostnameFromUrl(urlStr?: string): string | null {
  if (!urlStr) return null
  try {
    return new URL(urlStr).hostname
  } catch {
    return null
  }
}

export class ActiveWindowService {
  private childProcess: ChildProcess | null = null
  private readlineInterface: readline.Interface | null = null
  private restartTimer: NodeJS.Timeout | null = null
  private restartDelayMs = MONITOR_RESTART_DELAY_MS
  private lastActiveWindow: WindowInfo | null = null
  private readonly appIconCache = new Map<string, string | null>()
  private readonly appNameAliases = new Map<string, string>()
  private readonly subscribers = new Set<ActiveWindowSubscriber>()
  private isRunning = false
  private readonly execFileFn: typeof execFile
  private readonly findBinaryFn: () => string | null
  private readonly nowFn: () => number
  private lastListAvailable = true
  private windowListCache: {
    atMs: number
    available: boolean
    windows: RawActiveWindow[]
  } | null = null

  constructor(options: ActiveWindowServiceOptions = {}) {
    this.execFileFn = options.execFile ?? execFile
    this.findBinaryFn = options.findBinary ?? findActiveWindowListenerBinary
    this.nowFn = options.now ?? (() => Date.now())
  }

  getActiveWindow(): WindowInfo | null {
    return this.lastActiveWindow
  }

  getCachedAppIcon(appName: string): string | null {
    const direct = this.appIconCache.get(appName)
    if (direct) return direct

    const aliasedRaw = this.appNameAliases.get(appName)
    if (aliasedRaw) {
      const rawCached = this.appIconCache.get(aliasedRaw)
      if (rawCached) return rawCached
    }

    if (this.lastActiveWindow?.appName === appName) {
      if (this.lastActiveWindow.icon) return this.lastActiveWindow.icon
      if (this.lastActiveWindow.processName) {
        return this.appIconCache.get(this.lastActiveWindow.processName) ?? null
      }
    }

    return null
  }

  subscribe(callback: ActiveWindowSubscriber): () => void {
    this.subscribers.add(callback)
    if (this.lastActiveWindow) {
      try {
        callback(this.lastActiveWindow)
      } catch {
        // ignore subscriber errors
      }
    }
    return () => {
      this.subscribers.delete(callback)
    }
  }

  start(): void {
    if (this.isRunning) return
    this.isRunning = true
    this.ensureProcess()
  }

  stop(): void {
    this.isRunning = false
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    if (this.readlineInterface) {
      this.readlineInterface.close()
      this.readlineInterface = null
    }
    if (this.childProcess) {
      try {
        this.childProcess.kill()
      } catch {
        // ignore kill errors
      }
      this.childProcess = null
    }
  }

  private isOwnWindow(raw: RawActiveWindow): boolean {
    if (raw.processId != null && raw.processId === process.pid) return true
    if (raw.appName && IGNORED_APPS.has(raw.appName.trim().toLowerCase())) return true
    return false
  }

  private resolveWindowFromRaw(raw: RawActiveWindow): {
    windowInfo: WindowInfo
    cachedIcon: string | undefined
    effectiveAppName: string | undefined
  } {
    const rawIcon = formatIconDataUrl(raw.iconBase64)
    const hostname = getHostnameFromUrl(raw.url)
    const effectiveAppName =
      hostname ||
      raw.appName ||
      (raw.processPath ? basename(raw.processPath, '.exe') : undefined)

    if (raw.appName) {
      if (rawIcon) {
        this.appIconCache.set(raw.appName, rawIcon)
      } else if (!this.appIconCache.has(raw.appName)) {
        this.appIconCache.set(raw.appName, null)
      }
    }

    const cachedIcon =
      (raw.appName ? this.appIconCache.get(raw.appName) : null) ??
      rawIcon ??
      (effectiveAppName ? this.appIconCache.get(effectiveAppName) : null) ??
      undefined

    if (effectiveAppName) {
      if (raw.appName && effectiveAppName !== raw.appName) {
        this.appNameAliases.set(effectiveAppName, raw.appName)
      }
      if (cachedIcon) {
        this.appIconCache.set(effectiveAppName, cachedIcon)
      }
    }

    const processId =
      typeof raw.processId === 'number'
        ? raw.processId
        : typeof raw.pid === 'number'
          ? raw.pid
          : undefined
    const windowClassName =
      typeof raw.windowClassName === 'string' && raw.windowClassName.length > 0
        ? raw.windowClassName
        : undefined
    const bundleId =
      typeof raw.bundleId === 'string' && raw.bundleId.length > 0 ? raw.bundleId : null

    const windowInfo: WindowInfo = {
      appName: effectiveAppName,
      processName:
        raw.appName || (raw.processPath ? basename(raw.processPath) : undefined),
      windowTitle: raw.title,
      url: raw.url,
      icon: cachedIcon,
      ...(processId !== undefined ? { processId } : {}),
      ...(windowClassName !== undefined ? { windowClassName } : {}),
      bundleId
    }

    return { windowInfo, cachedIcon, effectiveAppName }
  }

  handleLine(line: string): void {
    const trimmed = line.trim()
    if (!trimmed) return

    try {
      const raw = JSON.parse(trimmed) as RawActiveWindow
      if (this.isOwnWindow(raw)) {
        const rawIcon = formatIconDataUrl(raw.iconBase64)
        if (raw.appName && rawIcon) {
          this.appIconCache.set(raw.appName, rawIcon)
        }
        return
      }

      const { windowInfo, cachedIcon, effectiveAppName } = this.resolveWindowFromRaw(raw)

      this.lastActiveWindow = windowInfo

      if (!cachedIcon && raw.processPath) {
        void this.extractFileIconFallback(raw.appName, raw.processPath, undefined, effectiveAppName)
      }

      for (const subscriber of this.subscribers) {
        try {
          subscriber(windowInfo)
        } catch {
          // ignore subscriber error
        }
      }
    } catch {
      // JSON parse error on partial line
    }
  }

  async extractFileIconFallback(
    appName?: string,
    processPath?: string,
    getFileIconFn?: (
      path: string,
      options: { size: 'normal' }
    ) => Promise<{ toDataURL: () => string }>,
    aliasAppName?: string
  ): Promise<string | null> {
    if (!processPath) return null

    try {
      const fn =
        getFileIconFn ??
        (typeof app !== 'undefined' && typeof app.getFileIcon === 'function'
          ? app.getFileIcon.bind(app)
          : null)

      if (fn) {
        const nativeImg = await fn(processPath, { size: 'normal' })
        const dataUrl = nativeImg.toDataURL()
        if (dataUrl && dataUrl !== 'data:image/png;base64,') {
          if (appName) {
            this.appIconCache.set(appName, dataUrl)
          }
          if (aliasAppName && aliasAppName !== appName) {
            this.appIconCache.set(aliasAppName, dataUrl)
          }
          const matchesLastWindow =
            this.lastActiveWindow &&
            ((appName && this.lastActiveWindow.appName === appName) ||
              (aliasAppName && this.lastActiveWindow.appName === aliasAppName) ||
              (appName && this.lastActiveWindow.processName === appName) ||
              (!appName && !aliasAppName && !this.lastActiveWindow.icon))
          if (matchesLastWindow && this.lastActiveWindow && this.lastActiveWindow.icon !== dataUrl) {
            const updatedWindow: WindowInfo = {
              ...this.lastActiveWindow,
              icon: dataUrl
            }
            this.lastActiveWindow = updatedWindow
            for (const subscriber of this.subscribers) {
              try {
                subscriber(updatedWindow)
              } catch {
                // ignore subscriber error
              }
            }
          }
          return dataUrl
        }
      }
    } catch {
      // ignore getFileIcon errors
    }

    return null
  }

  private ensureProcess(): void {
    if (!this.isRunning || this.childProcess || this.restartTimer) return

    const binary = findActiveWindowListenerBinary()
    if (!binary) return

    try {
      const child = spawn(binary, ['monitor'], { windowsHide: true })
      this.childProcess = child

      const reader = readline.createInterface({
        input: child.stdout,
        crlfDelay: Infinity
      })
      this.readlineInterface = reader

      reader.on('line', (line) => {
        if (this.childProcess === child) {
          this.handleLine(line)
        }
      })

      const handleFailure = (canRetry = true): void => {
        if (this.childProcess !== child) return
        this.childProcess = null
        this.readlineInterface = null
        reader.close()

        if (canRetry && this.isRunning) {
          const delay = this.restartDelayMs
          this.restartDelayMs = Math.min(delay * 2, MONITOR_MAX_RESTART_DELAY_MS)
          this.restartTimer = setTimeout(() => {
            this.restartTimer = null
            this.ensureProcess()
          }, delay)
        }
      }

      child.on('error', () => {
        handleFailure(true)
      })

      child.on('exit', (code) => {
        const missingRuntime = code === 3221225781
        handleFailure(!missingRuntime)
      })
    } catch {
      this.childProcess = null
    }
  }

  /** List visible top-level windows via `active-window-listener.exe list-windows`. */
  async listWindows(timeoutMs = LIST_WINDOWS_TIMEOUT_MS): Promise<RawActiveWindow[]> {
    const binary = this.findBinaryFn()
    if (!binary) {
      this.lastListAvailable = false
      return []
    }

    return new Promise((resolveResult) => {
      this.execFileFn(
        binary,
        ['list-windows'],
        { maxBuffer: 10 * 1024 * 1024, windowsHide: true, timeout: timeoutMs },
        (err, stdout) => {
          if (err) {
            this.lastListAvailable = false
            resolveResult([])
            return
          }
          const text = typeof stdout === 'string' ? stdout.trim() : String(stdout ?? '').trim()
          if (!text) {
            this.lastListAvailable = true
            resolveResult([])
            return
          }
          try {
            const parsed: unknown = JSON.parse(text)
            if (!Array.isArray(parsed)) {
              this.lastListAvailable = false
              resolveResult([])
              return
            }
            const out: RawActiveWindow[] = []
            for (const item of parsed) {
              const normalized = normalizeRawWindowEntry(item)
              if (normalized) out.push(normalized)
            }
            this.lastListAvailable = true
            resolveResult(out)
          } catch {
            this.lastListAvailable = false
            resolveResult([])
          }
        }
      )
    })
  }

  private async loadListedWindows(timeoutMs = LIST_WINDOWS_TIMEOUT_MS): Promise<{
    available: boolean
    windows: RawActiveWindow[]
  }> {
    const now = this.nowFn()
    if (this.windowListCache && now - this.windowListCache.atMs < LIST_WINDOWS_CACHE_MS) {
      return {
        available: this.windowListCache.available,
        windows: this.windowListCache.windows
      }
    }

    this.lastListAvailable = true
    const windows = await this.listWindows(timeoutMs)
    const entry = {
      atMs: this.nowFn(),
      available: this.lastListAvailable || windows.length > 0,
      windows
    }
    this.windowListCache = entry
    return { available: entry.available, windows: entry.windows }
  }

  /**
   * Hit-test the topmost normal window at global DIP point `(xDip, yDip)`,
   * filtering out `excludePid` / own PID / VoiceDesk windows.
   */
  async windowAtPoint(
    xDip: number,
    yDip: number,
    excludePid?: number
  ): Promise<WindowAtPointResult> {
    const listed = await this.loadListedWindows()
    if (!listed.available) {
      return { found: false, reason: 'daemon-unavailable' }
    }

    const skipPid = excludePid ?? process.pid
    for (const raw of listed.windows) {
      const normalized = normalizeRawWindowEntry(raw)
      if (!normalized || !normalized.position) continue

      const pid = normalized.processId ?? normalized.pid
      if (pid != null && pid === skipPid) continue
      if (
        normalized.appName &&
        IGNORED_APPS.has(normalized.appName.trim().toLowerCase())
      ) {
        continue
      }

      const bounds = physicalRectToDip(normalized.position)
      if (bounds.width < 1 || bounds.height < 1) continue

      if (
        xDip >= bounds.x &&
        yDip >= bounds.y &&
        xDip < bounds.x + bounds.width &&
        yDip < bounds.y + bounds.height
      ) {
        return {
          found: true,
          ...(pid !== undefined ? { pid } : {}),
          windowId: typeof normalized.windowId === 'number' ? normalized.windowId : 0,
          appName: normalized.appName ?? 'Unknown',
          title: normalized.title ?? '',
          bounds
        }
      }
    }

    return { found: false, reason: 'no-window-at-point' }
  }

  /** One-shot fallback query when monitor is not running */
  async queryActiveWindowOnce(timeoutMs = 500): Promise<WindowInfo | null> {
    if (this.lastActiveWindow) {
      return this.lastActiveWindow
    }

    const binary = this.findBinaryFn()
    if (!binary) {
      return this.lastActiveWindow
    }

    return new Promise((resolveResult) => {
      this.execFileFn(
        binary,
        { maxBuffer: 10 * 1024 * 1024, windowsHide: true, timeout: timeoutMs },
        (err, stdout) => {
          if (!err && stdout.trim()) {
            try {
              const raw = JSON.parse(stdout.trim()) as RawActiveWindow
              if (!this.isOwnWindow(raw)) {
                const { windowInfo, cachedIcon, effectiveAppName } = this.resolveWindowFromRaw(raw)
                this.lastActiveWindow = windowInfo
                if (!cachedIcon && raw.processPath) {
                  void this.extractFileIconFallback(
                    raw.appName,
                    raw.processPath,
                    undefined,
                    effectiveAppName
                  ).then((fallbackIcon) => {
                    resolveResult(
                      fallbackIcon && windowInfo.icon !== fallbackIcon
                        ? { ...windowInfo, icon: fallbackIcon }
                        : windowInfo
                    )
                  })
                  return
                }
                resolveResult(windowInfo)
                return
              }
            } catch {
              // ignore parse errors
            }
          }
          resolveResult(this.lastActiveWindow)
        }
      )
    })
  }
}

let activeWindowServiceInstance: ActiveWindowService | null = null

export function getActiveWindowService(): ActiveWindowService {
  if (!activeWindowServiceInstance) {
    activeWindowServiceInstance = new ActiveWindowService()
  }
  return activeWindowServiceInstance
}

export function setActiveWindowService(service: ActiveWindowService | null): void {
  activeWindowServiceInstance = service
}

export function listWindows(timeoutMs?: number): Promise<RawActiveWindow[]> {
  return getActiveWindowService().listWindows(timeoutMs)
}

export function windowAtPoint(
  xDip: number,
  yDip: number,
  excludePid?: number
): Promise<WindowAtPointResult> {
  return getActiveWindowService().windowAtPoint(xDip, yDip, excludePid)
}
