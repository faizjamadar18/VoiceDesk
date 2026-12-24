import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { IPC, type SpotlightStatePayload } from '../shared/types'
import type { SpotlightWindowLike } from './spotlight-controller'
import { WINDOW_PARTITIONS, attachLockedZoom } from './window-zoom'

export interface SpotlightWindowOptions {
  onFatalError?: (reason: string) => void
  onClosed?: () => void
}

function getSpotlightDisplay(): Electron.Display {
  try {
    const cursor = screen.getCursorScreenPoint()
    return screen.getDisplayNearestPoint(cursor) ?? screen.getPrimaryDisplay()
  } catch {
    return screen.getPrimaryDisplay()
  }
}

function spotlightBounds(): { x: number; y: number; width: number; height: number } {
  const display = getSpotlightDisplay()
  return {
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height
  }
}

export function createSpotlightBrowserWindow(options?: SpotlightWindowOptions): BrowserWindow {
  const bounds = spotlightBounds()
  const isMac = process.platform === 'darwin'
  const win = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    movable: false,
    focusable: process.platform === 'win32',
    hasShadow: false,
    fullscreenable: false,
    enableLargerThanScreen: true,
    acceptFirstMouse: true,
    hiddenInMissionControl: true,
    ...(isMac ? { type: 'panel' as const } : {}),
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      partition: WINDOW_PARTITIONS.spotlight,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })
  attachLockedZoom(win.webContents)

  if (isMac) {
    win.setAlwaysOnTop(true, 'status', 11)
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  } else {
    win.setAlwaysOnTop(true, 'screen-saver')
  }
  win.setSkipTaskbar(true)

  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  if (rendererUrl) {
    void win.loadURL(`${rendererUrl.replace(/\/+$/, '')}/spotlight.html`).catch((err) => {
      console.error('[Spotlight] failed to load spotlight URL', err)
      options?.onFatalError?.('load-error')
    })
  } else {
    void win.loadFile(join(__dirname, '../renderer/spotlight.html')).catch((err) => {
      console.error('[Spotlight] failed to load spotlight.html', err)
      options?.onFatalError?.('load-error')
    })
  }

  return win
}

export class SpotlightWindow implements SpotlightWindowLike {
  readonly win: BrowserWindow
  private disposed = false
  private loaded = false
  private ready = false
  private readyToShow = false
  private shouldBeVisible = false
  private fatalReported = false
  private pendingFatalError: string | null = null
  private lastState: SpotlightStatePayload | null = null
  private readonly closedListeners = new Set<() => void>()
  private readonly fatalErrorListeners = new Set<(reason: string) => void>()
  private readonly onDisplayMetricsChanged: () => void

  constructor(win?: BrowserWindow, options?: SpotlightWindowOptions) {
    if (options?.onClosed) {
      this.closedListeners.add(options.onClosed)
    }
    if (options?.onFatalError) {
      this.fatalErrorListeners.add(options.onFatalError)
    }

    this.win =
      win ??
      createSpotlightBrowserWindow({
        onFatalError: (reason) => this.reportFatalError(reason)
      })
    this.onDisplayMetricsChanged = () => this.applyBounds()

    screen.on('display-metrics-changed', this.onDisplayMetricsChanged)
    screen.on('display-added', this.onDisplayMetricsChanged)
    screen.on('display-removed', this.onDisplayMetricsChanged)

    this.win.webContents.on('did-finish-load', () => {
      if (this.disposed || this.win.isDestroyed()) return
      this.loaded = true
      this.flushState()
      if (this.shouldBeVisible) {
        this.raiseAbove()
      }
    })

    this.win.on('ready-to-show', () => {
      if (this.disposed || this.win.isDestroyed()) return
      this.readyToShow = true
      if (this.shouldBeVisible) {
        this.showNow()
        this.flushState()
      }
    })

    this.win.webContents.on(
      'did-fail-load',
      (_event, errorCode, errorDescription, _validatedURL, isMainFrame) => {
        if (!isMainFrame) return
        console.error('[Spotlight] did-fail-load', errorCode, errorDescription)
        this.reportFatalError('did-fail-load')
      }
    )

    this.win.webContents.on('preload-error', (_event, preloadPath, error) => {
      console.error('[Spotlight] preload-error', preloadPath, error)
      this.reportFatalError('preload-error')
    })

    this.win.webContents.on('render-process-gone', (_event, details) => {
      console.error('[Spotlight] render-process-gone', details)
      this.reportFatalError('render-process-gone')
    })

    this.win.on('closed', () => {
      this.cleanupListeners()
      this.disposed = true
      this.lastState = null
      this.shouldBeVisible = false
      for (const listener of [...this.closedListeners]) {
        listener()
      }
      this.closedListeners.clear()
      this.fatalErrorListeners.clear()
    })
  }

