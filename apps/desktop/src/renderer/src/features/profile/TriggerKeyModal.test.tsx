// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_DICTATION_HOTKEY, DEFAULT_HOTKEY, type KestrelApi, type KestrelSettings } from '../../../../shared/types'
import { DEFAULT_DICTATION_SETTINGS } from '../../../../shared/dictation'
import { ThemeProvider } from '../../context/ThemeContext'
import { SettingsModal } from './SettingsModal'
import { TriggerKeyModal } from './TriggerKeyModal'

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

  // Browser capture -> at-target -> bubble order:
  // window(capture) -> document(capture) -> document(bubble) -> window(bubble).
  // When event.target === document (AT_TARGET), document listeners fire in registration order.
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
    createElement: (tag: string) => MockDomNode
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

function createFakeSettings(overrides: Partial<KestrelSettings> = {}): KestrelSettings {
  return {
    hotkey: DEFAULT_HOTKEY,
    agentHotkeys: [DEFAULT_HOTKEY],
    dictationHotkey: DEFAULT_DICTATION_HOTKEY,
    dictationHotkeys: [DEFAULT_DICTATION_HOTKEY],
    asrMode: 'nemo',
    appearanceTheme: 'dark',
    dictation: DEFAULT_DICTATION_SETTINGS,
    speech: {
      activeModelId: null,
      customServer: { baseUrl: '', model: '', configured: false }
    },
    languageModel: {
      provider: 'groq',
      connected: false,
      model: 'openai/gpt-oss-20b',
      configs: {},
      learnedTextOnlyModels: {}
    },
    agentMemory: {
      firstName: '',
      lastName: '',
      preferencesMd: '',
      previousPreferencesMd: null,
      updatedAt: null
    },
    ...overrides
  }
}

