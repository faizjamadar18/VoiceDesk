import { BrowserWindow, screen } from 'electron'
import { join } from 'node:path'
import {
  IPC,
  type NotificationBacklogPayload,
  type NotificationBoundsRect,
  type NotificationPayload,
  type NotificationShowPayload,
  type NotificationSpeechPayload
} from '../../shared/types'
import { throttleRendererWhenHidden } from '../startup-tray'
import { WINDOW_PARTITIONS, attachLockedZoom } from '../window-zoom'

export const CARD_TOP_OFFSET = 50
export const NOTIFICATION_STACK_MOTION_MS = 220
export const NOTIFICATION_CARD_WIDTH = 345
export const NOTIFICATION_CARD_CORNER_RADIUS = 22
export const NOTIFICATION_CLOSE_OVERHANG = 14
export const NOTIFICATION_SHADOW_MARGIN = 22
export const NOTIFICATION_WINDOW_WIDTH =
  NOTIFICATION_CARD_WIDTH + 2 * NOTIFICATION_CLOSE_OVERHANG
export const NOTIFICATION_STACK_RESERVE = 22
export const NOTIFICATION_CARD_COMPACT_HEIGHT = 64
export const NOTIFICATION_CARD_MEDIUM_HEIGHT = 80
export const NOTIFICATION_CARD_LARGE_HEIGHT = 96
export const STACK_MAX_LAYERS = 2
export const STACK_INSET_X = 13
export const STACK_OFFSET_Y = 9
export const EXPANDED_MAX_CARDS = 5
export const EXPANDED_CARD_GAP = 8
export const EXPANDED_MORE_ROW_HEIGHT = 26
export const CARD_HOVER_POLL_MS = 40
export const MOUSE_SAFETY_MS = 250
export const MOUSE_SAFETY_MARGIN = 6
export const BOUNDS_VERIFY_DELAYS_MS = [120, 600, 2000] as const

const CONTENT_SMALL = 38
const CONTENT_MEDIUM = 54
const TITLE_CHARS_PER_LINE = 35
const BODY_CHARS_PER_LINE = 42
const LINE_HEIGHT = 17
const OVERDUE_LINE = 2 + LINE_HEIGHT
const FIRST_URL_RE = /https?:\/\/[^\s]+/i

const MESSAGE_PROVIDER_LABELS: Record<string, readonly string[]> = {
  imessage: ['iMessage', 'Messages'],
  slack: ['Slack'],
  gmail: ['Gmail'],
  outlook: ['Outlook'],
  applemail: ['Apple Mail', 'Mail']
}

export interface NotificationPlacement {
  display?: Electron.Display
  topOffset?: number
}

interface ShownGeometry {
  displayId: number
  height: number
  topOffset: number
}

export interface SchedulingNotificationWindowOptions {
  platform?: NodeJS.Platform
  onSurfaceUnavailable?: () => void
  onDidStartLoading?: () => void
}

function messageContextLabel(n: NotificationPayload): string | null {
  const email = n.email
  if (!email) return null
  const source = email.source ?? 'gmail'
  const subject = email.subject.trim()
  if (!subject) {
    return source === 'gmail' || source === 'outlook' || source === 'applemail'
      ? '(no subject)'
      : null
  }
  const providerLabels = MESSAGE_PROVIDER_LABELS[source] ?? []
  const lowerSubject = subject.toLocaleLowerCase()
  for (const label of providerLabels) {
    if (lowerSubject === label.toLocaleLowerCase()) return null
    for (const separator of [' · ', ' • ']) {
      const prefix = `${label}${separator}`
      if (lowerSubject.startsWith(prefix.toLocaleLowerCase())) {
        return subject.slice(prefix.length).trim() || null
      }
    }
  }
  return subject
}

function isOverdue(n: NotificationPayload): boolean {
  return Boolean(n.overdueMs && n.overdueMs >= 60_000)
}

