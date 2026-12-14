import * as electronNamespace from 'electron'
import { captureWindowsDisplay } from './screen-capture-windows'
import type { ScreenOverlayPoint } from '../shared/types'
import type { ScreenCropResult, ScreenDisplay, ScreenRect } from './screen-service'

/** Keep the captured bitmap bounded on high-DPI or very large displays. */
export const MAX_THUMBNAIL_EDGE = 3_072
const TARGET_LONG_EDGE = { cursor: 1_920, drawing: 1_280 }
const MIN_SHORT_EDGE = 800

export const SCREEN_CAPTURE_MIME_TYPE = 'image/jpeg' as const

interface NativeImageCroppedLike {
  getSize(): { width: number; height: number }
  resize(options: {
    width: number
    height: number
    quality?: 'good' | 'better' | 'best'
  }): {
    getSize?(): { width: number; height: number }
    toJPEG(quality: number): Buffer
  }
  toJPEG(quality: number): Buffer
}

interface NativeImageLike {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  crop(rect: ScreenRect): NativeImageCroppedLike
}

interface ElectronRuntimeModule {
  desktopCapturer?: typeof import('electron').desktopCapturer
  screen?: typeof import('electron').screen
  nativeImage?: {
    createFromBuffer?: (buf: Buffer) => NativeImageLike | null | undefined
  }
}

function getElectronModule(): ElectronRuntimeModule | undefined {
  const ns = electronNamespace as unknown as ElectronRuntimeModule & {
    default?: ElectronRuntimeModule
  }
  if (ns && (ns.desktopCapturer || ns.screen || ns.nativeImage)) {
    return ns
  }
  if (ns?.default && typeof ns.default === 'object') {
    return ns.default
  }
  return undefined
}

function requireScreenApi(): NonNullable<ElectronRuntimeModule['screen']> {
  const screenApi = getElectronModule()?.screen
  if (!screenApi) {
    throw new Error('Electron screen API is unavailable.')
  }
  return screenApi
}

function requireDesktopCapturerApi(): NonNullable<ElectronRuntimeModule['desktopCapturer']> {
  const capturerApi = getElectronModule()?.desktopCapturer
  if (!capturerApi) {
    throw new Error('Electron desktopCapturer API is unavailable.')
  }
  return capturerApi
}

export function cursorScreenPoint(): ScreenOverlayPoint {
  const screenApi = requireScreenApi()
  const point = screenApi.getCursorScreenPoint()
  return { x: point.x, y: point.y }
}

export function displayUnderCursor(): ScreenDisplay {
  const screenApi = requireScreenApi()
  return toScreenDisplay(screenApi.getDisplayNearestPoint(screenApi.getCursorScreenPoint()))
}

export function thumbnailSizeForDisplay(
  display: ScreenDisplay,
  mode: 'cursor' | 'drawing' = 'cursor'
): {
  width: number
  height: number
} {
  const physicalWidth = Math.max(
    1,
    Math.round(display.size.width * display.scaleFactor)
  )
  const physicalHeight = Math.max(
    1,
    Math.round(display.size.height * display.scaleFactor)
  )
  const longestEdge = Math.max(physicalWidth, physicalHeight)
  const shortestEdge = Math.min(physicalWidth, physicalHeight)
  const scale = Math.min(
    1,
    MAX_THUMBNAIL_EDGE / longestEdge,
    Math.max(TARGET_LONG_EDGE[mode] / longestEdge, MIN_SHORT_EDGE / shortestEdge)
  )
  if (scale === 1) {
    return { width: physicalWidth, height: physicalHeight }
  }

  return {
    width: Math.max(1, Math.round(physicalWidth * scale)),
    height: Math.max(1, Math.round(physicalHeight * scale))
  }
}

/**
 * Captures one monitor at the size appropriate for cursor or drawing input. Never captures the
 * transparent overlay: the caller hides it and waits for a clean frame first.
 */
export async function captureDisplay(
  display: ScreenDisplay,
  mode: 'cursor' | 'drawing' = 'cursor'
): Promise<Uint8Array> {
  if (mode === 'cursor') {
    const native = await captureWindowsDisplay(display, thumbnailSizeForDisplay(display, mode))
      .catch(() => undefined)
    if (native && !isTinyScreenshot(native)) return native
  }

  const sources = await requireDesktopCapturerApi().getSources({
    types: ['screen'],
    thumbnailSize: thumbnailSizeForDisplay(display, mode)
  })

  const matched = sources.find((source) => source.display_id === String(display.id))
  // Electron can report an empty display_id on some Windows setups. Only then,
  // and only with a single screen source, is the fallback safe.
  const source = matched ?? (sources.length === 1 && !sources[0]?.display_id ? sources[0] : undefined)
  if (!source) {
    throw new Error('Could not find the screen to capture. Try again.')
  }
  if (source.thumbnail.isEmpty()) {
    throw new Error('The screen capture came back empty. Try again.')
  }

  const jpeg = new Uint8Array(source.thumbnail.toJPEG(85))
  if (mode === 'cursor' && isTinyScreenshot(jpeg)) {
    throw new Error('Screen capture too small to use.')
  }
  return jpeg
}

