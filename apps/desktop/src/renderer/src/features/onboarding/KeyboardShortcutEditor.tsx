import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { JSX } from 'react'
import { Button } from '../../components/ui/button'
import { useSystemTheme } from '../../context/ThemeContext'
import {
  detectShortcutPlatform,
  isReservedCombination,
  normalizeRawKeyName,
  sortDisplayKeys as defaultSortDisplayKeys
} from '../profile/shortcut-keys'
import {
  acquireShortcutCapture,
  releaseShortcutCapture,
  useShortcutEditingStore
} from '../profile/useShortcutEditingStore'
import { KeyboardKey } from './KeyboardKey'

export const MAX_KEYS_PER_SHORTCUT = 5

const MODIFIER_KEY_NAMES = new Set([
  'fn',
  'fn_fast',
  'control-left',
  'control-right',
  'shift-left',
  'shift-right',
  'option-left',
  'option-right',
  'command-left',
  'command-right',
  'control',
  'shift',
  'option',
  'alt',
  'command'
])

const PREVENTED_CAPTURE_CODES = new Set([
  'Space',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Tab'
])

const NON_TEXT_INPUT_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit'
])

function isMouseButtonKey(key: string): boolean {
  return (
    key === 'mouse-left' ||
    key === 'mouse-right' ||
    key === 'mouse-middle' ||
    /^mouse-button-\d+$/.test(key)
  )
}

function isBlockedMouseShortcutKey(key: string): boolean {
  return key === 'mouse-left' || key === 'mouse-right'
}

function findSecureInputVulnerableKeys(keys: readonly string[]): string[] {
  return keys.filter((key) => {
    const lower = key.toLowerCase()
    return !MODIFIER_KEY_NAMES.has(lower) && !isMouseButtonKey(lower)
  })
}

function isEditableKeyboardEventTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false
  const el = target as {
    isContentEditable?: boolean
    tagName?: unknown
    type?: string
    closest?: (selector: string) => Element | null
  }
  if (el.isContentEditable) return true
  const tagName = typeof el.tagName === 'string' ? el.tagName.toLowerCase() : ''
  if (tagName === 'textarea' || tagName === 'select') return true
  if (tagName === 'input') {
    return !NON_TEXT_INPUT_TYPES.has(el.type ?? '')
  }
  if (typeof el.closest === 'function') {
    return Boolean(
      el.closest("input, textarea, select, [contenteditable='true'], [contenteditable='']")
    )
  }
  return false
}

export class KeyState {
  private pressedKeys = new Set<string>()

  constructor(shortcut: readonly string[] = []) {
    this.updateShortcut(shortcut)
  }

  updateShortcut(_shortcut: readonly string[]): void {}

  update(event: { type: 'keydown' | 'keyup'; key: string }): void {
    const key = normalizeRawKeyName(event.key)
    if (key === 'fn_fast') {
      return
    }
    if (event.type === 'keydown') {
      this.pressedKeys.add(key)
    } else if (event.type === 'keyup') {
      this.pressedKeys.delete(key)
    }
  }

  getPressedKeys(): string[] {
    return Array.from(this.pressedKeys)
  }

  isKeyPressed(key: string): boolean {
    return this.pressedKeys.has(key)
  }

  clear(): void {
    this.pressedKeys.clear()
  }
}

export interface KeyboardShortcutItem {
  id: string
  keys: string[]
}

export interface ShortcutChangeResult {
  success: boolean
  errorMessage?: string
}

export interface KeyboardShortcutEditorProps {
  shortcut: KeyboardShortcutItem
  onShortcutChange: (
    shortcutId: string,
    newShortcut: string[]
  ) => Promise<ShortcutChangeResult | void> | ShortcutChangeResult | void
  hideTitle?: boolean
  className?: string
  keySize?: number
  editButtonText?: string
  confirmButtonText?: string
  showConfirmButton?: boolean
  showChangeButton?: boolean
  onConfirm?: () => void
  editModeTitle?: string
  viewModeTitle?: string
  minHeight?: number
  editButtonClassName?: string
  confirmButtonClassName?: string
  useSettingsStyle?: boolean
  isDarkMode?: boolean
  sortDisplayKeys?: (keys: string[]) => string[]
}

