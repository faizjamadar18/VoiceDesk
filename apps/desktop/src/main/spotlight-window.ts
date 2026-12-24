import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import { IPC, type SpotlightStatePayload } from '../shared/types'
import type { SpotlightWindowLike } from './spotlight-controller'
import { WINDOW_PARTITIONS, attachLockedZoom } from './window-zoom'

function spotlightBounds(): { x: number; y: number; width: number; height: number } {
  const display = screen.getPrimaryDisplay()
  return {
    x: display.bounds.x,
    y: display.bounds.y,
    width: display.bounds.width,
    height: display.bounds.height
  }
}

export function createSpotlightBrowserWindow(): BrowserWindow {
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
    hasShadow: false,
    fullscreenable: false,
    enableLargerThanScreen: true,
    autoHideMenuBar: true,
    ...(isMac ? { type: 'panel' as const, focusable: false } : { focusable: true }),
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
    void win.loadURL(`${rendererUrl.replace(/\/+$/, '')}/spotlight.html`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/spotlight.html'))
  }

  return win
}

export class SpotlightWindow implements SpotlightWindowLike {
  readonly win: BrowserWindow
  private disposed = false
  private loaded = false
  private pendingState: SpotlightStatePayload | null = null
  private readonly closedListeners = new Set<() => void>()
  private readonly onDisplayMetricsChanged: () => void

  constructor(win?: BrowserWindow) {
    this.win = win ?? createSpotlightBrowserWindow()
    this.onDisplayMetricsChanged = () => this.applyBounds()

    screen.on('display-metrics-changed', this.onDisplayMetricsChanged)
    screen.on('display-added', this.onDisplayMetricsChanged)
    screen.on('display-removed', this.onDisplayMetricsChanged)

    this.win.webContents.once('did-finish-load', () => {
      if (this.disposed || this.win.isDestroyed()) return
      this.loaded = true
      if (this.pendingState) {
        const next = this.pendingState
        this.pendingState = null
        this.win.webContents.send(IPC.spotlightState, next)
      }
    })

    this.win.on('closed', () => {
      this.cleanupListeners()
      this.disposed = true
      this.pendingState = null
      for (const listener of [...this.closedListeners]) {
        listener()
      }
      this.closedListeners.clear()
    })
  }

  isAlive(): boolean {
    return !this.disposed && !this.win.isDestroyed()
  }

  show(): void {
    if (!this.isAlive()) return
    this.applyBounds()
    this.win.showInactive()
    this.raiseAbove()
  }

  sendState(payload: SpotlightStatePayload): void {
    if (!this.isAlive() || this.win.webContents.isDestroyed()) return
    if (!this.loaded) {
      this.pendingState = payload
      return
    }
    this.win.webContents.send(IPC.spotlightState, payload)
  }

  raiseAbove(): void {
    if (!this.isAlive()) return
    if (process.platform === 'darwin') {
      this.win.setAlwaysOnTop(true, 'status', 11)
    } else if (typeof this.win.setAlwaysOnTop === 'function') {
      this.win.setAlwaysOnTop(true, 'screen-saver')
      if (typeof this.win.moveTop === 'function') {
        this.win.moveTop()
      }
    }
  }

  onClosed(callback: () => void): void {
    if (!this.isAlive()) {
      callback()
      return
    }
    this.closedListeners.add(callback)
  }

  destroy(): void {
    if (this.disposed) return
    this.disposed = true
    this.pendingState = null
    this.cleanupListeners()
    if (!this.win.isDestroyed()) {
      this.win.destroy()
    }
    for (const listener of [...this.closedListeners]) {
      listener()
    }
    this.closedListeners.clear()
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

export function createSpotlightWindow(win?: BrowserWindow): SpotlightWindow {
  return new SpotlightWindow(win)
}
