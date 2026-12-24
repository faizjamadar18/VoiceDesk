import { describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_ZOOM_LEVEL,
  MAX_ZOOM_LEVEL,
  MIN_ZOOM_LEVEL,
  WINDOW_PARTITIONS,
  ZOOM_STEP_LEVEL,
  attachLockedZoom,
  attachWindowZoomShortcuts,
  computeNextZoomLevel,
  configureMediaPermissions,
  resolveZoomShortcut,
  type MediaPermissionSessionLike,
  type ZoomEventLike,
  type ZoomKeyInput,
  type ZoomWebContentsLike
} from './window-zoom'

function makeInput(overrides: Partial<ZoomKeyInput> = {}): ZoomKeyInput {
  return {
    type: 'keyDown',
    key: '',
    code: '',
    control: false,
    meta: false,
    alt: false,
    shift: false,
    ...overrides
  }
}

function createFakeWebContents(initialLevel = 0, initialDestroyed = false) {
  let zoomLevel = initialLevel
  let destroyed = initialDestroyed
  const listeners = new Map<string, Array<(...args: unknown[]) => void>>()

  const webContents: ZoomWebContentsLike = {
    isDestroyed: vi.fn(() => destroyed),
    getZoomLevel: vi.fn(() => zoomLevel),
    setZoomLevel: vi.fn((level: number) => {
      zoomLevel = level
    }),
    setVisualZoomLevelLimits: vi.fn(async () => undefined),
    on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      const list = listeners.get(event) ?? []
      list.push(listener)
      listeners.set(event, list)
      return webContents
    })
  }

  return {
    webContents,
    getZoomLevel: () => zoomLevel,
    setDestroyed: (value: boolean) => {
      destroyed = value
    },
    emit: (event: string, ...args: unknown[]) => {
      for (const listener of listeners.get(event) ?? []) {
        listener(...args)
      }
    }
  }
}

describe('window-zoom constants', () => {
  it('defines VoiceOS zoom step and isolated overlay partitions', () => {
    expect(ZOOM_STEP_LEVEL).toBe(0.5)
    expect(DEFAULT_ZOOM_LEVEL).toBe(0)
    expect(MIN_ZOOM_LEVEL).toBe(-3)
    expect(MAX_ZOOM_LEVEL).toBe(3)
    expect(WINDOW_PARTITIONS).toEqual({
      notch: 'persist:notch',
      overlay: 'persist:overlay',
      sidebar: 'persist:sidebar',
      spotlight: 'persist:spotlight',
      pill: 'persist:pill',
      notification: 'persist:notification'
    })
  })
})