export function KeyboardShortcutEditor({
  shortcut,
  onShortcutChange,
  hideTitle = false,
  className = '',
  keySize = 60,
  editButtonText = 'Change Shortcut',
  confirmButtonText = 'Yes',
  showConfirmButton = false,
  showChangeButton = true,
  onConfirm,
  editModeTitle = 'Press a key to add it to the shortcut, press it again to remove it',
  viewModeTitle,
  minHeight: _minHeight = 84,
  editButtonClassName = '',
  confirmButtonClassName = '',
  useSettingsStyle = false,
  isDarkMode: isDarkModeProp,
  sortDisplayKeys = defaultSortDisplayKeys
}: KeyboardShortcutEditorProps): JSX.Element {
  const shortcutKeys = shortcut.keys
  const platform = useMemo(() => detectShortcutPlatform(), [])
  const editorKey = useMemo(
    () => `keyboard-shortcut-editor:${shortcut.id}`,
    [shortcut.id]
  )
  const { start, stop, activeEditor } = useShortcutEditingStore()
  const { isDarkMode: systemIsDarkMode } = useSystemTheme()
  const isDarkMode = isDarkModeProp ?? systemIsDarkMode

  const keyStateRef = useRef(new KeyState(shortcutKeys))
  const editorContainerRef = useRef<HTMLDivElement | null>(null)
  const captureHeldRef = useRef(false)
  const errorTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const [pressedKeys, setPressedKeys] = useState<string[]>([])
  const [isEditing, setIsEditing] = useState(false)
  const [newShortcut, setNewShortcut] = useState<string[]>([])
  const newShortcutRef = useRef<string[]>([])
  const [validationError, setValidationError] = useState('')
  const [temporaryError, setTemporaryError] = useState('')

  useEffect(() => {
    newShortcutRef.current = newShortcut
  }, [newShortcut])

  const holdCapture = useCallback((): void => {
    if (captureHeldRef.current) return
    captureHeldRef.current = true
    acquireShortcutCapture()
  }, [])

  const dropCapture = useCallback((): void => {
    if (!captureHeldRef.current) return
    captureHeldRef.current = false
    releaseShortcutCapture()
  }, [])

  const clearTempErrorTimeout = useCallback((): void => {
    if (errorTimeoutRef.current) {
      clearTimeout(errorTimeoutRef.current)
      errorTimeoutRef.current = null
    }
  }, [])

  const handleKeyEvent = useCallback(
    (event: { type: 'keydown' | 'keyup'; key: string }): void => {
      const wasAlreadyDown =
        event.type === 'keydown' &&
        keyStateRef.current.isKeyPressed(normalizeRawKeyName(event.key))
      keyStateRef.current.update(event)
      const currentPressedKeys = keyStateRef.current.getPressedKeys()
      setPressedKeys((previousPressedKeys) => {
        if (
          previousPressedKeys.length === currentPressedKeys.length &&
          previousPressedKeys.every((key, index) => key === currentPressedKeys[index])
        ) {
          return previousPressedKeys
        }
        return currentPressedKeys
      })

      if (!isEditing || event.type !== 'keydown') {
        return
      }
      if (wasAlreadyDown) {
        return
      }

      const normalizedKey = normalizeRawKeyName(event.key)
      if (normalizedKey === 'fn_fast' || isBlockedMouseShortcutKey(normalizedKey)) {
        return
      }

      if (platform === 'darwin' && findSecureInputVulnerableKeys([normalizedKey]).length > 0) {
        clearTempErrorTimeout()
        setTemporaryError(
          'Only modifier keys (fn, ⌃, ⌥, ⌘, ⇧) and mouse buttons can be trigger keys'
        )
        errorTimeoutRef.current = setTimeout(() => {
          setTemporaryError('')
          errorTimeoutRef.current = null
        }, 3000)
        return
      }

      const previousShortcut = newShortcutRef.current
      const alreadyIncluded = previousShortcut.includes(normalizedKey)
      if (!alreadyIncluded && previousShortcut.length >= MAX_KEYS_PER_SHORTCUT) {
        clearTempErrorTimeout()
        setTemporaryError(`Maximum ${MAX_KEYS_PER_SHORTCUT} keys allowed`)
        errorTimeoutRef.current = setTimeout(() => {
          setTemporaryError('')
          errorTimeoutRef.current = null
        }, 2000)
        return
      }

      const updatedShortcut = alreadyIncluded
        ? previousShortcut.filter((key) => key !== normalizedKey)
        : [...previousShortcut, normalizedKey]

      const reservedReason = isReservedCombination(updatedShortcut, platform)
      setValidationError(reservedReason ?? '')
      newShortcutRef.current = updatedShortcut
      setNewShortcut(updatedShortcut)
    },
    [clearTempErrorTimeout, isEditing, platform]
  )

  useEffect(() => {
    keyStateRef.current.updateShortcut(shortcutKeys)
  }, [shortcut, shortcutKeys])

  useEffect(() => {
    const currentKeyState = keyStateRef.current
    const subscribeKeyEvent = typeof window !== 'undefined' ? window.kestrel?.onKeyEvent : undefined

    if (typeof subscribeKeyEvent === 'function') {
      const cleanup = subscribeKeyEvent(handleKeyEvent)
      return () => {
        cleanup?.()
        currentKeyState.clear()
      }
    }

    if (typeof window === 'undefined') {
      return undefined
    }

    const onDomKeyDown = (event: KeyboardEvent): void => {
      if (event.repeat) return
      handleKeyEvent({ type: 'keydown', key: event.code || event.key })
    }
    const onDomKeyUp = (event: KeyboardEvent): void => {
      handleKeyEvent({ type: 'keyup', key: event.code || event.key })
    }

    window.addEventListener('keydown', onDomKeyDown)
    window.addEventListener('keyup', onDomKeyUp)
    return () => {
      window.removeEventListener('keydown', onDomKeyDown)
      window.removeEventListener('keyup', onDomKeyUp)
      currentKeyState.clear()
    }
  }, [handleKeyEvent])

  useEffect(() => {
    return () => {
      dropCapture()
      stop(editorKey)
      clearTempErrorTimeout()
    }
  }, [clearTempErrorTimeout, dropCapture, editorKey, stop])

  const handleCancel = useCallback((): void => {
    dropCapture()
    setIsEditing(false)
    newShortcutRef.current = []
    setNewShortcut([])
    setValidationError('')
    setTemporaryError('')
    stop(editorKey)
  }, [dropCapture, editorKey, stop])

  useEffect(() => {
    if (!isEditing || typeof document === 'undefined') return

    const handleClickOutside = (event: MouseEvent): void => {
      const container = editorContainerRef.current
      if (
        container &&
        typeof container.contains === 'function' &&
        !container.contains(event.target as Node)
      ) {
        handleCancel()
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [isEditing, handleCancel])

  useEffect(() => {
    if (!isEditing || typeof document === 'undefined') return

    const handleBrowserKeyDown = (event: KeyboardEvent): void => {
      if (isEditableKeyboardEventTarget(event.target)) {
        return
      }
      if (PREVENTED_CAPTURE_CODES.has(event.code)) {
        event.preventDefault()
      }
      if (
        typeof window !== 'undefined' &&
        typeof window.kestrel?.onKeyEvent === 'function' &&
        event.code === 'KeyV' &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.repeat
      ) {
        handleKeyEvent({ type: 'keydown', key: 'KeyV' })
      }
    }

    document.addEventListener('keydown', handleBrowserKeyDown)
    return () => {
      document.removeEventListener('keydown', handleBrowserKeyDown)
    }
  }, [isEditing, handleKeyEvent])

  const handleStartEditing = (): void => {
    if (!start(editorKey)) {
      return
    }
    holdCapture()
    setIsEditing(true)
    newShortcutRef.current = []
    setNewShortcut([])
    setValidationError('')
    setTemporaryError('')
  }

  const handleSave = async (): Promise<void> => {
    if (newShortcut.length === 0) {
      return
    }
    try {
      const result = await onShortcutChange(shortcut.id, newShortcut)
      if (result && !result.success) {
        setValidationError(result.errorMessage || 'This key combination is not allowed')
        return
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      setValidationError(message || 'This key combination is not allowed')
      return
    }
    keyStateRef.current.updateShortcut(newShortcut)
    setIsEditing(false)
    newShortcutRef.current = []
    setNewShortcut([])
    setValidationError('')
    setTemporaryError('')
    dropCapture()
    stop(editorKey)
  }

  function isDisplayKeyPressed(displayKey: string, pressed: string[]): boolean {
    return pressed.includes(displayKey.toLowerCase())
  }

  const tileSize = useSettingsStyle ? `${keySize * 0.7}px` : `${keySize}px`

  return (
    <div ref={editorContainerRef} className={className}>
      {isEditing ? (
        <>
          {!hideTitle && (
            <div className="text-[15px] font-medium mb-3 text-gray-600">{editModeTitle}</div>
          )}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-h-[42px]">
              {sortDisplayKeys(newShortcut).map((keyboardKey, index) => (
                <KeyboardKey
                  key={`${keyboardKey}-${index}`}
                  keyboardKey={keyboardKey}
                  isDarkMode={isDarkMode}
                  style={{ width: tileSize, height: tileSize }}
                />
              ))}
              {newShortcut.length === 0 && (
                <div className="text-gray-400 text-[13px] font-normal">
                  Press keys to add them (max {MAX_KEYS_PER_SHORTCUT} keys)
                </div>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                onClick={handleCancel}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-2 text-xs font-medium transition-all duration-200 focus:outline-none ${
                  isDarkMode
                    ? 'text-gray-300 border border-white/[0.03] bg-clip-padding bg-gradient-to-b from-white/[0.05] to-white/[0.01] hover:text-gray-200 hover:border-white/[0.06]'
                    : 'text-gray-600 border border-black/[0.03] bg-clip-padding bg-gradient-to-b from-white to-black/[0.015] hover:text-gray-800 hover:border-black/[0.06]'
                }`}
                type="button"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleSave()}
                disabled={newShortcut.length === 0 || Boolean(validationError)}
                className={`px-3 py-1.5 rounded-lg flex items-center gap-2 text-xs font-medium transition-all duration-200 focus:outline-none disabled:opacity-40 disabled:cursor-not-allowed ${
                  isDarkMode
                    ? 'text-gray-200 border border-white/[0.04] bg-clip-padding bg-gradient-to-b from-white/[0.08] to-white/[0.01] hover:text-white hover:border-white/[0.08]'
                    : 'text-gray-700 border border-black/[0.04] bg-clip-padding bg-gradient-to-b from-white to-black/[0.02] hover:text-gray-900 hover:border-black/[0.08]'
                }`}
                type="button"
              >
                Save
              </button>
            </div>
          </div>
          {(validationError || temporaryError) && (
            <div className="text-red-500 text-[13px] mt-2 font-medium">
              {temporaryError || validationError}
            </div>
          )}
        </>
      ) : (
        <>
          {viewModeTitle && !hideTitle && (
            <div className="text-[15px] font-medium mb-5 text-center text-gray-600">
              {viewModeTitle}
            </div>
          )}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-h-[42px]">
              {sortDisplayKeys(shortcutKeys).map((keyboardKey, index) => (
                <KeyboardKey
                  key={`${keyboardKey}-${index}`}
                  keyboardKey={keyboardKey}
                  isDarkMode={isDarkMode}
                  isPressed={isDisplayKeyPressed(String(keyboardKey), pressedKeys)}
                  className="transition-all duration-200"
                  style={{ width: tileSize, height: tileSize }}
                />
              ))}
            </div>
            {showChangeButton && (
              <div className="flex items-center gap-2.5">
                {useSettingsStyle ? (
                  <button
                    onClick={handleStartEditing}
                    disabled={activeEditor !== null && activeEditor !== editorKey}
                    className={`px-3 py-1.5 rounded-lg flex items-center gap-2 text-xs font-medium transition-all duration-200 focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed ${
                      isDarkMode
                        ? 'text-gray-200 border border-white/[0.04] bg-clip-padding bg-gradient-to-b from-white/[0.08] to-white/[0.01] hover:text-white hover:border-white/[0.08]'
                        : 'text-gray-700 border border-black/[0.04] bg-clip-padding bg-gradient-to-b from-white to-black/[0.02] hover:text-gray-900 hover:border-black/[0.08]'
                    } ${editButtonClassName}`}
                    type="button"
                  >
                    {editButtonText}
                  </button>
                ) : (
                  <Button
                    variant="outline"
                    size="sm"
                    type="button"
                    onClick={handleStartEditing}
                    className={`text-[13px] font-medium hover:bg-gray-50 transition-all duration-150 ${editButtonClassName}`}
                    disabled={activeEditor !== null && activeEditor !== editorKey}
                  >
                    {editButtonText}
                  </Button>
                )}
                {showConfirmButton && onConfirm && (
                  <Button
                    size="sm"
                    type="button"
                    onClick={onConfirm}
                    className={`text-[13px] font-medium bg-[var(--color-voiceos-blue)] hover:bg-[var(--color-voiceos-blue)]/90 text-white shadow-sm transition-all duration-150 ${confirmButtonClassName}`}
                    disabled={activeEditor !== null && activeEditor !== editorKey}
                  >
                    {confirmButtonText}
                  </Button>
                )}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}
