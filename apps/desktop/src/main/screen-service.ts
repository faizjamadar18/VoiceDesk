import { release as osRelease } from 'node:os'
import type {
  GestureShot,
  GestureSpeechSummary,
  ScreenFrame,
  ScreenOverlayGestureCaptureRequest,
  ScreenOverlayGestureCaptured,
  ScreenOverlayGestureDetected,
  ScreenOverlayGestureReject,
  ScreenOverlayPoint,
  ScreenTurn
} from '../shared/types'
import { StrokeTracker } from './stroke'
import { windowAtPoint } from './dictation/active-window-service'

export type { GestureShot, GestureSpeechSummary, ScreenFrame, ScreenTurn }

export interface ScreenRect {
  x: number
  y: number
  width: number
  height: number
}

export interface ScreenDisplay {
  id: number
  /** DIP bounds in the virtual screen coordinate space. */
  bounds: ScreenRect
  /** DIP size of the display. */
  size: { width: number; height: number }
  scaleFactor: number
}

export interface ScreenService {
  isActive?(): boolean
  hasDrawing?(): boolean
  begin(): void
  finish(): Promise<ScreenTurn>
  capture(): Promise<ScreenFrame>
  cancel(): void
}

export interface ScreenOverlayShowOptions {
  tagText?: string
  gestures?: boolean
}

/** The pure seam over the Electron overlay window. */
export interface ScreenOverlayController {
  show(
    bounds: ScreenRect,
    initialCursor?: ScreenOverlayPoint,
    options?: ScreenOverlayShowOptions
  ): void
  hide(): void
  reveal?(): void
  fitBounds?(bounds: ScreenRect): void
  isReady?(): boolean
  onReady?(callback: () => void): () => void
  onStrokeStarted?(callback: () => void): () => void
  setGestures?(enabled: boolean): void
  setPointerDown?(down: boolean): void
  onGestureDetected?(
    callback: (gesture: ScreenOverlayGestureDetected) => void
  ): () => void
  captureGesture?(
    request: ScreenOverlayGestureCaptureRequest
  ): Promise<ScreenOverlayGestureCaptured>
  rejectGesture?(payload: ScreenOverlayGestureReject): void
  setContentProtection?(enabled: boolean): boolean
  point(point: ScreenOverlayPoint): void
  finish(): Promise<void>
  compose(image: Uint8Array): Promise<Uint8Array>
  cancel(): void
}

export interface ScreenActionToggles {
  insertText: boolean
  createPrompt: boolean
}

export interface ScreenWindowAtPointResult {
  found: boolean
  reason?: string
  pid?: number
  windowId?: number
  appName?: string
  title?: string
  bounds?: ScreenRect
}

export interface ScreenCropResult {
  imageBytes: Uint8Array
  scale: number
  mimeType?: 'image/jpeg' | 'image/png'
  rect?: ScreenRect
}

export interface ComputedGestureCropRect {
  cropRect: ScreenRect
  targetSize: { width: number; height: number }
}

export interface OverlayScreenServiceOptions {
  overlay: ScreenOverlayController
  /** Cursor in virtual-screen DIP coordinates. */
  cursorPoint: () => ScreenOverlayPoint
  displayUnderCursor: () => ScreenDisplay
  /** Captures the full display in its physical pixel size. */
  captureDisplay: (display: ScreenDisplay, mode?: 'cursor' | 'drawing') => Promise<Uint8Array>
  getActionToggles?: () => ScreenActionToggles
  windowAtPoint?: (x: number, y: number) => Promise<ScreenWindowAtPointResult>
  cropDisplayImage?: (
    image: Uint8Array,
    display: ScreenDisplay,
    rect: ScreenRect,
    maxLongEdgePx: number
  ) => Promise<ScreenCropResult>
  canShieldCapture?: () => boolean
  minShieldedFrameBytes?: number
  now?: () => number
  pollIntervalMs?: number
  overlayFinishTimeoutMs?: number
  captureTimeoutMs?: number
  composeTimeoutMs?: number
  overlaySettleMs?: number
  shieldSettleMs?: number
  sleep?: (ms: number) => Promise<void>
}

export const SCREEN_POLL_INTERVAL_MS = 8
export const DISPLAY_WATCH_INTERVAL_MS = 60
export const BOOT_SAMPLE_CAP = 240
export const BOOT_REPLAY_RECENCY_MS = 800
export const BOOT_REPLAY_MAX_GAP_MS = 150
export const OVERLAY_FINISH_TIMEOUT_MS = 1_500
export const SCREEN_CAPTURE_TIMEOUT_MS = 5_000
export const OVERLAY_COMPOSE_TIMEOUT_MS = 5_000
export const OVERLAY_SETTLE_MS = 100
export const SHIELD_SETTLE_MS = 60

export const GESTURE_CROP_MAX_LONG_EDGE_PX = 2_560
export const MAX_GESTURE_SHOTS = 8
export const GESTURE_REGION_IOU_THRESHOLD = 0.45
export const GESTURE_REGION_PAD_PX = 140
export const GESTURE_MIN_CROP_PX = 60
export const GESTURE_FRAME_MAX_AGE_MS = 1_500
export const GESTURE_FRAME_HELD_MAX_AGE_MS = 4_000
export const DEFAULT_MIN_SHIELDED_FRAME_BYTES = 12_288
export const SPEECH_RMS_THRESHOLD = 380 / 32_768

