import type { UiohookKeyboardEvent, UiohookMouseEvent } from 'uiohook-napi'
import type { HotkeyBinding, HotkeyChord } from './hotkey'
import { HotkeyChordTracker } from './hotkey'

export interface KeyHookCallbacks {
  onPress: () => void
  onRelease: () => void
  onCancel: () => void
  onEscape?: () => void
  onMouseDown?: (event: { x: number; y: number; button?: number }) => void
  onMouseUp?: (event: { x: number; y: number; button?: number }) => void
}

export interface KeyHookHandle {
  stop: () => void
}

export interface KeyHookOptions {
  /**
   * Polled for every keyboard event. When it returns true the event belongs to
   * an input we synthesised ourselves (a clipboard capture) and is dropped.
   */
  isEventSuppressed?: () => boolean
  platform?: NodeJS.Platform
}

export type KeyCodeMap = Record<string, number>

export interface UnifiedKeyEvent {
  type: 'keydown' | 'keyup'
  key: string
  eventTimeMs: number
}

export interface UnifiedKeyHookCallbacks {
  onKeyEvent: (event: UnifiedKeyEvent) => void
  onMouseDown?: (event: { x: number; y: number; button?: number }) => void
  onMouseUp?: (event: { x: number; y: number; button?: number }) => void
  onPasteChord?: (capturedAtMs: number) => void
}

const UIOHOOK_NAME_TO_TOKEN: Record<string, string> = {
  Ctrl: 'control-left',
  CtrlRight: 'control-right',
  Shift: 'shift-left',
  ShiftRight: 'shift-right',
  Alt: 'alt-left',
  AltRight: 'alt-right',
  Meta: 'meta-left',
  MetaRight: 'meta-right',
  Space: 'space',
  Escape: 'escape',
  Tab: 'tab',
  Enter: 'enter',
  Backspace: 'backspace',
  Delete: 'delete',
  Insert: 'insert',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  CapsLock: 'capslock',
  NumLock: 'numlock',
  ScrollLock: 'scrolllock',
  PrintScreen: 'printscreen',
  Semicolon: ';',
  Equal: '=',
  Comma: ',',
  Minus: '-',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  BracketLeft: '[',
  Backslash: '\\',
  BracketRight: ']',
  Quote: "'"
}

const reverseKeyMapCache = new WeakMap<KeyCodeMap, Map<number, string>>()

function getReverseKeyMap(keyMap: KeyCodeMap): Map<number, string> {
  const cached = reverseKeyMapCache.get(keyMap)
  if (cached) return cached

  const reverse = new Map<number, string>()
  for (const [name, code] of Object.entries(keyMap)) {
    if (typeof code !== 'number') continue
    const token = UIOHOOK_NAME_TO_TOKEN[name] ?? name.toLowerCase()
    if (!reverse.has(code)) {
      reverse.set(code, token)
    }
  }
  reverseKeyMapCache.set(keyMap, reverse)
  return reverse
}

/**
 * Translate a raw uiohook keycode into a normalized key token for `VoiceOsShortcutEngine`.
 */
export function uiohookKeycodeToToken(keycode: number, keyMap: KeyCodeMap): string {
  return getReverseKeyMap(keyMap).get(keycode) ?? `key-${keycode}`
}

const MODIFIER_CODES = {
  ctrl: ['Ctrl', 'CtrlRight'],
  alt: ['Alt', 'AltRight'],
  shift: ['Shift', 'ShiftRight'],
  meta: ['Meta', 'MetaRight']
} as const

/** Canonical main tokens -> uiohook key names for extended (non-letter) keys. */
const MAIN_KEY_CODES: Record<string, string> = {
  Space: 'Space',
  Tab: 'Tab',
  Enter: 'Enter',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Up: 'ArrowUp',
  Down: 'ArrowDown',
  Left: 'ArrowLeft',
  Right: 'ArrowRight',
  ';': 'Semicolon',
  '=': 'Equal',
  ',': 'Comma',
  '-': 'Minus',
  '.': 'Period',
  '/': 'Slash',
  '`': 'Backquote',
  '[': 'BracketLeft',
  '\\': 'Backslash',
  ']': 'BracketRight',
  "'": 'Quote',
  CapsLock: 'CapsLock'
}