describe('resolveZoomShortcut', () => {
  it('resolves zoom out shortcuts on Windows/Linux', () => {
    expect(resolveZoomShortcut(makeInput({ control: true, code: 'Minus', key: '-' }), 'win32')).toBe('out')
    expect(
      resolveZoomShortcut(makeInput({ control: true, shift: true, code: 'Minus', key: '_' }), 'win32')
    ).toBe('out')
    expect(
      resolveZoomShortcut(makeInput({ control: true, code: 'NumpadSubtract', key: '-' }), 'win32')
    ).toBe('out')
    expect(resolveZoomShortcut(makeInput({ control: true, key: '_' }), 'linux')).toBe('out')
  })

  it('resolves zoom in shortcuts on Windows/Linux', () => {
    expect(resolveZoomShortcut(makeInput({ control: true, code: 'Equal', key: '=' }), 'win32')).toBe('in')
    expect(
      resolveZoomShortcut(makeInput({ control: true, shift: true, code: 'Equal', key: '+' }), 'win32')
    ).toBe('in')
    expect(
      resolveZoomShortcut(makeInput({ control: true, code: 'NumpadAdd', key: '+' }), 'win32')
    ).toBe('in')
    expect(resolveZoomShortcut(makeInput({ control: true, key: '+' }), 'linux')).toBe('in')
  })

  it('resolves reset shortcuts without shift on Windows/Linux', () => {
    expect(resolveZoomShortcut(makeInput({ control: true, code: 'Digit0', key: '0' }), 'win32')).toBe(
      'reset'
    )
    expect(resolveZoomShortcut(makeInput({ control: true, code: 'Numpad0', key: '0' }), 'win32')).toBe(
      'reset'
    )
    expect(
      resolveZoomShortcut(makeInput({ control: true, shift: true, code: 'Digit0', key: ')' }), 'win32')
    ).toBeNull()
  })

  it('uses Cmd (meta) as primary modifier on macOS', () => {
    expect(resolveZoomShortcut(makeInput({ meta: true, code: 'Equal', key: '=' }), 'darwin')).toBe('in')
    expect(resolveZoomShortcut(makeInput({ meta: true, code: 'Minus', key: '-' }), 'darwin')).toBe('out')
    expect(resolveZoomShortcut(makeInput({ meta: true, code: 'Digit0', key: '0' }), 'darwin')).toBe(
      'reset'
    )
    expect(resolveZoomShortcut(makeInput({ control: true, code: 'Equal', key: '=' }), 'darwin')).toBeNull()
    expect(resolveZoomShortcut(makeInput({ meta: true, code: 'Equal', key: '=' }), 'win32')).toBeNull()
  })

  it('rejects Ctrl+Alt, keyUp, unmodified keys, and non-zoom keys', () => {
    expect(
      resolveZoomShortcut(makeInput({ control: true, alt: true, code: 'Minus', key: '-' }), 'win32')
    ).toBeNull()
    expect(
      resolveZoomShortcut(makeInput({ control: true, alt: true, code: 'Equal', key: '=' }), 'win32')
    ).toBeNull()
    expect(
      resolveZoomShortcut(makeInput({ meta: true, alt: true, code: 'Digit0', key: '0' }), 'darwin')
    ).toBeNull()
    expect(
      resolveZoomShortcut(makeInput({ type: 'keyUp', control: true, code: 'Equal', key: '=' }), 'win32')
    ).toBeNull()
    expect(resolveZoomShortcut(makeInput({ code: 'Equal', key: '=' }), 'win32')).toBeNull()
    expect(resolveZoomShortcut(makeInput({ control: true, code: 'KeyK', key: 'k' }), 'win32')).toBeNull()
  })
})

describe('computeNextZoomLevel', () => {
  it('steps by 0.5, resets to 0, avoids float drift, and clamps to min/max bounds', () => {
    expect(computeNextZoomLevel(0, 'in')).toBe(0.5)
    expect(computeNextZoomLevel(0, 'out')).toBe(-0.5)
    expect(Object.is(computeNextZoomLevel(-0.5, 'in'), 0)).toBe(true)
    expect(Object.is(computeNextZoomLevel(0.5, 'out'), 0)).toBe(true)
    expect(computeNextZoomLevel(0.49999999999999994, 'in')).toBe(1)
    expect(computeNextZoomLevel(2.5, 'in')).toBe(3)
    expect(computeNextZoomLevel(3, 'in')).toBe(3)
    expect(computeNextZoomLevel(-2.5, 'out')).toBe(-3)
    expect(computeNextZoomLevel(-3, 'out')).toBe(-3)
    expect(computeNextZoomLevel(2.5, 'reset')).toBe(0)
    expect(computeNextZoomLevel(-2, 'reset')).toBe(0)
  })
})