/** Extract the first HTTP(S) URL in `text`, trimming trailing punctuation. */
export function firstUrlInText(text: string): string | null {
  const match = text.match(FIRST_URL_RE)
  if (!match) return null
  return match[0].replace(/[).,;:!?]+$/, '')
}

/** Lift an inline URL out of reminder body text for the card's Open button. */
export function extractReminderLink(body: string): {
  url: string | null
  displayBody: string
} {
  const url = firstUrlInText(body)
  if (!url) return { url: null, displayBody: body }
  const stripped = body
    .replace(url, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/[\s:;,\-—–]+$/, '')
  return { url, displayBody: stripped || url.replace(/^https?:\/\//i, '') }
}

function estimatedTitleLines(text: string): number {
  if (text.length > TITLE_CHARS_PER_LINE * 2) return 3
  return text.length > TITLE_CHARS_PER_LINE ? 2 : 1
}

function reminderBodyLineClamp(overdue: boolean): number {
  return overdue ? 2 : 3
}

function resultBodyLineClamp(body: string): number {
  return body.length > BODY_CHARS_PER_LINE * 2 ? 3 : 2
}

/** Compute the card height (64, 80, or 96 DIP) matching VoiceOS layout rules. */
export function notificationCardHeight(n: NotificationPayload): number {
  if (n.kind === 'monitor_email' || n.kind === 'reply_message') {
    const context = messageContextLabel(n)
    const snippet = n.email?.snippet ?? ''
    const snippetLines = snippet
      ? snippet.length > BODY_CHARS_PER_LINE || /[\r\n]/.test(snippet)
        ? 2
        : 1
      : 0
    const content =
      LINE_HEIGHT + (context ? 1 + 16 : 0) + (snippetLines ? 2 + 16 * snippetLines : 0)
    if (content <= CONTENT_SMALL) return NOTIFICATION_CARD_COMPACT_HEIGHT
    return content <= CONTENT_MEDIUM ? NOTIFICATION_CARD_MEDIUM_HEIGHT : NOTIFICATION_CARD_LARGE_HEIGHT
  }
  if (n.kind === 'integration_suggestion' || n.kind === 'action_result' || n.kind === 'system') {
    if (resultBodyLineClamp(n.body) === 3) return NOTIFICATION_CARD_LARGE_HEIGHT
    return n.body.length > BODY_CHARS_PER_LINE
      ? NOTIFICATION_CARD_MEDIUM_HEIGHT
      : NOTIFICATION_CARD_COMPACT_HEIGHT
  }
  const overdue = isOverdue(n)
  const lines = Math.min(estimatedTitleLines(n.body), reminderBodyLineClamp(overdue))
  const content = lines * LINE_HEIGHT + (overdue ? OVERDUE_LINE : 0)
  if (content <= CONTENT_SMALL) return NOTIFICATION_CARD_COMPACT_HEIGHT
  return content <= CONTENT_MEDIUM ? NOTIFICATION_CARD_MEDIUM_HEIGHT : NOTIFICATION_CARD_LARGE_HEIGHT
}

export function stackLayerCount(backlog: number): number {
  return Math.max(0, Math.min(STACK_MAX_LAYERS, Math.trunc(backlog)))
}

export function notificationWindowHeight(n: NotificationPayload): number {
  return (
    notificationCardHeight(n) +
    NOTIFICATION_CLOSE_OVERHANG +
    NOTIFICATION_SHADOW_MARGIN +
    NOTIFICATION_STACK_RESERVE
  )
}

export function expandedCards(
  front: NotificationPayload,
  waiting: readonly NotificationPayload[]
): NotificationPayload[] {
  return [front, ...waiting].slice(0, EXPANDED_MAX_CARDS)
}

export function expandedLayout(
  front: NotificationPayload,
  waiting: readonly NotificationPayload[]
): { cards: NotificationPayload[]; hidden: number } {
  const cards = expandedCards(front, waiting)
  return { cards, hidden: Math.max(0, 1 + waiting.length - cards.length) }
}

export function expandedWindowHeight(
  cards: readonly NotificationPayload[],
  hidden = 0
): number {
  const content = cards.reduce((total, card) => total + notificationCardHeight(card), 0)
  const gaps = Math.max(0, cards.length - 1) * EXPANDED_CARD_GAP
  const moreRow = hidden > 0 ? EXPANDED_CARD_GAP + EXPANDED_MORE_ROW_HEIGHT : 0
  return content + gaps + moreRow + NOTIFICATION_CLOSE_OVERHANG + NOTIFICATION_SHADOW_MARGIN
}

/** Center the floating notification window horizontally on `display` with DPI-safe integer rounding. */
export function cardBoundsOn(
  display: Electron.Display,
  height: number,
  topOffset: number = CARD_TOP_OFFSET
): Electron.Rectangle {
  const scale = display.scaleFactor || 1
  const roundToDeviceDip = (v: number): number => Math.round(Math.round(v * scale) / scale)
  const x = roundToDeviceDip(
    display.bounds.x + display.bounds.width / 2 - NOTIFICATION_WINDOW_WIDTH / 2
  )
  const y = roundToDeviceDip(display.bounds.y + topOffset - NOTIFICATION_CLOSE_OVERHANG)
  return {
    x,
    y,
    width: NOTIFICATION_WINDOW_WIDTH,
    height: Math.round(height)
  }
}

/** Validate an incoming renderer bounding rectangle in window-local DIP coordinates. */
export function normalizeNotificationBoundsRect(value: unknown): NotificationBoundsRect | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const rec = value as Record<string, unknown>
  const { left, top, right, bottom } = rec
  if (
    typeof left !== 'number' ||
    typeof top !== 'number' ||
    typeof right !== 'number' ||
    typeof bottom !== 'number' ||
    !Number.isFinite(left) ||
    !Number.isFinite(top) ||
    !Number.isFinite(right) ||
    !Number.isFinite(bottom)
  ) {
    return null
  }
  if (right <= left || bottom <= top) return null
  return { left, top, right, bottom }
}

function isOverlayForwardingDisabled(platform: NodeJS.Platform): boolean {
  return platform === 'win32' && process.env.VOICEOS_WIN_FORWARD_HOVER !== '1'
}

/**
 * Manages the frameless, transparent, click-through floating notification
 * `BrowserWindow` lifecycle, positioning, DPI drift re-pinning, and cursor
 * hit-testing.
 */
export class SchedulingNotificationWindow {
  private readonly platform: NodeJS.Platform
  private onSurfaceUnavailable: (() => void) | null
  private readonly onDidStartLoading: (() => void) | null

  private win: BrowserWindow | null = null
  private ready = false
  private mouseCaptured = false
  private shownGeometry: ShownGeometry | null = null
  private shownWaiting: NotificationPayload[] = []
  private shownExpanded = false
  private motionInProgress = false
  private motionTimer: ReturnType<typeof setTimeout> | null = null
  private pendingMotionHeight: number | null = null
  private boundsVerifyTimers: Array<ReturnType<typeof setTimeout>> = []
  private cardHoverRect: NotificationBoundsRect | null = null
  private cardHoverTimer: ReturnType<typeof setInterval> | null = null
  private mouseSafetyTimer: ReturnType<typeof setInterval> | null = null
  private displayMetricsHandler: (() => void) | null = null
  private verifyingBounds = false

  constructor(options: SchedulingNotificationWindowOptions = {}) {
    this.platform = options.platform ?? process.platform
    this.onSurfaceUnavailable = options.onSurfaceUnavailable ?? null
    this.onDidStartLoading = options.onDidStartLoading ?? null
  }

  getWindow(): BrowserWindow | null {
    return this.win && !this.win.isDestroyed() ? this.win : null
  }

  isMouseCaptured(): boolean {
    return this.mouseCaptured
  }

  isSender(webContentsId: number): boolean {
    const win = this.getWindow()
    return win !== null && win.webContents.id === webContentsId
  }

  setSurfaceUnavailableHandler(handler: (() => void) | null): void {
    this.onSurfaceUnavailable = handler
  }

  ensureWindow(): BrowserWindow | null {
    if (this.platform !== 'darwin' && this.platform !== 'win32') {
      return null
    }
    if (!this.win || this.win.isDestroyed()) {
      this.win = this.createWindow()
    }
    return this.win
  }

  handleReady(webContentsId?: number): boolean {
    const win = this.getWindow()
    if (!win) return false
    if (webContentsId !== undefined && win.webContents.id !== webContentsId) {
      return false
    }
    this.ready = true
    return true
  }

  show(payload: NotificationShowPayload, placement?: NotificationPlacement): boolean {
    const win = this.ensureWindow()
    if (!win || !this.ready) return false
    try {
      const advance =
        payload.transition === 'advance' && win.isVisible() && this.shownGeometry !== null
      if (advance) {
        this.beginStackMotion()
      } else {
        this.cancelStackMotion()
      }

      this.shownWaiting = [...payload.waiting]
      this.shownExpanded =
        advance && payload.expanded === true && payload.waiting.length > 0

      const layout = expandedLayout(payload.notification, payload.waiting)
      const height = this.shownExpanded
        ? expandedWindowHeight(layout.cards, layout.hidden)
        : notificationWindowHeight(payload.notification)

      if (advance) {
        this.resizeCard(height, 'advance')
        win.webContents.send(IPC.schedulingNotificationShow, {
          ...payload,
          expanded: this.shownExpanded,
          nativeMaterialAttached: false
        } satisfies NotificationShowPayload)
        return true
      }

      this.shownGeometry = null
      const display = this.positionOnActiveDisplay(win, height, placement)
      this.shownGeometry = {
        displayId: display.id,
        height,
        topOffset: placement?.topOffset ?? CARD_TOP_OFFSET
      }

      win.webContents.send(IPC.schedulingNotificationShow, {
        ...payload,
        nativeMaterialAttached: false
      } satisfies NotificationShowPayload)

      this.clearMouseSafetyTimer()
      win.setIgnoreMouseEvents(true, this.passthroughOptions())
      this.mouseCaptured = false
      win.showInactive()

      if (this.platform === 'win32') {
        win.setAlwaysOnTop(true, 'screen-saver')
        if (typeof win.moveTop === 'function') {
          win.moveTop()
        }
        if (!win.webContents.isDestroyed()) {
          win.webContents.setBackgroundThrottling(false)
        }
      } else if (this.platform === 'darwin') {
        win.setAlwaysOnTop(true, 'status', 7)
      }

      this.verifyShownBounds('post-show')
      this.scheduleBoundsVerification()
      this.watchDisplayMetrics()
      return true
    } catch (err) {
      console.error('[SchedulingNotificationWindow] Failed to show card:', err)
      return false
    }
  }

  hide(options?: { preserveSpeechFor?: string }): void {
    this.cancelStackMotion()
    const win = this.getWindow()
    if (!win) return
    try {
      if (!win.webContents.isDestroyed()) {
        if (options !== undefined) {
          win.webContents.send(IPC.schedulingNotificationHide, options)
        } else {
          win.webContents.send(IPC.schedulingNotificationHide)
        }
      }
    } catch (err) {
      console.error('[SchedulingNotificationWindow] Failed to hide card:', err)
    } finally {
      this.shownWaiting = []
      this.shownExpanded = false
      this.clearMouseSafetyTimer()
      this.unwatchDisplayMetrics()
      this.clearBoundsVerifyTimers()
      this.shownGeometry = null
      this.stopCardHoverWatch()
      this.cardHoverRect = null
      try {
        win.setIgnoreMouseEvents(true, this.passthroughOptions())
        this.mouseCaptured = false
        win.hide()
      } catch (err) {
        console.error('[SchedulingNotificationWindow] Failed to restore click-through:', err)
      }
    }
  }

  updateBacklog(waiting: NotificationPayload[]): void {
    const win = this.getWindow()
    if (!win || !win.isVisible() || !this.ready || win.webContents.isDestroyed()) return
    if (
      this.shownExpanded &&
      this.shownWaiting.some((old) => !waiting.some((n) => n.id === old.id))
    ) {
      this.beginStackMotion()
    }
    this.shownWaiting = [...waiting]
    if (waiting.length === 0) this.shownExpanded = false
    win.webContents.send(IPC.schedulingNotificationBacklog, {
      waiting
    } satisfies NotificationBacklogPayload)
  }

  setExpandedState(expanded: boolean): void {
    this.shownExpanded = expanded && this.shownWaiting.length > 0
  }

  resizeCard(height: number, context = 'resize'): void {
    if (this.motionInProgress && this.shownGeometry) {
      this.pendingMotionHeight = height
      if (height <= this.shownGeometry.height) return
    }
    this.commitNotificationHeight(height, context)
  }

  sendSpeech(speech: NotificationSpeechPayload): void {
    const win = this.getWindow()
    if (!win || win.webContents.isDestroyed()) return
    win.webContents.send(IPC.schedulingNotificationSpeech, speech)
  }

  stopSpeech(): void {
    const win = this.getWindow()
    if (!win || win.webContents.isDestroyed()) return
    win.webContents.send(IPC.schedulingNotificationSpeechStop)
  }

  setMouseEvents(ignore: boolean, bounds?: NotificationBoundsRect): void {
    const win = this.getWindow()
    if (!win || !win.isVisible()) return
    this.clearMouseSafetyTimer()
    win.setIgnoreMouseEvents(ignore, ignore ? this.passthroughOptions() : undefined)
    this.mouseCaptured = !ignore
    if (ignore) {
      this.startCardHoverWatch()
      return
    }
    this.stopCardHoverWatch()
    const validBounds = normalizeNotificationBoundsRect(bounds)
    if (!validBounds) return

    const windowBounds = win.getBounds()
    const screenBounds = {
      left: windowBounds.x + validBounds.left,
      top: windowBounds.y + validBounds.top,
      right: windowBounds.x + validBounds.right,
      bottom: windowBounds.y + validBounds.bottom
    }
    this.mouseSafetyTimer = setInterval(() => {
      try {
        const point = screen.getCursorScreenPoint()
        if (
          point.x < screenBounds.left - MOUSE_SAFETY_MARGIN ||
          point.x > screenBounds.right + MOUSE_SAFETY_MARGIN ||
          point.y < screenBounds.top - MOUSE_SAFETY_MARGIN ||
          point.y > screenBounds.bottom + MOUSE_SAFETY_MARGIN
        ) {
          this.setMouseEvents(true)
        }
      } catch {
        // Ignore transient cursor query errors
      }
    }, MOUSE_SAFETY_MS)
    this.mouseSafetyTimer.unref?.()
  }

  setHoverRect(rect: NotificationBoundsRect | null): void {
    this.cardHoverRect = normalizeNotificationBoundsRect(rect)
    if (this.cardHoverRect) {
      this.startCardHoverWatch()
    } else {
      this.stopCardHoverWatch()
    }
  }

  dispose(): void {
    this.cancelStackMotion()
    this.clearMouseSafetyTimer()
    this.stopCardHoverWatch()
    this.cardHoverRect = null
    this.unwatchDisplayMetrics()
    this.clearBoundsVerifyTimers()
    this.shownGeometry = null
    this.shownWaiting = []
    this.shownExpanded = false
    this.mouseCaptured = false
    const win = this.win
    this.win = null
    this.ready = false
    this.onSurfaceUnavailable = null
    if (win && !win.isDestroyed()) {
      win.destroy()
    }
  }

  private createWindow(): BrowserWindow {
    const initialDisplay = screen.getPrimaryDisplay()
    const initialHeight =
      NOTIFICATION_CARD_COMPACT_HEIGHT +
      NOTIFICATION_CLOSE_OVERHANG +
      NOTIFICATION_SHADOW_MARGIN +
      NOTIFICATION_STACK_RESERVE
    const initialBounds = cardBoundsOn(initialDisplay, initialHeight, CARD_TOP_OFFSET)

    const win = new BrowserWindow({
      ...initialBounds,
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
      focusable: this.platform === 'win32',
      hasShadow: false,
      fullscreenable: false,
      enableLargerThanScreen: true,
      acceptFirstMouse: true,
      hiddenInMissionControl: true,
      ...(this.platform === 'darwin' ? { type: 'panel' as const } : {}),
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        partition: WINDOW_PARTITIONS.notification,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        backgroundThrottling: false
      }
    })
    attachLockedZoom(win.webContents)

    throttleRendererWhenHidden(win)
    win.setIgnoreMouseEvents(true, this.passthroughOptions())
    this.mouseCaptured = false

    if (this.platform === 'darwin') {
      win.setAlwaysOnTop(true, 'status', 7)
      win.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    } else if (this.platform === 'win32') {
      win.setAlwaysOnTop(true, 'screen-saver')
    }

    const rendererUrl = process.env.ELECTRON_RENDERER_URL
    if (rendererUrl) {
      void win.loadURL(`${rendererUrl.replace(/\/+$/, '')}/notification.html`)
    } else {
      void win.loadFile(join(__dirname, '../renderer/notification.html'))
    }

    win.on('resize', () => this.verifyShownBounds('resize-event'))
    win.webContents.on('did-start-loading', () => {
      this.markRendererUnavailable()
      this.onDidStartLoading?.()
    })
    win.webContents.on('render-process-gone', () => {
      this.markRendererUnavailable()
      if (this.win === win) {
        this.win = null
      }
      try {
        if (!win.isDestroyed()) {
          win.destroy()
        }
      } catch {
        // Ignore teardown failures on crashed window
      }
      if (this.onSurfaceUnavailable) {
        this.ensureWindow()
      }
    })
    win.on('closed', () => {
      if (this.win === win) {
        this.cancelStackMotion()
        this.clearMouseSafetyTimer()
        this.stopCardHoverWatch()
        this.unwatchDisplayMetrics()
        this.clearBoundsVerifyTimers()
        this.shownGeometry = null
        this.shownWaiting = []
        this.shownExpanded = false
        this.mouseCaptured = false
        this.win = null
        this.ready = false
      }
    })

    return win
  }

  private passthroughOptions(): { forward: boolean } {
    return { forward: !isOverlayForwardingDisabled(this.platform) }
  }

  private markRendererUnavailable(): void {
    const wasReady = this.ready
    this.ready = false
    if (wasReady) {
      this.onSurfaceUnavailable?.()
    }
  }

  private activeCursorDisplay(): Electron.Display {
    try {
      return screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    } catch {
      return screen.getPrimaryDisplay()
    }
  }

  private positionOnActiveDisplay(
    win: BrowserWindow,
    height: number,
    placement?: NotificationPlacement
  ): Electron.Display {
    const display = placement?.display ?? this.activeCursorDisplay()
    win.setBounds(cardBoundsOn(display, height, placement?.topOffset ?? CARD_TOP_OFFSET))
    return display
  }

  private shownDisplay(): Electron.Display {
    const displayId = this.shownGeometry?.displayId
    if (displayId !== undefined) {
      const matched = screen.getAllDisplays().find((d) => d.id === displayId)
      if (matched) return matched
    }
    return this.activeCursorDisplay()
  }

  private verifyShownBounds(context: string): void {
    if (this.verifyingBounds) return
    const win = this.getWindow()
    if (!win || !win.isVisible() || !this.shownGeometry) return
    const expected = cardBoundsOn(
      this.shownDisplay(),
      this.shownGeometry.height,
      this.shownGeometry.topOffset
    )
    const actual = win.getBounds()
    if (
      actual.x === expected.x &&
      actual.y === expected.y &&
      actual.width === expected.width &&
      actual.height === expected.height
    ) {
      return
    }
    console.warn(
      `[SchedulingNotificationWindow] Bounds drifted (${context}): ${JSON.stringify(actual)} -> re-pinning to ${JSON.stringify(expected)}`
    )
    this.verifyingBounds = true
    try {
      win.setBounds(expected)
    } finally {
      this.verifyingBounds = false
    }
  }

  private clearBoundsVerifyTimers(): void {
    for (const timer of this.boundsVerifyTimers) {
      clearTimeout(timer)
    }
    this.boundsVerifyTimers = []
  }

  private scheduleBoundsVerification(): void {
    this.clearBoundsVerifyTimers()
    for (const delayMs of BOUNDS_VERIFY_DELAYS_MS) {
      const timer = setTimeout(() => this.verifyShownBounds(`t+${delayMs}ms`), delayMs)
      timer.unref?.()
      this.boundsVerifyTimers.push(timer)
    }
  }

  private watchDisplayMetrics(): void {
    if (this.displayMetricsHandler) return
    this.displayMetricsHandler = () => this.verifyShownBounds('display-metrics-changed')
    screen.on('display-metrics-changed', this.displayMetricsHandler)
  }

  private unwatchDisplayMetrics(): void {
    if (!this.displayMetricsHandler) return
    screen.removeListener('display-metrics-changed', this.displayMetricsHandler)
    this.displayMetricsHandler = null
  }

  private cancelStackMotion(): void {
    if (this.motionTimer) {
      clearTimeout(this.motionTimer)
      this.motionTimer = null
    }
    this.pendingMotionHeight = null
    this.motionInProgress = false
  }

  private finishStackMotion(): void {
    const height = this.pendingMotionHeight
    this.cancelStackMotion()
    if (height !== null) {
      this.commitNotificationHeight(height, 'stack motion complete')
    }
  }

  private beginStackMotion(): void {
    if (this.motionTimer) clearTimeout(this.motionTimer)
    this.motionInProgress = true
    this.motionTimer = setTimeout(
      () => this.finishStackMotion(),
      NOTIFICATION_STACK_MOTION_MS + 100
    )
    this.motionTimer.unref?.()
  }

  private commitNotificationHeight(height: number, context: string): void {
    const win = this.getWindow()
    if (!win || !win.isVisible() || !this.shownGeometry) return
    if (this.shownGeometry.height === height) return
    const display = this.shownDisplay()
    const topOffset = this.shownGeometry.topOffset
    this.shownGeometry = null
    win.setBounds(cardBoundsOn(display, height, topOffset))
    this.shownGeometry = { displayId: display.id, height, topOffset }
    this.verifyShownBounds(`post-resize (${context})`)
    this.scheduleBoundsVerification()
  }

  private stopCardHoverWatch(): void {
    if (this.cardHoverTimer) {
      clearInterval(this.cardHoverTimer)
      this.cardHoverTimer = null
    }
  }

  private startCardHoverWatch(): void {
    if (!isOverlayForwardingDisabled(this.platform)) return
    if (this.cardHoverTimer) return
    this.cardHoverTimer = setInterval(() => {
      const win = this.getWindow()
      const rect = this.cardHoverRect
      if (!win || !win.isVisible() || !rect || this.mouseCaptured) return
      let point: Electron.Point
      let windowBounds: Electron.Rectangle
      try {
        point = screen.getCursorScreenPoint()
        windowBounds = win.getBounds()
      } catch {
        return
      }
      const left = windowBounds.x + rect.left
      const top = windowBounds.y + rect.top
      const right = windowBounds.x + rect.right
      const bottom = windowBounds.y + rect.bottom
      if (point.x < left || point.x > right || point.y < top || point.y > bottom) {
        return
      }
      this.setMouseEvents(false, rect)
    }, CARD_HOVER_POLL_MS)
    this.cardHoverTimer.unref?.()
  }

  private clearMouseSafetyTimer(): void {
    if (this.mouseSafetyTimer) {
      clearInterval(this.mouseSafetyTimer)
      this.mouseSafetyTimer = null
    }
  }
}