const WIN_CAPTURE_EXCLUSION_MIN_BUILD = 19_041

const GESTURE_WINDOW_SAMPLE_FRACS: ReadonlyArray<readonly [number, number]> = [
  [0.5, 0.5],
  [0.24, 0.24],
  [0.76, 0.24],
  [0.24, 0.76],
  [0.76, 0.76]
]

interface ActiveHold {
  id: number
  display: ScreenDisplay
  timer: NodeJS.Timeout
  displayWatchTimer: NodeJS.Timeout
  createPromptEnabled: boolean
}

interface BootSample {
  x: number
  y: number
  t: number
}

interface InFlightCleanFrame {
  sessionId: number
  displayId: number
  contextRevision: number
  promise: Promise<Uint8Array | null>
}

interface RecordedGestureRegion {
  displayId: number
  contextRevision: number
  region: ScreenRect
}

interface CachedCleanFrame {
  displayId: number
  bytes: Uint8Array
  capturedAtMs: number
  contextRevision: number
  stale: boolean
}

function filterBootSamplesForReplay(
  samples: readonly BootSample[],
  bounds: ScreenRect,
  nowMs: number
): ScreenOverlayPoint[] {
  const recent: ScreenOverlayPoint[] = []
  for (let i = samples.length - 1; i >= 0; i -= 1) {
    const sample = samples[i]
    if (nowMs - sample.t > BOOT_REPLAY_RECENCY_MS) break
    const newer = samples[i + 1]
    if (newer && newer.t - sample.t > BOOT_REPLAY_MAX_GAP_MS) break
    const x = sample.x - bounds.x
    const y = sample.y - bounds.y
    if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) break
    recent.unshift({ x, y })
  }
  return recent
}

interface CircledWindowCandidate {
  bounds: ScreenRect
  appName?: string
  title?: string
  samples: number
  hitCenter: boolean
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error instanceof Error ? error : new Error(String(error)))
      }
    )
  })
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function defaultCanShieldCapture(): boolean {
  if (process.platform === 'darwin') return true
  if (process.platform !== 'win32') return false
  const build = Number(osRelease().split('.')[2])
  return Number.isFinite(build) && build >= WIN_CAPTURE_EXCLUSION_MIN_BUILD
}

/**
 * Returns true when two display-relative gesture bounding boxes share an
 * intersection-over-union (IoU) of at least 0.45.
 */
export function gestureRegionsOverlap(a: ScreenRect, b: ScreenRect): boolean {
  if (
    ![a.x, a.y, a.width, a.height, b.x, b.y, b.width, b.height].every(Number.isFinite) ||
    a.width <= 0 ||
    a.height <= 0 ||
    b.width <= 0 ||
    b.height <= 0
  ) {
    return false
  }
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  if (width <= 0 || height <= 0) return false
  const intersection = width * height
  const union = a.width * a.height + b.width * b.height - intersection
  return intersection / union >= GESTURE_REGION_IOU_THRESHOLD
}

/**
 * Maps a display-relative DIP crop rectangle into physical screenshot pixels
 * and scales the output dimensions so the longest edge stays within `maxLongEdgePx`.
 */
export function computeGestureCropRect(
  rect: ScreenRect,
  displayWidthDip: number,
  shotWidthPx: number,
  shotHeightPx: number,
  maxLongEdgePx = GESTURE_CROP_MAX_LONG_EDGE_PX
): ComputedGestureCropRect {
  const safeDisplayWidth = Math.max(1, displayWidthDip)
  const shotScale = shotWidthPx / safeDisplayWidth
  const x = Math.max(0, Math.min(shotWidthPx, Math.round(rect.x * shotScale)))
  const y = Math.max(0, Math.min(shotHeightPx, Math.round(rect.y * shotScale)))
  const width = Math.max(0, Math.min(Math.round(rect.width * shotScale), shotWidthPx - x))
  const height = Math.max(0, Math.min(Math.round(rect.height * shotScale), shotHeightPx - y))
  const cropRect: ScreenRect = { x, y, width, height }

  const longEdge = Math.max(width, height)
  let targetSize = { width, height }
  if (longEdge > maxLongEdgePx && longEdge > 0) {
    const scale = maxLongEdgePx / longEdge
    targetSize = {
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale))
    }
  }
  return { cropRect, targetSize }
}

function pickCircledWindow(
  candidates: readonly CircledWindowCandidate[],
  loop: { x: number; y: number; w: number; h: number }
): CircledWindowCandidate | null {
  const EPS = 0.02
  const enclosure = (candidate: CircledWindowCandidate): number => {
    const ix =
      Math.min(candidate.bounds.x + candidate.bounds.width, loop.x + loop.w) -
      Math.max(candidate.bounds.x, loop.x)
    const iy =
      Math.min(candidate.bounds.y + candidate.bounds.height, loop.y + loop.h) -
      Math.max(candidate.bounds.y, loop.y)
    if (ix <= 0 || iy <= 0) return 0
    return (ix * iy) / Math.max(1, candidate.bounds.width * candidate.bounds.height)
  }

  let best: CircledWindowCandidate | null = null
  let bestScore = -1
  for (const candidate of candidates) {
    const score = enclosure(candidate)
    const tied = best !== null && Math.abs(score - bestScore) <= EPS
    const wins =
      best === null ||
      (!tied && score > bestScore) ||
      (tied &&
        (candidate.samples > best.samples ||
          (candidate.samples === best.samples && candidate.hitCenter && !best.hitCenter)))
    if (wins) {
      best = candidate
      bestScore = Math.max(bestScore, score)
    }
  }
  return best
}

