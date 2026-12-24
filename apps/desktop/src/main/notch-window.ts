import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import {
  IPC,
  type NotchCancelPayload,
  type NotchInteractiveRegion,
  type NotchPointerPayload,
  type NotchStartPayload,
  type NotchStatePayload,
  type NotchStopPayload
} from '../shared/types'
import { pointInInteractiveRegion, type ScreenBounds } from './interactive-region'
import type { NotchPresenter } from './notch-controller'
import { WINDOW_PARTITIONS, attachLockedZoom } from './window-zoom'

export const NOTCH_WIDTH = 720
export const NOTCH_HEIGHT = 300
export const NOTCH_RESULTS_HEIGHT = 800
/** Breathing room below the measured content before the window edge. */
export const NOTCH_CONTENT_MARGIN = 12

/**
 * Click-through overlays cannot trust forwarded mouse events alone: Electron
 * stops forwarding while an elevated window has focus. A small cursor poll is
 * the standard fallback and keeps the window inert everywhere except the card.
 */
const INTERACTION_POLL_MS = 50

function createRestingIdleState(): NotchStatePayload {
  return {
    phase: 'idle',
    transcript: null,
    message: null,
    at: Date.now()
  }
}

export function notchBounds(
  height: number = NOTCH_HEIGHT,
  targetDisplay?: Electron.Display
): { x: number; y: number; width: number; height: number } {
  const display = targetDisplay ?? screen.getPrimaryDisplay()
  const scale = display.scaleFactor || 1
  const roundToDeviceDip = (v: number) => Math.round(Math.round(v * scale) / scale)
  return {
    x: roundToDeviceDip(display.bounds.x + (display.bounds.width - NOTCH_WIDTH) / 2),
    y: roundToDeviceDip(display.bounds.y),
    width: NOTCH_WIDTH,
    height: Math.min(height, display.bounds.height)
  }
}

export function createNotchWindow(): BrowserWindow {
  const bounds = notchBounds()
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
    focusable: true,
    hasShadow: false,
    fullscreenable: false,
    enableLargerThanScreen: true,
    acceptFirstMouse: true,
    hiddenInMissionControl: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      partition: WINDOW_PARTITIONS.notch,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })
  attachLockedZoom(win.webContents)

  if (process.platform === 'win32') {
    win.setIgnoreMouseEvents(true)
  } else {
    win.setIgnoreMouseEvents(true, { forward: true })
  }

  if (process.platform === 'darwin') {
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setFullScreenable(false)
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  } else if (process.platform === 'win32') {
    win.setAlwaysOnTop(true, 'screen-saver')
  } else {
    win.setAlwaysOnTop(true, 'screen-saver')
  }
  win.setSkipTaskbar(true)

  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  if (rendererUrl) {
    void win.loadURL(`${rendererUrl.replace(/\/+$/, '')}/notch.html`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/notch.html'))
  }

  return win
}

/**
 * Adapts the notch BrowserWindow to the controller. The window is created at
 * startup and kept hidden so the microphone and renderer are already warm on
 * the first hold. It is only ever shown with `showInactive()`.
 */
export class NotchWindowPresenter implements NotchPresenter {
  private readonly win: BrowserWindow
  private ready = false
  private pendingStart: NotchStartPayload | null = null
  private lastState: NotchStatePayload | null = null
  private inputEnabled = false
  private speechActive = false
  private contentHeight = NOTCH_HEIGHT
  private disposed = false
  private interactive = false
  private restingEnabled = false
  private interactiveRegion: NotchInteractiveRegion | null = null
  private lastPointerPayload: NotchPointerPayload | null = null
  private interactionTimer: NodeJS.Timeout | null = null
  private readonly onDisplayMetricsChanged: () => void

  constructor(win: BrowserWindow) {
    this.win = win
    this.onDisplayMetricsChanged = () => this.reposition(screen.getPrimaryDisplay())

    screen.on?.('display-metrics-changed', this.onDisplayMetricsChanged)
    screen.on?.('display-added', this.onDisplayMetricsChanged)
    screen.on?.('display-removed', this.onDisplayMetricsChanged)

    win.webContents.on('did-start-loading', () => {
      this.ready = false
      this.clearInteraction()
    })
    win.webContents.on('render-process-gone', () => {
      this.ready = false
      this.clearInteraction()
    })
    win.on('closed', () => {
      this.disposed = true
    })
  }

  handleReady(): void {
    this.ready = true
    if (this.pendingStart !== null) {
      this.send(IPC.notchStart, this.pendingStart)
      this.pendingStart = null
    }
    if (this.lastState) {
      this.send(IPC.notchState, this.lastState)
      this.applyInputEnabled(this.shouldEnableInput(this.lastState))
      return
    }
    if (this.restingEnabled && this.pendingStart === null) {
      this.ensureRestingIdleVisible()
    }
  }

