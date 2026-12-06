import { useSyncExternalStore } from 'react'

export interface ShortcutEditingStore {
  activeEditor: string | null
  start: (editorKey: string) => boolean
  stop: (editorKey: string) => void
  isActive: (editorKey: string) => boolean
}

let activeEditorState: string | null = null
const listeners = new Set<() => void>()

function emitChange(): void {
  for (const listener of listeners) {
    listener()
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot(): string | null {
  return activeEditorState
}

function startEditor(editorKey: string): boolean {
  if (activeEditorState && activeEditorState !== editorKey) return false
  if (activeEditorState === editorKey) return true
  activeEditorState = editorKey
  emitChange()
  return true
}

function stopEditor(editorKey: string): void {
  if (activeEditorState === editorKey) {
    activeEditorState = null
    emitChange()
  }
}

function isEditorActive(editorKey: string): boolean {
  return activeEditorState === editorKey
}

/**
 * Coordinates shortcut capture ownership across editors so only one editor can
 * capture physical keys at a time.
 */
export function useShortcutEditingStore(): ShortcutEditingStore {
  const activeEditor = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  return {
    activeEditor,
    start: startEditor,
    stop: stopEditor,
    isActive: isEditorActive
  }
}

let captureRequests = 0

/**
 * Reference-count global shortcut suppression so overlapping capture lifecycles
 * never resume main-process triggers while an editor is still listening.
 */
export function acquireShortcutCapture(): void {
  captureRequests += 1
  if (captureRequests === 1 && typeof window !== 'undefined') {
    window.kestrel?.setShortcutCapture?.(true)
  }
}

/** Release one global shortcut suppression hold acquired via `acquireShortcutCapture`. */
export function releaseShortcutCapture(): void {
  if (captureRequests === 0) return
  captureRequests -= 1
  if (captureRequests === 0 && typeof window !== 'undefined') {
    window.kestrel?.setShortcutCapture?.(false)
  }
}
