import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GestureRecognizer,
  G_CLOSE_RAD,
  G_CLOSE_TOL_FRAC,
  G_CLOSE_TOL_MAX,
  G_CLOSE_TOL_MIN,
  G_COOLDOWN_MS,
  G_DECIMATE_PX,
  G_DIAG_MIN,
  G_LAP_CAP,
  G_MAX_POINTS,
  G_MIN_POINTS,
  G_RATIO_MIN,
  G_SCRIBBLE_PATH_MIN,
  G_SCRIBBLE_WINDOW_MS,
  G_SHARP_MIN,
  G_SHARP_RAD,
  G_STROKE_MAX_GAP,
  G_WINDOW_MS,
  detectGesture
} from '../renderer/src/gesture-detector'
import type {
  ScreenOverlayGestureCaptureRequest,
  ScreenOverlayGestureCaptured,
  ScreenOverlayGestureDetected,
  ScreenOverlayGestureReject,
  ScreenOverlayPoint
} from '../shared/types'
import {
  BOOT_REPLAY_MAX_GAP_MS,
  BOOT_REPLAY_RECENCY_MS,
  BOOT_SAMPLE_CAP,
  DISPLAY_WATCH_INTERVAL_MS,
  GESTURE_CROP_MAX_LONG_EDGE_PX,
  GESTURE_FRAME_MAX_AGE_MS,
  MAX_GESTURE_SHOTS,
  OverlayScreenService,
  SCREEN_POLL_INTERVAL_MS,
  computeGestureCropRect,
  gestureRegionsOverlap,
  type ScreenDisplay,
  type ScreenOverlayController,
  type ScreenRect
} from './screen-service'

const PRIMARY_DISPLAY: ScreenDisplay = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  size: { width: 1920, height: 1080 },
  scaleFactor: 1
}

function makeCirclePoints(
  cx: number,
  cy: number,
  r: number,
  count = 24,
  startT = 1000
): Array<{ x: number; y: number; t: number }> {
  const pts: Array<{ x: number; y: number; t: number }> = []
  for (let i = 0; i <= count; i += 1) {
    const theta = (i / count) * Math.PI * 2
    pts.push({
      x: cx + Math.cos(theta) * r,
      y: cy + Math.sin(theta) * r,
      t: startT + i * 20
    })
  }
  return pts
}

function makeScribblePoints(
  startX: number,
  startY: number,
  startT = 1000
): Array<{ x: number; y: number; t: number }> {
  // Zig-zag back and forth with >= 4 sharp reversals and pathLen >= 110
  const waypoints = [
    [0, 0],
    [18, 8],
    [36, 16],
    [54, 24],
    [72, 32],
    [52, 42],
    [32, 52],
    [12, 62],
    [36, 70],
    [60, 78],
    [84, 86],
    [60, 94],
    [36, 102],
    [12, 110],
    [40, 116],
    [68, 122]
  ]
  return waypoints.map(([dx, dy], idx) => ({
    x: startX + dx,
    y: startY + dy,
    t: startT + idx * 30
  }))
}

interface MockOverlayControls {
  controller: ScreenOverlayController
  emitGesture: (gesture: ScreenOverlayGestureDetected) => void
  shows: Array<{ bounds: ScreenRect; cursor?: ScreenOverlayPoint; options?: { gestures?: boolean } }>
  hides: number
  reveals: number
  cancels: number
  pointerDownCalls: boolean[]
  gestureToggleCalls: boolean[]
  captureRequests: ScreenOverlayGestureCaptureRequest[]
  rejections: ScreenOverlayGestureReject[]
  contentProtectionCalls: boolean[]
}

function createMockOverlay(
  overrides: {
    setContentProtection?: (enabled: boolean) => boolean
    captureGesture?: (
      req: ScreenOverlayGestureCaptureRequest
    ) => Promise<ScreenOverlayGestureCaptured>
  } = {}
): MockOverlayControls {
  let gestureHandler: ((gesture: ScreenOverlayGestureDetected) => void) | null = null
  const shows: MockOverlayControls['shows'] = []
  const pointerDownCalls: boolean[] = []
  const gestureToggleCalls: boolean[] = []
  const captureRequests: ScreenOverlayGestureCaptureRequest[] = []
  const rejections: ScreenOverlayGestureReject[] = []
  const contentProtectionCalls: boolean[] = []

  const controls: MockOverlayControls = {
    shows,
    hides: 0,
    reveals: 0,
    cancels: 0,
    pointerDownCalls,
    gestureToggleCalls,
    captureRequests,
    rejections,
    contentProtectionCalls,
    emitGesture: (gesture) => {
      gestureHandler?.(gesture)
    },
    controller: {
      show(bounds, initialCursor, options) {
        shows.push({ bounds, cursor: initialCursor, options })
      },
      hide() {
        controls.hides += 1
      },
      reveal() {
        controls.reveals += 1
      },
      point() {},
      async finish() {},
      async compose(image) {
        return image
      },
      cancel() {
        controls.cancels += 1
      },
      setGestures(enabled) {
        gestureToggleCalls.push(enabled)
      },
      setPointerDown(down) {
        pointerDownCalls.push(down)
      },
      onGestureDetected(cb) {
        gestureHandler = cb
        return () => {
          gestureHandler = null
        }
      },
      async captureGesture(req) {
        captureRequests.push(req)
        if (overrides.captureGesture) {
          return overrides.captureGesture(req)
        }
        return {
          seq: req.seq,
          full: new Uint8Array([0xff, 0xd8, req.badge, 0xd9]),
          thumbDataUrl: `data:image/png;base64,thumb-${req.badge}`,
          capturedAtMs: 5000 + req.badge
        }
      },
      rejectGesture(payload) {
        rejections.push(payload)
      },
      setContentProtection(enabled) {
        contentProtectionCalls.push(enabled)
        return overrides.setContentProtection ? overrides.setContentProtection(enabled) : true
      }
    }
  }

  return controls
}

