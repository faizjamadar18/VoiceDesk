// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_DICTATION_HOTKEY,
  DEFAULT_HANDS_FREE_HOTKEY,
  DEFAULT_HOTKEY,
  type KestrelApi,
  type KestrelRuntimeState,
  type KestrelSettings
} from '../../../../shared/types'
import { DEFAULT_DICTATION_SETTINGS } from '../../../../shared/dictation'
import { GeneralSettingsTab } from './GeneralSettingsTab'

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
  init: { key: string; code: string; repeat?: boolean }
): MockKeyboardEvent {
  const event: MockKeyboardEvent = {
    type,
    key: init.key,
    code: init.code,
    repeat: Boolean(init.repeat),
    target: (minDocument as unknown as { body: unknown }).body,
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
    invokeListeners(
      docList.filter((entry) => entry.capture),
      event,
      globalThis.document
    )
  }
  if (!event.propagationStopped) {
    event.immediatePropagationStopped = false
    invokeListeners(
      docList.filter((entry) => !entry.capture),
      event,
      globalThis.document
    )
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

function getClassString(node: MockDomNode): string {
  const propClass = typeof node.className === 'string' ? node.className : ''
  const attrClass = getAttr(node, 'class') ?? ''
  const reactClass = getAttr(node, 'className') ?? ''
  return [propClass, attrClass, reactClass].join(' ')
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

async function clickButton(button: MockDomNode): Promise<void> {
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

async function toggleSwitch(switchNode: MockDomNode, nextChecked: boolean): Promise<void> {
  const onChange = getProps(switchNode)?.onChange as
    | ((e: { target: { checked: boolean } }) => void | Promise<void>)
    | undefined
  if (!onChange) {
    throw new Error('Switch input has no onChange handler')
  }
  await act(async () => {
    await onChange({ target: { checked: nextChecked } })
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
    handsFreeHotkey: DEFAULT_HANDS_FREE_HOTKEY,
    dictationDoubleTapEnabled: true,
    agentDoubleTapEnabled: true,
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

describe('GeneralSettingsTab multi-shortcut wiring', () => {
  let container: MockDomNode
  let root: Root | null = null
  let settingsChangedCb: ((settings: KestrelSettings) => void) | null = null
  let stateChangedCb: ((state: KestrelRuntimeState) => void) | null = null
  let forceAudioDeviceReloadCb: (() => void) | null = null
  let setShortcutCaptureSpy: ReturnType<typeof vi.fn<(enabled: boolean) => void>>
  let getStateSpy: ReturnType<typeof vi.fn<() => Promise<KestrelRuntimeState>>>
  let saveSettingsSpy: ReturnType<
    typeof vi.fn<
      (patch: Partial<KestrelSettings>) => Promise<{ state: KestrelRuntimeState; settings: KestrelSettings }>
    >
  >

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
    settingsChangedCb = null
    stateChangedCb = null
    forceAudioDeviceReloadCb = null
    container = doc.createElement('div')
    doc.body.appendChild(container)
    setShortcutCaptureSpy = vi.fn<(enabled: boolean) => void>()

    const initial = createFakeSettings({
      hotkey: 'Control+Alt',
      agentHotkeys: ['Control+Alt', 'Alt+F8'],
      dictationHotkey: 'Control+Shift',
      dictationHotkeys: ['Control+Shift', 'Control+Space'],
      handsFreeHotkey: DEFAULT_HANDS_FREE_HOTKEY,
      dictationDoubleTapEnabled: true,
      agentDoubleTapEnabled: true
    })

    const fakeState: KestrelRuntimeState = {
      hotkey: initial.hotkey,
      hotkeyLabel: ['Ctrl', 'Alt'],
      hotkeyRegistered: true,
      hotkeyError: null,
      handsFreeHotkeyRegistered: true,
      handsFreeHotkeyError: null,
      triggerCount: 0,
      lastTriggeredAt: null,
      windowFocused: true,
      appVersion: '0.1.0',
      hookRunning: true,
      hookError: null,
      settings: initial,
      asrMode: 'nemo',
      asrReady: true,
      asrError: null,
      apiUrl: ''
    }

    getStateSpy = vi.fn(async () => fakeState)

    saveSettingsSpy = vi.fn(async (patch: Partial<KestrelSettings>) => {
      const updated = createFakeSettings({
        ...initial,
        ...patch,
        hotkey: patch.agentHotkeys?.[0] ?? initial.hotkey,
        dictationHotkey: patch.dictationHotkeys?.[0] ?? initial.dictationHotkey
      })
      return {
        state: { ...fakeState, settings: updated },
        settings: updated
      }
    })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getState: getStateSpy,
      getSettings: vi.fn(async () => initial),
      saveSettings: saveSettingsSpy,
      setShortcutCapture: setShortcutCaptureSpy,
      onSettingsChanged: vi.fn((cb) => {
        settingsChangedCb = cb
        return () => {
          settingsChangedCb = null
        }
      }),
      onState: vi.fn((cb) => {
        stateChangedCb = cb
        return () => {
          stateChangedCb = null
        }
      }),
      onForceAudioDeviceReload: vi.fn((cb) => {
        forceAudioDeviceReloadCb = cb
        return () => {
          forceAudioDeviceReloadCb = null
        }
      })
    }
  })

  afterEach(async () => {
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

  function findCardByHeading(title: string): MockDomNode {
    const cards = findAllNodes(container, (n) => getText(n).includes(title))
    // Pick the most specific card element containing the heading
    const squircle = cards.filter((n) => getClassString(n).includes('squircle-card'))
    const card = squircle[squircle.length - 1]
    if (!card) throw new Error(`Card "${title}" not found`)
    return card
  }

  function findDialog(): MockDomNode | undefined {
    return findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')[0]
  }

  it('hydrates agentHotkeys and dictationHotkeys, updates on onSettingsChanged, and renders multiple shortcuts with "or"', async () => {
    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(createElement(GeneralSettingsTab, { isDarkMode: true }))
      await Promise.resolve()
      await Promise.resolve()
    })

    const agentCard = findCardByHeading('Agent Mode')
    expect(
      findAllNodes(agentCard, (n) => isTag(n, 'span') && getText(n).trim() === 'or')
    ).toHaveLength(1)
    expect(getText(agentCard)).toContain('f8')

    const dictationCard = findCardByHeading('Dictation Mode')
    expect(
      findAllNodes(dictationCard, (n) => isTag(n, 'span') && getText(n).trim() === 'or')
    ).toHaveLength(1)
    expect(getText(dictationCard)).toContain('space')

    // Live broadcast update via onSettingsChanged (including fallback to singular fields)
    await act(async () => {
      settingsChangedCb?.(
        createFakeSettings({
          hotkey: 'Alt+F9',
          agentHotkeys: undefined,
          dictationHotkey: 'Alt+F10',
          dictationHotkeys: undefined
        })
      )
    })

    const updatedAgentCard = findCardByHeading('Agent Mode')
    expect(getText(updatedAgentCard)).toContain('f9')
    expect(
      findAllNodes(updatedAgentCard, (n) => isTag(n, 'span') && getText(n).trim() === 'or')
    ).toHaveLength(0)

    const updatedDictationCard = findCardByHeading('Dictation Mode')
    expect(getText(updatedDictationCard)).toContain('f10')
    expect(
      findAllNodes(updatedDictationCard, (n) => isTag(n, 'span') && getText(n).trim() === 'or')
    ).toHaveLength(0)
  })

  it('opens TriggerKeyModal in view mode when clicking Change on Agent Mode or Dictation Mode and saves { agentHotkeys } / { dictationHotkeys }', async () => {
    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(createElement(GeneralSettingsTab, { isDarkMode: true }))
      await Promise.resolve()
      await Promise.resolve()
    })

    const agentCard = findCardByHeading('Agent Mode')
    const agentChangeBtn = findAllNodes(agentCard, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Change'
    )
    expect(agentChangeBtn).toBeDefined()

    await clickButton(agentChangeBtn!)

    // Does NOT start inline editing on the row or capture immediately
    expect(getText(agentCard)).not.toContain('Cancel')
    expect(getText(agentCard)).not.toContain('Save')
    expect(setShortcutCaptureSpy).not.toHaveBeenCalledWith(true)

    // Opens TriggerKeyModal in view mode for Agent Mode
    const agentDialog = findDialog()
    expect(agentDialog).toBeDefined()
    expect(getText(agentDialog!)).toContain('Agent Mode')
    expect(getText(agentDialog!)).toContain('Add shortcut')

    const agentEditBtn = findAllNodes(agentDialog!, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Edit'
    )
    await clickButton(agentEditBtn!)
    expect(setShortcutCaptureSpy).toHaveBeenCalledWith(true)

    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Alt', code: 'AltLeft' })
      dispatchKeyEvent('keydown', { key: 'F9', code: 'F9' })
    })

    const agentSaveBtn = findAllNodes(agentDialog!, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Save'
    )
    await clickButton(agentSaveBtn!)

    expect(saveSettingsSpy).toHaveBeenCalledWith({
      agentHotkeys: ['Alt+F9', 'Alt+F8']
    })

    // Close Agent modal via close button
    const closeBtn = findAllNodes(agentDialog!, (n) => isTag(n, 'button')).find(
      (b) => getAttr(b, 'aria-label') === 'Close'
    )
    await clickButton(closeBtn!)
    expect(findDialog()).toBeUndefined()

    // Click Change on Dictation Mode
    const dictationCard = findCardByHeading('Dictation Mode')
    const dictationChangeBtn = findAllNodes(dictationCard, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Change'
    )
    await clickButton(dictationChangeBtn!)

    const dictationDialog = findDialog()
    expect(dictationDialog).toBeDefined()
    expect(getText(dictationDialog!)).toContain('Dictation Mode')

    const resetBtn = findAllNodes(dictationDialog!, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Reset to default'
    )
    await clickButton(resetBtn!)

    expect(saveSettingsSpy).toHaveBeenCalledWith({
      dictationHotkeys: [DEFAULT_DICTATION_HOTKEY]
    })
  })

  it('hydrates and persists hands-free settings, reflects live shortcut updates, and reverts toggles on save rejection', async () => {
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel.getSettings = vi.fn(
      async () =>
        createFakeSettings({
          agentHotkeys: ['Control+Alt', 'Alt+F8'],
          dictationHotkeys: ['Control+Shift', 'Control+Space'],
          handsFreeHotkey: 'Alt+Shift+Space',
          dictationDoubleTapEnabled: false,
          agentDoubleTapEnabled: true
        })
    )

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(createElement(GeneralSettingsTab, { isDarkMode: true }))
      await Promise.resolve()
      await Promise.resolve()
    })

    const handsFreeDictationCard = findCardByHeading('Hands-Free Dictation')
    const dictationDoubleTapRow = findAllNodes(
      handsFreeDictationCard,
      (n) => getAttr(n, 'data-hands-free-option') === 'double-tap'
    )[0]
    expect(dictationDoubleTapRow).toBeDefined()
    expect(
      findAllNodes(dictationDoubleTapRow!, (n) => Boolean(getAttr(n, 'data-shortcut-keys'))).map(
        (n) => getAttr(n, 'data-shortcut-keys')
      )
    ).toEqual(['control-left+shift-left', 'control-left+space'])

    const dictationSwitch = findAllNodes(
      handsFreeDictationCard,
      (n) => getAttr(n, 'aria-label') === 'Hands-Free Dictation: Double tap'
    )[0]
    expect(dictationSwitch).toBeDefined()
    expect(getAttr(dictationSwitch!, 'aria-checked')).toBe('false')
    expect(
      findAllNodes(dictationDoubleTapRow!, (n) => getClassString(n).includes('opacity-50')).length
    ).toBeGreaterThan(0)

    const pressOnceRow = findAllNodes(
      handsFreeDictationCard,
      (n) => getAttr(n, 'data-hands-free-option') === 'dedicated-shortcut'
    )[0]
    expect(pressOnceRow).toBeDefined()
    expect(getAttr(pressOnceRow!, 'data-shortcut-keys')).toBe('option-left+shift-left+space')

    const handsFreeAgentCard = findCardByHeading('Hands-Free Agent')
    expect(
      findAllNodes(
        handsFreeAgentCard,
        (n) => getAttr(n, 'data-hands-free-option') === 'dedicated-shortcut'
      )
    ).toHaveLength(0)
    expect(
      findAllNodes(handsFreeAgentCard, (n) => Boolean(getAttr(n, 'data-shortcut-keys'))).map((n) =>
        getAttr(n, 'data-shortcut-keys')
      )
    ).toEqual(['option-left+control-left', 'option-left+f8'])

    const agentSwitch = findAllNodes(
      handsFreeAgentCard,
      (n) => getAttr(n, 'aria-label') === 'Hands-Free Agent: Double tap'
    )[0]
    expect(agentSwitch).toBeDefined()
    expect(getAttr(agentSwitch!, 'aria-checked')).toBe('true')

    // Toggling dictation double-tap calls saveSettings({ dictationDoubleTapEnabled: true })
    await toggleSwitch(dictationSwitch!, true)
    expect(saveSettingsSpy).toHaveBeenCalledWith({ dictationDoubleTapEnabled: true })
    expect(getAttr(dictationSwitch!, 'aria-checked')).toBe('true')

    // Rejecting saveSettings on agent double-tap cleanly reverts the toggle
    saveSettingsSpy.mockRejectedValueOnce(new Error('disk error'))
    await toggleSwitch(agentSwitch!, false)
    expect(saveSettingsSpy).toHaveBeenCalledWith({ agentDoubleTapEnabled: false })
    expect(getAttr(agentSwitch!, 'aria-checked')).toBe('true')

    // Live broadcast via onSettingsChanged updates Hands-Free cards
    await act(async () => {
      settingsChangedCb?.(
        createFakeSettings({
          agentHotkeys: ['Alt+F9'],
          dictationHotkeys: ['Alt+F10'],
          handsFreeHotkey: 'Control+Alt+Space',
          dictationDoubleTapEnabled: false,
          agentDoubleTapEnabled: false
        })
      )
    })

    const updatedPressOnce = findAllNodes(
      findCardByHeading('Hands-Free Dictation'),
      (n) => getAttr(n, 'data-hands-free-option') === 'dedicated-shortcut'
    )[0]
    expect(getAttr(updatedPressOnce!, 'data-shortcut-keys')).toBe('option-left+control-left+space')
    expect(
      findAllNodes(
        findCardByHeading('Hands-Free Dictation'),
        (n) => getAttr(n, 'data-hands-free-option') === 'double-tap'
      ).flatMap((row) =>
        findAllNodes(row, (n) => Boolean(getAttr(n, 'data-shortcut-keys'))).map((n) =>
          getAttr(n, 'data-shortcut-keys')
        )
      )
    ).toEqual(['option-left+f10'])
    expect(getAttr(agentSwitch!, 'aria-checked')).toBe('false')
  })

  it('opens SingleShortcutModal from Press once Change, surfaces handsFreeHotkeyError, validates against triggers, and saves handsFreeHotkey', async () => {
    const baseState = await getStateSpy()
    getStateSpy.mockResolvedValueOnce({
      ...baseState,
      handsFreeHotkeyRegistered: false,
      handsFreeHotkeyError: 'Windows would not reserve Ctrl+Shift+Space.'
    })

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(createElement(GeneralSettingsTab, { isDarkMode: true }))
      await Promise.resolve()
      await Promise.resolve()
    })

    const handsFreeCard = findCardByHeading('Hands-Free Dictation')
    const pressOnceRow = findAllNodes(
      handsFreeCard,
      (n) => getAttr(n, 'data-hands-free-option') === 'dedicated-shortcut'
    )[0]
    const changeBtn = findAllNodes(pressOnceRow!, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Change'
    )
    expect(changeBtn).toBeDefined()

    await clickButton(changeBtn!)

    const dialog = findDialog()
    expect(dialog).toBeDefined()
    expect(getText(dialog!)).toContain('Hands-Free Dictation')
    expect(getText(dialog!)).toContain('Windows would not reserve Ctrl+Shift+Space.')

    // Clicking Edit starts capture inside SingleShortcutModal
    const editBtn = findAllNodes(dialog!, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Edit'
    )
    await clickButton(editBtn!)
    expect(setShortcutCaptureSpy).toHaveBeenCalledWith(true)

    // Trying to save a chord contained by an active trigger (Control+Alt) is rejected without saveSettings
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Control', code: 'ControlLeft' })
      dispatchKeyEvent('keydown', { key: 'Alt', code: 'AltLeft' })
    })
    const saveBtn = findAllNodes(dialog!, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Save'
    )
    await clickButton(saveBtn!)
    expect(saveSettingsSpy).not.toHaveBeenCalled()
    expect(getText(dialog!)).toContain('Add another key: pressing the')

    // Adding Space makes Control+Alt+Space valid -> saves { handsFreeHotkey: 'Control+Alt+Space' }
    await act(async () => {
      dispatchKeyEvent('keydown', { key: ' ', code: 'Space' })
    })
    await clickButton(saveBtn!)
    expect(saveSettingsSpy).toHaveBeenCalledWith({
      handsFreeHotkey: 'Control+Alt+Space'
    })
    expect(setShortcutCaptureSpy).toHaveBeenLastCalledWith(false)

    const updatedPressOnce = findAllNodes(
      findCardByHeading('Hands-Free Dictation'),
      (n) => getAttr(n, 'data-hands-free-option') === 'dedicated-shortcut'
    )[0]
    expect(getAttr(updatedPressOnce!, 'data-shortcut-keys')).toBe('option-left+control-left+space')

    // Live state broadcast clears error
    await act(async () => {
      stateChangedCb?.({
        ...baseState,
        handsFreeHotkeyRegistered: true,
        handsFreeHotkeyError: null
      })
    })
    expect(getText(findDialog()!)).not.toContain('Windows would not reserve')

    // Close SingleShortcutModal and verify TriggerKeyModal enforces the updated handsFreeHotkey
    const closeBtn = findAllNodes(findDialog()!, (n) => isTag(n, 'button')).find(
      (b) => getAttr(b, 'aria-label') === 'Close'
    )
    await clickButton(closeBtn!)
    expect(findDialog()).toBeUndefined()

    const agentCard = findCardByHeading('Agent Mode')
    const agentChangeBtn = findAllNodes(agentCard, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Change'
    )
    await clickButton(agentChangeBtn!)

    const triggerDialog = findDialog()!
    const triggerEditBtn = findAllNodes(triggerDialog, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Edit'
    )
    await clickButton(triggerEditBtn!)

    saveSettingsSpy.mockClear()
    await act(async () => {
      dispatchKeyEvent('keydown', { key: 'Control', code: 'ControlLeft' })
      dispatchKeyEvent('keydown', { key: 'Alt', code: 'AltLeft' })
      dispatchKeyEvent('keydown', { key: ' ', code: 'Space' })
    })
    const triggerSaveBtn = findAllNodes(triggerDialog, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Save'
    )
    await clickButton(triggerSaveBtn!)

    expect(saveSettingsSpy).not.toHaveBeenCalled()
    expect(getText(triggerDialog)).toContain('This trigger contains your hands-free shortcut (')
  })
})