  setRestingEnabled(enabled: boolean): void {
    const next = Boolean(enabled)
    if (this.restingEnabled === next) return
    this.restingEnabled = next
    if (this.disposed || this.win.isDestroyed()) return
    const isIdleOrEmpty = !this.lastState || this.lastState.phase === 'idle'
    if (next) {
      if (isIdleOrEmpty && this.ready && this.pendingStart === null) {
        this.ensureRestingIdleVisible()
      } else {
        this.applyInputEnabled(this.shouldEnableInput(this.lastState))
      }
      return
    }
    if (isIdleOrEmpty && this.pendingStart === null) {
      this.hide()
    } else {
      this.applyInputEnabled(this.shouldEnableInput(this.lastState))
    }
  }

  private ensureShownInactive(): void {
    if (this.disposed || this.win.isDestroyed()) return
    if (!this.win.isVisible()) {
      this.win.showInactive()
    }
    if (typeof this.win.moveTop === 'function') {
      this.win.moveTop()
    }
    if (typeof this.win.setAlwaysOnTop === 'function') {
      this.win.setAlwaysOnTop(true, 'screen-saver')
    }
  }

  private ensureRestingIdleVisible(): void {
    if (this.disposed || this.win.isDestroyed()) return
    this.speechActive = false
    this.contentHeight = NOTCH_HEIGHT
    this.applyBounds()
    const idleState = createRestingIdleState()
    this.lastState = idleState
    this.interactive = false
    this.setIgnoreMouseEvents(true)
    this.ensureShownInactive()
    this.send(IPC.notchState, idleState)
    this.applyInputEnabled(this.shouldEnableInput(idleState))
  }

  collapseToIdle(): void {
    if (this.disposed || this.win.isDestroyed()) return
    if (!this.restingEnabled) {
      this.hide()
      return
    }
    this.speechActive = false
    this.contentHeight = NOTCH_HEIGHT
    this.applyBounds()
    this.lastPointerPayload = null
    if (this.win.isFocused()) {
      this.win.blur()
    }
    if (process.platform !== 'win32' && typeof this.win.setFocusable === 'function') {
      this.win.setFocusable(false)
    }
    const idleState = createRestingIdleState()
    this.lastState = idleState
    this.ensureShownInactive()
    this.send(IPC.notchCollapse)
    this.send(IPC.notchState, idleState)
    this.applyInputEnabled(this.shouldEnableInput(idleState))
  }

  show(): void {
    if (this.disposed || this.win.isDestroyed()) return
    this.contentHeight = NOTCH_HEIGHT
    this.applyBounds()
    this.clearInteraction()
    this.send(IPC.notchShow)
    this.win.showInactive()
    if (typeof this.win.moveTop === 'function') {
      this.win.moveTop()
    }
    if (typeof this.win.setAlwaysOnTop === 'function') {
      this.win.setAlwaysOnTop(true, 'screen-saver')
    }
  }

  reposition(targetDisplay?: Electron.Display): void {
    this.applyBounds(targetDisplay ?? screen.getPrimaryDisplay())
    if (this.win.isVisible()) {
      if (typeof this.win.moveTop === 'function') {
        this.win.moveTop()
      }
      if (typeof this.win.setAlwaysOnTop === 'function') {
        this.win.setAlwaysOnTop(true, 'screen-saver')
      }
    }
  }

  hide(): void {
    if (this.disposed || this.win.isDestroyed()) return
    this.clearInteraction()
    this.inputEnabled = false
    this.speechActive = false
    this.contentHeight = NOTCH_HEIGHT
    this.applyBounds()
    this.lastState = null
    this.send(IPC.notchHide)
    if (this.win.isFocused()) {
      this.win.blur()
    }
    this.win.hide()
  }

  dismissWithAnimation(): void {
    if (this.disposed || this.win.isDestroyed()) return
    this.send(IPC.notchDismiss)
  }

  setSpeechActive(active: boolean): void {
    if (this.disposed || this.win.isDestroyed()) return
    if (this.speechActive === active) return
    this.speechActive = active
    this.applyInputEnabled(this.shouldEnableInput(this.lastState))
  }