afterEach(() => {
  vi.useRealTimers()
})

describe('gesture-detector', () => {
  it('exposes exact VoiceOS 0.1.45 detection constants', () => {
    expect(G_WINDOW_MS).toBe(5000)
    expect(G_DECIMATE_PX).toBe(3)
    expect(G_COOLDOWN_MS).toBe(900)
    expect(G_DIAG_MIN).toBe(36)
    expect(G_MIN_POINTS).toBe(12)
    expect(G_MAX_POINTS).toBe(1600)
    expect(G_CLOSE_RAD).toBe(5.9)
    expect(G_CLOSE_TOL_MIN).toBe(26)
    expect(G_CLOSE_TOL_FRAC).toBe(0.14)
    expect(G_CLOSE_TOL_MAX).toBe(110)
    expect(G_LAP_CAP).toBeCloseTo(2 * Math.PI + 0.5)
    expect(G_STROKE_MAX_GAP).toBe(140)
    expect(G_SHARP_RAD).toBe(2.1)
    expect(G_SHARP_MIN).toBe(4)
    expect(G_RATIO_MIN).toBe(2.2)
    expect(G_SCRIBBLE_WINDOW_MS).toBe(2200)
    expect(G_SCRIBBLE_PATH_MIN).toBe(110)
  })

  it('detects a closed circle and enforces cooldown', () => {
    const recognizer = new GestureRecognizer({ gesturesEnabled: true, maxDiag: 2200 })
    const circle = makeCirclePoints(400, 300, 80, 24, 1000)

    let detected = null
    for (const p of circle) {
      const hit = recognizer.feed(p.x, p.y, p.t)
      if (hit) {
        detected = hit
        break
      }
    }

    expect(detected).not.toBeNull()
    expect(detected?.kind).toBe('circle')
    expect(detected?.width).toBeGreaterThan(120)
    expect(detected?.height).toBeGreaterThan(120)

    // Immediately feeding another circle within G_COOLDOWN_MS (900ms) is ignored
    const earlyCircle = makeCirclePoints(700, 300, 80, 24, circle[circle.length - 1].t + 100)
    let earlyDetected = null
    for (const p of earlyCircle) {
      const hit = recognizer.feed(p.x, p.y, p.t)
      if (hit) earlyDetected = hit
    }
    expect(earlyDetected).toBeNull()
  })

  it('detects a scribble with >= 4 sharp reversals', () => {
    const pts = makeScribblePoints(200, 200, 1000)
    const detected = detectGesture(pts, 2200)
    expect(detected).not.toBeNull()
    expect(detected?.kind).toBe('scribble')
    expect(detected?.points.length).toBeGreaterThan(0)
  })

  it('suppresses gestures when disabled or while pointerDown is true', () => {
    const recognizer = new GestureRecognizer({ gesturesEnabled: false, maxDiag: 2200 })
    const circle = makeCirclePoints(400, 300, 80, 24, 1000)
    expect(circle.some((p) => recognizer.feed(p.x, p.y, p.t) !== null)).toBe(false)

    recognizer.setGestures(true)
    // Start half a circle, then press mouse button (drag), then finish — drag must clear buffered points
    for (const p of circle.slice(0, 10)) {
      recognizer.feed(p.x, p.y, p.t)
    }
    recognizer.setPointerDown(true)
    expect(recognizer.feed(410, 310, 1300)).toBeNull()
    recognizer.setPointerDown(false)
    const secondHalfOnly = circle.slice(12).some((p) => recognizer.feed(p.x, p.y, p.t + 500) !== null)
    expect(secondHalfOnly).toBe(false)
  })
})

