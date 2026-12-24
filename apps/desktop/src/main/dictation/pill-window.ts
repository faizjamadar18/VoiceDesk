import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import {
  IPC,
  type HandsFreeHintPayload,
  type MicNoticeReason,
  type NotchInteractiveRegion,
  type PillMicNoticePayload,
  type PillMode,
  type PillPointerPayload,
  type PillStatePayload,
  type PillTargetApp,
  type SpaceHandsFreeHintPayload,
  type TimeLimitWarningPayload
} from '../../shared/types'
import { pointInInteractiveRegion, type ScreenBounds } from '../interactive-region'
import { WINDOW_PARTITIONS, attachLockedZoom } from '../window-zoom'

export type { PillMode, PillStatePayload, PillTargetApp }

export const PILL_WIDTH = 460
export const PILL_HEIGHT = 240
export const SUCCESS_AUTO_HIDE_MS = 1200
export const ERROR_AUTO_HIDE_MS = 1500
const PILL_INTERACTION_POLL_MS = 50

// Renderer console levels that are pure dev noise in the happy path; these are
// not forwarded. Anything unrecognised is forwarded so diagnostics are safe.
const QUIET_CONSOLE_LEVELS = new Set(['debug', 'info', 'log'])

export interface PillWindowBounds {
  x: number
  y: number
  width: number
  height: number
}

export function computePillPosition(
  display: Electron.Display,
  width: number = PILL_WIDTH,
  height: number = PILL_HEIGHT
): PillWindowBounds {
  const scale = display.scaleFactor || 1
  const roundToDeviceDip = (v: number): number => Math.round(Math.round(v * scale) / scale)
  const x = roundToDeviceDip(display.workArea.x + (display.workArea.width - width) / 2)
  const y = roundToDeviceDip(display.workArea.y + display.workArea.height - height - 12)
  return { x, y, width, height }
}

export function getActiveDisplay(): Electron.Display {
  try {
    const point = screen.getCursorScreenPoint()
    return screen.getDisplayNearestPoint(point)
  } catch {
    return screen.getPrimaryDisplay()
  }
}

export function createPillWindow(): BrowserWindow {
  const bounds = computePillPosition(getActiveDisplay())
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
    focusable: false,
    hasShadow: false,
    fullscreenable: false,
    enableLargerThanScreen: true,
    acceptFirstMouse: true,
    hiddenInMissionControl: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      partition: WINDOW_PARTITIONS.pill,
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
  win.setSkipTaskbar(true)

  const rendererUrl = process.env.ELECTRON_RENDERER_URL
  if (rendererUrl) {
    void win.loadURL(`${rendererUrl.replace(/\/+$/, '')}/pill.html`)
  } else {
    void win.loadFile(join(__dirname, '../renderer/pill.html'))
  }

  return win
}

export interface PillWindowPresenter {
  show(): void
  hide(): void
  update(payload: PillStatePayload): void
  setAudioLevel(level: number): void
  reposition(targetDisplay?: Electron.Display): void
  handleReady(): void
  dispose(): void
  getWindow?(): BrowserWindow | null
  setRegion?(region: NotchInteractiveRegion | null): void
  sendHandsFreeHint?(payload: HandsFreeHintPayload): void
  sendSpaceHandsFreeHint?(payload: SpaceHandsFreeHintPayload): void
  sendTimeLimitWarning?(payload: TimeLimitWarningPayload): void
  sendAutoEnded?(): void
  setMicNotice?(payload: PillMicNoticePayload | null): void
}

export class ElectronPillWindowPresenter implements PillWindowPresenter {
  private readonly win: BrowserWindow
  private ready = false
  private lastState: PillStatePayload | null = null
  private micNotice: PillMicNoticePayload | null = null
  private disposed = false
  private lastConsoleSignature: string | null = null
  private interactive = false
  private interactiveRegion: NotchInteractiveRegion | null = null
  private interactionTimer: NodeJS.Timeout | null = null
  private lastPointerPayload: PillPointerPayload | null = null
  private readonly onDisplayMetricsChanged: () => void

