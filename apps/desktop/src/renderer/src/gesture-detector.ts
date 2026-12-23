export interface GesturePoint {
  x: number
  y: number
  t: number
}

export interface DetectedGesture {
  kind: 'circle' | 'scribble'
  centerX: number
  centerY: number
  minX: number
  minY: number
  width: number
  height: number
  points: GesturePoint[]
}

export const G_WINDOW_MS = 5000
export const G_DECIMATE_PX = 3
export const G_COOLDOWN_MS = 900
export const G_DIAG_MIN = 36
export const G_MIN_POINTS = 12
export const G_MAX_POINTS = 1600
export const G_CLOSE_RAD = 5.9
export const G_CLOSE_TOL_MIN = 26
export const G_CLOSE_TOL_FRAC = 0.14
export const G_CLOSE_TOL_MAX = 110
export const G_LAP_CAP = 2 * Math.PI + 0.5
export const G_STROKE_MAX_GAP = 140
export const G_SHARP_RAD = 2.1
export const G_SHARP_MIN = 4
export const G_RATIO_MIN = 2.2
export const G_SCRIBBLE_WINDOW_MS = 2200
export const G_SCRIBBLE_PATH_MIN = 110

function normalizeAngleDelta(d: number): number {
  let delta = d
  while (delta > Math.PI) delta -= 2 * Math.PI
  while (delta <= -Math.PI) delta += 2 * Math.PI
  return delta
}

/**
 * Pure circle & scribble detector matching VoiceOS `gDetect`.
 * Circles fire on closure once accumulated curvature reaches `G_CLOSE_RAD`
 * and endpoints return within tolerance; scribbles fire on `>= G_SHARP_MIN`
 * sharp reversals within `G_SCRIBBLE_WINDOW_MS`.
 */
export function detectGesture(
  points: readonly GesturePoint[],
  maxDiag: number
): DetectedGesture | null {
  const n = points.length
  if (n < G_MIN_POINTS) return null

  const angles = new Array<number>(n).fill(Number.NaN)
  for (let i = 1; i < n; i += 1) {
    const dx = points[i].x - points[i - 1].x
    const dy = points[i].y - points[i - 1].y
    if (Math.hypot(dx, dy) < 1) {
      angles[i] = angles[i - 1]
      continue
    }
    angles[i] = Math.atan2(dy, dx)
  }

  // Circle: closure scan from newest point backwards over coalesced >= G_DECIMATE_PX
  // anchors so tiny 1-2px mouse micro-jitter segments cannot trip G_SHARP_RAD.
  const smoothIdx: number[] = [0]
  for (let i = 1; i < n; i += 1) {
    const prev = points[smoothIdx[smoothIdx.length - 1]]
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) >= G_DECIMATE_PX) {
      smoothIdx.push(i)
    }
  }
  if (smoothIdx[smoothIdx.length - 1] !== n - 1) {
    if (smoothIdx.length > 1) {
      smoothIdx[smoothIdx.length - 1] = n - 1
    } else {
      smoothIdx.push(n - 1)
    }
  }

  const smoothAngles = new Array<number>(smoothIdx.length).fill(Number.NaN)
  for (let k = 1; k < smoothIdx.length; k += 1) {
    const prev = points[smoothIdx[k - 1]]
    const cur = points[smoothIdx[k]]
    smoothAngles[k] = Math.atan2(cur.y - prev.y, cur.x - prev.x)
  }

  const last = points[n - 1]
  let acc = 0
  let cMinX = last.x
  let cMinY = last.y
  let cMaxX = last.x
  let cMaxY = last.y
  let lapCapIdx = -1

  for (let k = smoothIdx.length - 2; k >= 0; k -= 1) {
    const prevAngle = Number.isNaN(smoothAngles[k]) ? smoothAngles[k + 1] : smoothAngles[k]
    const turnIn = normalizeAngleDelta(smoothAngles[k + 1] - prevAngle)
    if (Number.isFinite(turnIn) && Math.abs(turnIn) >= G_SHARP_RAD) break
    if (Number.isFinite(turnIn)) acc += turnIn

    const i = smoothIdx[k]
    const upper = smoothIdx[k + 1]
    for (let j = upper - 1; j >= i; j -= 1) {
      const p = points[j]
      if (p.x < cMinX) cMinX = p.x
      if (p.y < cMinY) cMinY = p.y
      if (p.x > cMaxX) cMaxX = p.x
      if (p.y > cMaxY) cMaxY = p.y
    }
    const p = points[i]

    if (Math.abs(acc) < G_CLOSE_RAD) continue
    if (lapCapIdx < 0 && Math.abs(acc) >= G_LAP_CAP) lapCapIdx = i

    const diag = Math.hypot(cMaxX - cMinX, cMaxY - cMinY)
    if (diag < G_DIAG_MIN || diag > maxDiag) continue

    const tol = Math.min(
      G_CLOSE_TOL_MAX,
      Math.max(G_CLOSE_TOL_MIN, diag * G_CLOSE_TOL_FRAC)
    )
    if (Math.hypot(last.x - p.x, last.y - p.y) > tol) continue

    let startIdx = lapCapIdx >= 0 ? Math.max(i, lapCapIdx) : i
    for (let g = n - 1; g > startIdx; g -= 1) {
      if (
        Math.hypot(points[g].x - points[g - 1].x, points[g].y - points[g - 1].y) >
        G_STROKE_MAX_GAP
      ) {
        startIdx = g
        break
      }
    }

    const stroke = points.slice(startIdx).map((pt) => ({ ...pt }))
    if (stroke.length < 3) continue

    let gMinX = Infinity
    let gMinY = Infinity
    let gMaxX = -Infinity
    let gMaxY = -Infinity
    for (const q of stroke) {
      if (q.x < gMinX) gMinX = q.x
      if (q.y < gMinY) gMinY = q.y
      if (q.x > gMaxX) gMaxX = q.x
      if (q.y > gMaxY) gMaxY = q.y
    }

    const gTol = Math.min(
      G_CLOSE_TOL_MAX,
      Math.max(G_CLOSE_TOL_MIN, Math.hypot(gMaxX - gMinX, gMaxY - gMinY) * G_CLOSE_TOL_FRAC)
    )
    if (Math.hypot(last.x - stroke[0].x, last.y - stroke[0].y) <= gTol * 1.5) {
      stroke.push({ x: stroke[0].x, y: stroke[0].y, t: last.t })
    }

    return {
      kind: 'circle',
      centerX: gMinX + (gMaxX - gMinX) / 2,
      centerY: gMinY + (gMaxY - gMinY) / 2,
      minX: gMinX,
      minY: gMinY,
      width: gMaxX - gMinX,
      height: gMaxY - gMinY,
      points: stroke
    }
  }

  // Scribble: sharp reversals over the recent window
  const cutoff = last.t - G_SCRIBBLE_WINDOW_MS
  let start = n - 1
  while (start > 0 && points[start - 1].t >= cutoff) start -= 1
  if (n - start < G_MIN_POINTS) return null

  let sMinX = Infinity
  let sMinY = Infinity
  let sMaxX = -Infinity
  let sMaxY = -Infinity
  let pathLen = 0
  let sharpTurns = 0
  let firstSharpIdx = -1

  for (let i = start; i < n; i += 1) {
    const p = points[i]
    if (p.x < sMinX) sMinX = p.x
    if (p.y < sMinY) sMinY = p.y
    if (p.x > sMaxX) sMaxX = p.x
    if (p.y > sMaxY) sMaxY = p.y
    if (i === start) continue

    pathLen += Math.hypot(p.x - points[i - 1].x, p.y - points[i - 1].y)
    if (i > start + 1) {
      const turn = normalizeAngleDelta(angles[i] - angles[i - 1])
      if (Number.isFinite(turn) && Math.abs(turn) >= G_SHARP_RAD) {
        sharpTurns += 1
        if (firstSharpIdx < 0) firstSharpIdx = i
      }
    }
  }

  const sDiag = Math.hypot(sMaxX - sMinX, sMaxY - sMinY)
  if (sDiag < G_DIAG_MIN || sDiag > maxDiag) return null
  if (pathLen < G_SCRIBBLE_PATH_MIN) return null
  if (sharpTurns < G_SHARP_MIN || pathLen / sDiag < G_RATIO_MIN) return null

  const stroke = points.slice(Math.max(start, firstSharpIdx - 4)).map((pt) => ({ ...pt }))
  let gMinX = Infinity
  let gMinY = Infinity
  let gMaxX = -Infinity
  let gMaxY = -Infinity
  for (const p of stroke) {
    if (p.x < gMinX) gMinX = p.x
    if (p.y < gMinY) gMinY = p.y
    if (p.x > gMaxX) gMaxX = p.x
    if (p.y > gMaxY) gMaxY = p.y
  }

  return {
    kind: 'scribble',
    centerX: gMinX + (gMaxX - gMinX) / 2,
    centerY: gMinY + (gMaxY - gMinY) / 2,
    minX: gMinX,
    minY: gMinY,
    width: gMaxX - gMinX,
    height: gMaxY - gMinY,
    points: stroke
  }
}