describe('OverlayScreenService toggles, gesture capture, dedupe, and cropping', () => {
  it('treats begin() as a strict no-op when insertText toggle is false', async () => {
    const mockOverlay = createMockOverlay()
    const cursorPoint = vi.fn(() => ({ x: 100, y: 100 }))
    const captureDisplay = vi.fn(async () => new Uint8Array(20_000).fill(1))
    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint,
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay,
      getActionToggles: () => ({ insertText: false, createPrompt: true })
    })

    service.begin()
    expect(mockOverlay.shows).toHaveLength(0)
    expect(cursorPoint).not.toHaveBeenCalled()

    const turn = await service.finish()
    expect(turn).toEqual({ marked: false, frame: null, error: null })
    expect(captureDisplay).not.toHaveBeenCalled()
  })

  it('disables gestures on start and ignores gesture events when createPrompt is false', async () => {
    const mockOverlay = createMockOverlay()
    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => ({ x: 100, y: 100 }),
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay: async () => new Uint8Array(20_000).fill(1),
      getActionToggles: () => ({ insertText: true, createPrompt: false })
    })

    service.begin()
    expect(mockOverlay.shows).toHaveLength(1)
    expect(mockOverlay.shows[0].options?.gestures).toBe(false)

    mockOverlay.emitGesture({
      seq: 1,
      kind: 'circle',
      centerX: 300,
      centerY: 300,
      minX: 250,
      minY: 250,
      width: 100,
      height: 100,
      capturedAtMs: 2000
    })

    const turn = await service.finish()
    expect(mockOverlay.captureRequests).toHaveLength(0)
    expect(turn.marked).toBe(false)
  })

  it('captures window-cropped gesture shots with 5-point sampling, sequential badges, and speech RMS', async () => {
    const mockOverlay = createMockOverlay()
    let nowMs = 1000
    const windowAtPoint = vi.fn(async (x: number, y: number) => {
      if (x >= 200 && x < 1000 && y >= 100 && y < 700) {
        return {
          found: true,
          windowId: 42,
          appName: 'Code',
          title: 'App.tsx',
          bounds: { x: 200, y: 100, width: 800, height: 600 }
        }
      }
      return { found: false, reason: 'no-window-at-point' }
    })
    const cropDisplayImage = vi.fn(async (_img, _display, rect: ScreenRect) => ({
      imageBytes: new Uint8Array([1, 2, 3, 4]),
      scale: 1,
      mimeType: 'image/jpeg' as const,
      rect
    }))

    const cursor = { x: 400, y: 300 }
    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => cursor,
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay: async () => new Uint8Array(20_000).fill(5),
      getActionToggles: () => ({ insertText: true, createPrompt: true }),
      windowAtPoint,
      cropDisplayImage,
      now: () => nowMs,
      sleep: async () => {}
    })

    service.begin()
    expect(mockOverlay.shows[0].options?.gestures).toBe(true)

    // Move cursor enough to mark stroke
    cursor.x = 460
    cursor.y = 350
    await new Promise((r) => setTimeout(r, 30))

    nowMs = 1350
    service.recordAudioRms(0.25, 350)

    const shot = await service.handleGestureDetected({
      seq: 1,
      kind: 'circle',
      centerX: 400,
      centerY: 300,
      minX: 340,
      minY: 240,
      width: 120,
      height: 120,
      capturedAtMs: 1350
    })

    expect(windowAtPoint).toHaveBeenCalledTimes(5)
    expect(cropDisplayImage).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      PRIMARY_DISPLAY,
      { x: 200, y: 100, width: 800, height: 600 },
      GESTURE_CROP_MAX_LONG_EDGE_PX
    )
    expect(shot).not.toBeNull()
    expect(shot?.badge).toBe(1)
    expect(shot?.appName).toBe('Code')
    expect(shot?.windowTitle).toBe('App.tsx')
    expect(shot?.voicedMsAtCapture).toBe(350)

    nowMs = 1800
    service.recordAudioRms(0.25, 250)
    const turn = await service.finish()

    expect(turn.marked).toBe(true)
    expect(turn.frame).not.toBeNull()
    expect(turn.gestureShots).toHaveLength(1)
    expect(turn.gestureShots?.[0].badge).toBe(1)
    expect(turn.speech).toEqual({
      startedAtMs: 1000,
      endedAtMs: 1800,
      totalVoicedMs: 600
    })
  })

  it('deduplicates overlapping gestures (>= 0.45 IoU) and falls back to padded region when no window hits', async () => {
    const mockOverlay = createMockOverlay()
    const cropDisplayImage = vi.fn(async () => ({
      imageBytes: new Uint8Array([9, 8, 7]),
      scale: 1,
      mimeType: 'image/jpeg' as const
    }))
    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => ({ x: 500, y: 500 }),
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay: async () => new Uint8Array(20_000).fill(5),
      windowAtPoint: async () => ({ found: false, reason: 'no-window-at-point' }),
      cropDisplayImage,
      sleep: async () => {}
    })

    service.begin()

    const first = await service.handleGestureDetected({
      seq: 1,
      kind: 'circle',
      centerX: 500,
      centerY: 500,
      minX: 400,
      minY: 400,
      width: 200,
      height: 200,
      capturedAtMs: 2000
    })
    expect(first?.badge).toBe(1)
    expect(first?.appName).toBeNull()
    // pad = Math.max(140, 200 * 0.4) = 140 => x=260, y=260, width=480, height=480
    expect(cropDisplayImage).toHaveBeenCalledWith(
      expect.any(Uint8Array),
      PRIMARY_DISPLAY,
      { x: 260, y: 260, width: 480, height: 480 },
      GESTURE_CROP_MAX_LONG_EDGE_PX
    )

    // Overlapping gesture (IoU > 0.45) is ignored
    expect(
      gestureRegionsOverlap(
        { x: 400, y: 400, width: 200, height: 200 },
        { x: 410, y: 410, width: 200, height: 200 }
      )
    ).toBe(true)

    const duplicate = await service.handleGestureDetected({
      seq: 2,
      kind: 'circle',
      centerX: 510,
      centerY: 510,
      minX: 410,
      minY: 410,
      width: 200,
      height: 200,
      capturedAtMs: 3000
    })
    expect(duplicate).toBeNull()
    expect(mockOverlay.captureRequests).toHaveLength(1)

    service.cancel()
  })

  it('enforces MAX_GESTURE_SHOTS = 8 and emits rejectGesture on the 9th gesture', async () => {
    const mockOverlay = createMockOverlay()
    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => ({ x: 100, y: 100 }),
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay: async () => new Uint8Array(20_000).fill(3),
      windowAtPoint: async () => ({ found: false, reason: 'no-window-at-point' }),
      cropDisplayImage: async () => ({
        imageBytes: new Uint8Array([1, 2, 3]),
        scale: 1,
        mimeType: 'image/jpeg'
      }),
      sleep: async () => {}
    })

    service.begin()

    for (let i = 0; i < MAX_GESTURE_SHOTS; i += 1) {
      const col = i % 4
      const row = Math.floor(i / 4)
      const shot = await service.handleGestureDetected({
        seq: i + 1,
        kind: 'circle',
        centerX: 150 + col * 400,
        centerY: 150 + row * 400,
        minX: 100 + col * 400,
        minY: 100 + row * 400,
        width: 100,
        height: 100,
        capturedAtMs: 1000 + i * 100
      })
      expect(shot?.badge).toBe(i + 1)
    }

    const ninth = await service.handleGestureDetected({
      seq: 9,
      kind: 'circle',
      centerX: 1700,
      centerY: 900,
      minX: 1650,
      minY: 850,
      width: 100,
      height: 100,
      capturedAtMs: 5000
    })

    expect(ninth).toBeNull()
    expect(mockOverlay.rejections).toEqual([{ seq: 9, count: 8, max: 8 }])
    service.cancel()
  })

  it('uses setContentProtection(true) when clean frame succeeds, and falls back to hide+capture+reveal if shielded frame is blank', async () => {
    // 1) Shielded frame succeeds cleanly without hiding overlay
    const mockShieldOk = createMockOverlay({ setContentProtection: () => true })
    const captureOk = vi.fn(async () => new Uint8Array(20_000).fill(9))
    const serviceOk = new OverlayScreenService({
      overlay: mockShieldOk.controller,
      cursorPoint: () => ({ x: 300, y: 300 }),
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay: captureOk,
      windowAtPoint: async () => ({ found: false }),
      cropDisplayImage: async () => ({ imageBytes: new Uint8Array([1]), scale: 1 }),
      canShieldCapture: () => true,
      sleep: async () => {}
    })

    serviceOk.begin()
    await serviceOk.handleGestureDetected({
      seq: 1,
      kind: 'circle',
      centerX: 300,
      centerY: 300,
      minX: 250,
      minY: 250,
      width: 100,
      height: 100,
      capturedAtMs: 1500
    })

    expect(mockShieldOk.contentProtectionCalls).toEqual([true, false])
    expect(mockShieldOk.hides).toBe(0)
    expect(captureOk).toHaveBeenCalledTimes(1)
    serviceOk.cancel()

    // 2) Shielded frame looks blank (< minShieldedFrameBytes) -> falls back to hide + capture + reveal
    const mockBlank = createMockOverlay({ setContentProtection: () => true })
    const captureFallback = vi
      .fn<() => Promise<Uint8Array>>()
      .mockResolvedValueOnce(new Uint8Array(500).fill(0))
      .mockResolvedValueOnce(new Uint8Array(20_000).fill(7))

    const serviceFallback = new OverlayScreenService({
      overlay: mockBlank.controller,
      cursorPoint: () => ({ x: 300, y: 300 }),
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay: captureFallback,
      windowAtPoint: async () => ({ found: false }),
      cropDisplayImage: async () => ({ imageBytes: new Uint8Array([1]), scale: 1 }),
      canShieldCapture: () => true,
      sleep: async () => {}
    })

    serviceFallback.begin()
    await serviceFallback.handleGestureDetected({
      seq: 1,
      kind: 'circle',
      centerX: 300,
      centerY: 300,
      minX: 250,
      minY: 250,
      width: 100,
      height: 100,
      capturedAtMs: 1500
    })

    expect(mockBlank.contentProtectionCalls).toEqual([true, false])
    expect(mockBlank.hides).toBe(1)
    expect(mockBlank.reveals).toBe(1)
    expect(captureFallback).toHaveBeenCalledTimes(2)
    serviceFallback.cancel()
  })

  it('clamps gesture crop output long edge to GESTURE_CROP_MAX_LONG_EDGE_PX = 2560', () => {
    expect(GESTURE_CROP_MAX_LONG_EDGE_PX).toBe(2560)
    const computed = computeGestureCropRect(
      { x: 0, y: 0, width: 1920, height: 1080 },
      1920,
      3840,
      2160
    )
    expect(computed.cropRect).toEqual({ x: 0, y: 0, width: 3840, height: 2160 })
    expect(computed.targetSize.width).toBe(2560)
    expect(computed.targetSize.height).toBe(1440)
  })

  it('uses 8ms polling, 60ms display watch, and VoiceOS boot replay bounds', () => {
    expect(SCREEN_POLL_INTERVAL_MS).toBe(8)
    expect(DISPLAY_WATCH_INTERVAL_MS).toBe(60)
    expect(BOOT_SAMPLE_CAP).toBe(240)
    expect(BOOT_REPLAY_RECENCY_MS).toBe(800)
    expect(BOOT_REPLAY_MAX_GAP_MS).toBe(150)
  })

  it('resets pointerDown on both internal state and overlay in begin, cancel, and finish', async () => {
    const mockOverlay = createMockOverlay()
    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => ({ x: 100, y: 100 }),
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay: async () => new Uint8Array(20_000).fill(1),
      windowAtPoint: async () => ({ found: false }),
      cropDisplayImage: async () => ({ imageBytes: new Uint8Array([1, 2]), scale: 1 }),
      sleep: async () => {}
    })

    service.setPointerDown(true)
    service.begin()
    expect(mockOverlay.pointerDownCalls.at(-1)).toBe(false)

    // Gesture should not be blocked by stale pointerDown after begin()
    const shot = await service.handleGestureDetected({
      seq: 1,
      kind: 'circle',
      centerX: 300,
      centerY: 300,
      minX: 250,
      minY: 250,
      width: 100,
      height: 100,
      capturedAtMs: 1200
    })
    expect(shot?.badge).toBe(1)

    service.setPointerDown(true)
    service.cancel()
    expect(mockOverlay.pointerDownCalls.at(-1)).toBe(false)

    service.begin()
    service.setPointerDown(true)
    await service.finish()
    expect(mockOverlay.pointerDownCalls.at(-1)).toBe(false)
  })

  it('pre-captures a clean display frame on stroke start and reuses it within GESTURE_FRAME_MAX_AGE_MS', async () => {
    let strokeListener: (() => void) | null = null
    let nowMs = 1000
    const mockOverlay = createMockOverlay()
    mockOverlay.controller.onStrokeStarted = (cb) => {
      strokeListener = cb
      return () => {
        strokeListener = null
      }
    }
    const emitStroke = (): void => {
      strokeListener?.()
    }
    const captureDisplay = vi.fn(async () => new Uint8Array(20_000).fill(8))
    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => ({ x: 200, y: 200 }),
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay,
      windowAtPoint: async () => ({ found: false }),
      cropDisplayImage: async () => ({ imageBytes: new Uint8Array([1]), scale: 1 }),
      canShieldCapture: () => true,
      now: () => nowMs,
      sleep: async () => {}
    })

    service.begin()
    emitStroke()
    await Promise.resolve()
    await Promise.resolve()
    expect(captureDisplay).toHaveBeenCalledTimes(1)

    // Gesture inside GESTURE_FRAME_MAX_AGE_MS reuses warm frame
    nowMs = 1000 + GESTURE_FRAME_MAX_AGE_MS - 100
    const shot = await service.handleGestureDetected({
      seq: 1,
      kind: 'circle',
      centerX: 300,
      centerY: 300,
      minX: 250,
      minY: 250,
      width: 100,
      height: 100,
      capturedAtMs: nowMs
    })
    expect(shot?.badge).toBe(1)
    expect(captureDisplay).toHaveBeenCalledTimes(1)
    service.cancel()
  })

  it('serializes concurrent handleGestureDetected calls instead of silently dropping the 2nd circle', async () => {
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let callCount = 0
    const mockOverlay = createMockOverlay({
      captureGesture: async (req) => {
        callCount += 1
        if (callCount === 1) {
          await firstGate
        }
        return {
          seq: req.seq,
          full: new Uint8Array([0xff, 0xd8, req.badge, 0xd9]),
          thumbDataUrl: `data:image/png;base64,thumb-${req.badge}`,
          capturedAtMs: 5000 + req.badge
        }
      }
    })
    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => ({ x: 100, y: 100 }),
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay: async () => new Uint8Array(20_000).fill(5),
      windowAtPoint: async () => ({ found: false }),
      cropDisplayImage: async () => ({ imageBytes: new Uint8Array([1, 2]), scale: 1 }),
      canShieldCapture: () => true,
      sleep: async () => {}
    })

    service.begin()
    const p1 = service.handleGestureDetected({
      seq: 1,
      kind: 'circle',
      centerX: 200,
      centerY: 200,
      minX: 150,
      minY: 150,
      width: 100,
      height: 100,
      capturedAtMs: 1100
    })
    const p2 = service.handleGestureDetected({
      seq: 2,
      kind: 'circle',
      centerX: 1200,
      centerY: 600,
      minX: 1150,
      minY: 550,
      width: 100,
      height: 100,
      capturedAtMs: 1200
    })
    releaseFirst()

    const [shot1, shot2] = await Promise.all([p1, p2])
    expect(shot1?.badge).toBe(1)
    expect(shot2?.badge).toBe(2)
    expect(mockOverlay.captureRequests).toHaveLength(2)
    service.cancel()
  })

  it('replays bounded recent boot samples when overlay becomes ready and drops stale/gapped samples', async () => {
    vi.useFakeTimers()
    let nowMs = 1000
    let ready = false
    let onReadyCb: (() => void) | null = null
    const points: ScreenOverlayPoint[] = []
    const cursor = { x: 100, y: 100 }
    const mockOverlay = createMockOverlay()
    mockOverlay.controller.isReady = () => ready
    mockOverlay.controller.onReady = (cb) => {
      onReadyCb = cb
      return () => {
        onReadyCb = null
      }
    }
    const emitReady = (): void => {
      onReadyCb?.()
    }
    mockOverlay.controller.point = (p) => {
      points.push(p)
    }

    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => cursor,
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay: async () => new Uint8Array(20_000).fill(1),
      now: () => nowMs,
      sleep: async () => {}
    })

    service.begin()
    // Old point outside recency window (> 800ms) followed by a gap (> 150ms)
    cursor.x = 120
    nowMs = 1400
    await vi.advanceTimersByTimeAsync(8)
    cursor.x = 150
    nowMs = 1600
    await vi.advanceTimersByTimeAsync(8)
    cursor.x = 165
    nowMs = 1620
    await vi.advanceTimersByTimeAsync(8)
    expect(points).toHaveLength(0)

    ready = true
    nowMs = 1650
    emitReady()

    // Only the continuous recent run (150 -> 165) should replay; 100 and 120 are separated by >150ms gap
    expect(points).toEqual([
      { x: 150, y: 100 },
      { x: 165, y: 100 }
    ])
    service.cancel()
  })

  it('tracks cursor moving across monitors without dropping points and refits bounds', async () => {
    vi.useFakeTimers()
    const SECOND_DISPLAY: ScreenDisplay = {
      id: 2,
      bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
      size: { width: 1920, height: 1080 },
      scaleFactor: 1
    }
    const cursor = { x: 100, y: 100 }
    const points: ScreenOverlayPoint[] = []
    const fitted: ScreenRect[] = []
    const mockOverlay = createMockOverlay()
    mockOverlay.controller.point = (p) => points.push(p)
    mockOverlay.controller.fitBounds = (b) => fitted.push(b)

    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => cursor,
      displayUnderCursor: () => (cursor.x >= 1920 ? SECOND_DISPLAY : PRIMARY_DISPLAY),
      captureDisplay: async () => new Uint8Array(20_000).fill(1),
      sleep: async () => {}
    })

    service.begin()
    cursor.x = 2050
    cursor.y = 320
    await vi.advanceTimersByTimeAsync(16)

    expect(fitted).toEqual([SECOND_DISPLAY.bounds])
    expect(points).toContainEqual({ x: 130, y: 320 })
    service.cancel()
  })

  it('defers emitting the initial anchor until cursor moves, then replays origin + moved point without losing the stroke start', async () => {
    vi.useFakeTimers()
    const points: ScreenOverlayPoint[] = []
    const cursor = { x: 400, y: 300 }
    const captureDisplay = vi.fn(async () => new Uint8Array(20_000).fill(1))
    const mockOverlay = createMockOverlay()
    mockOverlay.controller.point = (p) => points.push(p)

    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => cursor,
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay,
      sleep: async () => {}
    })

    service.begin()
    // Stationary cursor at begin() must not emit a stroke point or fire clean capture
    await vi.advanceTimersByTimeAsync(16)
    expect(points).toEqual([])
    expect(captureDisplay).not.toHaveBeenCalled()

    // Once cursor moves >= MIN_POINT_DISTANCE_DIP, both origin and new point emit in order
    cursor.x = 408
    cursor.y = 306
    await vi.advanceTimersByTimeAsync(8)
    expect(points).toEqual([
      { x: 400, y: 300 },
      { x: 408, y: 306 }
    ])
    service.cancel()
  })

  it('invalidates cachedCleanFrame when setPointerDown(true) runs mid-session so post-click circles re-capture', async () => {
    let nowMs = 1000
    let strokeListener: (() => void) | null = null
    const mockOverlay = createMockOverlay()
    mockOverlay.controller.onStrokeStarted = (cb) => {
      strokeListener = cb
      return () => {
        strokeListener = null
      }
    }
    const emitStroke = (): void => {
      strokeListener?.()
    }
    const captureDisplay = vi.fn(async () => new Uint8Array(20_000).fill(7))

    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => ({ x: 200, y: 200 }),
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay,
      windowAtPoint: async () => ({ found: false }),
      cropDisplayImage: async () => ({ imageBytes: new Uint8Array([1, 2]), scale: 1 }),
      canShieldCapture: () => true,
      now: () => nowMs,
      sleep: async () => {}
    })

    service.begin()
    emitStroke()
    await Promise.resolve()
    await Promise.resolve()
    expect(captureDisplay).toHaveBeenCalledTimes(1)

    // User clicks UI mid-hold (changing in-app state without changing OS active window)
    nowMs = 1200
    service.setPointerDown(true)
    service.setPointerDown(false)

    // Next circle must capture a fresh clean frame instead of reusing the pre-click cache
    nowMs = 1300
    const shot = await service.handleGestureDetected({
      seq: 1,
      kind: 'circle',
      centerX: 300,
      centerY: 300,
      minX: 250,
      minY: 250,
      width: 100,
      height: 100,
      capturedAtMs: nowMs
    })
    expect(shot?.badge).toBe(1)
    expect(captureDisplay).toHaveBeenCalledTimes(2)
    service.cancel()
  })

  it('completes a 2nd circle queued right before finish() instead of dropping it', async () => {
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })
    let captureCount = 0
    const mockOverlay = createMockOverlay({
      captureGesture: async (req) => {
        captureCount += 1
        if (captureCount === 1) await firstGate
        return {
          seq: req.seq,
          full: new Uint8Array([0xff, 0xd8, req.badge, 0xd9]),
          thumbDataUrl: `data:image/png;base64,thumb-${req.badge}`,
          capturedAtMs: 5000 + req.badge
        }
      }
    })
    const service = new OverlayScreenService({
      overlay: mockOverlay.controller,
      cursorPoint: () => ({ x: 100, y: 100 }),
      displayUnderCursor: () => PRIMARY_DISPLAY,
      captureDisplay: async () => new Uint8Array(20_000).fill(5),
      windowAtPoint: async () => ({ found: false }),
      cropDisplayImage: async () => ({ imageBytes: new Uint8Array([1, 2]), scale: 1 }),
      canShieldCapture: () => true,
      sleep: async () => {}
    })

    service.begin()
    void service.handleGestureDetected({
      seq: 1,
      kind: 'circle',
      centerX: 200,
      centerY: 200,
      minX: 150,
      minY: 150,
      width: 100,
      height: 100,
      capturedAtMs: 1100
    })
    void service.handleGestureDetected({
      seq: 2,
      kind: 'circle',
      centerX: 1200,
      centerY: 600,
      minX: 1150,
      minY: 550,
      width: 100,
      height: 100,
      capturedAtMs: 1200
    })

    // User immediately releases hotkey while circle 1 is finishing and circle 2 is queued
    const finishPromise = service.finish()
    releaseFirst()
    const turn = await finishPromise
    expect(turn.gestureShots).toHaveLength(2)
    expect(turn.gestureShots?.map((s) => s.badge)).toEqual([1, 2])
  })
})