async function defaultWindowAtPoint(x: number, y: number): Promise<ScreenWindowAtPointResult> {
  try {
    return await windowAtPoint(x, y)
  } catch {
    return { found: false, reason: 'daemon-unavailable' }
  }
}

async function defaultCropDisplayImage(
  image: Uint8Array,
  display: ScreenDisplay,
  rect: ScreenRect,
  maxLongEdgePx: number
): Promise<ScreenCropResult> {
  const electron = (await import('electron')) as {
    nativeImage?: {
      createFromBuffer: (buf: Buffer) => {
        isEmpty: () => boolean
        getSize: () => { width: number; height: number }
        crop: (bounds: ScreenRect) => {
          getSize: () => { width: number; height: number }
          resize: (opts: { width: number; height: number; quality: 'good' | 'better' | 'best' }) => {
            toJPEG: (quality: number) => Buffer
          }
          toJPEG: (quality: number) => Buffer
        }
      }
    }
  }
  const nativeImg = electron.nativeImage?.createFromBuffer(Buffer.from(image))
  if (!nativeImg || nativeImg.isEmpty()) {
    throw new Error('Could not decode display image for gesture crop.')
  }
  const shotSize = nativeImg.getSize()
  const { cropRect, targetSize } = computeGestureCropRect(
    rect,
    display.bounds.width,
    shotSize.width,
    shotSize.height,
    maxLongEdgePx
  )
  if (cropRect.width < 8 || cropRect.height < 8) {
    throw new Error('Gesture crop area was too small.')
  }
  const rawCrop = nativeImg.crop(cropRect)
  const rawSize = rawCrop.getSize()
  const resized =
    targetSize.width !== rawSize.width || targetSize.height !== rawSize.height
      ? rawCrop.resize({ width: targetSize.width, height: targetSize.height, quality: 'good' })
      : rawCrop
  const jpeg = resized.toJPEG(92)
  return {
    imageBytes: new Uint8Array(jpeg),
    scale: targetSize.width / Math.max(1, rect.width),
    mimeType: 'image/jpeg',
    rect
  }
}

/**
 * Orchestrates one hold across the display lock, the transparent overlay,
 * Create Prompt gesture captures, clean capture shielding/fallback, and
 * full-resolution trail compositing. No top-level Electron imports: dependencies
 * are injected so the whole flow is unit-testable.
 */
export class OverlayScreenService implements ScreenService {
  private readonly options: OverlayScreenServiceOptions
  private readonly tracker = new StrokeTracker()
  private readonly pollIntervalMs: number
  private readonly overlayFinishTimeoutMs: number
  private readonly captureTimeoutMs: number
  private readonly composeTimeoutMs: number
  private readonly overlaySettleMs: number
  private readonly shieldSettleMs: number
  private readonly minShieldedFrameBytes: number
  private readonly sleep: (ms: number) => Promise<void>
  private readonly now: () => number
  private readonly canShieldCapture: () => boolean

  private active: ActiveHold | null = null
  private lockedDisplay: ScreenDisplay | null = null
  private pendingFinish: Promise<ScreenTurn> | null = null
  private sessionId = 0
  private finalizingSessionId: number | null = null
  private pointerDown = false
  private captureContextRevision = 0
  private cachedCleanFrame: CachedCleanFrame | null = null
  private inFlightCleanFrame: InFlightCleanFrame | null = null
  private pendingOriginPoint: ScreenOverlayPoint | null = null
  private bootSamples: BootSample[] | null = null
  private gestureShots: GestureShot[] = []
  private gestureRegions: RecordedGestureRegion[] = []
  private lastGestureCaptureAtMs = 0
  private gestureBusy = false
  private inFlightGesture: Promise<GestureShot | null> | null = null
  private gestureQueue: Promise<GestureShot | null> = Promise.resolve(null)
  private speechStartedAtMs: number | null = null
  private voicedMs = 0
  private hasSpeechSamples = false
  private lastAudioSampleAtMs = 0
  private unsubscribeGesture: (() => void) | null = null
  private unsubscribeReady: (() => void) | null = null
  private unsubscribeStrokeStarted: (() => void) | null = null