describe('TriggerKeyModal', () => {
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
      getSettings: vi.fn(async () => createFakeSettings()),
      saveSettings: vi.fn(async (patch) => ({
        state: {} as never,
        settings: createFakeSettings(patch)
      })),
      getSystemTheme: vi.fn(async () => 'dark' as const),
      onSystemThemeChanged: vi.fn(() => () => {}),
      onSettingsChanged: vi.fn(() => () => {})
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

  function findTrashButtons(rootNode: MockDomNode): MockDomNode[] {
    return findButtons(rootNode).filter((b) => {
      const aria = getAttr(b, 'aria-label') ?? ''
      return aria.toLowerCase().includes('delete') || getText(b).trim() === ''
    })
  }

  it('opens in view mode with key tiles, Edit, Add shortcut, Reset to default, and Trash only when > 1 shortcut', async () => {
    const onSaveShortcuts = vi.fn(async () => {})

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(TriggerKeyModal, {
          open: true,
          onOpenChange: () => {},
          mode: 'agent',
          title: 'Agent Mode',
          description: 'Ask AI to do things in Slack, Gmail, and more',
          shortcuts: ['Control+Alt'],
          otherModeShortcuts: ['Control+Shift'],
          onSaveShortcuts,
          isDarkMode: true
        })
      )
    })

    const dialog = findDialog()
    const fullText = getText(dialog)
    expect(fullText).toContain('Agent Mode')
    expect(fullText).toContain('Ask AI to do things in Slack, Gmail, and more')
    expect(fullText).toContain('alt')
    expect(fullText).toContain('control')
    expect(findButtonByText(dialog, 'Edit')).toBeDefined()
    expect(findButtonByText(dialog, 'Add shortcut')).toBeDefined()
    expect(findButtonByText(dialog, 'Reset to default')).toBeDefined()
    // Only 1 shortcut -> no trash button
    const nonCloseIconButtons = findTrashButtons(dialog).filter(
      (b) => getAttr(b, 'data-slot') !== 'dialog-close' && getAttr(b, 'aria-label') !== 'Close'
    )
    expect(nonCloseIconButtons).toHaveLength(0)

    // Re-render with 2 shortcuts -> Trash buttons appear for each row
    await act(async () => {
      root!.render(
        createElement(TriggerKeyModal, {
          open: true,
          onOpenChange: () => {},
          mode: 'agent',
          title: 'Agent Mode',
          description: 'Ask AI to do things in Slack, Gmail, and more',
          shortcuts: ['Control+Alt', 'Alt+F8'],
          otherModeShortcuts: ['Control+Shift'],
          onSaveShortcuts,
          isDarkMode: true
        })
      )
    })

    const updatedDialog = findDialog()
    const trashButtons = findTrashButtons(updatedDialog).filter(
      (b) => getAttr(b, 'data-slot') !== 'dialog-close' && getAttr(b, 'aria-label') !== 'Close'
    )
    expect(trashButtons).toHaveLength(2)
  })

  it('starts capture on Edit, handles keydown/keyup with live isPressed, toggles keys off, rejects 6th key, validates reserved/chord/duplicate rules, and saves', async () => {
    vi.useFakeTimers()
    const onSaveShortcuts = vi.fn(async () => {})

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(TriggerKeyModal, {
          open: true,
          onOpenChange: () => {},
          mode: 'agent',
          title: 'Agent Mode',
          description: 'Ask AI to do things in Slack, Gmail, and more',
          shortcuts: ['Control+Alt', 'Control+Space'],
          otherModeShortcuts: ['Control+Shift'],
          onSaveShortcuts,
          isDarkMode: true
        })
      )
    })

    const dialog = findDialog()
    const editButtons = findButtons(dialog).filter((b) => getText(b).trim() === 'Edit')
    expect(editButtons).toHaveLength(2)

    await clickButton(editButtons[0])

    expect(setShortcutCaptureSpy).toHaveBeenCalledWith(true)
    expect(getText(dialog)).toContain('Press keys to add (max 5)')
    expect(isDisabled(findButtonByText(dialog, 'Add shortcut'))).toBe(true)
    expect(isDisabled(findButtonByText(dialog, 'Reset to default'))).toBe(true)
    const remainingEdit = findButtons(dialog).filter((b) => getText(b).trim() === 'Edit')
    expect(remainingEdit).toHaveLength(1)
    expect(isDisabled(remainingEdit[0])).toBe(true)

    const saveBtn = findButtonByText(dialog, 'Save')
    expect(isDisabled(saveBtn)).toBe(true)
    expect(findButtonByText(dialog, 'Cancel')).toBeDefined()

    // Press ControlLeft + KeyC -> reserved combination
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Control', code: 'ControlLeft' })
      dispatchKeyEvent('keydown', { key: 'c', code: 'KeyC' })
    })

    // Both keycaps should render with live isPressed styling
    const pressedTiles = findAllNodes(dialog, (n) => getClassString(n).includes('bg-blue-500/30'))
    expect(pressedTiles.length).toBe(2)
    expect(getText(dialog)).toContain('Reserved for copying')
    expect(isDisabled(findButtonByText(dialog, 'Save'))).toBe(true)

    // Keyup ControlLeft clears its isPressed while keeping draft key
    await act(async () => {
      dispatchKeyEvent('keyup', { key: 'Control', code: 'ControlLeft' })
    })
    expect(findAllNodes(dialog, (n) => getClassString(n).includes('bg-blue-500/30')).length).toBe(1)

    // Press KeyC again to toggle 'c' off (clears reserved error)
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'c', code: 'KeyC' })
      dispatchKeyEvent('keyup', { key: 'c', code: 'KeyC' })
    })
    expect(getText(dialog)).not.toContain('Reserved for copying')

    // Single modifier chord -> Save shows validation error without persisting
    await clickButton(findButtonByText(dialog, 'Save'))
    expect(onSaveShortcuts).not.toHaveBeenCalled()
    expect(getText(dialog)).toContain('Use two modifier keys')

    // Toggle ControlLeft off, then add 5 keys and attempt a 6th key
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Control', code: 'ControlLeft' })
      dispatchKeyEvent('keydown', { key: 'Alt', code: 'AltLeft' })
      dispatchKeyEvent('keydown', { key: 'Shift', code: 'ShiftLeft' })
      dispatchKeyEvent('keydown', { key: 'Meta', code: 'MetaLeft' })
      dispatchKeyEvent('keydown', { key: 'a', code: 'KeyA' })
      dispatchKeyEvent('keydown', { key: 'b', code: 'KeyB' })
      dispatchKeyEvent('keydown', { key: 'd', code: 'KeyD' }) // 6th key
    })
    expect(getText(dialog)).toContain('5 keys allowed')

    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(getText(dialog)).not.toContain('5 keys allowed')

    // Prevent default on Space, Arrow keys, and Tab during active capture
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

    // Cancel and re-edit to test duplicate check on Save, then valid Save
    await clickButton(findButtonByText(dialog, 'Cancel'))
    expect(setShortcutCaptureSpy).toHaveBeenLastCalledWith(false)

    await clickButton(findButtons(dialog).filter((b) => getText(b).trim() === 'Edit')[0])

    // Try saving Control+Shift (used by dictation)
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Control', code: 'ControlLeft' })
      dispatchKeyEvent('keydown', { key: 'Shift', code: 'ShiftLeft' })
    })
    await clickButton(findButtonByText(dialog, 'Save'))
    expect(onSaveShortcuts).not.toHaveBeenCalled()
    expect(getText(dialog)).toContain('This key combination is already used by your dictation trigger')

    // Try saving Control+Space (already used by row 2 in agent mode)
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Shift', code: 'ShiftLeft' }) // toggle Shift off
      dispatchKeyEvent('keydown', { key: ' ', code: 'Space' })
    })
    await clickButton(findButtonByText(dialog, 'Save'))
    expect(onSaveShortcuts).not.toHaveBeenCalled()
    expect(getText(dialog)).toContain('This key combination is already used by another agent trigger')

    // Replace with Alt+F8 and Save
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Control', code: 'ControlLeft' }) // toggle off
      dispatchKeyEvent('keydown', { key: ' ', code: 'Space' }) // toggle off
      dispatchKeyEvent('keydown', { key: 'Alt', code: 'AltLeft' })
      dispatchKeyEvent('keydown', { key: 'F8', code: 'F8' })
    })
    await clickButton(findButtonByText(dialog, 'Save'))

    expect(onSaveShortcuts).toHaveBeenCalledTimes(1)
    expect(onSaveShortcuts).toHaveBeenCalledWith(['Alt+F8', 'Control+Space'])
    expect(setShortcutCaptureSpy).toHaveBeenLastCalledWith(false)
  })

  it('appends an unsaved draft row on Add shortcut, removes it on Cancel, and hides Add shortcut at 5 shortcuts', async () => {
    const onSaveShortcuts = vi.fn(async () => {})

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(TriggerKeyModal, {
          open: true,
          onOpenChange: () => {},
          mode: 'agent',
          title: 'Agent Mode',
          description: 'Ask AI to do things in Slack, Gmail, and more',
          shortcuts: ['Control+Alt'],
          otherModeShortcuts: ['Control+Shift'],
          onSaveShortcuts,
          isDarkMode: true
        })
      )
    })

    const dialog = findDialog()
    await clickButton(findButtonByText(dialog, 'Add shortcut'))

    expect(setShortcutCaptureSpy).toHaveBeenCalledWith(true)
    expect(getText(dialog)).toContain('Press keys to add (max 5)')
    expect(findButtons(dialog).filter((b) => getText(b).trim() === 'Edit')).toHaveLength(1)

    // Cancel removes the unsaved draft row without persisting
    await clickButton(findButtonByText(dialog, 'Cancel'))
    expect(onSaveShortcuts).not.toHaveBeenCalled()
    expect(setShortcutCaptureSpy).toHaveBeenLastCalledWith(false)
    expect(getText(dialog)).not.toContain('Press keys to add (max 5)')

    // Re-add and Save a valid second shortcut
    await clickButton(findButtonByText(dialog, 'Add shortcut'))
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Alt', code: 'AltLeft' })
      dispatchKeyEvent('keydown', { key: 'F8', code: 'F8' })
    })
    await clickButton(findButtonByText(dialog, 'Save'))
    expect(onSaveShortcuts).toHaveBeenCalledWith(['Control+Alt', 'Alt+F8'])

    // Render with 5 shortcuts -> Add shortcut is hidden
    await act(async () => {
      root!.render(
        createElement(TriggerKeyModal, {
          open: true,
          onOpenChange: () => {},
          mode: 'agent',
          title: 'Agent Mode',
          description: 'Ask AI to do things in Slack, Gmail, and more',
          shortcuts: ['Control+Alt', 'Alt+F8', 'Alt+F9', 'Alt+F10', 'Alt+F11'],
          otherModeShortcuts: ['Control+Shift'],
          onSaveShortcuts,
          isDarkMode: true
        })
      )
    })

    const fullDialog = findDialog()
    expect(findButtons(fullDialog).some((b) => getText(b).trim() === 'Add shortcut')).toBe(false)
  })

  it('deletes a shortcut via Trash and handles Reset to default including conflict errors', async () => {
    const onSaveShortcuts = vi.fn(async () => {})

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(TriggerKeyModal, {
          open: true,
          onOpenChange: () => {},
          mode: 'dictation',
          title: 'Dictation Mode',
          description: 'Hold to dictate',
          shortcuts: ['Control+Space', 'Alt+F8'],
          otherModeShortcuts: ['Control+Alt'],
          onSaveShortcuts,
          isDarkMode: true
        })
      )
    })

    const dialog = findDialog()
    const trashButtons = findTrashButtons(dialog).filter(
      (b) => getAttr(b, 'data-slot') !== 'dialog-close' && getAttr(b, 'aria-label') !== 'Close'
    )
    expect(trashButtons).toHaveLength(2)

    await clickButton(trashButtons[0])
    expect(onSaveShortcuts).toHaveBeenCalledWith(['Alt+F8'])

    await clickButton(findButtonByText(dialog, 'Reset to default'))
    expect(onSaveShortcuts).toHaveBeenCalledWith([DEFAULT_DICTATION_HOTKEY])

    // When otherModeShortcuts already uses the default hotkey, surface error and do not save
    onSaveShortcuts.mockClear()
    await act(async () => {
      root!.render(
        createElement(TriggerKeyModal, {
          open: true,
          onOpenChange: () => {},
          mode: 'agent',
          title: 'Agent Mode',
          description: 'Ask AI to do things in Slack, Gmail, and more',
          shortcuts: ['Alt+F8'],
          otherModeShortcuts: [DEFAULT_HOTKEY],
          onSaveShortcuts,
          isDarkMode: true
        })
      )
    })

    await clickButton(findButtonByText(findDialog(), 'Reset to default'))
    expect(onSaveShortcuts).not.toHaveBeenCalled()
    expect(getText(findDialog())).toContain(
      'This key combination is already used by your dictation trigger'
    )
  })

  it('closes on Escape and stops active editing/capture without propagating to SettingsModal document listener', async () => {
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
            createElement(TriggerKeyModal, {
              key: 'trigger-modal',
              open: true,
              onOpenChange: onModalOpenChange,
              mode: 'agent',
              title: 'Agent Mode',
              description: 'Ask AI to do things in Slack, Gmail, and more',
              shortcuts: ['Control+Alt'],
              otherModeShortcuts: ['Control+Shift'],
              onSaveShortcuts: async () => {},
              isDarkMode: true
            })
          ]
        })
      )
      await Promise.resolve()
    })

    const dialogs = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')
    const triggerDialog = dialogs.find((d) => getText(d).includes('Add shortcut'))
    expect(triggerDialog).toBeDefined()

    // Start editing inside TriggerKeyModal
    await clickButton(findButtonByText(triggerDialog!, 'Edit'))
    expect(setShortcutCaptureSpy).toHaveBeenCalledWith(true)

    // Press Escape while editing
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

  it('closes on Escape dispatched directly on document (AT_TARGET) without invoking SettingsModal onClose or re-attaching keydown listener on re-render', async () => {
    const onSettingsClose = vi.fn()
    const onModalOpenChangeFirst = vi.fn()
    const onModalOpenChangeSecond = vi.fn()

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
            createElement(TriggerKeyModal, {
              key: 'trigger-modal',
              open: true,
              onOpenChange: onModalOpenChangeFirst,
              mode: 'agent',
              title: 'Agent Mode',
              description: 'Ask AI to do things in Slack, Gmail, and more',
              shortcuts: ['Control+Alt'],
              otherModeShortcuts: ['Control+Shift'],
              onSaveShortcuts: async () => {},
              isDarkMode: true
            })
          ]
        })
      )
      await Promise.resolve()
    })

    const addWinKeydownSpy = vi.spyOn(globalThis.window, 'addEventListener')
    const removeWinKeydownSpy = vi.spyOn(globalThis.window, 'removeEventListener')
    const addDocKeydownSpy = vi.spyOn(globalThis.document, 'addEventListener')
    const removeDocKeydownSpy = vi.spyOn(globalThis.document, 'removeEventListener')

    await act(async () => {
      root!.render(
        createElement(ThemeProvider, {
          defaultTheme: 'dark',
          children: [
            createElement(SettingsModal, {
              key: 'settings',
              isOpen: true,
              onClose: onSettingsClose
            }),
            createElement(TriggerKeyModal, {
              key: 'trigger-modal',
              open: true,
              onOpenChange: onModalOpenChangeSecond,
              mode: 'agent',
              title: 'Agent Mode',
              description: 'Ask AI to do things in Slack, Gmail, and more',
              shortcuts: ['Control+Alt'],
              otherModeShortcuts: ['Control+Shift'],
              onSaveShortcuts: async () => {},
              isDarkMode: true
            })
          ]
        })
      )
      await Promise.resolve()
    })

    expect(addWinKeydownSpy.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(0)
    expect(removeWinKeydownSpy.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(0)
    expect(addDocKeydownSpy.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(0)
    expect(removeDocKeydownSpy.mock.calls.filter(([type]) => type === 'keydown')).toHaveLength(0)

    let escapeEvent!: MockKeyboardEvent
    await act(async () => {
      escapeEvent = dispatchKeyEvent('keydown', {
        key: 'Escape',
        code: 'Escape',
        target: globalThis.document
      })
    })

    expect(escapeEvent.defaultPrevented).toBe(true)
    expect(escapeEvent.propagationStopped).toBe(true)
    expect(onModalOpenChangeFirst).not.toHaveBeenCalled()
    expect(onModalOpenChangeSecond).toHaveBeenCalledWith(false)
    expect(onSettingsClose).not.toHaveBeenCalled()
  })

  it('clears held key highlights on window blur while capturing', async () => {
    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(TriggerKeyModal, {
          open: true,
          onOpenChange: () => {},
          mode: 'agent',
          title: 'Agent Mode',
          description: 'Ask AI to do things in Slack, Gmail, and more',
          shortcuts: ['Control+Alt'],
          otherModeShortcuts: ['Control+Shift'],
          onSaveShortcuts: async () => {},
          isDarkMode: true
        })
      )
    })

    const dialog = findDialog()
    await clickButton(findButtonByText(dialog, 'Edit'))

    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Control', code: 'ControlLeft' })
      dispatchKeyEvent('keydown', { key: 'Alt', code: 'AltLeft' })
    })
    expect(findAllNodes(dialog, (n) => getClassString(n).includes('bg-blue-500/30')).length).toBe(2)

    await act(async () => {
      dispatchWindowEvent('blur')
    })

    expect(findAllNodes(dialog, (n) => getClassString(n).includes('bg-blue-500/30')).length).toBe(0)
    expect(getText(dialog)).toContain('control')
    expect(getText(dialog)).toContain('alt')

    await clickButton(findButtonByText(dialog, 'Cancel'))
    expect(winListeners.get('blur') ?? []).toHaveLength(0)
  })

  it('blocks saving a trigger that contains handsFreeHotkey with the VoiceOS error message', async () => {
    const onSaveShortcuts = vi.fn(async () => {})

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(TriggerKeyModal, {
          open: true,
          onOpenChange: () => {},
          mode: 'agent',
          title: 'Agent Mode',
          description: 'Ask AI to do things in Slack, Gmail, and more',
          shortcuts: ['Control+Alt'],
          otherModeShortcuts: ['Control+Shift'],
          handsFreeHotkey: 'Control+Shift+Space',
          onSaveShortcuts,
          isDarkMode: true
        })
      )
    })

    const dialog = findDialog()
    await clickButton(findButtonByText(dialog, 'Edit'))

    // Attempt to set trigger to Control+Shift+Space (exact superset of handsFreeHotkey)
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Control', code: 'ControlLeft' })
      dispatchKeyEvent('keydown', { key: 'Shift', code: 'ShiftLeft' })
      dispatchKeyEvent('keydown', { key: ' ', code: 'Space' })
    })

    await clickButton(findButtonByText(dialog, 'Save'))
    expect(onSaveShortcuts).not.toHaveBeenCalled()
    expect(getText(dialog)).toContain('This trigger contains your hands-free shortcut (')
    expect(getText(dialog)).toContain(') and would always activate it')

    // Removing Space leaves Control+Alt (after toggling Shift off & Alt on) which is allowed
    await act(async () => {
      dispatchKeyEvent('keydown', { key: ' ', code: 'Space' })
      dispatchKeyEvent('keydown', { key: 'Shift', code: 'ShiftLeft' })
      dispatchKeyEvent('keydown', { key: 'Alt', code: 'AltLeft' })
    })

    await clickButton(findButtonByText(dialog, 'Save'))
    expect(onSaveShortcuts).toHaveBeenCalledWith(['Control+Alt'])
  })
})
