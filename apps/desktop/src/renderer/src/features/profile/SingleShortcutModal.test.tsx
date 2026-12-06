// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KestrelApi } from '../../../../shared/types'
import { ThemeProvider } from '../../context/ThemeContext'
import { SettingsModal } from './SettingsModal'
import { SingleShortcutModal } from './SingleShortcutModal'

interface MockDomNode {
  childNodes?: MockDomNode[]
  nodeName?: string
  tagName?: string
  textContent?: string
  data?: string
  className?: string
  disabled?: boolean
  style?: Record<string, unknown>
  attributes?: Record<string, string>
  getAttribute?: (name: string) => string | null
  [key: string]: unknown
}

interface ListenerEntry {
  listener: EventListenerOrEventListenerObject
  capture: boolean
}

const docListeners = new Map<string, ListenerEntry[]>()
const winListeners = new Map<string, ListenerEntry[]>()

function registerListener(
  registry: Map<string, ListenerEntry[]>,
  type: string,
  listener: EventListenerOrEventListenerObject,
  options?: boolean | AddEventListenerOptions
): void {
  const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
  const list = registry.get(type) ?? []
  if (!list.some((entry) => entry.listener === listener && entry.capture === capture)) {
    list.push({ listener, capture })
    registry.set(type, list)
  }
}

function unregisterListener(
  registry: Map<string, ListenerEntry[]>,
  type: string,
  listener: EventListenerOrEventListenerObject,
  options?: boolean | EventListenerOptions
): void {
  const capture = typeof options === 'boolean' ? options : Boolean(options?.capture)
  const list = registry.get(type)
  if (!list) return
  registry.set(
    type,
    list.filter((entry) => !(entry.listener === listener && entry.capture === capture))
  )
}

interface MockKeyboardEvent {
  type: 'keydown' | 'keyup'
  key: string
  code: string
  repeat: boolean
  target: unknown
  currentTarget: unknown
  defaultPrevented: boolean
  propagationStopped: boolean
  immediatePropagationStopped: boolean
  preventDefault: () => void
  stopPropagation: () => void
  stopImmediatePropagation: () => void
}

function invokeListeners(
  entries: ListenerEntry[],
  event: MockKeyboardEvent,
  currentTarget: unknown
): void {
  for (const entry of [...entries]) {
    if (event.immediatePropagationStopped) break
    event.currentTarget = currentTarget
    if (typeof entry.listener === 'function') {
      entry.listener(event as unknown as Event)
    } else {
      entry.listener.handleEvent(event as unknown as Event)
    }
  }
}

function dispatchKeyEvent(
  type: 'keydown' | 'keyup',
  init: { key: string; code: string; repeat?: boolean; target?: unknown }
): MockKeyboardEvent {
  const event: MockKeyboardEvent = {
    type,
    key: init.key,
    code: init.code,
    repeat: Boolean(init.repeat),
    target: init.target ?? (minDocument as unknown as { body: unknown }).body,
    currentTarget: null,
    defaultPrevented: false,
    propagationStopped: false,
    immediatePropagationStopped: false,
    preventDefault() {
      this.defaultPrevented = true
    },
    stopPropagation() {
      this.propagationStopped = true
    },
    stopImmediatePropagation() {
      this.propagationStopped = true
      this.immediatePropagationStopped = true
    }
  }

  const winList = winListeners.get(type) ?? []
  const docList = docListeners.get(type) ?? []

  invokeListeners(
    winList.filter((entry) => entry.capture),
    event,
    globalThis.window
  )
  if (!event.propagationStopped) {
    if (event.target === globalThis.document) {
      event.immediatePropagationStopped = false
      invokeListeners(docList, event, globalThis.document)
    } else {
      invokeListeners(
        docList.filter((entry) => entry.capture),
        event,
        globalThis.document
      )
      if (!event.propagationStopped) {
        event.immediatePropagationStopped = false
        invokeListeners(
          docList.filter((entry) => !entry.capture),
          event,
          globalThis.document
        )
      }
    }
  }
  if (!event.propagationStopped) {
    event.immediatePropagationStopped = false
    invokeListeners(
      winList.filter((entry) => !entry.capture),
      event,
      globalThis.window
    )
  }

  return event
}