  constructor(win: BrowserWindow) {
    this.win = win
    this.onDisplayMetricsChanged = () => this.reposition(getActiveDisplay())

    screen.on?.('display-metrics-changed', this.onDisplayMetricsChanged)
    screen.on?.('display-added', this.onDisplayMetricsChanged)
    screen.on?.('display-removed', this.onDisplayMetricsChanged)

    win.on?.('ready-to-show', () => {
      this.ensureShownInactive()
    })

    win.webContents.on('did-start-loading', () => {
      this.ready = false
      this.lastPointerPayload = null
      this.clearInteraction()
    })
    win.webContents.on('did-fail-load', (...args: unknown[]) => {
      const [, errorCode, errorDescription, validatedURL] = args
      console.error(
        `[pill] did-fail-load code=${String(errorCode)} desc=${String(errorDescription)} url=${String(validatedURL)}`
      )
    })
    win.webContents.on('preload-error', (...args: unknown[]) => {
      const [, preloadPath, error] = args
      const message = error instanceof Error ? error.message : String(error)
      console.error(`[pill] preload-error path=${String(preloadPath)} error=${message}`)
    })
    win.webContents.on('render-process-gone', (...args: unknown[]) => {
      this.ready = false
      this.lastPointerPayload = null
      this.clearInteraction()
      const details = args[1] as { reason?: unknown } | undefined
      console.error(`[pill] render-process-gone reason=${String(details?.reason ?? 'unknown')}`)
    })
    win.webContents.on('console-message', (...args: unknown[]) => {
      try {
        const details = args.find(
          (arg): arg is { level?: unknown; message?: unknown } =>
            typeof arg === 'object' && arg !== null && 'message' in arg
        )
        if (details) {
          this.logRendererConsole(details.level, details.message)
          return
        }
        // Legacy signature: (event, level, message, line, sourceId)
        const [, level, message] = args
        this.logRendererConsole(level, message)
      } catch {
        // Diagnostics must never break the pill
      }
    })
    win.on('closed', () => {
      this.disposed = true
      this.stopInteractionPolling()
    })
  }

  handleReady(): void {
    this.ready = true
    this.ensureShownInactive()
    this.send(IPC.pillState, this.lastState ?? { mode: 'idle' })
    if (this.micNotice !== null) {
      this.send(IPC.pillMicNotice, this.micNotice)
    }
    if (this.shouldEnablePointer() && this.win.isVisible()) {
      this.startInteractionPolling()
      this.syncPointer()
    }
  }

  getWindow(): BrowserWindow | null {
    return this.disposed || this.win.isDestroyed() ? null : this.win
  }

  show(): void {
    if (this.disposed || this.win.isDestroyed()) return
    this.reposition(getActiveDisplay())
    this.clearInteraction()
    this.send(IPC.pillShow)
    if (!this.win.isVisible()) {
      this.win.showInactive()
    }
    this.raiseTopmost()
  }

  reposition(targetDisplay?: Electron.Display): void {
    if (this.disposed || this.win.isDestroyed()) return
    const display = targetDisplay ?? getActiveDisplay()
    const bounds = computePillPosition(display)
    const current = this.win.getBounds()
    const boundsChanged =
      current.x !== bounds.x ||
      current.y !== bounds.y ||
      current.width !== bounds.width ||
      current.height !== bounds.height
    if (boundsChanged) {
      this.win.setBounds(bounds)
    }
    if (this.win.isVisible() && boundsChanged) {
      this.raiseTopmost()
    }
  }

  hide(): void {
    if (this.disposed || this.win.isDestroyed()) return
    this.clearInteraction()
    this.send(IPC.pillHide)
    this.win.hide()
  }

  update(payload: PillStatePayload): void {
    if (this.disposed || this.win.isDestroyed()) return
    const prevMode = this.lastState?.mode ?? 'idle'
    this.lastState = payload
    if (payload.mode !== 'idle' || prevMode !== 'idle') {
      this.lastPointerPayload = null
    }
    if (this.ready) {
      this.send(IPC.pillState, payload)
    }
    if (this.shouldEnablePointer()) {
      this.startInteractionPolling()
      if (this.win.isVisible()) {
        this.syncPointer()
      }
    } else {
      this.clearInteraction()
    }
  }

  setAudioLevel(level: number): void {
    if (this.disposed || this.win.isDestroyed()) return
    if (this.ready) {
      this.send(IPC.pillAudioWave, level)
    }
  }

  setRegion(region: NotchInteractiveRegion | null): void {
    this.interactiveRegion = region
    if (region === null) {
      this.stopInteractionPolling()
      this.lastPointerPayload = null
      this.setInteractive(false)
      return
    }
    if (this.shouldEnablePointer() && this.win.isVisible()) {
      this.startInteractionPolling()
      this.syncPointer()
    }
  }

