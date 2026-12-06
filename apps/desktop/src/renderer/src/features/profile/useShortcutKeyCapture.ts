import { useCallback, useEffect, useRef, useState } from 'react'
import {
  MAX_SHORTCUT_KEYS,
  type ShortcutPlatform,
  domKeyToDisplayKey,
  isReservedCombination
} from './shortcut-keys'
import {
  acquireShortcutCapture,
  releaseShortcutCapture,
  useShortcutEditingStore
} from './useShortcutEditingStore'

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

export interface UseShortcutKeyCaptureOptions {
  editorKey: string
  active: boolean
  platform: ShortcutPlatform
}

export interface ShortcutKeyCaptureState {
  draftKeys: string[]
  pressedKeys: string[]
  error: string
  setError: (error: string) => void
  temporaryError: string
  startCaptureSession: () => boolean
  stopCaptureSession: () => void
}

/**
 * Shared key-capture session hook for shortcut editors: coordinates exclusive
 * editing ownership, global capture suppression, capture-phase key toggling,
 * max-key feedback, and live reserved-combination checks.
 */
export function useShortcutKeyCapture({
  editorKey,
  active,
  platform
}: UseShortcutKeyCaptureOptions): ShortcutKeyCaptureState {
  const { start, stop } = useShortcutEditingStore()

  const [draftKeys, setDraftKeys] = useState<string[]>([])
  const [pressedKeys, setPressedKeys] = useState<string[]>([])
  const [error, setError] = useState('')
  const [temporaryError, setTemporaryError] = useState('')

  const draftKeysRef = useRef<string[]>([])
  const captureHeldRef = useRef(false)
  const errorTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const handledEventsRef = useRef(new WeakSet<Event>())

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

  const stopCaptureSession = useCallback((): void => {
    draftKeysRef.current = []
    setDraftKeys([])
    setPressedKeys([])
    setError('')
    setTemporaryError('')
    clearTempErrorTimeout()
    dropCapture()
    stop(editorKey)
  }, [clearTempErrorTimeout, dropCapture, editorKey, stop])

  const startCaptureSession = useCallback((): boolean => {
    if (!start(editorKey)) return false
    holdCapture()
    draftKeysRef.current = []
    setDraftKeys([])
    setPressedKeys([])
    setError('')
    setTemporaryError('')
    return true
  }, [editorKey, holdCapture, start])

  useEffect(() => {
    return () => {
      dropCapture()
      stop(editorKey)
      clearTempErrorTimeout()
    }
  }, [clearTempErrorTimeout, dropCapture, editorKey, stop])

  const handleCaptureKeyDown = useCallback(
    (event: KeyboardEvent): void => {
      if (!active) return
      if (event.key === 'Escape' || event.code === 'Escape') return
      if (handledEventsRef.current.has(event)) return
      handledEventsRef.current.add(event)

      if (isEditableKeyboardEventTarget(event.target)) {
        return
      }

      if (PREVENTED_CAPTURE_CODES.has(event.code) || event.key === ' ') {
        event.preventDefault()
      }
      event.stopPropagation()

      if (event.repeat) return

      const key = domKeyToDisplayKey(event)
      if (!key) return

      setPressedKeys((previous) => (previous.includes(key) ? previous : [...previous, key]))

      const current = draftKeysRef.current
      if (current.includes(key)) {
        const updated = current.filter((existing) => existing !== key)
        draftKeysRef.current = updated
        setDraftKeys(updated)
        setError(isReservedCombination(updated, platform) ?? '')
        setTemporaryError('')
        return
      }

      if (current.length >= MAX_SHORTCUT_KEYS) {
        clearTempErrorTimeout()
        setTemporaryError(`${MAX_SHORTCUT_KEYS} keys allowed`)
        errorTimeoutRef.current = setTimeout(() => {
          setTemporaryError('')
          errorTimeoutRef.current = null
        }, 2000)
        return
      }

      const updated = [...current, key]
      draftKeysRef.current = updated
      setDraftKeys(updated)
      setError(isReservedCombination(updated, platform) ?? '')
      setTemporaryError('')
    },
    [active, clearTempErrorTimeout, platform]
  )

  const handleCaptureKeyUp = useCallback(
    (event: KeyboardEvent): void => {
      if (!active) return
      if (event.key === 'Escape' || event.code === 'Escape') return
      if (handledEventsRef.current.has(event)) return
      handledEventsRef.current.add(event)

      if (isEditableKeyboardEventTarget(event.target)) {
        return
      }

      const key = domKeyToDisplayKey(event)
      if (!key) return

      setPressedKeys((previous) => previous.filter((existing) => existing !== key))
    },
    [active]
  )

  useEffect(() => {
    if (!active) return

    const handleBlur = (): void => {
      setPressedKeys([])
    }

    window.addEventListener('keydown', handleCaptureKeyDown, true)
    window.addEventListener('keyup', handleCaptureKeyUp, true)
    window.addEventListener('blur', handleBlur)
    document.addEventListener('keydown', handleCaptureKeyDown, true)
    document.addEventListener('keyup', handleCaptureKeyUp, true)

    return () => {
      window.removeEventListener('keydown', handleCaptureKeyDown, true)
      window.removeEventListener('keyup', handleCaptureKeyUp, true)
      window.removeEventListener('blur', handleBlur)
      document.removeEventListener('keydown', handleCaptureKeyDown, true)
      document.removeEventListener('keyup', handleCaptureKeyUp, true)
    }
  }, [active, handleCaptureKeyDown, handleCaptureKeyUp])

  return {
    draftKeys,
    pressedKeys,
    error,
    setError,
    temporaryError,
    startCaptureSession,
    stopCaptureSession
  }
}