function dispatchWindowEvent(type: 'blur'): void {
  const winList = winListeners.get(type) ?? []
  const event = {
    type,
    target: globalThis.window,
    currentTarget: globalThis.window
  } as unknown as Event
  for (const entry of [...winList]) {
    if (typeof entry.listener === 'function') {
      entry.listener(event)
    } else {
      entry.listener.handleEvent(event)
    }
  }
}

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void } }
    createTextNode: (text: string) => MockDomNode
    addEventListener: (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions
    ) => void
    removeEventListener: (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions
    ) => void
  }

  if (!doc.documentElement.classList) {
    doc.documentElement.classList = {
      add: () => {},
      remove: () => {}
    }
  }

  doc.addEventListener = (type, listener, options) => {
    registerListener(docListeners, type, listener, options)
  }
  doc.removeEventListener = (type, listener, options) => {
    unregisterListener(docListeners, type, listener, options)
  }

  const sampleTextProto = Object.getPrototypeOf(doc.createTextNode('')) as Record<string, unknown>
  if (!Object.getOwnPropertyDescriptor(sampleTextProto, 'nodeValue')) {
    Object.defineProperty(sampleTextProto, 'nodeValue', {
      get() {
        return (this as { data?: string }).data ?? ''
      },
      set(val: unknown) {
        ;(this as { data: string; length: number }).data = String(val ?? '')
        ;(this as { data: string; length: number }).length = String(val ?? '').length
      }
    })
  }

  ;(globalThis as unknown as { document: unknown }).document = minDocument
  ;(globalThis as unknown as { window: unknown }).window = {
    document: minDocument,
    innerWidth: 1024,
    innerHeight: 768,
    HTMLIFrameElement: class HTMLIFrameElement {},
    SVGElement: class SVGElement {},
    Element: class Element {},
    HTMLElement: class HTMLElement {},
    Node: class Node {},
    addEventListener: (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | AddEventListenerOptions
    ) => {
      registerListener(winListeners, type, listener, options)
    },
    removeEventListener: (
      type: string,
      listener: EventListenerOrEventListenerObject,
      options?: boolean | EventListenerOptions
    ) => {
      unregisterListener(winListeners, type, listener, options)
    },
    matchMedia: () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {}
    })
  }

  const globals = globalThis as unknown as Record<string, unknown>
  if (!globals.HTMLIFrameElement) globals.HTMLIFrameElement = class HTMLIFrameElement {}
  if (!globals.SVGElement) globals.SVGElement = class SVGElement {}
  if (!globals.Element) globals.Element = class Element {}
  if (!globals.HTMLElement) globals.HTMLElement = class HTMLElement {}
  if (!globals.Node) globals.Node = class Node {}
  if (typeof globalThis.requestAnimationFrame === 'undefined') {
    globals.requestAnimationFrame = (cb: FrameRequestCallback) =>
      setTimeout(() => cb(Date.now()), 0) as unknown as number
    globals.cancelAnimationFrame = (id: number) => clearTimeout(id)
  }
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
}

setupMockDom()

function getProps(node: MockDomNode): Record<string, unknown> | null {
  const key = Object.keys(node).find((k) => k.startsWith('__reactProps$'))
  return key ? (node[key] as Record<string, unknown>) : null
}

function getAttr(node: MockDomNode, attr: string): string | undefined {
  if (typeof node.getAttribute === 'function') {
    const val = node.getAttribute(attr)
    if (val !== null && val !== undefined) return val
  }
  const props = getProps(node)
  if (props && props[attr] !== undefined && props[attr] !== null) {
    return String(props[attr])
  }
  return undefined
}

function isTag(node: MockDomNode, tag: string): boolean {
  const name = (node.tagName || node.nodeName || '').toLowerCase()
  return name === tag.toLowerCase()
}

function findAllNodes(node: MockDomNode, predicate: (n: MockDomNode) => boolean): MockDomNode[] {
  const results: MockDomNode[] = []
  if (predicate(node)) results.push(node)
  if (node.childNodes) {
    for (const child of node.childNodes) {
      results.push(...findAllNodes(child, predicate))
    }
  }
  return results
}

function getText(node?: MockDomNode | null): string {
  if (!node) return ''
  const own =
    typeof node.data === 'string'
      ? node.data
      : typeof node.textContent === 'string'
        ? node.textContent
        : ''
  return `${own}${(node.childNodes ?? []).map(getText).join('')}`
}

