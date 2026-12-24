import { BrowserWindow, ipcMain, type IpcMainEvent } from 'electron'
import { join } from 'node:path'
import {
  SCREEN_OVERLAY_IPC,
  type ScreenOverlayGestureCaptureRequest,
  type ScreenOverlayGestureCaptured,
  type ScreenOverlayGestureDetected,
  type ScreenOverlayGestureReject,
  type ScreenOverlayPoint,
  type ScreenOverlayStart
} from '../shared/types'
import type {
  ScreenOverlayController,
  ScreenOverlayShowOptions,
  ScreenRect
} from './screen-service'
import { WINDOW_PARTITIONS, attachLockedZoom } from './window-zoom'

export const GESTURE_CAPTURE_TIMEOUT_MS = 4_000

interface FinishWaiter {
  resolve: () => void
  reject: (error: Error) => void
}

interface ComposeWaiter {
  resolve: (image: Uint8Array) => void
  reject: (error: Error) => void
}

interface GestureCaptureWaiter {
  resolve: (captured: ScreenOverlayGestureCaptured) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

function boundsMatch(a: ScreenRect, b: ScreenRect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height
}

function toBytes(value: unknown): Uint8Array | null {
  if (value instanceof Uint8Array) return new Uint8Array(value)
  if (value instanceof ArrayBuffer) return new Uint8Array(value)
  return null
}

function errorText(value: unknown, fallback: string): string {
  if (typeof value === 'object' && value !== null) {
    const message = (value as { message?: unknown }).message
    if (typeof message === 'string' && message.trim()) return message
  }
  return fallback
}

export function createOverlayWindow(): BrowserWindow {
  const win = new BrowserWindow({
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    hasShadow: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/overlay.js'),
      partition: WINDOW_PARTITIONS.overlay,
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
  win.setAlwaysOnTop(true, 'screen-saver')
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setSkipTaskbar(true)

  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  if (rendererUrl) {
    void win.loadURL(`${rendererUrl.replace(/\/+$/, '')}/overlay.html`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/overlay.html'))
  }

  return win
}

/**
 * Adapts the overlay BrowserWindow to the pure screen service. The window is
 * created warm at startup and only shown while a hold is live. Finish and
 * compose calls stay pending until the renderer has processed all points, with
 * the service applying the hard timeouts.
 */
export class OverlayWindowPresenter implements ScreenOverlayController {
  private readonly win: BrowserWindow
  private ready = false
  private disposed = false
  private pendingStart: ScreenOverlayStart | null = null
  private pendingPoints: ScreenOverlayPoint[] = []
  private pendingPointerDown: boolean | null = null
  private finishWaiter: FinishWaiter | null = null
  private composeWaiter: ComposeWaiter | null = null
  private readonly readyListeners = new Set<() => void>()
  private readonly strokeStartedListeners = new Set<() => void>()
  private readonly gestureListeners = new Set<
    (gesture: ScreenOverlayGestureDetected) => void
  >()
  private readonly gestureCaptureWaiters = new Map<number, GestureCaptureWaiter>()

  private readonly handleReady = (): void => {
    if (this.disposed) return
    this.ready = true
    const start = this.pendingStart
    if (start) {
      this.pendingStart = null
      this.send(SCREEN_OVERLAY_IPC.start, start)
      for (const point of this.pendingPoints) {
        this.send(SCREEN_OVERLAY_IPC.point, point)
      }
      this.pendingPoints = []
      if (this.pendingPointerDown !== null) {
        this.send(SCREEN_OVERLAY_IPC.setPointerDown, this.pendingPointerDown)
      }
    }
    for (const listener of [...this.readyListeners]) {
      try {
        listener()
      } catch (error) {
        console.error('[overlay] ready listener failed', error)
      }
    }
  }

  private readonly handlePageTitleUpdated = (
    event: { preventDefault?: () => void } | undefined,
    title: string
  ): void => {
    if (this.disposed || this.win.isDestroyed()) return
    if (typeof title !== 'string' || !title.startsWith('stroke:')) return
    event?.preventDefault?.()
    for (const listener of [...this.strokeStartedListeners]) {
      try {
        listener()
      } catch (error) {
        console.error('[overlay] stroke listener failed', error)
      }
    }
  }

  /**
   * The renderer also reports readiness, but a fast cached load can finish
   * before that message is observed. The load event is the authoritative
   * fallback: module scripts and their subscriptions have run by then.
   */
  private readonly handleDidFinishLoad = (): void => {
    this.handleReady()
  }

  private readonly handleFinishAck = (): void => {
    const waiter = this.finishWaiter
    this.finishWaiter = null
    waiter?.resolve()
  }

  private readonly handleComposed = (_event: IpcMainEvent, payload: unknown): void => {
    const image = toBytes(payload)
    if (!image || image.length === 0) {
      this.rejectCompose(new Error('The overlay returned an empty annotated image.'))
      return
    }
    const waiter = this.composeWaiter
    this.composeWaiter = null
    waiter?.resolve(image)
  }

  private readonly handleComposeError = (_event: IpcMainEvent, payload: unknown): void => {
    this.rejectCompose(
      new Error(errorText(payload, 'The overlay could not annotate the screenshot.'))
    )
  }

  private readonly handleGestureDetected = (
    _event: IpcMainEvent,
    payload: unknown
  ): void => {
    if (this.disposed || this.win.isDestroyed()) return
    if (!payload || typeof payload !== 'object') return
    const gesture = payload as ScreenOverlayGestureDetected
    if (!Number.isFinite(gesture.seq)) return
    for (const listener of [...this.gestureListeners]) {
      try {
        listener(gesture)
      } catch (error) {
        console.error('[overlay] gesture listener failed', error)
      }
    }
  }

  private readonly handleGestureCaptured = (
    _event: IpcMainEvent,
    payload: unknown
  ): void => {
    if (!payload || typeof payload !== 'object') return
    const candidate = payload as ScreenOverlayGestureCaptured
    const waiter = this.gestureCaptureWaiters.get(candidate.seq)
    if (!waiter) return
    this.gestureCaptureWaiters.delete(candidate.seq)
    clearTimeout(waiter.timer)

    const bytes = toBytes(candidate.full)
    if (!bytes || bytes.length === 0) {
      waiter.reject(new Error('The overlay returned an empty gesture screenshot.'))
      return
    }
    waiter.resolve({
      seq: candidate.seq,
      full: bytes,
      thumbDataUrl:
        typeof candidate.thumbDataUrl === 'string' ? candidate.thumbDataUrl : '',
      capturedAtMs:
        typeof candidate.capturedAtMs === 'number' ? candidate.capturedAtMs : Date.now()
    })
  }

  private readonly handleGestureCaptureError = (
    _event: IpcMainEvent,
    payload: unknown
  ): void => {
    if (!payload || typeof payload !== 'object') return
    const seq = (payload as { seq?: unknown }).seq
    if (typeof seq !== 'number') return
    const waiter = this.gestureCaptureWaiters.get(seq)
    if (!waiter) return
    this.gestureCaptureWaiters.delete(seq)
    clearTimeout(waiter.timer)
    waiter.reject(
      new Error(errorText(payload, 'The overlay could not composite the gesture crop.'))
    )
  }

  private readonly handleLoadStart = (): void => {
    this.ready = false
    this.pendingStart = null
    this.pendingPoints = []
    this.rejectFinish(new Error('The screen overlay reloaded.'))
    this.rejectCompose(new Error('The screen overlay reloaded.'))
    this.rejectAllGestureCaptures(new Error('The screen overlay reloaded.'))
  }

  private readonly handleGone = (): void => {
    this.ready = false
    this.pendingStart = null
    this.pendingPoints = []
    this.rejectFinish(new Error('The screen overlay stopped unexpectedly.'))
    this.rejectCompose(new Error('The screen overlay stopped unexpectedly.'))
    this.rejectAllGestureCaptures(new Error('The screen overlay stopped unexpectedly.'))
  }

  private readonly handleClosed = (): void => {
    this.disposed = true
    this.rejectFinish(new Error('The screen overlay was closed.'))
    this.rejectCompose(new Error('The screen overlay was closed.'))
    this.rejectAllGestureCaptures(new Error('The screen overlay was closed.'))
  }

  constructor(win: BrowserWindow) {
    this.win = win

    ipcMain.on(SCREEN_OVERLAY_IPC.ready, this.handleReady)
    ipcMain.on(SCREEN_OVERLAY_IPC.finishAck, this.handleFinishAck)
    ipcMain.on(SCREEN_OVERLAY_IPC.composed, this.handleComposed)
    ipcMain.on(SCREEN_OVERLAY_IPC.composeError, this.handleComposeError)
    ipcMain.on(SCREEN_OVERLAY_IPC.gestureDetected, this.handleGestureDetected)
    ipcMain.on(SCREEN_OVERLAY_IPC.gestureCaptured, this.handleGestureCaptured)
    ipcMain.on(SCREEN_OVERLAY_IPC.gestureCaptureError, this.handleGestureCaptureError)
    win.webContents.on('did-start-loading', this.handleLoadStart)
    win.webContents.on('did-finish-load', this.handleDidFinishLoad)
    win.webContents.on('render-process-gone', this.handleGone)
    win.on('page-title-updated', this.handlePageTitleUpdated)
    win.on('closed', this.handleClosed)
  }

  isReady(): boolean {
    return this.ready
  }

  onReady(callback: () => void): () => void {
    this.readyListeners.add(callback)
    return () => {
      this.readyListeners.delete(callback)
    }
  }

  onStrokeStarted(callback: () => void): () => void {
    this.strokeStartedListeners.add(callback)
    return () => {
      this.strokeStartedListeners.delete(callback)
    }
  }

  fitBounds(bounds: ScreenRect): void {
    this.applyBounds(bounds)
  }

  show(
    bounds: ScreenRect,
    initialCursor?: ScreenOverlayPoint,
    options?: ScreenOverlayShowOptions
  ): void {
    if (this.disposed || this.win.isDestroyed()) return
    this.applyBounds(bounds)
    this.pendingPoints = []
    const start: ScreenOverlayStart = {
      width: Math.max(1, Math.round(bounds.width)),
      height: Math.max(1, Math.round(bounds.height)),
      cursor: initialCursor,
      tagText: options?.tagText ?? 'Point to show VoiceDesk',
      gestures: options?.gestures ?? false
    }
    this.pendingStart = start
    if (this.ready) {
      this.pendingStart = null
      this.send(SCREEN_OVERLAY_IPC.start, start)
      if (this.pendingPointerDown !== null) {
        this.send(SCREEN_OVERLAY_IPC.setPointerDown, this.pendingPointerDown)
      }
    }
    this.win.setAlwaysOnTop(true, 'screen-saver')
    this.win.showInactive()
    if (process.platform === 'win32') {
      this.win.moveTop?.()
      this.win.webContents.invalidate?.()
    }
  }

  hide(): void {
    this.pendingPointerDown = null
    if (this.disposed || this.win.isDestroyed()) return
    this.win.hide()
  }

  reveal(): void {
    if (this.disposed || this.win.isDestroyed()) return
    this.win.setAlwaysOnTop(true, 'screen-saver')
    this.win.showInactive()
    if (process.platform === 'win32') {
      this.win.moveTop?.()
      this.win.webContents.invalidate?.()
    }
  }

  setGestures(enabled: boolean): void {
    if (this.disposed || this.win.isDestroyed()) return
    if (!this.ready) {
      if (this.pendingStart) {
        this.pendingStart.gestures = Boolean(enabled)
      }
      return
    }
    this.send(SCREEN_OVERLAY_IPC.setGestures, Boolean(enabled))
  }

  setPointerDown(down: boolean): void {
    const next = Boolean(down)
    this.pendingPointerDown = next
    if (this.disposed || this.win.isDestroyed() || !this.ready) return
    this.send(SCREEN_OVERLAY_IPC.setPointerDown, next)
  }

  onGestureDetected(
    callback: (gesture: ScreenOverlayGestureDetected) => void
  ): () => void {
    this.gestureListeners.add(callback)
    return () => {
      this.gestureListeners.delete(callback)
    }
  }

  captureGesture(
    request: ScreenOverlayGestureCaptureRequest
  ): Promise<ScreenOverlayGestureCaptured> {
    return new Promise<ScreenOverlayGestureCaptured>((resolve, reject) => {
      if (this.disposed || this.win.isDestroyed()) {
        reject(new Error('The screen overlay is not available.'))
        return
      }
      if (!this.ready) {
        reject(new Error('The screen overlay is still loading. Try again.'))
        return
      }
      const existing = this.gestureCaptureWaiters.get(request.seq)
      if (existing) {
        clearTimeout(existing.timer)
        existing.reject(new Error('The gesture capture was superseded.'))
      }
      const timer = setTimeout(() => {
        const current = this.gestureCaptureWaiters.get(request.seq)
        if (!current || current.timer !== timer) return
        this.gestureCaptureWaiters.delete(request.seq)
        current.reject(new Error('The gesture screenshot timed out.'))
      }, GESTURE_CAPTURE_TIMEOUT_MS)
      this.gestureCaptureWaiters.set(request.seq, { resolve, reject, timer })
      this.send(SCREEN_OVERLAY_IPC.captureGesture, request)
    })
  }

  rejectGesture(payload: ScreenOverlayGestureReject): void {
    if (this.disposed || this.win.isDestroyed() || !this.ready) return
    this.send(SCREEN_OVERLAY_IPC.rejectGesture, payload)
  }

  setContentProtection(enabled: boolean): boolean {
    if (this.disposed || this.win.isDestroyed()) return false
    try {
      this.win.setContentProtection(enabled)
      return true
    } catch {
      return false
    }
  }

  point(point: ScreenOverlayPoint): void {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) return
    const payload = { x: point.x, y: point.y }
    if (!this.ready) {
      if (this.pendingStart) {
        this.pendingPoints.push(payload)
        if (this.pendingPoints.length > 2_400) this.pendingPoints.shift()
      }
      return
    }
    this.send(SCREEN_OVERLAY_IPC.point, payload)
  }

  finish(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      if (this.disposed || this.win.isDestroyed()) {
        reject(new Error('The screen overlay is not available.'))
        return
      }
      if (!this.ready) {
        reject(new Error('The screen overlay is still loading. Try again.'))
        return
      }
      this.rejectFinish(new Error('The screen overlay was asked to finish again.'))
      this.finishWaiter = { resolve, reject }
      this.send(SCREEN_OVERLAY_IPC.finish)
    })
  }

  compose(image: Uint8Array): Promise<Uint8Array> {
    return new Promise<Uint8Array>((resolve, reject) => {
      if (this.disposed || this.win.isDestroyed()) {
        reject(new Error('The screen overlay is not available.'))
        return
      }
      if (!this.ready) {
        reject(new Error('The screen overlay is still loading. Try again.'))
        return
      }
      this.rejectCompose(new Error('The screen overlay was asked to compose again.'))
      this.composeWaiter = { resolve, reject }
      this.send(SCREEN_OVERLAY_IPC.compose, { image })
    })
  }

  cancel(): void {
    this.pendingStart = null
    this.pendingPoints = []
    this.pendingPointerDown = null
    this.rejectFinish(new Error('The screen capture was cancelled.'))
    this.rejectCompose(new Error('The screen capture was cancelled.'))
    this.rejectAllGestureCaptures(new Error('The screen capture was cancelled.'))
    if (this.disposed || this.win.isDestroyed()) return
    this.send(SCREEN_OVERLAY_IPC.cancel)
    this.win.hide()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    ipcMain.removeListener(SCREEN_OVERLAY_IPC.ready, this.handleReady)
    ipcMain.removeListener(SCREEN_OVERLAY_IPC.finishAck, this.handleFinishAck)
    ipcMain.removeListener(SCREEN_OVERLAY_IPC.composed, this.handleComposed)
    ipcMain.removeListener(SCREEN_OVERLAY_IPC.composeError, this.handleComposeError)
    ipcMain.removeListener(
      SCREEN_OVERLAY_IPC.gestureDetected,
      this.handleGestureDetected
    )
    ipcMain.removeListener(
      SCREEN_OVERLAY_IPC.gestureCaptured,
      this.handleGestureCaptured
    )
    ipcMain.removeListener(
      SCREEN_OVERLAY_IPC.gestureCaptureError,
      this.handleGestureCaptureError
    )
    this.readyListeners.clear()
    this.strokeStartedListeners.clear()
    this.gestureListeners.clear()
    if (!this.win.isDestroyed()) {
      this.win.webContents.removeListener('did-start-loading', this.handleLoadStart)
      this.win.webContents.removeListener('did-finish-load', this.handleDidFinishLoad)
      this.win.webContents.removeListener('render-process-gone', this.handleGone)
      this.win.removeListener('page-title-updated', this.handlePageTitleUpdated)
      this.win.removeListener('closed', this.handleClosed)
    }
    this.rejectFinish(new Error('The screen overlay was disposed.'))
    this.rejectCompose(new Error('The screen overlay was disposed.'))
    this.rejectAllGestureCaptures(new Error('The screen overlay was disposed.'))
    if (!this.win.isDestroyed()) this.win.destroy()
  }

  private rejectFinish(error: Error): void {
    const waiter = this.finishWaiter
    this.finishWaiter = null
    waiter?.reject(error)
  }

  private rejectCompose(error: Error): void {
    const waiter = this.composeWaiter
    this.composeWaiter = null
    waiter?.reject(error)
  }

  private rejectAllGestureCaptures(error: Error): void {
    for (const waiter of this.gestureCaptureWaiters.values()) {
      clearTimeout(waiter.timer)
      waiter.reject(error)
    }
    this.gestureCaptureWaiters.clear()
  }

  private send(channel: string, payload?: unknown): void {
    if (!this.ready || this.disposed || this.win.isDestroyed()) return
    if (this.win.webContents.isDestroyed()) return
    if (payload === undefined) {
      this.win.webContents.send(channel)
    } else {
      this.win.webContents.send(channel, payload)
    }
  }

  private applyBounds(bounds: ScreenRect): void {
    if (this.disposed || this.win.isDestroyed()) return
    const target: ScreenRect = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.max(1, Math.round(bounds.width)),
      height: Math.max(1, Math.round(bounds.height))
    }
    if (typeof this.win.getBounds !== 'function') {
      this.win.setBounds(target)
      return
    }
    if (boundsMatch(this.win.getBounds(), target)) return
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      this.win.setBounds(target)
      if (boundsMatch(this.win.getBounds(), target)) return
    }
  }
}
