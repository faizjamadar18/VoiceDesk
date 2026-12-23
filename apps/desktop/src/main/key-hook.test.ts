import { afterEach, describe, expect, it, vi } from 'vitest'
import { parseHotkey } from './hotkey'

const mockHookState = vi.hoisted(() => {
  const listeners = new Map<string, Set<(event: unknown) => void>>()
  const start = vi.fn()
  const stop = vi.fn()

  const on = vi.fn((event: string, listener: (event: unknown) => void) => {
    let set = listeners.get(event)
    if (!set) {
      set = new Set()
      listeners.set(event, set)
    }
    set.add(listener)
  })

  const off = vi.fn((event: string, listener: (event: unknown) => void) => {
    listeners.get(event)?.delete(listener)
  })

  const emit = (event: string, payload: unknown): void => {
    for (const listener of [...(listeners.get(event) ?? [])]) {
      listener(payload)
    }
  }

  const reset = (): void => {
    listeners.clear()
    start.mockReset()
    stop.mockReset()
    on.mockClear()
    off.mockClear()
  }

  const keys = {
    Escape: 1,
    Ctrl: 29,
    CtrlRight: 3613,
    Alt: 56,
    AltRight: 3640,
    Shift: 42,
    ShiftRight: 54,
    Meta: 3675,
    MetaRight: 3676,
    Space: 57,
    F8: 66,
    F9: 67
  }

  return { listeners, start, stop, on, off, emit, reset, keys }
})

vi.mock('uiohook-napi', () => ({
  uIOhook: {
    on: mockHookState.on,
    off: mockHookState.off,
    start: mockHookState.start,
    stop: mockHookState.stop
  },
  UiohookKey: mockHookState.keys
}))

import {
  buildKeyBinding,
  startKeyHooks,
  startUnifiedKeyHook,
  uiohookKeycodeToToken,
  type KeyHookHandle,
  type UnifiedKeyEvent
} from './key-hook'

const activeHandles: KeyHookHandle[] = []

afterEach(() => {
  for (const handle of activeHandles.splice(0)) {
    handle.stop()
  }
  mockHookState.reset()
})