  setKeyboardFocusable(focusable: boolean): void {
    if (this.disposed || this.win.isDestroyed()) return
    if (focusable) {
      if (!this.win.isVisible()) {
        this.win.show()
      }
      this.setIgnoreMouseEvents(false)
      this.win.setFocusable(true)
      this.win.focus()
      this.win.setSkipTaskbar(true)
      if (typeof this.win.moveTop === 'function') {
        this.win.moveTop()
      }
      if (typeof this.win.setAlwaysOnTop === 'function') {
        this.win.setAlwaysOnTop(true, 'screen-saver')
      }
    } else {
      if (this.win.isFocused()) {
        this.win.blur()
      }
      if (process.platform !== 'win32' && typeof this.win.setFocusable === 'function') {
        this.win.setFocusable(false)
      }
      this.syncPointer()
    }
  }

  isPointInside(screenX: number, screenY: number): boolean {
    if (
      this.disposed ||
      this.win.isDestroyed() ||
      !this.win.isVisible() ||
      this.interactiveRegion === null
    ) {
      return false
    }
    const content: ScreenBounds =
      typeof this.win.getContentBounds === 'function'
        ? this.win.getContentBounds()
        : this.win.getBounds()
    return pointInInteractiveRegion(
      { x: screenX, y: screenY },
      content,
      this.interactiveRegion
    )
  }

  /**
   * The notch is click-through by default. This is the only place that hands
   * mouse input to the window, and it does so only for the visible card.
   */
  setInteractive(interactive: boolean): void {
    if (this.disposed || this.win.isDestroyed()) return
    const next = interactive && this.win.isVisible()
    if (next === this.interactive) return
    this.interactive = next
    this.setIgnoreMouseEvents(!next)
    if (next) {
      if (typeof this.win.moveTop === 'function') {
        this.win.moveTop()
      }
      if (typeof this.win.setAlwaysOnTop === 'function') {
        this.win.setAlwaysOnTop(true, 'screen-saver')
      }
    }
  }

  private setIgnoreMouseEvents(ignore: boolean): void {
    if (process.platform === 'win32') {
      this.win.setIgnoreMouseEvents(ignore)
    } else {
      if (ignore) {
        this.win.setIgnoreMouseEvents(true, { forward: true })
      } else {
        this.win.setIgnoreMouseEvents(false)
      }
    }
  }

  /**
   * The renderer reports the visible content rectangle after layout. The
   * window grows to fit readable answer text (clamped to the results height)
   * instead of assuming every result needs the full tall card.
   */
  setRegion(region: NotchInteractiveRegion | null): void {
    this.interactiveRegion = region
    if (region === null) {
      // Keep the current height: the renderer briefly clears its region while
      // re-laying out, and resetting here would make the window flicker.
      // show(), hide(), startSession(), and cancelSession() own the reset.
      this.stopInteractionPolling()
      this.setInteractive(false)
      return
    }

    const bottom = Math.max(
      region.top + region.height,
      region.windowHeight ?? 0,
      ...(region.extraRects ?? []).map((rect) => rect.top + rect.height)
    )
    const next = Math.max(
      NOTCH_HEIGHT,
      Math.min(
        NOTCH_RESULTS_HEIGHT,
        Math.ceil(bottom + NOTCH_CONTENT_MARGIN)
      )
    )
    if (next !== this.contentHeight) {
      this.contentHeight = next
      this.applyBounds()
    }

    if (this.inputEnabled && this.win.isVisible()) {
      this.startInteractionPolling()
      this.syncPointer()
    }
  }

  startSession(
    sessionId: number,
    options?: { handsFree?: boolean; skipSound?: boolean }
  ): void {
    this.lastState = null
    this.inputEnabled = false
    this.speechActive = false
    this.contentHeight = NOTCH_HEIGHT
    this.clearInteraction()
    this.applyBounds()
    const payload: NotchStartPayload = {
      sessionId,
      ...(options?.handsFree !== undefined ? { handsFree: options.handsFree } : {}),
      ...(options?.skipSound !== undefined ? { skipSound: options.skipSound } : {})
    }
    this.pendingStart = payload
    if (this.ready) {
      this.send(IPC.notchStart, payload)
      this.pendingStart = null
    }
  }

  stopSession(options?: NotchStopPayload): void {
    if (options && (options.handsFree !== undefined || options.skipSound !== undefined)) {
      this.send(IPC.notchStop, options)
    } else {
      this.send(IPC.notchStop)
    }
  }

  cancelSession(options?: NotchCancelPayload): void {
    this.lastState = null
    this.inputEnabled = false
    this.speechActive = false
    this.contentHeight = NOTCH_HEIGHT
    this.clearInteraction()
    this.applyBounds()
    this.pendingStart = null
    if (options && (options.handsFree !== undefined || options.skipSound !== undefined)) {
      this.send(IPC.notchCancel, options)
    } else {
      this.send(IPC.notchCancel)
    }
  }

  focusInput(): void {
    this.send(IPC.notchFocusInput)
  }