// Match the rounded JPEG data URL size without allocating a base64 string.
function isTinyScreenshot(jpeg: Uint8Array): boolean {
  const length = 'data:image/jpeg;base64,'.length + 4 * Math.ceil(jpeg.byteLength / 3)
  return Math.round(length / 1024) < 6
}

export async function canCaptureScreen(): Promise<boolean> {
  try {
    const sources = await requireDesktopCapturerApi().getSources({
      types: ['screen'],
      thumbnailSize: { width: 32, height: 32 }
    })
    return sources.some((source) => !source.thumbnail.isEmpty())
  } catch {
    return false
  }
}

/**
 * Crop a display-relative DIP rectangle out of a captured display bitmap,
 * clamping to physical image bounds and downscaling proportionally if its
 * longest edge exceeds `maxLongEdgePx`.
 */
export async function cropDisplayImage(
  image: Uint8Array,
  display: ScreenDisplay,
  rect: ScreenRect,
  maxLongEdgePx: number
): Promise<ScreenCropResult> {
  if (
    !Number.isFinite(display.bounds.width) ||
    !Number.isFinite(display.bounds.height) ||
    display.bounds.width <= 0 ||
    display.bounds.height <= 0
  ) {
    throw new Error('Display bounds must have positive dimensions for screen crop.')
  }
  if (
    ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite) ||
    rect.width <= 0 ||
    rect.height <= 0
  ) {
    throw new Error('Screen crop rectangle must have positive dimensions.')
  }

  const createFromBuffer = getElectronModule()?.nativeImage?.createFromBuffer
  if (typeof createFromBuffer !== 'function') {
    throw new Error('Electron nativeImage is unavailable for screen crop.')
  }

  const nativeImg = createFromBuffer(Buffer.from(image))
  if (!nativeImg || nativeImg.isEmpty()) {
    throw new Error('Could not decode display image for screen crop.')
  }

  const size = nativeImg.getSize()
  if (size.width <= 0 || size.height <= 0) {
    throw new Error('Display image had invalid dimensions for screen crop.')
  }

  const scaleX = size.width / display.bounds.width
  const scaleY = size.height / display.bounds.height

  const dipLeft = Math.max(0, Math.min(display.bounds.width, rect.x))
  const dipTop = Math.max(0, Math.min(display.bounds.height, rect.y))
  const dipRight = Math.max(dipLeft, Math.min(display.bounds.width, rect.x + rect.width))
  const dipBottom = Math.max(dipTop, Math.min(display.bounds.height, rect.y + rect.height))
  const clampedRect: ScreenRect = {
    x: dipLeft,
    y: dipTop,
    width: dipRight - dipLeft,
    height: dipBottom - dipTop
  }
  if (clampedRect.width <= 0 || clampedRect.height <= 0) {
    throw new Error('Screen crop area was empty after clamping.')
  }

  const pxX = Math.max(0, Math.min(size.width, Math.round(rect.x * scaleX)))
  const pxY = Math.max(0, Math.min(size.height, Math.round(rect.y * scaleY)))
  const pxRight = Math.max(
    pxX,
    Math.min(size.width, Math.round((rect.x + rect.width) * scaleX))
  )
  const pxBottom = Math.max(
    pxY,
    Math.min(size.height, Math.round((rect.y + rect.height) * scaleY))
  )
  const pxWidth = pxRight - pxX
  const pxHeight = pxBottom - pxY
  if (pxWidth < 1 || pxHeight < 1) {
    throw new Error('Screen crop area was empty after clamping.')
  }

  const cropped = nativeImg.crop({ x: pxX, y: pxY, width: pxWidth, height: pxHeight })
  const croppedSize =
    typeof cropped.getSize === 'function'
      ? cropped.getSize()
      : { width: pxWidth, height: pxHeight }
  const cropW = croppedSize.width
  const cropH = croppedSize.height
  if (cropW < 1 || cropH < 1) {
    throw new Error('Cropped screen image was empty.')
  }
  const longEdge = Math.max(cropW, cropH)

  let outWidth = cropW
  let outHeight = cropH
  let finalImg: { toJPEG(quality: number): Buffer } = cropped

  if (Number.isFinite(maxLongEdgePx) && maxLongEdgePx > 0 && longEdge > maxLongEdgePx) {
    const downScale = maxLongEdgePx / longEdge
    outWidth = Math.max(1, Math.round(cropW * downScale))
    outHeight = Math.max(1, Math.round(cropH * downScale))
    finalImg = cropped.resize({ width: outWidth, height: outHeight, quality: 'good' })
  }

  const jpeg = finalImg.toJPEG(92)
  return {
    imageBytes: new Uint8Array(jpeg),
    scale: outWidth / clampedRect.width,
    mimeType: SCREEN_CAPTURE_MIME_TYPE,
    rect: clampedRect
  }
}

function toScreenDisplay(display: Electron.Display): ScreenDisplay {
  return {
    id: display.id,
    bounds: {
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height
    },
    size: { width: display.size.width, height: display.size.height },
    scaleFactor: display.scaleFactor
  }
}