describe('startKeyHooks', () => {
  it('throws when no chords are provided', async () => {
    await expect(
      startKeyHooks([], {
        onPress: vi.fn(),
        onRelease: vi.fn(),
        onCancel: vi.fn()
      })
    ).rejects.toThrow(/at least one shortcut/i)
  })

  it('triggers onPress and onRelease across multiple chords without re-triggering on repeat', async () => {
    const onPress = vi.fn()
    const onRelease = vi.fn()
    const onCancel = vi.fn()

    const handle = await startKeyHooks(
      [parseHotkey('Control+Alt')!, parseHotkey('Alt+F8')!],
      { onPress, onRelease, onCancel }
    )
    activeHandles.push(handle)

    // Chord #1: Control+Alt
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Ctrl })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Alt })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Alt })
    expect(onPress).toHaveBeenCalledTimes(1)

    mockHookState.emit('keyup', { keycode: mockHookState.keys.Alt })
    mockHookState.emit('keyup', { keycode: mockHookState.keys.Ctrl })
    expect(onRelease).toHaveBeenCalledTimes(1)

    // Chord #2: Alt+F8
    mockHookState.emit('keydown', { keycode: mockHookState.keys.AltRight })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.F8 })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.F8 })
    expect(onPress).toHaveBeenCalledTimes(2)

    mockHookState.emit('keyup', { keycode: mockHookState.keys.F8 })
    mockHookState.emit('keyup', { keycode: mockHookState.keys.AltRight })
    expect(onRelease).toHaveBeenCalledTimes(2)
    expect(onCancel).not.toHaveBeenCalled()
  })

  it('triggers onCancel and must not fire onEscape when chord #2 is active and Escape is pressed', async () => {
    const onPress = vi.fn()
    const onRelease = vi.fn()
    const onCancel = vi.fn()
    const onEscape = vi.fn()

    const handle = await startKeyHooks(
      [parseHotkey('Control+Alt')!, parseHotkey('Alt+F8')!],
      { onPress, onRelease, onCancel, onEscape }
    )
    activeHandles.push(handle)

    // Activate chord #2 (Alt+F8)
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Alt })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.F8 })
    expect(onPress).toHaveBeenCalledTimes(1)

    // Press Escape (including auto-repeat)
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Escape })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Escape })
    expect(onCancel).toHaveBeenCalledTimes(1)
    expect(onEscape).not.toHaveBeenCalled()

    // Releasing the cancelled chord does not fire onRelease
    mockHookState.emit('keyup', { keycode: mockHookState.keys.Escape })
    mockHookState.emit('keyup', { keycode: mockHookState.keys.F8 })
    mockHookState.emit('keyup', { keycode: mockHookState.keys.Alt })
    expect(onRelease).not.toHaveBeenCalled()
  })

  it('fires onEscape once per press when no chord is active even with multiple trackers', async () => {
    const onPress = vi.fn()
    const onRelease = vi.fn()
    const onCancel = vi.fn()
    const onEscape = vi.fn()

    const handle = await startKeyHooks(
      [parseHotkey('Control+Alt')!, parseHotkey('Alt+F8')!, parseHotkey('Meta+Space')!],
      { onPress, onRelease, onCancel, onEscape }
    )
    activeHandles.push(handle)

    mockHookState.emit('keydown', { keycode: mockHookState.keys.Escape })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Escape })
    expect(onEscape).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()

    mockHookState.emit('keyup', { keycode: mockHookState.keys.Escape })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Escape })
    expect(onEscape).toHaveBeenCalledTimes(2)
  })

  it('refcounts the shared native uIOhook lifecycle and honors isEventSuppressed', async () => {
    let suppressed = false
    const onPressA = vi.fn()
    const onPressB = vi.fn()

    const handleA = await startKeyHooks(
      [parseHotkey('Control+Alt')!],
      { onPress: onPressA, onRelease: vi.fn(), onCancel: vi.fn() },
      { isEventSuppressed: () => suppressed }
    )
    activeHandles.push(handleA)

    const handleB = await startKeyHooks([parseHotkey('Control+Shift')!], {
      onPress: onPressB,
      onRelease: vi.fn(),
      onCancel: vi.fn()
    })
    activeHandles.push(handleB)

    expect(mockHookState.start).toHaveBeenCalledTimes(1)

    suppressed = true
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Ctrl })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Alt })
    mockHookState.emit('keyup', { keycode: mockHookState.keys.Alt })
    mockHookState.emit('keyup', { keycode: mockHookState.keys.Ctrl })
    expect(onPressA).not.toHaveBeenCalled()

    suppressed = false
    handleA.stop()
    expect(mockHookState.stop).not.toHaveBeenCalled()

    mockHookState.emit('keydown', { keycode: mockHookState.keys.Shift })
    expect(onPressB).not.toHaveBeenCalled()
    mockHookState.emit('keyup', { keycode: mockHookState.keys.Shift })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Ctrl })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Shift })
    expect(onPressB).toHaveBeenCalledTimes(1)

    handleB.stop()
    expect(mockHookState.stop).toHaveBeenCalledTimes(1)
  })
})