/**
 * Translate a parsed chord into the raw keycodes the low-level hook reports.
 * Exported separately so the mapping can be tested without loading native code.
 */
export function buildKeyBinding(
  chord: HotkeyChord,
  keys: KeyCodeMap
): HotkeyBinding | null {
  const mainKeyName = chord.key ? (MAIN_KEY_CODES[chord.key] ?? chord.key) : null
  const mainCode = mainKeyName ? keys[mainKeyName] : null
  const escapeCode = keys.Escape
  if (
    (mainCode !== null && typeof mainCode !== 'number') ||
    typeof escapeCode !== 'number'
  ) {
    return null
  }

  const modifierGroups: number[][] = []
  for (const modifier of ['ctrl', 'alt', 'shift', 'meta'] as const) {
    if (!chord[modifier]) continue
    const codes = MODIFIER_CODES[modifier]
      .map((name) => keys[name])
      .filter((code): code is number => typeof code === 'number')
    if (codes.length === 0) return null
    modifierGroups.push(codes)
  }

  if (mainCode === null && modifierGroups.length === 0) return null

  return { modifierGroups, mainCode, escapeCode }
}

function safe(callback: () => void, label: string): () => void {
  return () => {
    try {
      callback()
    } catch (error) {
      console.error(`[hotkey] ${label} handler failed`, error)
    }
  }
}

/**
 * Shared access to the native hook. Agent, dictation, and paste-chord observer
 * each register their own trackers, but uiohook is a process-wide singleton:
 * starting one hook must not stop another, and it is only stopped when the
 * last handle is released.
 */
const nativeHook = { handles: 0, started: false }

function createNativeHookHandle(
  uIOhook: { start: () => void; stop: () => void },
  removeListeners: () => void
): KeyHookHandle {
  nativeHook.handles += 1
  if (!nativeHook.started) {
    try {
      uIOhook.start()
      nativeHook.started = true
    } catch (error) {
      removeListeners()
      nativeHook.handles = Math.max(0, nativeHook.handles - 1)
      throw error
    }
  }

  let stopped = false
  return {
    stop: () => {
      if (stopped) return
      stopped = true
      removeListeners()
      nativeHook.handles = Math.max(0, nativeHook.handles - 1)
      if (nativeHook.handles === 0 && nativeHook.started) {
        nativeHook.started = false
        try {
          uIOhook.stop()
        } catch (error) {
          console.error('[hotkey] key-hook stop failed', error)
        }
      }
    }
  }
}

function createMouseDownListener(
  callback: ((event: { x: number; y: number; button?: number }) => void) | undefined,
  label: string
): ((event: UiohookMouseEvent) => void) | null {
  if (!callback) return null
  return (event: UiohookMouseEvent): void => {
    try {
      const button = typeof event.button === 'number' ? event.button : undefined
      callback({
        x: event.x,
        y: event.y,
        ...(button !== undefined ? { button } : {})
      })
    } catch (error) {
      console.error(`[hotkey] ${label} handler failed`, error)
    }
  }
}

function createMouseUpListener(
  callback: ((event: { x: number; y: number; button?: number }) => void) | undefined,
  label: string
): ((event: UiohookMouseEvent) => void) | null {
  if (!callback) return null
  return (event: UiohookMouseEvent): void => {
    try {
      const button = typeof event.button === 'number' ? event.button : undefined
      callback({
        x: event.x,
        y: event.y,
        ...(button !== undefined ? { button } : {})
      })
    } catch (error) {
      console.error(`[hotkey] ${label} handler failed`, error)
    }
  }
}