  isAlive(): boolean {
    return !this.disposed && !this.win.isDestroyed()
  }

  prepare(): void {
    if (!this.isAlive()) return
    this.applyBounds()
  }

  show(): void {
    if (!this.isAlive()) return
    this.shouldBeVisible = true
    if (!this.readyToShow) return
    this.showNow()
  }

  sendState(payload: SpotlightStatePayload): void {
    if (!this.isAlive() || this.win.webContents.isDestroyed()) return
    this.lastState = payload
    if (this.loaded || this.ready) {
      this.flushState()
    }
  }

  handleRendererReady(): void {
    if (!this.isAlive() || this.win.webContents.isDestroyed()) return
    this.ready = true
    this.flushState()
  }

  syncBounds(): void {
    this.applyBounds()
  }

  raiseAbove(): void {
    if (!this.isAlive()) return
    if (process.platform === 'darwin') {
      this.win.setAlwaysOnTop(true, 'status', 11)
    } else if (typeof this.win.moveTop === 'function') {
      this.win.moveTop()
    }
  }

  onClosed(callback: () => void): void {
    if (!this.isAlive()) {
      callback()
      return
    }
    this.closedListeners.add(callback)
  }

  onFatalError(callback: (reason: string) => void): void {
    if (this.disposed) return
    if (this.pendingFatalError !== null) {
      const reason = this.pendingFatalError
      this.pendingFatalError = null
      callback(reason)
      return
    }
    this.fatalErrorListeners.add(callback)
  }

  destroy(): void {
    if (this.disposed) return
    this.disposed = true
    this.lastState = null
    this.shouldBeVisible = false
    this.cleanupListeners()
    if (!this.win.isDestroyed()) {
      this.win.destroy()
    }
    for (const listener of [...this.closedListeners]) {
      listener()
    }
    this.closedListeners.clear()
    this.fatalErrorListeners.clear()
  }

  private showNow(): void {
    if (!this.isAlive()) return
    this.applyBounds()
    if (process.platform === 'win32') {
      this.win.webContents.setBackgroundThrottling?.(false)
    }
    this.win.showInactive()
    if (process.platform === 'win32') {
      this.win.webContents.invalidate?.()
    }
    this.raiseAbove()
  }

  private flushState(): void {
    if (!this.isAlive() || this.win.webContents.isDestroyed() || !this.lastState) return
    this.win.webContents.send(IPC.spotlightState, this.lastState)
  }

  private reportFatalError(reason: string): void {
    if (this.disposed || this.fatalReported) return
    this.fatalReported = true
    if (this.fatalErrorListeners.size === 0) {
      this.pendingFatalError = reason
      return
    }
    for (const listener of [...this.fatalErrorListeners]) {
      listener(reason)
    }
  }

  private applyBounds(): void {
    if (!this.isAlive()) return
    const next = spotlightBounds()
    const current = this.win.getBounds()
    if (
      current.x !== next.x ||
      current.y !== next.y ||
      current.width !== next.width ||
      current.height !== next.height
    ) {
      this.win.setBounds(next)
    }
  }

  private cleanupListeners(): void {
    screen.removeListener('display-metrics-changed', this.onDisplayMetricsChanged)
    screen.removeListener('display-added', this.onDisplayMetricsChanged)
    screen.removeListener('display-removed', this.onDisplayMetricsChanged)
  }
}

export function createSpotlightWindow(
  win?: BrowserWindow,
  options?: SpotlightWindowOptions
): SpotlightWindow {
  return new SpotlightWindow(win, options)
}
