/**
 * The renderer owns layout, so it reports the results card rectangle in CSS
 * pixels (Electron DIP). The main process decides whether the global cursor is
 * inside it and toggles click-through accordingly.
 */
import type { NotchInteractiveRegion } from '../shared/types'

export interface ScreenPoint {
  x: number
  y: number
}

export interface ScreenBounds {
  x: number
  y: number
  width: number
  height: number
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function normalizeRect(
  value: unknown
): { left: number; top: number; width: number; height: number } | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const { left, top, width, height } = record
  if (!finite(left) || !finite(top) || !finite(width) || !finite(height)) return null
  if (width <= 0 || height <= 0) return null
  return { left, top, width, height }
}

function pointInRect(
  x: number,
  y: number,
  rect: { left: number; top: number; width: number; height: number }
): boolean {
  return (
    x >= rect.left &&
    x < rect.left + rect.width &&
    y >= rect.top &&
    y < rect.top + rect.height
  )
}

export function normalizeInteractiveRegion(value: unknown): NotchInteractiveRegion | null {
  const base = normalizeRect(value)
  if (base === null) return null
  const record = value as Record<string, unknown>
  const region: NotchInteractiveRegion = { ...base }
  if (finite(record.windowHeight) && record.windowHeight > 0) {
    region.windowHeight = record.windowHeight
  }
  if (Array.isArray(record.extraRects)) {
    const extraRects = record.extraRects
      .map((entry) => normalizeRect(entry))
      .filter((rect): rect is NonNullable<typeof rect> => rect !== null)
    if (extraRects.length > 0) {
      region.extraRects = extraRects
    }
  }
  return region
}

export function pointInInteractiveRegion(
  point: ScreenPoint,
  bounds: ScreenBounds,
  region: NotchInteractiveRegion | null
): boolean {
  if (region === null) return false
  const x = point.x - bounds.x
  const y = point.y - bounds.y
  if (pointInRect(x, y, region)) return true
  if (Array.isArray(region.extraRects)) {
    return region.extraRects.some((rect) => pointInRect(x, y, rect))
  }
  return false
}
