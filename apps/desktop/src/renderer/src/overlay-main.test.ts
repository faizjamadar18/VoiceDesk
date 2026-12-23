import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  ScreenOverlayCompose,
  ScreenOverlayGestureCaptureRequest,
  ScreenOverlayGestureDetected,
  ScreenOverlayGestureReject,
  ScreenOverlayPoint,
  ScreenOverlayStart
} from '../../shared/types'

interface RecordedGradient {
  x0: number
  y0: number
  x1: number
  y1: number
  stops: Array<{ offset: number; color: string }>
}

function createFakeContext() {
  const gradients: RecordedGradient[] = []
  const strokeStyles: unknown[] = []
  const lineWidths: number[] = []
  const globalAlphas: number[] = []
  const setTransforms: unknown[][] = []
  const clears: unknown[][] = []

  const ctx = {
    canvas: { width: 1, height: 1 },
    globalCompositeOperation: 'source-over',
    lineCap: 'butt',
    lineJoin: 'miter',
    lineWidth: 1,
    globalAlpha: 1,
    strokeStyle: '' as unknown,
    fillStyle: '' as unknown,
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'low',
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: '',
    shadowBlur: 0,
    save: vi.fn(),
    restore: vi.fn(),
    clearRect: vi.fn((...args: unknown[]) => {
      clears.push(args)
    }),
    setTransform: vi.fn((...args: unknown[]) => {
      setTransforms.push(args)
    }),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    closePath: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    fillRect: vi.fn(),
    fillText: vi.fn(),
    drawImage: vi.fn(),
    scale: vi.fn(),
    getImageData: vi.fn((_x: number, _y: number, w: number, h: number) => ({
      data: new Uint8ClampedArray(Math.max(1, w * h * 4))
    })),
    putImageData: vi.fn(),
    stroke: vi.fn(function (this: { strokeStyle: unknown; lineWidth: number; globalAlpha: number }) {
      strokeStyles.push(this.strokeStyle)
      lineWidths.push(this.lineWidth)
      globalAlphas.push(this.globalAlpha)
    }),
    createLinearGradient: vi.fn((x0: number, y0: number, x1: number, y1: number) => {
      const grad: RecordedGradient = { x0, y0, x1, y1, stops: [] }
      gradients.push(grad)
      return {
        addColorStop(offset: number, color: string) {
          grad.stops.push({ offset, color })
        }
      }
    })
  }

  return { ctx, gradients, strokeStyles, lineWidths, globalAlphas, setTransforms, clears }
}

interface OverlayHarness {
  emitStart: (payload: ScreenOverlayStart) => void
  emitPoint: (point: ScreenOverlayPoint) => void
  emitFinish: () => void
  emitCancel: () => void
  emitSetGestures: (enabled: boolean) => void
  emitSetPointerDown: (down: boolean) => void
  emitCaptureGesture: (payload: ScreenOverlayGestureCaptureRequest) => void
  emitRejectGesture: (payload: ScreenOverlayGestureReject) => void
  flushRaf: () => void
  setNow: (ms: number) => void
  widthWrites: number[]
  heightWrites: number[]
  sentGestures: ScreenOverlayGestureDetected[]
  sentCaptureErrors: Array<{ seq: number; message: string }>
  sentCaptured: unknown[]
  ctxState: ReturnType<typeof createFakeContext>
  doc: { title: string }
  setDpr: (dpr: number) => void
  setViewport: (width: number, height: number) => void
  emitResize: () => void
  rafQueue: FrameRequestCallback[]
}