export interface GestureRecognizerOptions {
  gesturesEnabled?: boolean
  maxDiag?: number
}

/**
 * Stateful gesture recognizer tracking decimated stroke points, drag
 * suppression (`pointerDown`), and post-detection cooldown.
 */
export class GestureRecognizer {
  private readonly points: GesturePoint[] = []
  private gesturesEnabled: boolean
  private pointerDown = false
  private cooldownUntil = 0
  private maxDiag: number

  constructor(options: GestureRecognizerOptions = {}) {
    this.gesturesEnabled = options.gesturesEnabled ?? false
    this.maxDiag = options.maxDiag ?? Infinity
  }

  setGestures(enabled: boolean): void {
    this.gesturesEnabled = Boolean(enabled)
    if (!this.gesturesEnabled) {
      this.points.length = 0
    }
  }

  isGesturesEnabled(): boolean {
    return this.gesturesEnabled
  }

  setPointerDown(down: boolean): void {
    this.pointerDown = Boolean(down)
    if (this.pointerDown) {
      this.points.length = 0
    }
  }

  setMaxDiag(maxDiag: number): void {
    this.maxDiag = Number.isFinite(maxDiag) && maxDiag > 0 ? maxDiag : Infinity
  }

  reset(): void {
    this.points.length = 0
    this.cooldownUntil = 0
  }

  feed(x: number, y: number, t: number): DetectedGesture | null {
    if (!this.gesturesEnabled) return null
    if (this.pointerDown) {
      this.points.length = 0
      return null
    }
    if (t < this.cooldownUntil) {
      this.points.length = 0
      return null
    }

    const last = this.points[this.points.length - 1]
    if (last && Math.hypot(x - last.x, y - last.y) < G_DECIMATE_PX) {
      return null
    }

    this.points.push({ x, y, t })
    const cutoff = t - G_WINDOW_MS
    while (this.points.length > 0 && this.points[0].t < cutoff) {
      this.points.shift()
    }
    if (this.points.length > G_MAX_POINTS) {
      this.points.splice(0, this.points.length - G_MAX_POINTS)
    }

    const detected = detectGesture(this.points, this.maxDiag)
    if (!detected) return null

    this.points.length = 0
    this.cooldownUntil = t + G_COOLDOWN_MS
    return detected
  }
}
