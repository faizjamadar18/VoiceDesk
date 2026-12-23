import type {
  ScreenOverlayCompose,
  ScreenOverlayGestureCaptureRequest,
  ScreenOverlayGestureReject,
  ScreenOverlayPoint,
  ScreenOverlayStart
} from '../../shared/types'
import { GestureRecognizer, type GesturePoint } from './gesture-detector'
import {
  OVERLAY_HUE,
  compositeScreenshotWithAnnotations,
  canvasToJpeg,
  drawRecordedStroke,
  parseImageBlob
} from './overlay-composite'
import './overlay.css'

const TAG_FADE_TRAVEL = 220
const TAG_OFFSET_X = 18
const TAG_OFFSET_Y = 20
const TRAIL_LIFE_MS = 360
const HUE = OVERLAY_HUE
const CAPTURE_TRAIL_MS = 3000
const REJECT_HUE = 4

interface TrailPoint {
  x: number
  y: number
  t: number
}

interface BoundingBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

interface StoredGestureStroke {
  pts: GesturePoint[]
  closed: boolean
  capturedAtMs: number
}

const canvasElement = document.getElementById('overlay-canvas')
if (!(canvasElement instanceof HTMLCanvasElement)) {
  throw new Error('Overlay canvas was not found.')
}
const canvas: HTMLCanvasElement = canvasElement
const canvasContext = canvas.getContext('2d')
if (!canvasContext) {
  throw new Error('Overlay canvas context was not available.')
}
const context: CanvasRenderingContext2D = canvasContext

const tagElement = document.getElementById('tag')
const tagLabel = document.getElementById('tag-label')

const gestureRecognizer = new GestureRecognizer({ gesturesEnabled: false })
const gestureStrokes = new Map<number, StoredGestureStroke>()

let strokes: GesturePoint[][] = []
let currentStroke: GesturePoint[] | null = null
let trailPoints: TrailPoint[] = []
let frameWidth = 1
let frameHeight = 1
let tagTravel = 0
let tagLast: ScreenOverlayPoint | null = null
let tagDone = false
let prevBox: BoundingBox | null = null
let animationFrameId: number | null = null
let pointerDown = false
let strokeNotified = false
let strokeNotifySeq = 0
let gestureSeq = 0
let lastPathTime = 0
let rejectWrap: HTMLDivElement | null = null
let rejectFadeTimer: number | null = null
let rejectRemoveTimer: number | null = null

function notifyStrokeStartedOnce(): void {
  if (strokeNotified) return
  strokeNotified = true
  const seq = ++strokeNotifySeq
  const emit = (): void => {
    if (!strokeNotified || seq !== strokeNotifySeq) return
    document.title = `stroke:${seq}`
  }
  if (typeof window.requestAnimationFrame === 'function') {
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(emit)
    })
  } else {
    emit()
  }
}

function pathNow(sampleTime?: number): number {
  const candidate = sampleTime ?? performance.timeOrigin + performance.now()
  lastPathTime = Math.max(candidate, lastPathTime + 0.001)
  return lastPathTime
}

function applySize(width: number, height: number): void {
  const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
  frameWidth = Math.max(1, Math.round(width))
  frameHeight = Math.max(1, Math.round(height))
  const targetWidth = Math.max(1, Math.round(frameWidth * pixelRatio))
  const targetHeight = Math.max(1, Math.round(frameHeight * pixelRatio))
  if (canvas.width !== targetWidth || canvas.height !== targetHeight) {
    canvas.width = targetWidth
    canvas.height = targetHeight
  }
  canvas.style.width = `${frameWidth}px`
  canvas.style.height = `${frameHeight}px`
  context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
  gestureRecognizer.setMaxDiag(Math.hypot(frameWidth, frameHeight))
}

function placeTag(x: number, y: number): void {
  if (!tagElement) return
  const width = tagElement.offsetWidth || 140
  const height = tagElement.offsetHeight || 26
  const left =
    x + TAG_OFFSET_X + width > frameWidth - 8 ? x - width - 14 : x + TAG_OFFSET_X
  const top =
    y + TAG_OFFSET_Y + height > frameHeight - 8 ? y - height - 14 : y + TAG_OFFSET_Y
  tagElement.style.left = `${left}px`
  tagElement.style.top = `${top}px`
}