describe('uiohookKeycodeToToken & startUnifiedKeyHook', () => {
  it('maps side-tagged modifiers, special keys, letters, numbers, F-keys, punctuation, and fallback key-<code>', () => {
    const keyMap = {
      ...mockHookState.keys,
      Tab: 15,
      Enter: 28,
      Backspace: 14,
      Delete: 3667,
      A: 30,
      Z: 44,
      0: 11,
      9: 10,
      F1: 59,
      F12: 88,
      Semicolon: 39,
      Slash: 53,
      Backquote: 41,
      ArrowUp: 57416
    }

    expect(uiohookKeycodeToToken(keyMap.Ctrl, keyMap)).toBe('control-left')
    expect(uiohookKeycodeToToken(keyMap.CtrlRight, keyMap)).toBe('control-right')
    expect(uiohookKeycodeToToken(keyMap.Shift, keyMap)).toBe('shift-left')
    expect(uiohookKeycodeToToken(keyMap.ShiftRight, keyMap)).toBe('shift-right')
    expect(uiohookKeycodeToToken(keyMap.Alt, keyMap)).toBe('alt-left')
    expect(uiohookKeycodeToToken(keyMap.AltRight, keyMap)).toBe('alt-right')
    expect(uiohookKeycodeToToken(keyMap.Meta, keyMap)).toBe('meta-left')
    expect(uiohookKeycodeToToken(keyMap.MetaRight, keyMap)).toBe('meta-right')
    expect(uiohookKeycodeToToken(keyMap.Space, keyMap)).toBe('space')
    expect(uiohookKeycodeToToken(keyMap.Escape, keyMap)).toBe('escape')
    expect(uiohookKeycodeToToken(keyMap.A, keyMap)).toBe('a')
    expect(uiohookKeycodeToToken(keyMap.Z, keyMap)).toBe('z')
    expect(uiohookKeycodeToToken(keyMap['0'], keyMap)).toBe('0')
    expect(uiohookKeycodeToToken(keyMap['9'], keyMap)).toBe('9')
    expect(uiohookKeycodeToToken(keyMap.F1, keyMap)).toBe('f1')
    expect(uiohookKeycodeToToken(keyMap.F12, keyMap)).toBe('f12')
    expect(uiohookKeycodeToToken(keyMap.Semicolon, keyMap)).toBe(';')
    expect(uiohookKeycodeToToken(keyMap.Slash, keyMap)).toBe('/')
    expect(uiohookKeycodeToToken(keyMap.Backquote, keyMap)).toBe('`')
    expect(uiohookKeycodeToToken(keyMap.ArrowUp, keyMap)).toBe('up')
    expect(uiohookKeycodeToToken(9999, keyMap)).toBe('key-9999')
  })

  it('builds a key binding for Shift+CapsLock', () => {
    const keyMap = {
      ...mockHookState.keys,
      CapsLock: 58
    }
    const chord = parseHotkey('Shift+CapsLock')
    expect(chord).not.toBeNull()
    expect(buildKeyBinding(chord!, keyMap)).toEqual({
      modifierGroups: [[keyMap.Shift, keyMap.ShiftRight]],
      mainCode: 58,
      escapeCode: keyMap.Escape
    })
  })

  it('feeds keydown, keyup, and mousedown while sharing nativeHook refcounting and honoring isEventSuppressed', async () => {
    const events: UnifiedKeyEvent[] = []
    const mouseEvents: Array<{ x: number; y: number }> = []
    let suppressed = false

    const handleUnified = await startUnifiedKeyHook(
      {
        onKeyEvent: (event) => events.push(event),
        onMouseDown: (pos) => mouseEvents.push(pos)
      },
      { isEventSuppressed: () => suppressed }
    )
    activeHandles.push(handleUnified)

    const legacyHandle = await startKeyHooks([parseHotkey('Control+Alt')!], {
      onPress: vi.fn(),
      onRelease: vi.fn(),
      onCancel: vi.fn()
    })
    activeHandles.push(legacyHandle)

    expect(mockHookState.start).toHaveBeenCalledTimes(1)

    mockHookState.emit('keydown', { keycode: mockHookState.keys.CtrlRight })
    mockHookState.emit('keydown', { keycode: mockHookState.keys.Space })
    suppressed = true
    mockHookState.emit('keydown', { keycode: mockHookState.keys.F8 })
    suppressed = false
    mockHookState.emit('keyup', { keycode: mockHookState.keys.Space })
    mockHookState.emit('mousedown', { x: 120, y: 240 })

    expect(events.map((e) => ({ type: e.type, key: e.key }))).toEqual([
      { type: 'keydown', key: 'control-right' },
      { type: 'keydown', key: 'space' },
      { type: 'keyup', key: 'space' }
    ])
    expect(typeof events[0].eventTimeMs).toBe('number')
    expect(mouseEvents).toEqual([{ x: 120, y: 240 }])

    handleUnified.stop()
    expect(mockHookState.stop).not.toHaveBeenCalled()

    legacyHandle.stop()
    expect(mockHookState.stop).toHaveBeenCalledTimes(1)
  })

  it('forwards mouse button on both onMouseDown and onMouseUp', async () => {
    const downEvents: Array<{ x: number; y: number; button?: number }> = []
    const upEvents: Array<{ x: number; y: number; button?: number }> = []

    const handle = await startUnifiedKeyHook({
      onKeyEvent: vi.fn(),
      onMouseDown: (event) => downEvents.push(event),
      onMouseUp: (event) => upEvents.push(event)
    })
    activeHandles.push(handle)

    mockHookState.emit('mousedown', { x: 10, y: 20, button: 1 })
    mockHookState.emit('mousedown', { x: 30, y: 40, button: 2 })
    mockHookState.emit('mouseup', { x: 10, y: 20, button: 1 })
    mockHookState.emit('mouseup', { x: 30, y: 40, button: 2 })

    expect(downEvents).toEqual([
      { x: 10, y: 20, button: 1 },
      { x: 30, y: 40, button: 2 }
    ])
    expect(upEvents).toEqual([
      { x: 10, y: 20, button: 1 },
      { x: 30, y: 40, button: 2 }
    ])
  })
})