function getClassString(node: MockDomNode): string {
  const propClass = typeof node.className === 'string' ? node.className : ''
  const attrClass = getAttr(node, 'class') ?? ''
  const reactClass = getAttr(node, 'className') ?? ''
  return [propClass, attrClass, reactClass].join(' ')
}

function isDisabled(button: MockDomNode): boolean {
  return Boolean(button.disabled || getProps(button)?.disabled)
}

async function clickButton(button: MockDomNode): Promise<void> {
  if (isDisabled(button)) {
    throw new Error(`Button "${getText(button)}" is disabled`)
  }
  const onClick = getProps(button)?.onClick as
    | ((e: { stopPropagation: () => void; preventDefault: () => void }) => void | Promise<void>)
    | undefined
  if (!onClick) {
    throw new Error(`Button "${getText(button)}" has no onClick handler`)
  }
  await act(async () => {
    await onClick({ stopPropagation: () => {}, preventDefault: () => {} })
    await Promise.resolve()
    await Promise.resolve()
  })
}

describe('SingleShortcutModal', () => {
  let container: MockDomNode
  let root: Root | null = null
  let setShortcutCaptureSpy: ReturnType<typeof vi.fn<(enabled: boolean) => void>>

  const doc = minDocument as unknown as {
    body: MockDomNode & {
      appendChild: (n: MockDomNode) => void
      removeChild: (n: MockDomNode) => void
    }
    createElement: (tag: string) => MockDomNode
  }

  beforeEach(() => {
    docListeners.clear()
    winListeners.clear()
    container = doc.createElement('div')
    doc.body.appendChild(container)
    setShortcutCaptureSpy = vi.fn<(enabled: boolean) => void>()
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      setShortcutCapture: setShortcutCaptureSpy,
      getSettings: vi.fn(async () => ({}) as never),
      onSettingsChanged: vi.fn(() => () => {}),
      getSystemTheme: vi.fn(async () => 'dark' as const),
      onSystemThemeChanged: vi.fn(() => () => {})
    }
  })

  afterEach(async () => {
    vi.restoreAllMocks()
    vi.useRealTimers()
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    while (doc.body.childNodes && doc.body.childNodes.length > 0) {
      doc.body.removeChild(doc.body.childNodes[0])
    }
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
  })

  function findDialog(): MockDomNode {
    const dialog = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')[0]
    if (!dialog) throw new Error('Expected dialog to be rendered')
    return dialog
  }

  function findButtons(rootNode: MockDomNode): MockDomNode[] {
    return findAllNodes(rootNode, (n) => isTag(n, 'button'))
  }

  function findButtonByText(rootNode: MockDomNode, text: string): MockDomNode {
    const match = findButtons(rootNode).find((b) => getText(b).trim() === text)
    if (!match) throw new Error(`Button "${text}" not found`)
    return match
  }

  it('opens in view mode with sorted keys, PencilIcon Edit button, registrationError alert, and no Reset button', async () => {
    const onSave = vi.fn(async () => ({ success: true }))

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(SingleShortcutModal, {
          open: true,
          onOpenChange: () => {},
          editorId: 'hands-free',
          title: 'Hands-Free Dictation',
          description: 'Use either option to start and stop without holding a key',
          currentKeys: ['space', 'shift-left', 'control-left'],
          onSave,
          registrationError: 'Windows would not reserve Ctrl+Shift+Space.',
          isDarkMode: true
        })
      )
    })

    const dialog = findDialog()
    expect(getText(dialog)).toContain('Hands-Free Dictation')
    expect(getText(dialog)).toContain('Use either option to start and stop without holding a key')
    expect(getText(dialog)).toContain('control')
    expect(getText(dialog)).toContain('shift')
    expect(getText(dialog)).toContain('space')
    expect(setShortcutCaptureSpy).not.toHaveBeenCalled()

    const editBtn = findButtonByText(dialog, 'Edit')
    expect(findAllNodes(editBtn, (n) => isTag(n, 'svg'))).toHaveLength(1)

    // No Reset to default button
    expect(findButtons(dialog).some((b) => getText(b).includes('Reset to default'))).toBe(false)

    // registrationError renders as role="alert" when not editing
    const alert = findAllNodes(dialog, (n) => getAttr(n, 'role') === 'alert')[0]
    expect(alert).toBeDefined()
    expect(getText(alert)).toContain('Windows would not reserve Ctrl+Shift+Space.')

    // Empty currentKeys renders "No keys set"
    await act(async () => {
      root!.render(
        createElement(SingleShortcutModal, {
          open: true,
          onOpenChange: () => {},
          editorId: 'hands-free',
          title: 'Hands-Free Dictation',
          description: 'Use either option to start and stop without holding a key',
          currentKeys: [],
          onSave,
          isDarkMode: true
        })
      )
    })
    expect(getText(findDialog())).toContain('No keys set')
  })

  it('acquires capture on Edit, toggles keys, enforces 5 keys allowed alert, blocks reserved combos, and handles Cancel without closing', async () => {
    vi.useFakeTimers()
    const onOpenChange = vi.fn()
    const onSave = vi.fn(async () => ({ success: true }))

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(SingleShortcutModal, {
          open: true,
          onOpenChange,
          editorId: 'hands-free',
          title: 'Hands-Free Dictation',
          description: 'Use either option to start and stop without holding a key',
          currentKeys: ['control-left', 'shift-left', 'space'],
          onSave,
          registrationError: 'Previous error',
          isDarkMode: true
        })
      )
    })

    const dialog = findDialog()
    await clickButton(findButtonByText(dialog, 'Edit'))

    expect(setShortcutCaptureSpy).toHaveBeenCalledWith(true)
    expect(getText(dialog)).toContain('Press keys to add (max 5)')
    expect(getText(dialog)).not.toContain('Previous error')
    expect(isDisabled(findButtonByText(dialog, 'Save'))).toBe(true)

    // Reserved combination (Control + C) blocks Save
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Control', code: 'ControlLeft' })
      dispatchKeyEvent('keydown', { key: 'c', code: 'KeyC' })
    })
    expect(findAllNodes(dialog, (n) => getClassString(n).includes('bg-blue-500/30'))).toHaveLength(2)
    expect(getText(dialog)).toContain('Reserved for copying')
    expect(isDisabled(findButtonByText(dialog, 'Save'))).toBe(true)

    // Repeat event is ignored and does not toggle key off
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'c', code: 'KeyC', repeat: true })
    })
    expect(getText(dialog)).toContain('Reserved for copying')

    // Window blur clears pressed highlights while preserving captured draft keys
    await act(async () => {
      dispatchWindowEvent('blur')
    })
    expect(findAllNodes(dialog, (n) => getClassString(n).includes('bg-blue-500/30'))).toHaveLength(0)

    // Toggle 'c' off -> clears reserved error
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'c', code: 'KeyC' })
      dispatchKeyEvent('keyup', { key: 'c', code: 'KeyC' })
    })
    expect(getText(dialog)).not.toContain('Reserved for copying')
    expect(isDisabled(findButtonByText(dialog, 'Save'))).toBe(false)

    // Add 4 more keys (total 5) then attempt a 6th key -> temporary "5 keys allowed" alert for 2000ms
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Alt', code: 'AltLeft' })
      dispatchKeyEvent('keydown', { key: 'Shift', code: 'ShiftLeft' })
      dispatchKeyEvent('keydown', { key: 'a', code: 'KeyA' })
      dispatchKeyEvent('keydown', { key: 'b', code: 'KeyB' })
      dispatchKeyEvent('keydown', { key: 'd', code: 'KeyD' })
    })

    const maxKeysAlert = findAllNodes(dialog, (n) => getAttr(n, 'role') === 'alert').find((n) =>
      getText(n).includes('5 keys allowed')
    )
    expect(maxKeysAlert).toBeDefined()

    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(getText(dialog)).not.toContain('5 keys allowed')

    // Prevent default on Space, Arrows, and Tab
    for (const navKey of [
      { key: ' ', code: 'Space' },
      { key: 'ArrowUp', code: 'ArrowUp' },
      { key: 'ArrowDown', code: 'ArrowDown' },
      { key: 'ArrowLeft', code: 'ArrowLeft' },
      { key: 'ArrowRight', code: 'ArrowRight' },
      { key: 'Tab', code: 'Tab' }
    ]) {
      let ev!: MockKeyboardEvent
      await act(async () => {
        ev = dispatchKeyEvent('keydown', navKey)
      })
      expect(ev.defaultPrevented).toBe(true)
    }

    // Cancel returns to view mode without closing modal
    await clickButton(findButtonByText(dialog, 'Cancel'))
    expect(onOpenChange).not.toHaveBeenCalled()
    expect(setShortcutCaptureSpy).toHaveBeenLastCalledWith(false)
    expect(findButtonByText(dialog, 'Edit')).toBeDefined()
    expect(getText(dialog)).toContain('space')
    expect(getText(dialog)).toContain('Previous error')
  })

  it('stays in edit mode on Save failure and returns to view mode on Save success', async () => {
    const onSave = vi
      .fn<
        (keys: string[]) => Promise<{ success: boolean; errorMessage?: string }>
      >()
      .mockResolvedValueOnce({
        success: false,
        errorMessage: 'Add another key: pressing the Ctrl control + ⇧ shift trigger would always activate this shortcut'
      })
      .mockResolvedValueOnce({ success: true })

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(SingleShortcutModal, {
          open: true,
          onOpenChange: () => {},
          editorId: 'hands-free',
          title: 'Hands-Free Dictation',
          description: 'Use either option to start and stop without holding a key',
          currentKeys: ['control-left', 'shift-left', 'space'],
          onSave,
          isDarkMode: true
        })
      )
    })

    const dialog = findDialog()
    await clickButton(findButtonByText(dialog, 'Edit'))

    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Control', code: 'ControlLeft' })
      dispatchKeyEvent('keydown', { key: 'Shift', code: 'ShiftLeft' })
    })

    await clickButton(findButtonByText(dialog, 'Save'))
    expect(onSave).toHaveBeenCalledWith(['control-left', 'shift-left'])
    // Stays in edit mode with error visible
    expect(findButtonByText(dialog, 'Cancel')).toBeDefined()
    expect(getText(dialog)).toContain('Add another key: pressing the')
    expect(setShortcutCaptureSpy).toHaveBeenLastCalledWith(true)

    // Add Space so it's valid and Save again
    await act(async () => {
      dispatchKeyEvent('keydown', { key: ' ', code: 'Space' })
    })
    await clickButton(findButtonByText(dialog, 'Save'))
    expect(onSave).toHaveBeenLastCalledWith(['control-left', 'shift-left', 'space'])

    // Returns to view mode and releases capture
    expect(findButtonByText(dialog, 'Edit')).toBeDefined()
    expect(setShortcutCaptureSpy).toHaveBeenLastCalledWith(false)
  })

  it('closes on Escape while editing and releases capture without propagating to SettingsModal', async () => {
    const onSettingsClose = vi.fn()
    const onModalOpenChange = vi.fn()

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(ThemeProvider, {
          defaultTheme: 'dark',
          children: [
            createElement(SettingsModal, {
              key: 'settings',
              isOpen: true,
              onClose: onSettingsClose
            }),
            createElement(SingleShortcutModal, {
              key: 'single-modal',
              open: true,
              onOpenChange: onModalOpenChange,
              editorId: 'hands-free',
              title: 'Hands-Free Dictation',
              description: 'Use either option to start and stop without holding a key',
              currentKeys: ['control-left', 'shift-left', 'space'],
              onSave: async () => ({ success: true }),
              isDarkMode: true
            })
          ]
        })
      )
      await Promise.resolve()
    })

    const dialogs = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')
    const singleDialog = dialogs.find((d) =>
      getText(d).includes('Use either option to start and stop without holding a key') &&
      findButtons(d).some((b) => getText(b).trim() === 'Edit')
    )
    expect(singleDialog).toBeDefined()

    await clickButton(findButtonByText(singleDialog!, 'Edit'))
    expect(setShortcutCaptureSpy).toHaveBeenCalledWith(true)

    let escapeEvent!: MockKeyboardEvent
    await act(async () => {
      escapeEvent = dispatchKeyEvent('keydown', { key: 'Escape', code: 'Escape' })
    })

    expect(escapeEvent.defaultPrevented).toBe(true)
    expect(escapeEvent.propagationStopped).toBe(true)
    expect(onModalOpenChange).toHaveBeenCalledWith(false)
    expect(setShortcutCaptureSpy).toHaveBeenLastCalledWith(false)
    expect(onSettingsClose).not.toHaveBeenCalled()
  })
})