async function setupOverlay(options: { dpr?: number } = {}): Promise<OverlayHarness> {
  vi.resetModules()

  let nowMs = 1000
  let dpr = options.dpr ?? 1
  let innerWidth = 1000
  let innerHeight = 800
  const resizeListeners: Array<() => void> = []
  const rafQueue: FrameRequestCallback[] = []
  const widthWrites: number[] = []
  const heightWrites: number[] = []
  const sentGestures: ScreenOverlayGestureDetected[] = []
  const sentCaptureErrors: Array<{ seq: number; message: string }> = []
  const sentCaptured: unknown[] = []
  const ctxState = createFakeContext()

  class FakeHTMLCanvasElement {
    private _width = 1
    private _height = 1
    style: Record<string, string> = {}
    get width(): number {
      return this._width
    }
    set width(value: number) {
      widthWrites.push(value)
      this._width = value
      ctxState.ctx.canvas.width = value
    }
    get height(): number {
      return this._height
    }
    set height(value: number) {
      heightWrites.push(value)
      this._height = value
      ctxState.ctx.canvas.height = value
    }
    getContext(): unknown {
      return ctxState.ctx
    }
    toBlob(cb: (blob: Blob | null) => void): void {
      cb(new Blob([new Uint8Array([0xff, 0xd8, 0xd9])], { type: 'image/jpeg' }))
    }
    toDataURL(): string {
      return 'data:image/png;base64,fake'
    }
  }

  const canvas = new FakeHTMLCanvasElement()
  const tagElement = {
    offsetWidth: 140,
    offsetHeight: 26,
    style: {} as Record<string, string>,
    classList: {
      add: vi.fn(),
      remove: vi.fn()
    }
  }
  const tagLabel = { textContent: '' }

  const doc = {
    title: '',
    body: { appendChild: vi.fn() },
    head: { appendChild: vi.fn() },
    getElementById: vi.fn((id: string) => {
      if (id === 'overlay-canvas') return canvas
      if (id === 'tag') return tagElement
      if (id === 'tag-label') return tagLabel
      return null
    }),
    createElement: vi.fn(() => new FakeHTMLCanvasElement()),
    createElementNS: vi.fn(() => ({
      setAttribute: vi.fn(),
      appendChild: vi.fn()
    }))
  }

  let onStart!: (payload: ScreenOverlayStart) => void
  let onPoint!: (point: ScreenOverlayPoint) => void
  let onFinish!: () => void
  let onCancel!: () => void
  let onCompose!: (payload: ScreenOverlayCompose) => void
  let onSetGestures!: (enabled: boolean) => void
  let onSetPointerDown!: (down: boolean) => void
  let onCaptureGesture!: (payload: ScreenOverlayGestureCaptureRequest) => void
  let onRejectGesture!: (payload: ScreenOverlayGestureReject) => void

  const kestrelOverlay = {
    onStart: (cb: typeof onStart) => {
      onStart = cb
      return () => {}
    },
    onPoint: (cb: typeof onPoint) => {
      onPoint = cb
      return () => {}
    },
    onFinish: (cb: typeof onFinish) => {
      onFinish = cb
      return () => {}
    },
    onCancel: (cb: typeof onCancel) => {
      onCancel = cb
      return () => {}
    },
    onCompose: (cb: typeof onCompose) => {
      onCompose = cb
      return () => {}
    },
    onSetGestures: (cb: typeof onSetGestures) => {
      onSetGestures = cb
      return () => {}
    },
    onSetPointerDown: (cb: typeof onSetPointerDown) => {
      onSetPointerDown = cb
      return () => {}
    },
    onCaptureGesture: (cb: typeof onCaptureGesture) => {
      onCaptureGesture = cb
      return () => {}
    },
    onRejectGesture: (cb: typeof onRejectGesture) => {
      onRejectGesture = cb
      return () => {}
    },
    notifyReady: vi.fn(),
    acknowledgeFinish: vi.fn(),
    sendComposed: vi.fn(),
    sendComposeError: vi.fn(),
    sendGestureDetected: (payload: ScreenOverlayGestureDetected) => {
      sentGestures.push(payload)
    },
    sendGestureCaptured: (payload: unknown) => {
      sentCaptured.push(payload)
    },
    sendGestureCaptureError: (seq: number, message: string) => {
      sentCaptureErrors.push({ seq, message })
    }
  }

  const win = {
    get devicePixelRatio() {
      return dpr
    },
    get innerWidth() {
      return innerWidth
    },
    get innerHeight() {
      return innerHeight
    },
    addEventListener: vi.fn((ev: string, cb: () => void) => {
      if (ev === 'resize') resizeListeners.push(cb)
    }),
    kestrelOverlay,
    requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
      rafQueue.push(cb)
      return rafQueue.length
    }),
    cancelAnimationFrame: vi.fn(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis)
  }

  vi.stubGlobal('HTMLCanvasElement', FakeHTMLCanvasElement)
  vi.stubGlobal('document', doc)
  vi.stubGlobal('window', win)
  vi.stubGlobal('performance', {
    timeOrigin: 0,
    now: () => nowMs
  })
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({
      width: 200,
      height: 200,
      close: vi.fn()
    }))
  )

  await import('./overlay-main')

  return {
    emitStart: (p) => onStart(p),
    emitPoint: (p) => onPoint(p),
    emitFinish: () => onFinish(),
    emitCancel: () => onCancel(),
    emitSetGestures: (e) => onSetGestures(e),
    emitSetPointerDown: (d) => onSetPointerDown(d),
    emitCaptureGesture: (p) => onCaptureGesture(p),
    emitRejectGesture: (p) => onRejectGesture(p),
    flushRaf: () => {
      const batch = rafQueue.splice(0)
      for (const cb of batch) cb(nowMs)
    },
    setNow: (ms) => {
      nowMs = ms
    },
    widthWrites,
    heightWrites,
    sentGestures,
    sentCaptureErrors,
    sentCaptured,
    ctxState,
    doc,
    setDpr: (next) => {
      dpr = next
    },
    setViewport: (width, height) => {
      innerWidth = width
      innerHeight = height
    },
    emitResize: () => {
      for (const cb of resizeListeners) cb()
    },
    rafQueue
  }
}