function moveTag(x: number, y: number): void {
  if (tagDone || !tagElement) return
  if (tagLast) {
    tagTravel += Math.hypot(x - tagLast.x, y - tagLast.y)
  }
  tagLast = { x, y }
  if (tagTravel > TAG_FADE_TRAVEL) {
    tagDone = true
    tagElement.style.opacity = '0'
    tagElement.classList.remove('show')
    return
  }
  placeTag(x, y)
  tagElement.classList.remove('hidden')
  tagElement.classList.add('show')
  tagElement.style.opacity = '1'
}

function hideTagImmediately(): void {
  tagDone = true
  if (tagElement) {
    tagElement.style.transition = 'none'
    tagElement.style.animation = 'none'
    tagElement.style.opacity = '0'
    tagElement.classList.add('hidden')
    tagElement.classList.remove('show')
  }
}

function paintPointingTrail(): void {
  if (prevBox) {
    const pad = 14
    context.clearRect(
      prevBox.minX - pad,
      prevBox.minY - pad,
      prevBox.maxX - prevBox.minX + pad * 2,
      prevBox.maxY - prevBox.minY + pad * 2
    )
    prevBox = null
  }

  const now = performance.now()
  while (trailPoints.length > 0 && now - trailPoints[0].t > TRAIL_LIFE_MS) {
    trailPoints.shift()
  }

  if (trailPoints.length === 0) {
    return
  }

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of trailPoints) {
    if (p.x < minX) minX = p.x
    if (p.x > maxX) maxX = p.x
    if (p.y < minY) minY = p.y
    if (p.y > maxY) maxY = p.y
  }

  if (trailPoints.length >= 2) {
    const n = trailPoints.length
    const tail = trailPoints[0]
    const head = trailPoints[n - 1]
    const dx = head.x - tail.x
    const dy = head.y - tail.y

    context.save()
    context.globalCompositeOperation = 'source-over'
    context.lineCap = 'round'
    context.lineJoin = 'round'

    let grad: string | CanvasGradient
    if (Math.hypot(dx, dy) < 0.01) {
      const headAlpha = Math.max(0, 1 - (now - head.t) / TRAIL_LIFE_MS)
      grad = `hsla(${HUE},100%,60%,${headAlpha})`
    } else {
      const linear = context.createLinearGradient(tail.x, tail.y, head.x, head.y)
      for (let i = 0; i < n; i += 1) {
        const p = trailPoints[i]
        const k = Math.max(0, 1 - (now - p.t) / TRAIL_LIFE_MS)
        linear.addColorStop(i / (n - 1), `hsla(${HUE},100%,60%,${k})`)
      }
      grad = linear
    }

    context.beginPath()
    context.moveTo(trailPoints[0].x, trailPoints[0].y)
    for (let i = 1; i < n - 1; i += 1) {
      const midX = (trailPoints[i].x + trailPoints[i + 1].x) / 2
      const midY = (trailPoints[i].y + trailPoints[i + 1].y) / 2
      context.quadraticCurveTo(trailPoints[i].x, trailPoints[i].y, midX, midY)
    }
    context.lineTo(head.x, head.y)

    context.strokeStyle = grad

    context.lineWidth = 20
    context.globalAlpha = 0.14
    context.stroke()

    context.lineWidth = 8
    context.globalAlpha = 0.55
    context.stroke()

    context.restore()

    prevBox = { minX, minY, maxX, maxY }
  } else {
    const p = trailPoints[0]
    const age = now - p.t
    const alpha = Math.max(0, 1 - age / TRAIL_LIFE_MS)

    context.save()

    context.globalAlpha = 0.14 * alpha
    context.fillStyle = `hsl(${HUE}, 100%, 65%)`
    context.beginPath()
    context.arc(p.x, p.y, 14, 0, Math.PI * 2)
    context.fill()

    context.globalAlpha = 0.55 * alpha
    context.beginPath()
    context.arc(p.x, p.y, 7, 0, Math.PI * 2)
    context.fill()

    context.restore()

    prevBox = {
      minX: p.x - 14,
      minY: p.y - 14,
      maxX: p.x + 14,
      maxY: p.y + 14
    }
  }
}