describe('gesture-detector jitter resilience', () => {
  it('still recognizes a circle when smooth circling contains 1-2px micro-jitter reversals', () => {
    const circle = makeCirclePoints(400, 300, 80, 28, 1000)
    const jittered: Array<{ x: number; y: number; t: number }> = []
    for (let i = 0; i < circle.length; i += 1) {
      jittered.push(circle[i])
      if (i > 0 && i % 4 === 0) {
        const prev = circle[i - 1]
        const cur = circle[i]
        const dx = cur.x - prev.x
        const dy = cur.y - prev.y
        const len = Math.hypot(dx, dy) || 1
        // Inject a 1.8px backward micro-jitter spike (under 3px decimation threshold)
        jittered.push({
          x: cur.x - (dx / len) * 1.8,
          y: cur.y - (dy / len) * 1.8,
          t: cur.t + 4
        })
      }
    }

    const detected = detectGesture(jittered, 2200)
    expect(detected?.kind).toBe('circle')
  })
})

describe('OverlayWindowPresenter', () => {
  it('times out captureGesture after 4000ms, clears pendingPointerDown on hide/cancel, fits bounds in up to 2 passes, and emits strokeStarted', async () => {
    vi.useFakeTimers()
    vi.resetModules()

    const ipcListeners = new Map<string, Set<(...args: unknown[]) => void>>()
    const winListeners = new Map<string, Set<(...args: unknown[]) => void>>()
    const wcListeners = new Map<string, Set<(...args: unknown[]) => void>>()
    const sent: Array<{ channel: string; payload: unknown }> = []
    let currentBounds: ScreenRect = { x: 0, y: 0, width: 1, height: 1 }
    let setBoundsCalls = 0
    const showInactive = vi.fn()
    const moveTop = vi.fn()
    const invalidate = vi.fn()

    vi.doMock('electron', () => ({
      BrowserWindow: class {},
      ipcMain: {
        on: (ch: string, fn: (...args: unknown[]) => void) => {
          const set = ipcListeners.get(ch) ?? new Set()
          set.add(fn)
          ipcListeners.set(ch, set)
        },
        removeListener: (ch: string, fn: (...args: unknown[]) => void) => {
          ipcListeners.get(ch)?.delete(fn)
        }
      }
    }))

    const { OverlayWindowPresenter } = await import('./overlay-window')
    const fakeWin = {
      isDestroyed: () => false,
      getBounds: () => ({ ...currentBounds }),
      setBounds: (next: ScreenRect) => {
        setBoundsCalls += 1
        // Simulate DPI snapping on pass 1, exact fit on pass 2
        if (setBoundsCalls === 1) {
          currentBounds = { ...next, width: next.width - 1 }
        } else {
          currentBounds = { ...next }
        }
      },
      setAlwaysOnTop: vi.fn(),
      showInactive,
      moveTop,
      hide: vi.fn(),
      destroy: vi.fn(),
      setContentProtection: vi.fn(),
      on: (ev: string, fn: (...args: unknown[]) => void) => {
        const set = winListeners.get(ev) ?? new Set()
        set.add(fn)
        winListeners.set(ev, set)
      },
      removeListener: (ev: string, fn: (...args: unknown[]) => void) => {
        winListeners.get(ev)?.delete(fn)
      },
      webContents: {
        isDestroyed: () => false,
        invalidate,
        send: (channel: string, payload?: unknown) => {
          sent.push({ channel, payload })
        },
        on: (ev: string, fn: (...args: unknown[]) => void) => {
          const set = wcListeners.get(ev) ?? new Set()
          set.add(fn)
          wcListeners.set(ev, set)
        },
        removeListener: (ev: string, fn: (...args: unknown[]) => void) => {
          wcListeners.get(ev)?.delete(fn)
        }
      }
    }

    const presenter = new OverlayWindowPresenter(fakeWin as never)
    for (const fn of wcListeners.get('did-finish-load') ?? []) fn()

    const strokeSpy = vi.fn()
    presenter.onStrokeStarted(strokeSpy)

    presenter.setPointerDown(true)
    presenter.hide()
    sent.length = 0

    presenter.show({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(setBoundsCalls).toBe(2)
    expect(currentBounds).toEqual({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(sent.some((m) => m.channel === 'kestrel:screen-overlay-set-pointer-down')).toBe(false)
    expect(showInactive).toHaveBeenCalledTimes(1)
    if (process.platform === 'win32') {
      expect(moveTop).toHaveBeenCalledTimes(1)
      expect(invalidate).toHaveBeenCalledTimes(1)
    }

    for (const fn of winListeners.get('page-title-updated') ?? []) {
      fn({ preventDefault: vi.fn() }, 'stroke:1')
    }
    expect(strokeSpy).toHaveBeenCalledTimes(1)

    const capturePromise = presenter.captureGesture({
      seq: 1,
      badge: 1,
      image: new Uint8Array([1, 2, 3]),
      rect: { x: 0, y: 0, width: 100, height: 100 },
      scale: 1,
      afterCaptureAtMs: 0
    })
    const expectation = expect(capturePromise).rejects.toThrow(/timed out/i)
    await vi.advanceTimersByTimeAsync(4_000)
    await expectation

    presenter.setPointerDown(true)
    presenter.cancel()
    sent.length = 0
    presenter.show({ x: 0, y: 0, width: 1920, height: 1080 })
    expect(sent.some((m) => m.channel === 'kestrel:screen-overlay-set-pointer-down')).toBe(false)

    presenter.dispose()
    vi.doUnmock('electron')
  })
})