function feedCircle(harness: OverlayHarness, cx: number, cy: number, r: number, startMs: number): void {
  for (let i = 0; i <= 24; i += 1) {
    const theta = (i / 24) * Math.PI * 2
    harness.setNow(startMs + i * 20)
    harness.emitPoint({
      x: cx + Math.cos(theta) * r,
      y: cy + Math.sin(theta) * r
    })
  }
}

beforeEach(() => {
  vi.restoreAllMocks()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('overlay-main', () => {
  it('resets pointerDown inside handleStart and handleCancel so subsequent circles detect', async () => {
    const h = await setupOverlay()
    h.emitStart({ width: 1000, height: 800, gestures: true })
    h.emitSetPointerDown(true)

    // Starting a new session clears stale pointerDown
    h.emitStart({ width: 1000, height: 800, gestures: true })
    feedCircle(h, 400, 300, 80, 1000)
    expect(h.sentGestures).toHaveLength(1)

    // Cancelling also clears stale pointerDown
    h.emitSetPointerDown(true)
    h.emitCancel()
    h.emitSetGestures(true)
    feedCircle(h, 400, 300, 80, 3000)
    expect(h.sentGestures).toHaveLength(2)
  })

  it('caps pixelRatio at 2 and skips reassigning canvas dimensions when unchanged', async () => {
    const h = await setupOverlay({ dpr: 3 })
    h.emitStart({ width: 1000, height: 500, gestures: true })
    expect(h.widthWrites).toEqual([2000])
    expect(h.heightWrites).toEqual([1000])

    h.emitStart({ width: 1000, height: 500, gestures: true })
    expect(h.widthWrites).toEqual([2000])
    expect(h.heightWrites).toEqual([1000])
  })

  it('emits multi-stop timestamp decay gradient and handles closed circle without collapsing', async () => {
    const h = await setupOverlay()
    h.emitStart({ width: 1000, height: 800, gestures: true })

    h.setNow(1000)
    h.emitPoint({ x: 100, y: 100 })
    h.setNow(1060)
    h.emitPoint({ x: 180, y: 100 })
    h.setNow(1120)
    h.emitPoint({ x: 240, y: 160 })
    h.flushRaf()

    const grad = h.ctxState.gradients.at(-1)
    expect(grad?.stops.length).toBe(3)
    expect(grad?.stops[0].offset).toBe(0)
    expect(grad?.stops[1].offset).toBe(0.5)
    expect(grad?.stops[2].offset).toBe(1)

    // Close loop back to exact start point (head === tail)
    h.setNow(1180)
    h.emitPoint({ x: 100, y: 100 })
    h.flushRaf()

    // Still paints both glow (lineWidth 20, alpha 0.14) and core (lineWidth 8, alpha 0.55)
    expect(h.ctxState.lineWidths.slice(-2)).toEqual([20, 8])
    expect(h.ctxState.globalAlphas.slice(-2)).toEqual([0.14, 0.55])
    expect(typeof h.ctxState.strokeStyles.at(-1)).toBe('string')
  })

  it('accepts fine sub-1px movements in handlePoint', async () => {
    const h = await setupOverlay()
    h.emitStart({ width: 1000, height: 800, gestures: false })

    h.setNow(1000)
    h.emitPoint({ x: 100, y: 100 })
    h.setNow(1020)
    h.emitPoint({ x: 100.5, y: 100 })
    h.flushRaf()

    expect(h.ctxState.gradients.length).toBe(1)
  })

  it('notifies main once on stroke start after double-rAF', async () => {
    const h = await setupOverlay()
    h.emitStart({ width: 1000, height: 800, gestures: false })

    h.emitPoint({ x: 10, y: 10 })
    h.emitPoint({ x: 20, y: 20 })
    expect(h.doc.title).toBe('')

    h.flushRaf()
    expect(h.doc.title).toBe('')

    h.flushRaf()
    expect(h.doc.title).toMatch(/^stroke:/)
  })

  it('catches errors in handleCaptureGesture and prunes gestureStrokes older than 8 sequences', async () => {
    const h = await setupOverlay()
    h.emitStart({ width: 1000, height: 800, gestures: true })

    for (let i = 0; i < 9; i += 1) {
      feedCircle(h, 400 + i * 5, 300, 80, 1000 + i * 2000)
    }
    expect(h.sentGestures).toHaveLength(9)

    // Sequence 1 should have been pruned once sequence 9 arrived (keeps 8 newest)
    h.emitCaptureGesture({
      seq: 1,
      badge: 1,
      image: new Uint8Array([1, 2, 3]),
      rect: { x: 0, y: 0, width: 200, height: 200 },
      scale: 1,
      afterCaptureAtMs: 0
    })
    await Promise.resolve()
    expect(h.sentCaptureErrors).toEqual([
      { seq: 1, message: 'Gesture stroke was not found.' }
    ])

    // Force bitmap failure on sequence 9 — must catch and reply cleanly
    vi.stubGlobal(
      'createImageBitmap',
      vi.fn(async () => {
        throw new Error('bitmap boom')
      })
    )
    h.emitCaptureGesture({
      seq: 9,
      badge: 9,
      image: new Uint8Array([1, 2, 3]),
      rect: { x: 0, y: 0, width: 200, height: 200 },
      scale: 1,
      afterCaptureAtMs: 0
    })
    await new Promise((r) => setTimeout(r, 0))
    expect(h.sentCaptureErrors.at(-1)).toEqual({ seq: 9, message: 'bitmap boom' })
  })

  it('resizes canvas backing store on window resize across monitors without wiping when unchanged', async () => {
    const h = await setupOverlay({ dpr: 1 })
    h.emitStart({ width: 1920, height: 1080, gestures: true })
    expect(h.widthWrites).toEqual([1920])
    expect(h.heightWrites).toEqual([1080])

    // Same size resize must not reassign canvas dimensions
    h.setViewport(1920, 1080)
    h.emitResize()
    expect(h.widthWrites).toEqual([1920])
    expect(h.heightWrites).toEqual([1080])

    // Moving onto a larger 2x monitor updates canvas backing store (capped at 2x)
    h.setViewport(2560, 1440)
    h.setDpr(2.5)
    h.emitResize()
    expect(h.widthWrites).toEqual([1920, 5120])
    expect(h.heightWrites).toEqual([1080, 2880])
  })

  it('uses solid color fallback when head returns within 0.01px of tail', async () => {
    const h = await setupOverlay()
    h.emitStart({ width: 1000, height: 800, gestures: true })

    h.setNow(1000)
    h.emitPoint({ x: 100, y: 100 })
    h.setNow(1060)
    h.emitPoint({ x: 180, y: 100 })
    h.setNow(1120)
    h.emitPoint({ x: 100.005, y: 100 })
    h.flushRaf()

    expect(typeof h.ctxState.strokeStyles.at(-1)).toBe('string')
  })
})