describe('attachWindowZoomShortcuts', () => {
  it('prevents default and updates zoom level for matching shortcuts', () => {
    const fake = createFakeWebContents(0)
    attachWindowZoomShortcuts(fake.webContents, { platform: 'win32' })

    const zoomInEvent: ZoomEventLike = { preventDefault: vi.fn() }
    fake.emit('before-input-event', zoomInEvent, makeInput({ control: true, code: 'Equal', key: '=' }))
    expect(zoomInEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(fake.webContents.setZoomLevel).toHaveBeenLastCalledWith(0.5)
    expect(fake.getZoomLevel()).toBe(0.5)

    const zoomOutEvent: ZoomEventLike = { preventDefault: vi.fn() }
    fake.emit('before-input-event', zoomOutEvent, makeInput({ control: true, code: 'Minus', key: '-' }))
    expect(zoomOutEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(fake.getZoomLevel()).toBe(0)

    fake.webContents.setZoomLevel(2)
    const resetEvent: ZoomEventLike = { preventDefault: vi.fn() }
    fake.emit('before-input-event', resetEvent, makeInput({ control: true, code: 'Numpad0', key: '0' }))
    expect(resetEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(fake.getZoomLevel()).toBe(0)
  })

  it('ignores non-zoom shortcuts and skips updates when destroyed', () => {
    const fake = createFakeWebContents(1)
    attachWindowZoomShortcuts(fake.webContents, { platform: 'win32' })

    const ignoredEvent: ZoomEventLike = { preventDefault: vi.fn() }
    fake.emit(
      'before-input-event',
      ignoredEvent,
      makeInput({ control: true, alt: true, code: 'Equal', key: '=' })
    )
    expect(ignoredEvent.preventDefault).not.toHaveBeenCalled()
    expect(fake.webContents.setZoomLevel).not.toHaveBeenCalled()

    fake.setDestroyed(true)
    const afterDestroyEvent: ZoomEventLike = { preventDefault: vi.fn() }
    fake.emit(
      'before-input-event',
      afterDestroyEvent,
      makeInput({ control: true, code: 'Equal', key: '=' })
    )
    expect(afterDestroyEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(fake.webContents.setZoomLevel).not.toHaveBeenCalled()
  })
})

describe('attachLockedZoom', () => {
  it('forces visual limits (1, 1) and zoom level 0 initially, on load, on zoom-changed, and blocks shortcuts', () => {
    const fake = createFakeWebContents(1.5)
    attachLockedZoom(fake.webContents, { platform: 'win32' })

    expect(fake.webContents.setVisualZoomLevelLimits).toHaveBeenCalledTimes(1)
    expect(fake.webContents.setVisualZoomLevelLimits).toHaveBeenLastCalledWith(1, 1)
    expect(fake.webContents.setZoomLevel).toHaveBeenCalledTimes(1)
    expect(fake.webContents.setZoomLevel).toHaveBeenLastCalledWith(0)

    fake.emit('did-finish-load')
    expect(fake.webContents.setVisualZoomLevelLimits).toHaveBeenCalledTimes(2)
    expect(fake.webContents.setZoomLevel).toHaveBeenCalledTimes(2)
    expect(fake.getZoomLevel()).toBe(0)

    fake.emit('zoom-changed', { preventDefault: vi.fn() }, 'in')
    expect(fake.webContents.setVisualZoomLevelLimits).toHaveBeenCalledTimes(3)
    expect(fake.webContents.setZoomLevel).toHaveBeenCalledTimes(3)
    expect(fake.getZoomLevel()).toBe(0)

    const zoomEvent: ZoomEventLike = { preventDefault: vi.fn() }
    fake.emit('before-input-event', zoomEvent, makeInput({ control: true, code: 'Equal', key: '=' }))
    expect(zoomEvent.preventDefault).toHaveBeenCalledTimes(1)
    expect(fake.webContents.setVisualZoomLevelLimits).toHaveBeenCalledTimes(4)
    expect(fake.webContents.setZoomLevel).toHaveBeenCalledTimes(4)
    expect(fake.getZoomLevel()).toBe(0)

    const nonZoomEvent: ZoomEventLike = { preventDefault: vi.fn() }
    fake.emit('before-input-event', nonZoomEvent, makeInput({ control: true, code: 'KeyA', key: 'a' }))
    expect(nonZoomEvent.preventDefault).not.toHaveBeenCalled()
    expect(fake.webContents.setZoomLevel).toHaveBeenCalledTimes(4)

    fake.setDestroyed(true)
    fake.emit('did-finish-load')
    fake.emit('zoom-changed', { preventDefault: vi.fn() }, 'out')
    expect(fake.webContents.setZoomLevel).toHaveBeenCalledTimes(4)
  })
})

describe('configureMediaPermissions', () => {
  it('allows only media permissions for both request and check handlers', () => {
    let requestHandler:
      | ((webContents: unknown, permission: string, callback: (granted: boolean) => void) => void)
      | null = null
    let checkHandler: ((webContents: unknown, permission: string) => boolean) | null = null

    const targetSession: MediaPermissionSessionLike = {
      setPermissionRequestHandler: vi.fn((handler) => {
        requestHandler = handler
      }),
      setPermissionCheckHandler: vi.fn((handler) => {
        checkHandler = handler
      })
    }

    configureMediaPermissions(targetSession)

    expect(requestHandler).not.toBeNull()
    expect(checkHandler).not.toBeNull()

    const mediaCallback = vi.fn()
    const notifCallback = vi.fn()
    requestHandler!({}, 'media', mediaCallback)
    requestHandler!({}, 'notifications', notifCallback)
    expect(mediaCallback).toHaveBeenCalledWith(true)
    expect(notifCallback).toHaveBeenCalledWith(false)

    expect(checkHandler!({}, 'media')).toBe(true)
    expect(checkHandler!({}, 'geolocation')).toBe(false)
  })
})
