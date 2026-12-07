import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mockElectronState = vi.hoisted(() => {
  const blur = vi.fn()
  let focusedWindow: { isDestroyed: () => boolean; blur: () => void } | null = null
  const writeImage = vi.fn()
  const createFromBuffer = vi.fn((buf: Buffer) => ({
    isEmpty: () => buf.length === 0,
    _buf: buf
  }))

  return {
    blur,
    writeImage,
    createFromBuffer,
    setFocusedWindow(win: { isDestroyed: () => boolean; blur: () => void } | null) {
      focusedWindow = win
    },
    getFocusedWindow: vi.fn(() => focusedWindow)
  }
})

vi.mock('electron', () => ({
  BrowserWindow: {
    getFocusedWindow: mockElectronState.getFocusedWindow
  },
  clipboard: {
    readText: vi.fn(() => 'old'),
    writeText: vi.fn(),
    writeImage: mockElectronState.writeImage
  },
  nativeImage: {
    createFromBuffer: mockElectronState.createFromBuffer
  }
}))

import { NativePasteService, blurFocusedAppWindow } from './native-paste'

beforeEach(() => {
  mockElectronState.blur.mockClear()
  mockElectronState.getFocusedWindow.mockClear()
  mockElectronState.writeImage.mockClear()
  mockElectronState.createFromBuffer.mockClear()
  mockElectronState.setFocusedWindow(null)
})

afterEach(() => {
  vi.useRealTimers()
})

describe('NativePasteService blur-before-paste & pasteImageBuffer', () => {
  it('blurs focused app window and waits 100ms before writing clipboard and pasting', async () => {
    vi.useFakeTimers()
    const events: string[] = []
    mockElectronState.setFocusedWindow({
      isDestroyed: () => false,
      blur: () => {
        events.push('blur')
        mockElectronState.blur()
      }
    })

    const service = new NativePasteService({
      restoreDelayMs: 0,
      clipboard: {
        read: () => {
          events.push('read')
          return { text: 'prev' }
        },
        write: () => {
          events.push('write')
        }
      },
      dispatcher: {
        paste: async () => {
          events.push('paste')
        }
      }
    })

    const pastePromise = service.paste('hello world')
    // Blur happens right away, clipboard write waits for 100ms settle
    await Promise.resolve()
    expect(events).toEqual(['blur'])

    await vi.advanceTimersByTimeAsync(99)
    expect(events).toEqual(['blur'])

    await vi.advanceTimersByTimeAsync(1)
    await pastePromise
    expect(events).toEqual(['blur', 'read', 'write', 'paste'])
  })

  it('blurFocusedAppWindow is safe when no window is focused or window is destroyed', async () => {
    mockElectronState.setFocusedWindow({
      isDestroyed: () => true,
      blur: mockElectronState.blur
    })

    const blurredDestroyed = await blurFocusedAppWindow(100)
    expect(blurredDestroyed).toBe(false)
    expect(mockElectronState.blur).not.toHaveBeenCalled()
  })

  it('pasteImageBuffer writes NativeImage to clipboard and dispatches paste key', async () => {
    const pasteKey = vi.fn(async () => {})
    const service = new NativePasteService({
      restoreDelayMs: 0,
      dispatcher: { paste: pasteKey }
    })

    const buf = Buffer.from([1, 2, 3, 4])
    const ok = await service.pasteImageBuffer(buf)

    expect(ok).toBe(true)
    expect(mockElectronState.createFromBuffer).toHaveBeenCalledWith(buf)
    expect(mockElectronState.writeImage).toHaveBeenCalledTimes(1)
    expect(pasteKey).toHaveBeenCalledTimes(1)

    const emptyOk = await service.pasteImageBuffer(Buffer.alloc(0))
    expect(emptyOk).toBe(false)
  })

  it('pressPasteKey dispatches paste shortcut without touching clipboard or blurring, returning false on failure', async () => {
    mockElectronState.setFocusedWindow({
      isDestroyed: () => false,
      blur: mockElectronState.blur
    })
    const readClip = vi.fn(() => ({ text: 'keep' }))
    const writeClip = vi.fn()
    const pasteKey = vi.fn(async () => {})

    const service = new NativePasteService({
      clipboard: { read: readClip, write: writeClip },
      dispatcher: { paste: pasteKey }
    })

    await expect(service.pressPasteKey()).resolves.toBe(true)
    expect(pasteKey).toHaveBeenCalledTimes(1)
    expect(readClip).not.toHaveBeenCalled()
    expect(writeClip).not.toHaveBeenCalled()
    expect(mockElectronState.blur).not.toHaveBeenCalled()

    const failingService = new NativePasteService({
      dispatcher: {
        paste: async () => {
          throw new Error('key dispatch failed')
        }
      }
    })
    await expect(failingService.pressPasteKey()).resolves.toBe(false)
  })
})
