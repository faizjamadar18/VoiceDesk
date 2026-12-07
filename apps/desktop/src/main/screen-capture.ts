import * as electronNamespace from 'electron'
import type { ScreenOverlayPoint } from '../shared/types'
import type { ScreenCropResult, ScreenDisplay, ScreenRect } from './screen-service'

/** Keep the captured bitmap bounded on high-DPI or very large displays. */
export const MAX_THUMBNAIL_EDGE = 1_600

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

export function thumbnailSizeForDisplay(display: ScreenDisplay): {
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
  if (longestEdge <= MAX_THUMBNAIL_EDGE) {
    return { width: physicalWidth, height: physicalHeight }
  }

  const scale = MAX_THUMBNAIL_EDGE / longestEdge
  return {
    width: Math.max(1, Math.round(physicalWidth * scale)),
    height: Math.max(1, Math.round(physicalHeight * scale))
  }
}

/**
 * Captures one full monitor at its physical resolution. Never captures the
 * transparent overlay: the caller hides it and waits for a clean frame first.
 */
export async function captureDisplay(display: ScreenDisplay): Promise<Uint8Array> {
  const sources = await requireDesktopCapturerApi().getSources({
    types: ['screen'],
    thumbnailSize: thumbnailSizeForDisplay(display)
  })

  const matched = sources.find((source) => source.display_id === String(display.id))
  // Electron can report an empty display_id on some Windows setups. Only then,
  // and only with a single screen source, is the fallback safe.
  const source = matched ?? (sources.length === 1 ? sources[0] : undefined)
  if (!source) {
    throw new Error('Could not find the screen to capture. Try again.')
  }
  if (source.thumbnail.isEmpty()) {
    throw new Error('The screen capture came back empty. Try again.')
  }

  return new Uint8Array(source.thumbnail.toJPEG(85))
}

export async function canCaptureScreen(): Promise<boolean> {
  try {
    const sources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: 32, height: 32 }
    })
    return sources.some((source) => !source.thumbnail.isEmpty())
  } catch {
    return false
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
