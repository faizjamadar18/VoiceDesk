import { beforeEach, describe, expect, it, vi } from 'vitest'
import { captureDisplay } from './screen-capture'

const { getSources, captureWindowsDisplay } = vi.hoisted(() => ({
  getSources: vi.fn(),
  captureWindowsDisplay: vi.fn()
}))

vi.mock('electron', () => ({ desktopCapturer: { getSources } }))
vi.mock('./screen-capture-windows', () => ({ captureWindowsDisplay }))

const size = { width: 1920, height: 1080 }
const display = { id: 1, bounds: { x: 0, y: 0, ...size }, size, scaleFactor: 1 }

function electronScreen(bytes: Uint8Array) {
  return {
    display_id: '1',
    thumbnail: { isEmpty: () => false, toJPEG: () => bytes }
  }
}

describe('cursor screen capture', () => {
  const fallback = new Uint8Array(5000).fill(7)
  const tiny = new Uint8Array(4000)

  beforeEach(() => {
    vi.resetAllMocks()
    getSources.mockResolvedValue([electronScreen(fallback)])
  })

  it('uses a usable native image without requesting Electron sources', async () => {
    const native = new Uint8Array(4210).fill(3)
    captureWindowsDisplay.mockResolvedValue(native)
    expect(await captureDisplay(display)).toEqual(native)
    expect(getSources).not.toHaveBeenCalled()
  })

  it('recaptures a tiny native image once on the same display', async () => {
    captureWindowsDisplay.mockResolvedValue(tiny)
    getSources.mockResolvedValue([
      { ...electronScreen(new Uint8Array(6000)), display_id: '2' },
      electronScreen(fallback)
    ])
    expect(await captureDisplay(display)).toEqual(fallback)
    expect(getSources).toHaveBeenCalledTimes(1)
  })

  it('uses Electron when native capture fails', async () => {
    captureWindowsDisplay.mockRejectedValue(new Error('Native capture failed'))
    expect(await captureDisplay(display)).toEqual(fallback)
    expect(getSources).toHaveBeenCalledTimes(1)
  })

  it('never substitutes another monitor if the requested display disappears', async () => {
    captureWindowsDisplay.mockResolvedValue(tiny)
    getSources.mockResolvedValue([{ ...electronScreen(fallback), display_id: '2' }])
    await expect(captureDisplay(display)).rejects.toThrow()
    expect(getSources).toHaveBeenCalledTimes(1)
  })

  it('rejects a tiny Electron fallback instead of sending it to vision', async () => {
    captureWindowsDisplay.mockResolvedValue(tiny)
    getSources.mockResolvedValue([electronScreen(tiny)])
    await expect(captureDisplay(display)).rejects.toThrow(/too small/i)
    expect(getSources).toHaveBeenCalledTimes(1)
  })

  it('tries captureWindowsDisplay first for drawing mode and skips desktopCapturer when usable', async () => {
    const native = new Uint8Array(15_000).fill(4)
    captureWindowsDisplay.mockResolvedValue(native)
    expect(await captureDisplay(display, 'drawing')).toEqual(native)
    expect(captureWindowsDisplay).toHaveBeenCalledTimes(1)
    expect(getSources).not.toHaveBeenCalled()
  })

  it('falls back to desktopCapturer for drawing mode when captureWindowsDisplay fails', async () => {
    captureWindowsDisplay.mockRejectedValue(new Error('Native capture failed'))
    expect(await captureDisplay(display, 'drawing')).toEqual(fallback)
    expect(captureWindowsDisplay).toHaveBeenCalledTimes(1)
    expect(getSources).toHaveBeenCalledTimes(1)
  })
})