function animationLoop(): void {
  animationFrameId = null
  paintPointingTrail()
  if (trailPoints.length > 0) {
    animationFrameId = window.requestAnimationFrame(animationLoop)
  }
}

function startAnimationLoop(): void {
  if (animationFrameId !== null) return
  animationFrameId = window.requestAnimationFrame(animationLoop)
}

function cursorPathsForCapture(after: number, through: number): GesturePoint[][] {
  const paths: GesturePoint[][] = []
  for (const points of strokes) {
    const path: GesturePoint[] = []
    for (const p of points) {
      if (p.t > through) break
      if (p.t >= after) path.push(p)
    }
    if (path.length >= 2) paths.push(path)
  }
  return paths
}

function captureTrailStrength(pointTime: number, capturedAtMs: number): number {
  const recent = Math.max(0, Math.min(1, 1 - (capturedAtMs - pointTime) / CAPTURE_TRAIL_MS))
  return recent * recent * recent
}

function drawCursorPathsInto(
  ctx: CanvasRenderingContext2D,
  paths: readonly GesturePoint[][],
  capturedAtMs: number,
  scale: number,
  ox: number,
  oy: number,
  coreW?: number
): void {
  interface Segment {
    start: GesturePoint
    control: GesturePoint
    end: GesturePoint
  }
  const segments: Segment[] = []
  const midpoint = (a: GesturePoint, b: GesturePoint): GesturePoint => ({
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    t: (a.t + b.t) / 2
  })

  function append(
    start: GesturePoint,
    control: GesturePoint,
    end: GesturePoint,
    depth: number
  ): void {
    if (end.t <= capturedAtMs - CAPTURE_TRAIL_MS) return
    const length =
      Math.hypot(control.x - start.x, control.y - start.y) +
      Math.hypot(end.x - control.x, end.y - control.y)
    if (!length) return
    const chord = Math.hypot(end.x - start.x, end.y - start.y)
    if (length > chord * 1.1 && depth < 6) {
      const a = midpoint(start, control)
      const b = midpoint(control, end)
      const middle = midpoint(a, b)
      append(start, a, middle, depth + 1)
      append(middle, b, end, depth + 1)
      return
    }
    segments.push({ start, control, end })
  }

  for (const pts of paths) {
    if (pts.length < 2) continue
    let start = pts[0]
    for (let i = 1; i < pts.length; i += 1) {
      const control = pts[i]
      const end = i < pts.length - 1 ? midpoint(control, pts[i + 1]) : control
      append(start, control, end, 0)
      start = end
    }
  }
  if (segments.length === 0) return

  const width = coreW || 4
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const s of segments) {
    for (const p of [s.start, s.control, s.end]) {
      minX = Math.min(minX, p.x)
      minY = Math.min(minY, p.y)
      maxX = Math.max(maxX, p.x)
      maxY = Math.max(maxY, p.y)
    }
  }

  const pad = (width * scale) / 2 + 2
  const left = Math.max(0, Math.floor((minX - ox) * scale - pad))
  const top = Math.max(0, Math.floor((minY - oy) * scale - pad))
  const right = Math.min(ctx.canvas.width, Math.ceil((maxX - ox) * scale + pad))
  const bottom = Math.min(ctx.canvas.height, Math.ceil((maxY - oy) * scale + pad))
  if (right <= left || bottom <= top) return

  const layer = document.createElement('canvas')
  layer.width = right - left
  layer.height = bottom - top
  const ink = layer.getContext('2d', { willReadFrequently: true })
  if (!ink) return

  ink.fillStyle = '#000'
  ink.fillRect(0, 0, layer.width, layer.height)
  ink.setTransform(scale, 0, 0, scale, -ox * scale - left, -oy * scale - top)
  ink.globalCompositeOperation = 'lighten'
  ink.lineCap = 'round'
  ink.lineJoin = 'round'
  ink.lineWidth = width

  for (const s of segments) {
    const gradient = ink.createLinearGradient(s.start.x, s.start.y, s.end.x, s.end.y)
    for (let i = 0; i <= 4; i += 1) {
      const k = i / 4
      const level = Math.round(
        255 * captureTrailStrength(s.start.t + (s.end.t - s.start.t) * k, capturedAtMs)
      )
      gradient.addColorStop(k, `rgb(${level},${level},${level})`)
    }
    ink.strokeStyle = gradient
    ink.beginPath()
    ink.moveTo(s.start.x, s.start.y)
    ink.quadraticCurveTo(s.control.x, s.control.y, s.end.x, s.end.y)
    ink.stroke()
  }

  const pixels = ink.getImageData(0, 0, layer.width, layer.height)
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i + 3] = pixels.data[i]
  }
  ink.putImageData(pixels, 0, 0)
  ink.setTransform(1, 0, 0, 1, 0, 0)
  ink.globalCompositeOperation = 'source-in'
  ink.fillStyle = `hsl(${HUE},100%,60%)`
  ink.fillRect(0, 0, layer.width, layer.height)

  ctx.save()
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.drawImage(layer, left, top)
  ctx.restore()
}