  sendTimeLimitWarning(remainingSeconds: number): void {
    this.send(IPC.notchTimeLimitWarning, { remainingSeconds })
  }

  sendAutoEnded(): void {
    this.send(IPC.notchAutoEnded)
  }

  update(state: NotchStatePayload): void {
    this.lastState = state
    this.send(IPC.notchState, state)
    this.applyInputEnabled(this.shouldEnableInput(state))
  }

  shouldEnableInput(state: NotchStatePayload | null): boolean {
    if (this.speechActive) return true
    if (!state) return false
    return (
      (state.phase === 'idle' && this.restingEnabled) ||
      (state.phase === 'listening' && state.handsFree === true) ||
      state.phase === 'processing' ||
      state.phase === 'acting' ||
      state.phase === 'result' ||
      state.phase === 'error' ||
      state.card != null ||
      Array.isArray(state.results) ||
      state.decision != null ||
      Boolean(state.spoken)
    )
  }

  private applyInputEnabled(inputEnabled: boolean): void {
    if (inputEnabled === this.inputEnabled) return
    this.inputEnabled = inputEnabled
    if (inputEnabled) {
      this.startInteractionPolling()
      if (this.interactiveRegion !== null && this.win.isVisible()) {
        this.syncPointer()
      }
    } else {
      this.clearInteraction()
    }
  }

  dispose(): void {
    this.disposed = true
    this.stopInteractionPolling()
    screen.removeListener?.('display-metrics-changed', this.onDisplayMetricsChanged)
    screen.removeListener?.('display-added', this.onDisplayMetricsChanged)
    screen.removeListener?.('display-removed', this.onDisplayMetricsChanged)
    if (!this.win.isDestroyed()) this.win.destroy()
  }

  private clearInteraction(): void {
    this.stopInteractionPolling()
    this.interactiveRegion = null
    this.lastPointerPayload = null
    this.setInteractive(false)
  }

  private startInteractionPolling(): void {
    if (this.interactionTimer !== null) return
    this.interactionTimer = setInterval(() => this.syncPointer(), INTERACTION_POLL_MS)
    this.syncPointer()
  }

  private stopInteractionPolling(): void {
    if (this.interactionTimer !== null) clearInterval(this.interactionTimer)
    this.interactionTimer = null
  }

  private syncPointer(): void {
    if (
      this.disposed ||
      this.win.isDestroyed() ||
      !this.win.isVisible() ||
      !this.inputEnabled ||
      this.interactiveRegion === null
    ) {
      this.setInteractive(false)
      return
    }
    const content: ScreenBounds =
      typeof this.win.getContentBounds === 'function'
        ? this.win.getContentBounds()
        : this.win.getBounds()
    const cursor = screen.getCursorScreenPoint()
    const isInside = pointInInteractiveRegion(cursor, content, this.interactiveRegion)
    this.setInteractive(isInside)

    if (this.ready) {
      const nextPointer: NotchPointerPayload = {
        inside: isInside,
        x: cursor.x - content.x,
        y: cursor.y - content.y
      }
      const prev = this.lastPointerPayload
      if (
        !prev ||
        prev.inside !== nextPointer.inside ||
        prev.x !== nextPointer.x ||
        prev.y !== nextPointer.y
      ) {
        this.lastPointerPayload = nextPointer
        this.send(IPC.notchPointer, nextPointer)
      }
    }
  }

  private send(channel: string, payload?: unknown): void {
    this.sendToRenderer(channel, payload)
  }

  /** Public entry for one-off sends (e.g. streaming speech) to the notch renderer. */
  sendToRenderer(channel: string, payload?: unknown): void {
    if (!this.ready || this.disposed || this.win.isDestroyed()) return
    if (this.win.webContents.isDestroyed()) return
    if (payload === undefined) {
      this.win.webContents.send(channel)
    } else {
      this.win.webContents.send(channel, payload)
    }
  }

  private applyBounds(targetDisplay?: Electron.Display): void {
    if (this.disposed || this.win.isDestroyed()) return
    const next = notchBounds(this.contentHeight, targetDisplay ?? screen.getPrimaryDisplay())
    const current = this.win.getBounds()
    if (
      current.x !== next.x ||
      current.y !== next.y ||
      current.width !== next.width ||
      current.height !== next.height
    ) {
      this.win.setBounds(next)
    }
    if (this.win.isVisible()) {
      if (typeof this.win.moveTop === 'function') {
        this.win.moveTop()
      }
      if (typeof this.win.setAlwaysOnTop === 'function') {
        this.win.setAlwaysOnTop(true, 'screen-saver')
      }
    }
  }
}