function createPasteChordDetector(
  keyMap: KeyCodeMap,
  platform: NodeJS.Platform,
  isEventSuppressed: (() => boolean) | undefined,
  onPasteChord: (capturedAtMs: number) => void
): {
  onKeyDown: (event: UiohookKeyboardEvent) => void
  onKeyUp: (event: UiohookKeyboardEvent) => void
} {
  const ctrlCodes = new Set(
    MODIFIER_CODES.ctrl
      .map((name) => keyMap[name])
      .filter((code): code is number => typeof code === 'number')
  )
  const metaCodes = new Set(
    MODIFIER_CODES.meta
      .map((name) => keyMap[name])
      .filter((code): code is number => typeof code === 'number')
  )
  const vCode = keyMap.V
  const isVKey = (keycode: number): boolean =>
    keycode === vCode || uiohookKeycodeToToken(keycode, keyMap) === 'v'

  const ctrlDown = new Set<number>()
  const metaDown = new Set<number>()
  let vDown = false

  return {
    onKeyDown: (event: UiohookKeyboardEvent): void => {
      if (ctrlCodes.has(event.keycode)) ctrlDown.add(event.keycode)
      if (metaCodes.has(event.keycode)) metaDown.add(event.keycode)
      if (isEventSuppressed?.()) return
      if (!isVKey(event.keycode)) return

      const isRepeat = vDown
      vDown = true
      if (isRepeat) return

      const modifierHeld =
        platform === 'darwin'
          ? typeof event.metaKey === 'boolean'
            ? event.metaKey
            : metaDown.size > 0
          : typeof event.ctrlKey === 'boolean'
            ? event.ctrlKey
            : ctrlDown.size > 0

      if (!modifierHeld) return
      try {
        onPasteChord(Date.now())
      } catch (error) {
        console.error('[hotkey] paste-chord handler failed', error)
      }
    },
    onKeyUp: (event: UiohookKeyboardEvent): void => {
      ctrlDown.delete(event.keycode)
      metaDown.delete(event.keycode)
      if (isVKey(event.keycode)) vDown = false
    }
  }
}

/**
 * Starts the global low-level keyboard hook for one or more chords.
 *
 * Each tracker is edge-triggered: Windows auto-repeat cannot restart a hold,
 * Escape cancels the active hold, and releasing either the modifier or the main
 * key ends the recording. `globalShortcut` is registered separately by the main
 * process so each chord is also consumed before it reaches other apps.
 */
export async function startKeyHooks(
  chords: readonly HotkeyChord[],
  callbacks: KeyHookCallbacks,
  options: KeyHookOptions = {}
): Promise<KeyHookHandle> {
  if (chords.length === 0) {
    throw new Error('At least one shortcut is required by the keyboard hook.')
  }

  const { uIOhook, UiohookKey } = await import('uiohook-napi')
  const keyMap = UiohookKey as unknown as KeyCodeMap
  const escapeCode = keyMap.Escape
  const safeEscape = callbacks.onEscape ? safe(callbacks.onEscape, 'escape') : null

  const trackers = chords.map((chord) => {
    const binding = buildKeyBinding(chord, keyMap)
    if (!binding) {
      throw new Error(`The hotkey "${chord.key}" is not supported by the keyboard hook.`)
    }
    return new HotkeyChordTracker(binding, {
      onPress: safe(callbacks.onPress, 'press'),
      onRelease: safe(callbacks.onRelease, 'release'),
      onCancel: safe(callbacks.onCancel, 'cancel')
    })
  })

  // Handle Escape centrally across all trackers so an active hold on chord
  // #2..#N never causes an inactive tracker #1 to also fire onEscape.
  let escapeDown = false
  const onKeyDown = (event: UiohookKeyboardEvent): void => {
    if (options.isEventSuppressed?.()) return
    const isEscape = event.keycode === escapeCode
    const anyActive = isEscape && trackers.some((tracker) => tracker.isActive)
    for (const tracker of trackers) tracker.keyDown(event.keycode)
    if (isEscape && !escapeDown) {
      escapeDown = true
      if (!anyActive) safeEscape?.()
    }
  }
  const onKeyUp = (event: UiohookKeyboardEvent): void => {
    if (options.isEventSuppressed?.()) return
    if (event.keycode === escapeCode) escapeDown = false
    for (const tracker of trackers) tracker.keyUp(event.keycode)
  }
  const onMouseDown = createMouseDownListener(callbacks.onMouseDown, 'mousedown')
  const onMouseUp = createMouseUpListener(callbacks.onMouseUp, 'mouseup')

  const removeListeners = (): void => {
    uIOhook.off('keydown', onKeyDown)
    uIOhook.off('keyup', onKeyUp)
    if (onMouseDown) uIOhook.off('mousedown', onMouseDown)
    if (onMouseUp) uIOhook.off('mouseup', onMouseUp)
  }

  uIOhook.on('keydown', onKeyDown)
  uIOhook.on('keyup', onKeyUp)
  if (onMouseDown) uIOhook.on('mousedown', onMouseDown)
  if (onMouseUp) uIOhook.on('mouseup', onMouseUp)

  return createNativeHookHandle(uIOhook, removeListeners)
}