  constructor(options: OverlayScreenServiceOptions) {
    this.options = options
    this.pollIntervalMs = options.pollIntervalMs ?? SCREEN_POLL_INTERVAL_MS
    this.overlayFinishTimeoutMs = options.overlayFinishTimeoutMs ?? OVERLAY_FINISH_TIMEOUT_MS
    this.captureTimeoutMs = options.captureTimeoutMs ?? SCREEN_CAPTURE_TIMEOUT_MS
    this.composeTimeoutMs = options.composeTimeoutMs ?? OVERLAY_COMPOSE_TIMEOUT_MS
    this.overlaySettleMs = options.overlaySettleMs ?? OVERLAY_SETTLE_MS
    this.shieldSettleMs = options.shieldSettleMs ?? SHIELD_SETTLE_MS
    this.minShieldedFrameBytes =
      options.minShieldedFrameBytes ?? DEFAULT_MIN_SHIELDED_FRAME_BYTES
    this.sleep =
      options.sleep ?? ((ms) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
    this.now = options.now ?? (() => Date.now())
    this.canShieldCapture = options.canShieldCapture ?? defaultCanShieldCapture

    this.unsubscribeGesture =
      this.options.overlay.onGestureDetected?.((gesture) => {
        void this.handleGestureDetected(gesture)
      }) ?? null
    this.unsubscribeReady =
      this.options.overlay.onReady?.(() => {
        this.flushBootSamples()
      }) ?? null
    this.unsubscribeStrokeStarted =
      this.options.overlay.onStrokeStarted?.(() => {
        this.handleStrokeStarted()
      }) ?? null
  }

  isActive(): boolean {
    return this.active !== null
  }

  begin(): void {
    if (this.active) this.cancel()

    const toggles = this.readActionToggles()
    if (!toggles.insertText) {
      return
    }

    let display: ScreenDisplay
    try {
      display = this.options.displayUnderCursor()
    } catch (error) {
      console.error('[screen] could not find the display under the cursor', error)
      return
    }

    this.sessionId += 1
    const sessionId = this.sessionId
    this.lockedDisplay = display
    this.tracker.reset()
    this.resetGestureAndSpeechState(this.now())

    let rawCursor: ScreenOverlayPoint | null = null
    let initialCursor: ScreenOverlayPoint | undefined
    try {
      rawCursor = this.options.cursorPoint()
      initialCursor = {
        x: rawCursor.x - display.bounds.x,
        y: rawCursor.y - display.bounds.y
      }
    } catch {
      // cursorPoint unavailable or failed
    }

    if (rawCursor && !this.isOverlayReady()) {
      this.bootSamples = [{ x: rawCursor.x, y: rawCursor.y, t: this.now() }]
    } else {
      this.bootSamples = null
    }

    try {
      this.options.overlay.show(display.bounds, initialCursor, {
        gestures: toggles.createPrompt
      })
    } catch (error) {
      console.error('[screen] could not show the overlay', error)
      this.lockedDisplay = null
      this.resetGestureAndSpeechState(null)
      return
    }

    const timer = setInterval(() => {
      const active = this.active
      if (active && active.id === sessionId) {
        this.sampleCursor(active)
      }
    }, this.pollIntervalMs)
    timer.unref?.()

    const displayWatchTimer = setInterval(() => {
      const active = this.active
      if (active && active.id === sessionId && this.finalizingSessionId !== sessionId) {
        this.switchDisplayIfNeeded(active)
      }
    }, DISPLAY_WATCH_INTERVAL_MS)
    displayWatchTimer.unref?.()

    this.active = {
      id: sessionId,
      display,
      timer,
      displayWatchTimer,
      createPromptEnabled: toggles.createPrompt
    }

    if (
      initialCursor &&
      this.isOverlayReady() &&
      initialCursor.x >= 0 &&
      initialCursor.y >= 0 &&
      initialCursor.x < display.bounds.width &&
      initialCursor.y < display.bounds.height
    ) {
      this.tracker.add(initialCursor)
      this.pendingOriginPoint = initialCursor
    } else if (this.isOverlayReady()) {
      this.sampleCursor(this.active)
    }
  }

  setPointerDown(down: boolean): void {
    const next = Boolean(down)
    const becameDown = next && !this.pointerDown
    this.pointerDown = next
    if (next) {
      if (this.bootSamples) {
        this.bootSamples.length = 0
      }
      if (this.pendingOriginPoint !== null) {
        this.pendingOriginPoint = null
        this.tracker.reset()
      }
    }
    if (becameDown && this.active) {
      this.captureContextRevision += 1
      if (this.cachedCleanFrame) {
        this.cachedCleanFrame.stale = true
      }
      this.inFlightCleanFrame = null
    }
    this.safeSetPointerDown(this.pointerDown)
  }

  notifyWindowContextChanged(): void {
    this.captureContextRevision += 1
    if (this.cachedCleanFrame) {
      this.cachedCleanFrame.stale = true
    }
  }

  recordAudioRms(rms: number, durationMs?: number): void {
    if (!this.active || this.speechStartedAtMs === null) return
    if (!Number.isFinite(rms)) return

    const nowMs = this.now()
    const chunkMs =
      typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0
        ? durationMs
        : Math.max(0, Math.min(200, nowMs - this.lastAudioSampleAtMs))

    this.lastAudioSampleAtMs = nowMs
    this.hasSpeechSamples = true
    if (rms >= SPEECH_RMS_THRESHOLD) {
      this.voicedMs += chunkMs
    }
  }

  async handleGestureDetected(
    gesture: ScreenOverlayGestureDetected
  ): Promise<GestureShot | null> {
    const active = this.active
    if (!active || this.finalizingSessionId === active.id) return null
    if (!active.createPromptEnabled || !this.readActionToggles().createPrompt) {
      return null
    }
    if (this.pointerDown) return null

    const sessionId = active.id
    const region: ScreenRect = {
      x: gesture.minX,
      y: gesture.minY,
      width: gesture.width,
      height: gesture.height
    }

    const queued = this.gestureQueue
      .catch(() => null)
      .then(async (): Promise<GestureShot | null> => {
        const current = this.active
        if (!current || current.id !== sessionId) {
          return null
        }
        if (!current.createPromptEnabled || !this.readActionToggles().createPrompt) {
          return null
        }
        if (this.pointerDown) return null

        const displayId = current.display.id
        const contextRevision = this.captureContextRevision
        for (const prior of this.gestureRegions) {
          if (
            prior.displayId === displayId &&
            prior.contextRevision === contextRevision &&
            gestureRegionsOverlap(prior.region, region)
          ) {
            return null
          }
        }

        if (this.gestureShots.length >= MAX_GESTURE_SHOTS) {
          this.safeRejectGesture({
            seq: gesture.seq,
            count: this.gestureShots.length,
            max: MAX_GESTURE_SHOTS
          })
          return null
        }

        this.gestureBusy = true
        try {
          return await this.captureGestureShot(current, gesture, region, contextRevision)
        } finally {
          this.gestureBusy = false
        }
      })

    const tracked = queued.finally(() => {
      if (this.inFlightGesture === tracked) {
        this.inFlightGesture = null
      }
    })
    this.gestureQueue = tracked
    this.inFlightGesture = tracked
    return tracked
  }

  hasDrawing(): boolean {
    return (
      this.tracker.marked ||
      this.gestureShots.length > 0 ||
      this.inFlightGesture !== null ||
      this.gestureBusy
    )
  }

  async finish(): Promise<ScreenTurn> {
    if (this.pendingFinish) return this.pendingFinish

    const pending = this.runFinish()
    this.pendingFinish = pending
    try {
      return await pending
    } finally {
      if (this.pendingFinish === pending) this.pendingFinish = null
    }
  }

  async capture(): Promise<ScreenFrame> {
    // A capture may follow an unmarked finish (the overlay was just hidden) or
    // interrupt an active hold. In both cases the window must be off the
    // compositor before Windows will hand back a clean frame.
    const overlayWasVisible = this.active !== null || this.lockedDisplay !== null
    if (this.active) {
      this.clearActiveTimers(this.active)
      this.active = null
      this.safeHideOverlay()
    }

    const display = this.lockedDisplay ?? this.options.displayUnderCursor()
    try {
      if (overlayWasVisible) await this.sleep(this.overlaySettleMs)
      const image = await withTimeout(
        this.options.captureDisplay(display),
        this.captureTimeoutMs,
        'Screen capture timed out. Try again.'
      )
      return { imageBase64: toBase64(image), mimeType: 'image/jpeg' }
    } finally {
      this.lockedDisplay = null
      this.resetGestureAndSpeechState(null)
    }
  }

  cancel(): void {
    this.sessionId += 1
    if (this.active) {
      this.clearActiveTimers(this.active)
      this.active = null
    }
    this.tracker.reset()
    this.lockedDisplay = null
    this.resetGestureAndSpeechState(null)
    try {
      this.options.overlay.cancel()
    } catch (error) {
      console.error('[screen] could not cancel the overlay', error)
    }
  }

  /** Quit-time cleanup: cancels the hold and unsubscribes overlay listeners. */
  dispose(): void {
    this.cancel()
    this.unsubscribeGesture?.()
    this.unsubscribeGesture = null
    this.unsubscribeReady?.()
    this.unsubscribeReady = null
    this.unsubscribeStrokeStarted?.()
    this.unsubscribeStrokeStarted = null
  }

  private readActionToggles(): ScreenActionToggles {
    const toggles = this.options.getActionToggles?.()
    if (!toggles) {
      return { insertText: true, createPrompt: true }
    }
    return {
      insertText: toggles.insertText !== false,
      createPrompt: toggles.createPrompt !== false
    }
  }

  private resetGestureAndSpeechState(startedAtMs: number | null): void {
    this.finalizingSessionId = null
    this.pointerDown = false
    this.safeSetPointerDown(false)
    this.captureContextRevision = 0
    this.cachedCleanFrame = null
    this.inFlightCleanFrame = null
    this.pendingOriginPoint = null
    this.bootSamples = null
    this.gestureShots = []
    this.gestureRegions = []
    this.lastGestureCaptureAtMs = 0
    this.gestureBusy = false
    this.inFlightGesture = null
    this.gestureQueue = Promise.resolve(null)
    this.speechStartedAtMs = startedAtMs
    this.voicedMs = 0
    this.hasSpeechSamples = false
    this.lastAudioSampleAtMs = startedAtMs ?? 0
  }

  private clearActiveTimers(active: ActiveHold): void {
    clearInterval(active.timer)
    clearInterval(active.displayWatchTimer)
  }

  private isOverlayReady(): boolean {
    return this.options.overlay.isReady ? this.options.overlay.isReady() : true
  }

  private flushBootSamples(): void {
    const active = this.active
    const samples = this.bootSamples
    if (!active || !samples || samples.length === 0) {
      this.bootSamples = null
      return
    }
    this.bootSamples = null
    const replay = filterBootSamplesForReplay(samples, active.display.bounds, this.now())
    const accepted: ScreenOverlayPoint[] = []
    const wasMarked = this.tracker.marked
    for (const point of replay) {
      if (this.pointerDown) break
      if (this.tracker.add(point)) {
        accepted.push(point)
      }
    }
    if (accepted.length === 1) {
      this.pendingOriginPoint = accepted[0]
    } else if (accepted.length >= 2) {
      this.pendingOriginPoint = null
      for (const point of accepted) {
        this.options.overlay.point(point)
      }
      if (!wasMarked && this.tracker.marked) {
        this.handleStrokeStarted()
      }
    }
  }

  private handleStrokeStarted(): void {
    const active = this.active
    if (!active || this.finalizingSessionId === active.id || this.pointerDown) return
    void this.getCleanDisplayFrame(active.id, active.display, this.captureContextRevision)
      .catch(() => null)
  }

  private switchDisplayIfNeeded(active: ActiveHold): ScreenDisplay {
    let nextDisplay: ScreenDisplay
    try {
      nextDisplay = this.options.displayUnderCursor()
    } catch {
      return active.display
    }
    if (nextDisplay.id === active.display.id) return active.display
    active.display = nextDisplay
    this.lockedDisplay = nextDisplay
    this.captureContextRevision += 1
    this.cachedCleanFrame = null
    this.inFlightCleanFrame = null
    this.options.overlay.fitBounds?.(nextDisplay.bounds)
    return nextDisplay
  }

  private async captureGestureShot(
    active: ActiveHold,
    gesture: ScreenOverlayGestureDetected,
    region: ScreenRect,
    contextRevision: number
  ): Promise<GestureShot | null> {
    const sessionId = active.id
    const display = active.display
    const voicedMsAtCapture = this.hasSpeechSamples ? this.voicedMs : null
    const capturedAtMs = this.now()

    try {
      const targetPromise = this.resolveTargetWindow(display, gesture).catch(() => null)
      const frameBytes = await this.getCleanDisplayFrame(sessionId, display, contextRevision)
      if (!frameBytes || this.active?.id !== sessionId) return null

      const win = await targetPromise
      if (this.active?.id !== sessionId) return null

      let rect: ScreenRect
      if (win?.found && win.bounds) {
        rect = {
          x: win.bounds.x - display.bounds.x,
          y: win.bounds.y - display.bounds.y,
          width: win.bounds.width,
          height: win.bounds.height
        }
      } else {
        const pad = Math.max(GESTURE_REGION_PAD_PX, gesture.width * 0.4)
        rect = {
          x: gesture.minX - pad,
          y: gesture.minY - pad,
          width: gesture.width + pad * 2,
          height: gesture.height + pad * 2
        }
      }

      const clampedX = Math.max(0, rect.x)
      const clampedY = Math.max(0, rect.y)
      rect = {
        x: clampedX,
        y: clampedY,
        width: Math.min(rect.x + rect.width, display.bounds.width) - clampedX,
        height: Math.min(rect.y + rect.height, display.bounds.height) - clampedY
      }
      if (rect.width < GESTURE_MIN_CROP_PX || rect.height < GESTURE_MIN_CROP_PX) {
        return null
      }

      const cropFn = this.options.cropDisplayImage ?? defaultCropDisplayImage
      const cropped = await cropFn(
        frameBytes,
        display,
        rect,
        GESTURE_CROP_MAX_LONG_EDGE_PX
      )
      if (!cropped || cropped.imageBytes.length === 0 || this.active?.id !== sessionId) {
        return null
      }
      if (!this.options.overlay.captureGesture) return null

      const badge = this.gestureShots.reduce((max, s) => Math.max(max, s.badge), 0) + 1
      const captured = await this.options.overlay.captureGesture({
        seq: gesture.seq,
        badge,
        image: cropped.imageBytes,
        mimeType: cropped.mimeType ?? 'image/jpeg',
        rect: cropped.rect ?? rect,
        scale: cropped.scale,
        afterCaptureAtMs: this.lastGestureCaptureAtMs
      })
      if (this.active?.id !== sessionId) return null

      const fullBytes =
        captured.full instanceof Uint8Array
          ? new Uint8Array(captured.full)
          : new Uint8Array(captured.full)
      if (fullBytes.length === 0) return null

      const shot: GestureShot = {
        badge,
        appName: win?.appName || null,
        windowTitle: win?.title || null,
        data: fullBytes,
        thumbDataUrl: captured.thumbDataUrl,
        voicedMsAtCapture,
        capturedAtMs
      }

      this.gestureShots.push(shot)
      this.gestureRegions.push({ displayId: display.id, contextRevision, region })
      if (typeof captured.capturedAtMs === 'number' && Number.isFinite(captured.capturedAtMs)) {
        this.lastGestureCaptureAtMs = captured.capturedAtMs
      }
      return shot
    } catch (error) {
      console.warn('[screen] gesture capture failed', error)
      return null
    }
  }

  private async resolveTargetWindow(
    display: ScreenDisplay,
    gesture: ScreenOverlayGestureDetected
  ): Promise<ScreenWindowAtPointResult | null> {
    const windowAtPointFn = this.options.windowAtPoint ?? defaultWindowAtPoint
    const loopRect = {
      x: display.bounds.x + gesture.minX,
      y: display.bounds.y + gesture.minY,
      w: gesture.width,
      h: gesture.height
    }

    const hits = new Map<string, CircledWindowCandidate>()
    for (let i = 0; i < GESTURE_WINDOW_SAMPLE_FRACS.length; i += 1) {
      const [fx, fy] = GESTURE_WINDOW_SAMPLE_FRACS[i]
      const px = i === 0 ? display.bounds.x + gesture.centerX : loopRect.x + loopRect.w * fx
      const py = i === 0 ? display.bounds.y + gesture.centerY : loopRect.y + loopRect.h * fy
      const res = await windowAtPointFn(px, py)
      if (!res.found || !res.bounds) {
        if (res.reason === 'daemon-unavailable') break
        continue
      }
      const key =
        res.windowId != null
          ? `id:${res.windowId}`
          : `b:${res.bounds.x},${res.bounds.y},${res.bounds.width},${res.bounds.height}`
      const hit = hits.get(key) ?? {
        bounds: res.bounds,
        appName: res.appName,
        title: res.title,
        samples: 0,
        hitCenter: false
      }
      hit.samples += 1
      if (i === 0) hit.hitCenter = true
      hits.set(key, hit)
    }

    const picked = pickCircledWindow([...hits.values()], loopRect)
    if (!picked) return null
    return {
      found: true,
      bounds: picked.bounds,
      appName: picked.appName,
      title: picked.title
    }
  }

  private async getCleanDisplayFrame(
    sessionId: number,
    display: ScreenDisplay,
    contextRevision: number
  ): Promise<Uint8Array | null> {
    const maxAge =
      process.platform === 'darwin'
        ? GESTURE_FRAME_HELD_MAX_AGE_MS
        : GESTURE_FRAME_MAX_AGE_MS
    const cached = this.cachedCleanFrame
    if (
      cached &&
      !cached.stale &&
      cached.displayId === display.id &&
      cached.contextRevision === contextRevision &&
      this.now() - cached.capturedAtMs <= maxAge
    ) {
      return cached.bytes
    }

    const inFlight = this.inFlightCleanFrame
    if (
      inFlight &&
      inFlight.sessionId === sessionId &&
      inFlight.displayId === display.id &&
      inFlight.contextRevision === contextRevision
    ) {
      return inFlight.promise
    }

    const promise = this.captureCleanFrameWithShieldOrFallback(sessionId, display).then(
      (bytes) => {
        if (!bytes || this.active?.id !== sessionId) return null
        if (this.captureContextRevision !== contextRevision) return bytes
        this.cachedCleanFrame = {
          displayId: display.id,
          bytes,
          capturedAtMs: this.now(),
          contextRevision,
          stale: false
        }
        return bytes
      }
    )
    const entry: InFlightCleanFrame = {
      sessionId,
      displayId: display.id,
      contextRevision,
      promise
    }
    this.inFlightCleanFrame = entry
    try {
      return await promise
    } finally {
      if (this.inFlightCleanFrame === entry) {
        this.inFlightCleanFrame = null
      }
    }
  }

  private async captureCleanFrameWithShieldOrFallback(
    sessionId: number,
    display: ScreenDisplay
  ): Promise<Uint8Array> {
    let shield = Boolean(
      this.canShieldCapture() && this.options.overlay.setContentProtection
    )
    if (shield) {
      try {
        shield = this.options.overlay.setContentProtection!(true)
      } catch {
        shield = false
      }
    }

    if (shield) {
      let bytes: Uint8Array
      try {
        if (this.shieldSettleMs > 0) {
          await this.sleep(this.shieldSettleMs)
        }
        bytes = await withTimeout(
          this.options.captureDisplay(display, 'drawing'),
          this.captureTimeoutMs,
          'Screen capture timed out. Try again.'
        )
      } finally {
        if (shield) {
          this.safeSetContentProtection(false)
        }
      }

      if (bytes.length >= this.minShieldedFrameBytes) {
        return bytes
      }
      // Shielded grab looked blank (e.g. RDP/GDI capturer) -> hide + capture + reveal.
      return this.captureWithOverlayHidden(sessionId, display)
    }

    return this.captureWithOverlayHidden(sessionId, display)
  }

  private async captureWithOverlayHidden(
    sessionId: number,
    display: ScreenDisplay
  ): Promise<Uint8Array> {
    this.safeHideOverlay()
    try {
      await this.sleep(this.overlaySettleMs)
      return await withTimeout(
        this.options.captureDisplay(display, 'drawing'),
        this.captureTimeoutMs,
        'Screen capture timed out. Try again.'
      )
    } finally {
      if (this.active?.id === sessionId) {
        this.safeRevealOverlay()
      }
    }
  }

  private async runFinish(): Promise<ScreenTurn> {
    const active = this.active
    if (!active) {
      this.tracker.reset()
      this.pointerDown = false
      this.safeSetPointerDown(false)
      this.safeCancelOverlay()
      return { marked: false, frame: null, error: null }
    }

    this.clearActiveTimers(active)
    this.finalizingSessionId = active.id
    if (this.inFlightGesture) {
      await this.inFlightGesture.catch(() => null)
    }
    if (this.active?.id !== active.id) {
      return { marked: false, frame: null, error: null }
    }
    this.active = null

    const shots = [...this.gestureShots]
    const speechSummary: GestureSpeechSummary | null =
      this.speechStartedAtMs !== null && (this.hasSpeechSamples || shots.length > 0)
        ? {
            startedAtMs: this.speechStartedAtMs,
            endedAtMs: this.now(),
            totalVoicedMs: this.voicedMs
          }
        : null

    // No mark and no gesture shots means no capture and no vision request.
    if (!this.tracker.marked && shots.length === 0) {
      this.tracker.reset()
      this.lockedDisplay = null
      this.resetGestureAndSpeechState(null)
      this.safeCancelOverlay()
      return {
        marked: false,
        frame: null,
        error: null,
        ...(speechSummary ? { speech: speechSummary } : {})
      }
    }

    try {
      // Let the renderer process every queued point before the trail is hidden.
      await withTimeout(
        this.options.overlay.finish(),
        this.overlayFinishTimeoutMs,
        'The screen overlay timed out while finishing.'
      )
      this.options.overlay.hide()

      // Windows needs a beat to composite the transparent window away before
      // the clean capture, otherwise a fade can leak into the screenshot.
      await this.sleep(this.overlaySettleMs)

      const clean = await withTimeout(
        this.options.captureDisplay(active.display, 'drawing'),
        this.captureTimeoutMs,
        'Screen capture timed out. Try again.'
      )
      const annotated = await withTimeout(
        this.options.overlay.compose(clean),
        this.composeTimeoutMs,
        'Screen annotation timed out. Try again.'
      )
      if (annotated.length === 0) {
        throw new Error('The annotated screen image was empty.')
      }

      return {
        marked: true,
        frame: { imageBase64: toBase64(annotated), mimeType: 'image/jpeg' },
        error: null,
        ...(shots.length > 0 ? { gestureShots: shots } : {}),
        ...(speechSummary ? { speech: speechSummary } : {})
      }
    } catch (error) {
      return {
        marked: true,
        frame: null,
        error: errorMessage(error),
        ...(shots.length > 0 ? { gestureShots: shots } : {}),
        ...(speechSummary ? { speech: speechSummary } : {})
      }
    } finally {
      this.safeHideOverlay()
      this.tracker.reset()
      this.lockedDisplay = null
      this.resetGestureAndSpeechState(null)
      this.safeCancelOverlay()
    }
  }

  private sampleCursor(active: ActiveHold): void {
    let point: ScreenOverlayPoint
    try {
      point = this.options.cursorPoint()
    } catch (error) {
      console.error('[screen] could not read the cursor position', error)
      return
    }

    if (!this.isOverlayReady()) {
      if (!this.pointerDown) {
        if (!this.bootSamples) this.bootSamples = []
        const last = this.bootSamples[this.bootSamples.length - 1]
        if (!last || last.x !== point.x || last.y !== point.y) {
          this.bootSamples.push({ x: point.x, y: point.y, t: this.now() })
          if (this.bootSamples.length > BOOT_SAMPLE_CAP) {
            this.bootSamples.shift()
          }
        }
      }
      return
    }

    if (this.bootSamples) {
      this.flushBootSamples()
    }

    let display = active.display
    let relative = { x: point.x - display.bounds.x, y: point.y - display.bounds.y }
    if (
      relative.x < 0 ||
      relative.y < 0 ||
      relative.x >= display.bounds.width ||
      relative.y >= display.bounds.height
    ) {
      display = this.switchDisplayIfNeeded(active)
      relative = { x: point.x - display.bounds.x, y: point.y - display.bounds.y }
      if (
        relative.x < 0 ||
        relative.y < 0 ||
        relative.x >= display.bounds.width ||
        relative.y >= display.bounds.height
      ) {
        return
      }
    }

    if (this.pointerDown) {
      this.options.overlay.point(relative)
      return
    }

    const wasMarked = this.tracker.marked
    if (this.tracker.add(relative)) {
      if (this.pendingOriginPoint) {
        this.options.overlay.point(this.pendingOriginPoint)
        this.pendingOriginPoint = null
      }
      this.options.overlay.point(relative)
      if (!wasMarked && this.tracker.marked) {
        this.handleStrokeStarted()
      }
    }
  }

  private safeSetPointerDown(down: boolean): void {
    try {
      this.options.overlay.setPointerDown?.(down)
    } catch {
      // ignore pointer-down sync errors
    }
  }

  private safeCancelOverlay(): void {
    try {
      this.options.overlay.cancel()
    } catch (error) {
      console.error('[screen] could not clear the overlay', error)
    }
  }

  private safeHideOverlay(): void {
    try {
      this.options.overlay.hide()
    } catch (error) {
      console.error('[screen] could not hide the overlay', error)
    }
  }

  private safeRevealOverlay(): void {
    try {
      this.options.overlay.reveal?.()
    } catch (error) {
      console.error('[screen] could not reveal the overlay', error)
    }
  }

  private safeRejectGesture(payload: ScreenOverlayGestureReject): void {
    try {
      this.options.overlay.rejectGesture?.(payload)
    } catch (error) {
      console.error('[screen] could not reject the gesture', error)
    }
  }

  private safeSetContentProtection(enabled: boolean): void {
    try {
      this.options.overlay.setContentProtection?.(enabled)
    } catch {
      // ignore content-protection cleanup errors
    }
  }
}