  sendHandsFreeHint(payload: HandsFreeHintPayload): void {
    if (this.ready) this.send(IPC.pillHandsFreeHint, payload)
  }

  sendSpaceHandsFreeHint(payload: SpaceHandsFreeHintPayload): void {
    if (this.ready) this.send(IPC.pillSpaceHandsFreeHint, payload)
  }

  sendTimeLimitWarning(payload: TimeLimitWarningPayload): void {
    if (this.ready) this.send(IPC.pillTimeLimitWarning, payload)
  }

  sendAutoEnded(): void {
    if (this.ready) this.send(IPC.pillAutoEnded)
  }

  setMicNotice(payload: PillMicNoticePayload | null): void {
    if (this.disposed || this.win.isDestroyed()) return
    this.micNotice = payload
    if (this.ready) {
      this.send(IPC.pillMicNotice, payload)
    }
    if (this.shouldEnablePointer()) {
      this.startInteractionPolling()
      if (this.win.isVisible()) {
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
  }

  private raiseTopmost(): void {
    if (typeof this.win.moveTop === 'function') {
      this.win.moveTop()
    }
    if (typeof this.win.setAlwaysOnTop === 'function') {
      this.win.setAlwaysOnTop(true, 'screen-saver')
    }
  }

  private ensureShownInactive(): void {
    if (this.disposed || this.win.isDestroyed() || this.win.isVisible()) return
    this.reposition(getActiveDisplay())
    this.setInteractive(false)
    this.win.showInactive()
    this.raiseTopmost()
  }

  private shouldEnablePointer(): boolean {
    if (this.interactiveRegion === null) return false
    if (this.micNotice !== null) return true
    const mode = this.lastState?.mode ?? 'idle'
    if (mode === 'idle') return true
    return mode === 'recording' && this.lastState?.handsFree === true
  }

  private setInteractive(interactive: boolean): void {
    if (this.disposed || this.win.isDestroyed()) return
    const next = interactive && this.win.isVisible()
    if (next === this.interactive) return
    this.interactive = next
    if (process.platform === 'win32') {
      this.win.setIgnoreMouseEvents(!next)
    } else if (!next) {
      this.win.setIgnoreMouseEvents(true, { forward: true })
    } else {
      this.win.setIgnoreMouseEvents(false)
    }
    if (next) {
      this.raiseTopmost()
    }
  }

  private clearInteraction(): void {
    this.stopInteractionPolling()
    this.interactiveRegion = null
    this.lastPointerPayload = null
    this.setInteractive(false)
  }

  private startInteractionPolling(): void {
    if (this.interactionTimer !== null) return
    this.interactionTimer = setInterval(() => this.syncPointer(), PILL_INTERACTION_POLL_MS)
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
      !this.shouldEnablePointer() ||
      this.interactiveRegion === null
    ) {
      this.setInteractive(false)
      return
    }
    if (!this.interactive && (this.lastState?.mode ?? 'idle') === 'idle' && this.micNotice === null) {
      this.reposition(getActiveDisplay())
    }
    const content: ScreenBounds =
      typeof this.win.getContentBounds === 'function'
        ? this.win.getContentBounds()
        : this.win.getBounds()
    const cursor = screen.getCursorScreenPoint()
    const isInside = pointInInteractiveRegion(cursor, content, this.interactiveRegion)
    this.setInteractive(isInside)

    if (this.ready && (this.lastState?.mode ?? 'idle') === 'idle') {
      const nextPointer: PillPointerPayload = {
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
        this.send(IPC.pillPointer, nextPointer)
      }
    }
  }

  /**
   * Forward a renderer console message, skipping quiet dev-noise levels and
   * collapsing an immediately repeated identical message into one line. An
   * unknown or missing level is always forwarded so unexpected payloads are
   * never silently lost.
   */
  private logRendererConsole(level: unknown, message: unknown): void {
    if (typeof level === 'string' && QUIET_CONSOLE_LEVELS.has(level.trim().toLowerCase())) {
      return
    }
    const text = String(message ?? '')
    const signature = `${String(level ?? '')}\u0000${text}`
    if (signature === this.lastConsoleSignature) return
    this.lastConsoleSignature = signature
    console.error(`[pill] console level=${String(level ?? 'log')} ${text}`)
  }

  private send(channel: string, ...args: unknown[]): void {
    if (this.disposed || this.win.isDestroyed()) return
    try {
      this.win.webContents.send(channel, ...args)
    } catch {
      // Renderer destroyed or detached
    }
  }
}

export interface StartRecordingOptions {
  targetApp?: PillTargetApp | null
  handsFree?: boolean
  skipSound?: boolean
}

export class PillWindowController {
  private readonly presenter: PillWindowPresenter
  private state: PillStatePayload = { mode: 'idle' }
  private micNoticeReason: MicNoticeReason | null = null
  private autoHideTimer: NodeJS.Timeout | null = null