/** Convenience wrapper for a single chord. */
export async function startKeyHook(
  chord: HotkeyChord,
  callbacks: KeyHookCallbacks,
  options: KeyHookOptions = {}
): Promise<KeyHookHandle> {
  return startKeyHooks([chord], callbacks, options)
}

/**
 * Starts a unified low-level hook that forwards every keydown/keyup token and
 * optional mouse / paste-chord events, sharing `nativeHook` refcounting with
 * `startKeyHooks` and `startPasteChordObserver`.
 */
export async function startUnifiedKeyHook(
  callbacks: UnifiedKeyHookCallbacks,
  options: KeyHookOptions = {}
): Promise<KeyHookHandle> {
  const { uIOhook, UiohookKey } = await import('uiohook-napi')
  const keyMap = UiohookKey as unknown as KeyCodeMap
  const platform = options.platform ?? process.platform
  const pasteDetector = callbacks.onPasteChord
    ? createPasteChordDetector(
        keyMap,
        platform,
        options.isEventSuppressed,
        callbacks.onPasteChord
      )
    : null

  const onKeyDown = (event: UiohookKeyboardEvent): void => {
    pasteDetector?.onKeyDown(event)
    if (options.isEventSuppressed?.()) return
    const key = uiohookKeycodeToToken(event.keycode, keyMap)
    try {
      callbacks.onKeyEvent({
        type: 'keydown',
        key,
        eventTimeMs: Date.now()
      })
    } catch (error) {
      console.error('[hotkey] unified keydown handler failed', error)
    }
  }

  const onKeyUp = (event: UiohookKeyboardEvent): void => {
    pasteDetector?.onKeyUp(event)
    if (options.isEventSuppressed?.()) return
    const key = uiohookKeycodeToToken(event.keycode, keyMap)
    try {
      callbacks.onKeyEvent({
        type: 'keyup',
        key,
        eventTimeMs: Date.now()
      })
    } catch (error) {
      console.error('[hotkey] unified keyup handler failed', error)
    }
  }

  const onMouseDown = createMouseDownListener(callbacks.onMouseDown, 'unified mousedown')
  const onMouseUp = createMouseUpListener(callbacks.onMouseUp, 'unified mouseup')

  const removeListeners = (): void => {
    uIOhook.off('keydown', onKeyDown)
    uIOhook.off('keyup', onKeyUp)
    if (onMouseDown) uIOhook.off('mousedown', onMouseDown)
    if (onMouseUp) uIOhook.off('mouseup', onMouseUp)
  }

  uIOhook.on('keydown', onKeyDown)
  uIOhook.on('keyup', onKeyUp)
  if (onMouseDown) uIOhook.on('mousedown', onMouseDown)
  if (onMouseUp) uIOhook.on('mouseup', onMouseUp)

  return createNativeHookHandle(uIOhook, removeListeners)
}

/**
 * Observes manual Ctrl+V (Windows/Linux) or Cmd+V (macOS) paste chords using
 * the shared `nativeHook` refcount.
 */
export async function startPasteChordObserver(
  onPasteChord: (capturedAtMs: number) => void,
  options: KeyHookOptions = {}
): Promise<KeyHookHandle> {
  const { uIOhook, UiohookKey } = await import('uiohook-napi')
  const keyMap = UiohookKey as unknown as KeyCodeMap
  const platform = options.platform ?? process.platform
  const detector = createPasteChordDetector(
    keyMap,
    platform,
    options.isEventSuppressed,
    onPasteChord
  )

  const removeListeners = (): void => {
    uIOhook.off('keydown', detector.onKeyDown)
    uIOhook.off('keyup', detector.onKeyUp)
  }

  uIOhook.on('keydown', detector.onKeyDown)
  uIOhook.on('keyup', detector.onKeyUp)

  return createNativeHookHandle(uIOhook, removeListeners)
}