function drawBadgeInto(ctx: CanvasRenderingContext2D, w: number, badge: number): void {
  const r = Math.max(13, Math.min(44, Math.round(w * 0.03)))
  const cx = Math.round(r * 0.9) + r
  const cy = Math.round(r * 0.9) + r
  ctx.save()
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = r * 0.6
  ctx.fillStyle = `hsl(${HUE}, 100%, 60%)`
  ctx.beginPath()
  ctx.arc(cx, cy, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.shadowBlur = 0
  ctx.fillStyle = '#fff'
  ctx.font = `700 ${Math.round(r * 1.15)}px -apple-system, BlinkMacSystemFont, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(String(badge), cx, cy + r * 0.06)
  ctx.restore()
}

function drawGestureInkInto(
  ctx: CanvasRenderingContext2D,
  stroke: StoredGestureStroke,
  scale: number,
  ox: number,
  oy: number,
  coreW = 8,
  glowW = 20,
  hue = HUE
): void {
  let pts = stroke.pts
  if (pts.length < 2) return

  const closeLoop = stroke.closed && pts.length >= 3
  let sealMode: 'open' | 'close' | 'bridge' = 'open'
  let bridge: { c1x: number; c1y: number; c2x: number; c2y: number } | null = null

  if (closeLoop) {
    pts = pts.slice()
    while (
      pts.length > 3 &&
      Math.hypot(pts[pts.length - 1].x - pts[0].x, pts[pts.length - 1].y - pts[0].y) < 2
    ) {
      pts.pop()
    }
    const n = pts.length
    const start = pts[0]
    const end = pts[n - 1]
    const gap = Math.hypot(start.x - end.x, start.y - end.y)
    if (gap < 3) {
      sealMode = 'close'
    } else {
      let i1 = n - 2
      while (i1 > 0 && Math.hypot(end.x - pts[i1].x, end.y - pts[i1].y) < 3) i1 -= 1
      let i2 = 1
      while (i2 < n - 1 && Math.hypot(pts[i2].x - start.x, pts[i2].y - start.y) < 3) i2 += 1
      const l1 = Math.hypot(end.x - pts[i1].x, end.y - pts[i1].y) || 1
      const l2 = Math.hypot(pts[i2].x - start.x, pts[i2].y - start.y) || 1
      const d1x = (end.x - pts[i1].x) / l1
      const d1y = (end.y - pts[i1].y) / l1
      const d2x = (pts[i2].x - start.x) / l2
      const d2y = (pts[i2].y - start.y) / l2
      const ahead = (d1x * (start.x - end.x) + d1y * (start.y - end.y)) / gap
      if (ahead >= -0.5) {
        sealMode = 'bridge'
        const h = gap / 3
        bridge = {
          c1x: end.x + d1x * h,
          c1y: end.y + d1y * h,
          c2x: start.x - d2x * h,
          c2y: start.y - d2y * h
        }
      }
    }
  }

  ctx.setTransform(scale, 0, 0, scale, -ox * scale, -oy * scale)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  const drawPath = (): void => {
    ctx.beginPath()
    ctx.moveTo(pts[0].x, pts[0].y)
    for (let i = 1; i < pts.length - 1; i += 1) {
      const mx = (pts[i].x + pts[i + 1].x) / 2
      const my = (pts[i].y + pts[i + 1].y) / 2
      ctx.quadraticCurveTo(pts[i].x, pts[i].y, mx, my)
    }
    ctx.lineTo(pts[pts.length - 1].x, pts[pts.length - 1].y)
    if (sealMode === 'bridge' && bridge) {
      ctx.bezierCurveTo(
        bridge.c1x,
        bridge.c1y,
        bridge.c2x,
        bridge.c2y,
        pts[0].x,
        pts[0].y
      )
      ctx.closePath()
    } else if (sealMode === 'close') {
      ctx.closePath()
    }
  }

  ctx.strokeStyle = `hsl(${hue}, 100%, 60%)`
  ctx.globalAlpha = 0.14
  ctx.lineWidth = glowW
  drawPath()
  ctx.stroke()

  ctx.globalAlpha = 0.55
  ctx.lineWidth = coreW
  drawPath()
  ctx.stroke()

  ctx.globalAlpha = 1
  ctx.setTransform(1, 0, 0, 1, 0, 0)
}

function ensureRejectStyles(): void {
  if (document.getElementById('gesture-reject-styles')) return
  const style = document.createElement('style')
  style.id = 'gesture-reject-styles'
  style.textContent = `
    .gesture-reject {
      position: fixed;
      z-index: 2147483646;
      pointer-events: none;
      opacity: 1;
      transition: opacity 0.4s ease;
    }
    .gesture-reject-shake {
      position: absolute;
      inset: 0;
      animation: gesture-reject-shake 380ms cubic-bezier(0.36, 0.07, 0.19, 0.97) both;
    }
    .gesture-reject-shake canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      display: block;
    }
    .gesture-reject-cap {
      position: absolute;
      display: flex;
      align-items: center;
      gap: 5px;
      padding: 5px 11px 5px 9px;
      border-radius: 999px;
      background: linear-gradient(180deg, hsl(4, 92%, 62%), hsl(2, 86%, 52%));
      box-shadow:
        0 6px 18px rgba(0, 0, 0, 0.32),
        0 1px 4px rgba(0, 0, 0, 0.25),
        0 0 22px hsla(4, 100%, 58%, 0.32),
        inset 0 0 0 1px rgba(255, 255, 255, 0.22),
        inset 0 1px 0 rgba(255, 255, 255, 0.28);
      color: #fff;
      font: 700 12px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      font-variant-numeric: tabular-nums;
      letter-spacing: 0.02em;
      white-space: nowrap;
      animation: gesture-reject-cap-in 260ms cubic-bezier(0.34, 1.56, 0.64, 1) both;
    }
    .gesture-reject-cap svg { display: block; }
    @keyframes gesture-reject-shake {
      0%, 100% { transform: translateX(0); }
      12% { transform: translateX(-9px); }
      28% { transform: translateX(8px); }
      44% { transform: translateX(-6px); }
      60% { transform: translateX(5px); }
      76% { transform: translateX(-3px); }
      90% { transform: translateX(2px); }
    }
    @keyframes gesture-reject-cap-in {
      0% { opacity: 0; transform: translateY(5px) scale(0.7); }
      64% { opacity: 1; transform: translateY(0) scale(1.06); }
      100% { opacity: 1; transform: none; }
    }
  `
  document.head.appendChild(style)
}

function clearRejectFeedback(): void {
  if (rejectFadeTimer !== null) {
    window.clearTimeout(rejectFadeTimer)
    rejectFadeTimer = null
  }
  if (rejectRemoveTimer !== null) {
    window.clearTimeout(rejectRemoveTimer)
    rejectRemoveTimer = null
  }
  if (rejectWrap) {
    rejectWrap.remove()
    rejectWrap = null
  }
}

function createRejectGlyphSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  svg.setAttribute('width', '12')
  svg.setAttribute('height', '12')
  svg.setAttribute('viewBox', '0 0 16 16')
  svg.setAttribute('fill', 'none')

  const rect = document.createElementNS(ns, 'rect')
  rect.setAttribute('x', '1.7')
  rect.setAttribute('y', '2.7')
  rect.setAttribute('width', '12.6')
  rect.setAttribute('height', '10.6')
  rect.setAttribute('rx', '2.4')
  rect.setAttribute('stroke', 'currentColor')
  rect.setAttribute('stroke-width', '1.5')

  const circle = document.createElementNS(ns, 'circle')
  circle.setAttribute('cx', '5.6')
  circle.setAttribute('cy', '6.4')
  circle.setAttribute('r', '1.25')
  circle.setAttribute('fill', 'currentColor')

  const path = document.createElementNS(ns, 'path')
  path.setAttribute('d', 'M3.4 11.9l2.9-3.1 2.3 2.3 2.4-2.7 2.6 3.3')
  path.setAttribute('stroke', 'currentColor')
  path.setAttribute('stroke-width', '1.5')
  path.setAttribute('stroke-linecap', 'round')
  path.setAttribute('stroke-linejoin', 'round')

  svg.appendChild(rect)
  svg.appendChild(circle)
  svg.appendChild(path)
  return svg
}

function playLimitRejection(
  stroke: StoredGestureStroke,
  count: number,
  max: number
): void {
  const pts = stroke.pts
  if (pts.length < 2) return

  ensureRejectStyles()
  trailPoints = []
  paintPointingTrail()
  clearRejectFeedback()

  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const p of pts) {
    if (p.x < minX) minX = p.x
    if (p.y < minY) minY = p.y
    if (p.x > maxX) maxX = p.x
    if (p.y > maxY) maxY = p.y
  }

  const pad = 26
  const bx = minX - pad
  const by = minY - pad
  const bw = maxX - minX + pad * 2
  const bh = maxY - minY + pad * 2

  const wrap = document.createElement('div')
  wrap.className = 'gesture-reject'
  wrap.style.left = `${bx}px`
  wrap.style.top = `${by}px`
  wrap.style.width = `${bw}px`
  wrap.style.height = `${bh}px`

  const shake = document.createElement('div')
  shake.className = 'gesture-reject-shake'
  const c = document.createElement('canvas')
  const cScale = Math.min(window.devicePixelRatio || 1, 2)
  c.width = Math.max(1, Math.round(bw * cScale))
  c.height = Math.max(1, Math.round(bh * cScale))
  const cCtx = c.getContext('2d')
  if (cCtx) {
    drawGestureInkInto(cCtx, stroke, cScale, bx, by, 8, 20, REJECT_HUE)
  }
  shake.appendChild(c)
  wrap.appendChild(shake)

  const cap = document.createElement('div')
  cap.className = 'gesture-reject-cap'
  cap.appendChild(createRejectGlyphSvg())
  const labelSpan = document.createElement('span')
  labelSpan.textContent = `${count}/${max}`
  cap.appendChild(labelSpan)
  if (by < 48) {
    cap.style.top = `${bh + 10}px`
  } else {
    cap.style.bottom = `${bh + 10}px`
  }
  wrap.appendChild(cap)
  document.body.appendChild(wrap)

  const capW = cap.offsetWidth || 56
  const centered = bw / 2 - capW / 2
  const clampedLeft = Math.min(Math.max(centered, 8 - bx), frameWidth - 8 - capW - bx)
  cap.style.left = `${clampedLeft}px`

  rejectWrap = wrap
  rejectFadeTimer = window.setTimeout(() => {
    wrap.style.opacity = '0'
  }, 850)
  rejectRemoveTimer = window.setTimeout(() => {
    if (rejectWrap === wrap) {
      rejectWrap.remove()
      rejectWrap = null
    } else {
      wrap.remove()
    }
  }, 1250)
}

function handleStart(payload: ScreenOverlayStart): void {
  if (animationFrameId !== null) {
    window.cancelAnimationFrame(animationFrameId)
    animationFrameId = null
  }
  clearRejectFeedback()
  strokes = []
  currentStroke = null
  trailPoints = []
  pointerDown = false
  strokeNotified = false
  gestureStrokes.clear()
  gestureRecognizer.setPointerDown(false)
  gestureRecognizer.reset()
  gestureSeq = 0
  tagTravel = 0
  tagDone = false
  prevBox = null

  applySize(payload.width, payload.height)
  context.clearRect(0, 0, frameWidth, frameHeight)
  gestureRecognizer.setGestures(Boolean(payload.gestures))

  if (tagElement) {
    tagElement.style.transition = ''
    tagElement.style.animation = ''
  }

  if (payload.tagText && tagLabel) {
    tagLabel.textContent = payload.tagText
  }

  if (payload.cursor) {
    tagLast = { x: payload.cursor.x, y: payload.cursor.y }
    if (tagElement) {
      tagElement.classList.remove('hidden')
      placeTag(payload.cursor.x, payload.cursor.y)
      tagElement.style.opacity = '1'
      tagElement.classList.add('show')
    }
  } else {
    tagLast = null
    if (tagElement) {
      tagElement.classList.add('hidden')
      tagElement.classList.remove('show')
      tagElement.style.opacity = '0'
    }
  }
}

function handlePoint(point: ScreenOverlayPoint): void {
  const next = { x: point.x, y: point.y }
  moveTag(next.x, next.y)

  if (pointerDown) {
    currentStroke = null
    return
  }

  const t = pathNow()
  if (!currentStroke) {
    hideTagImmediately()
    notifyStrokeStartedOnce()
    currentStroke = [{ x: next.x, y: next.y, t }]
    strokes.push(currentStroke)
  } else {
    const last = currentStroke[currentStroke.length - 1]
    if (next.x === last.x && next.y === last.y) {
      return
    }
    currentStroke.push({ x: next.x, y: next.y, t })
  }

  trailPoints.push({ x: next.x, y: next.y, t: performance.now() })
  startAnimationLoop()

  const detected = gestureRecognizer.feed(next.x, next.y, t)
  if (detected) {
    gestureSeq += 1
    const seq = gestureSeq
    const capturedAtMs = currentStroke[currentStroke.length - 1].t
    gestureStrokes.set(seq, {
      pts: detected.points,
      closed: detected.kind === 'circle',
      capturedAtMs
    })
    for (const key of gestureStrokes.keys()) {
      if (key <= seq - 8) gestureStrokes.delete(key)
    }
    window.kestrelOverlay.sendGestureDetected({
      seq,
      kind: detected.kind,
      centerX: detected.centerX,
      centerY: detected.centerY,
      minX: detected.minX,
      minY: detected.minY,
      width: detected.width,
      height: detected.height,
      capturedAtMs
    })
  }
}

function handleSetGestures(enabled: boolean): void {
  gestureRecognizer.setGestures(Boolean(enabled))
}

function handleSetPointerDown(down: boolean): void {
  pointerDown = Boolean(down)
  gestureRecognizer.setPointerDown(pointerDown)
  if (pointerDown) {
    currentStroke = null
  }
}

function handleFinish(): void {
  hideTagImmediately()
  window.kestrelOverlay.acknowledgeFinish()
}

function handleCancel(): void {
  hideTagImmediately()
  clearRejectFeedback()
  if (animationFrameId !== null) {
    window.cancelAnimationFrame(animationFrameId)
    animationFrameId = null
  }
  strokes = []
  currentStroke = null
  trailPoints = []
  pointerDown = false
  strokeNotified = false
  gestureStrokes.clear()
  gestureRecognizer.setPointerDown(false)
  gestureRecognizer.reset()
  prevBox = null
  context.clearRect(0, 0, frameWidth, frameHeight)
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function handleCompose(payload: ScreenOverlayCompose): Promise<void> {
  hideTagImmediately()
  try {
    if (strokes.length <= 1) {
      const buffer = await compositeScreenshotWithAnnotations(
        payload.image,
        strokes[0] ?? [],
        frameWidth,
        frameHeight,
        0.85
      )
      window.kestrelOverlay.sendComposed(buffer)
      return
    }

    const blob = parseImageBlob(payload.image)
    const bitmap = await createImageBitmap(blob)
    try {
      const output = document.createElement('canvas')
      output.width = bitmap.width
      output.height = bitmap.height
      const outputContext = output.getContext('2d')
      if (!outputContext) {
        throw new Error('Could not prepare the annotated screenshot.')
      }

      outputContext.drawImage(bitmap, 0, 0)
      outputContext.save()
      outputContext.scale(
        bitmap.width / Math.max(1, frameWidth),
        bitmap.height / Math.max(1, frameHeight)
      )
      for (const stroke of strokes) {
        drawRecordedStroke(outputContext, stroke)
      }
      outputContext.restore()

      const jpegBlob = await canvasToJpeg(output, 0.85)
      window.kestrelOverlay.sendComposed(await jpegBlob.arrayBuffer())
    } finally {
      bitmap.close()
    }
  } catch (error) {
    window.kestrelOverlay.sendComposeError(describeError(error))
  }
}

async function handleCaptureGesture(
  payload: ScreenOverlayGestureCaptureRequest
): Promise<void> {
  try {
    const stroke = gestureStrokes.get(payload.seq) ?? null
    gestureStrokes.delete(payload.seq)
    if (!stroke) {
      window.kestrelOverlay.sendGestureCaptureError(
        payload.seq,
        'Gesture stroke was not found.'
      )
      return
    }

    let paths = cursorPathsForCapture(payload.afterCaptureAtMs || 0, stroke.capturedAtMs)
    if (paths.length === 0 && stroke.pts.length >= 2) {
      paths = [stroke.pts]
    }

    const blob = parseImageBlob(payload.image)
    const bitmap = await createImageBitmap(blob)
    try {
      const pxW = bitmap.width
      const pxH = bitmap.height
      if (!pxW || !pxH) {
        throw new Error('Gesture crop bitmap was empty.')
      }

      const off = document.createElement('canvas')
      off.width = pxW
      off.height = pxH
      const o = off.getContext('2d')
      if (!o) {
        throw new Error('Could not allocate gesture composite canvas.')
      }

      o.drawImage(bitmap, 0, 0)
      drawCursorPathsInto(
        o,
        paths,
        stroke.capturedAtMs,
        payload.scale,
        payload.rect.x,
        payload.rect.y
      )
      drawBadgeInto(o, pxW, payload.badge)

      const fullBlob = await canvasToJpeg(off, 0.9)
      const full = await fullBlob.arrayBuffer()

      let thumbDataUrl = ''
      try {
        const tW = Math.min(640, pxW)
        const tH = Math.max(1, Math.round(pxH * (tW / pxW)))
        const tc = document.createElement('canvas')
        tc.width = tW
        tc.height = tH
        const t = tc.getContext('2d')
        if (t) {
          t.imageSmoothingEnabled = true
          t.imageSmoothingQuality = 'high'
          t.drawImage(bitmap, 0, 0, tW, tH)
          const tScale = payload.scale * (tW / pxW)
          drawCursorPathsInto(
            t,
            paths,
            stroke.capturedAtMs,
            tScale,
            payload.rect.x,
            payload.rect.y,
            (2 * tW) / 320 / tScale
          )
          thumbDataUrl = tc.toDataURL('image/png')
        }
      } catch {
        // Fallback below if PNG thumb encoding fails
      }
      if (!thumbDataUrl) {
        try {
          thumbDataUrl = off.toDataURL('image/jpeg', 0.9)
        } catch {
          thumbDataUrl = ''
        }
      }

      window.kestrelOverlay.sendGestureCaptured({
        seq: payload.seq,
        full,
        thumbDataUrl,
        capturedAtMs: stroke.capturedAtMs
      })
    } finally {
      bitmap.close()
    }
  } catch (error) {
    window.kestrelOverlay.sendGestureCaptureError(payload.seq, describeError(error))
  }
}

function handleRejectGesture(payload: ScreenOverlayGestureReject): void {
  const stroke = gestureStrokes.get(payload.seq) ?? null
  gestureStrokes.delete(payload.seq)
  if (!stroke) return
  try {
    playLimitRejection(stroke, payload.count, payload.max)
  } catch {
    // Rejection animation is decorative
  }
}

function handleResize(): void {
  if (window.innerWidth > 0 && window.innerHeight > 0) {
    applySize(window.innerWidth, window.innerHeight)
  }
}

window.addEventListener?.('resize', handleResize)
window.kestrelOverlay.onStart(handleStart)
window.kestrelOverlay.onPoint(handlePoint)
window.kestrelOverlay.onFinish(handleFinish)
window.kestrelOverlay.onCancel(handleCancel)
window.kestrelOverlay.onCompose((payload) => {
  void handleCompose(payload)
})
window.kestrelOverlay.onSetGestures(handleSetGestures)
window.kestrelOverlay.onSetPointerDown(handleSetPointerDown)
window.kestrelOverlay.onCaptureGesture((payload) => {
  void handleCaptureGesture(payload)
})
window.kestrelOverlay.onRejectGesture(handleRejectGesture)
window.kestrelOverlay.notifyReady()

export {
  compositeScreenshotWithAnnotations,
  parseImageBlob,
  canvasToJpeg,
  drawRecordedStroke
}