  constructor(presenter: PillWindowPresenter) {
    this.presenter = presenter
  }

  getState(): PillStatePayload {
    return this.state
  }

  getWindow(): BrowserWindow | null {
    return this.presenter.getWindow?.() ?? null
  }

  startRecording(options?: StartRecordingOptions): void {
    this.clearAutoHide()
    if (this.micNoticeReason !== null) {
      this.micNoticeReason = null
      this.presenter.setMicNotice?.(null)
    }
    this.state = {
      mode: 'recording',
      targetApp: options?.targetApp ?? null,
      error: null,
      handsFree: Boolean(options?.handsFree),
      ...(options?.skipSound !== undefined ? { skipSound: options.skipSound } : {})
    }
    this.presenter.show()
    this.presenter.update(this.state)
  }

  setHandsFree(handsFree: boolean): void {
    if (this.state.mode !== 'recording') return
    this.state = {
      ...this.state,
      handsFree,
      skipSound: true
    }
    this.presenter.update(this.state)
  }

  setRegion(region: NotchInteractiveRegion | null): void {
    this.presenter.setRegion?.(region)
  }

  setAudioLevel(level: number): void {
    if (this.state.mode === 'recording') {
      this.presenter.setAudioLevel(level)
    }
  }

  /** Push a late-resolved target app to the pill without changing its look. */
  updateTargetApp(targetApp: PillTargetApp | null): void {
    if (this.state.mode === 'idle') return
    this.state = {
      ...this.state,
      targetApp
    }
    this.presenter.update(this.state)
  }

  startTranscribing(): void {
    this.clearAutoHide()
    this.state = {
      ...this.state,
      mode: 'transcribing'
    }
    this.presenter.update(this.state)
  }

  showSuccess(): void {
    this.clearAutoHide()
    this.state = {
      ...this.state,
      mode: 'success'
    }
    this.presenter.update(this.state)
    this.autoHideTimer = setTimeout(() => {
      this.cancel()
    }, SUCCESS_AUTO_HIDE_MS)
  }

  showError(message: string): void {
    this.clearAutoHide()
    this.state = {
      ...this.state,
      mode: 'error',
      error: message
    }
    this.presenter.update(this.state)
    this.autoHideTimer = setTimeout(() => {
      this.cancel()
    }, ERROR_AUTO_HIDE_MS)
  }

  showHandsFreeHint(payload: HandsFreeHintPayload): void {
    this.presenter.sendHandsFreeHint?.(payload)
  }

  showSpaceHandsFreeHint(payload: SpaceHandsFreeHintPayload): void {
    this.presenter.sendSpaceHandsFreeHint?.(payload)
  }

  showTimeLimitWarning(remainingSeconds: number): void {
    this.presenter.sendTimeLimitWarning?.({ remainingSeconds })
  }

  showAutoEnded(): void {
    this.presenter.sendAutoEnded?.()
  }

  showMicNotice(reason: MicNoticeReason): void {
    this.clearAutoHide()
    this.micNoticeReason = reason
    this.state = { mode: 'idle', skipSound: true }
    this.presenter.show()
    this.presenter.update(this.state)
    this.presenter.setMicNotice?.({ reason })
  }

  clearMicNotice(): void {
    if (this.micNoticeReason === null) return
    this.micNoticeReason = null
    this.presenter.setMicNotice?.(null)
  }

  cancel(options?: { skipSound?: boolean }): void {
    this.clearAutoHide()
    this.state = {
      mode: 'idle',
      ...(options?.skipSound !== undefined ? { skipSound: options.skipSound } : {})
    }
    this.presenter.update(this.state)
  }

  private clearAutoHide(): void {
    if (this.autoHideTimer) {
      clearTimeout(this.autoHideTimer)
      this.autoHideTimer = null
    }
  }

  dispose(): void {
    this.clearAutoHide()
    this.presenter.dispose()
  }
}
