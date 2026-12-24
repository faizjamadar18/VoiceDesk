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
  type KestrelSettings,
  type KeyEventPayload,
  type SpeechActionResult
} from '../../../../shared/types'
import { DEFAULT_DICTATION_SETTINGS } from '../../../../shared/dictation'
import { ToastProvider } from '../../components/Toast'
import { OnboardingFlow } from './OnboardingFlow'
import { Screen1Permissions } from './Screen1Permissions'
import { Screen2AgentKeyTester } from './Screen2AgentKeyTester'
import { Screen2LocalModel } from './Screen2LocalModel'
import { Screen3DictationIntro } from './Screen3DictationIntro'
import { Screen4DictationKeyTester } from './Screen4DictationKeyTester'
import { TroubleshootModal } from './TroubleshootModal'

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
  contains?: (other: unknown) => boolean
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

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void; toggle: () => void } }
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
      remove: () => {},
      toggle: () => {}
    }
  } else if (!doc.documentElement.classList.toggle) {
    doc.documentElement.classList.toggle = () => {}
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

  const sampleEl = doc.createElement('div')
  const elProto = Object.getPrototypeOf(sampleEl) as Record<string, unknown>
  if (!elProto.contains) {
    elProto.contains = function contains(this: MockDomNode, target: unknown): boolean {
      if (this === target) return true
      for (const child of this.childNodes ?? []) {
        if (child === target || (typeof child.contains === 'function' && child.contains(target))) {
          return true
        }
      }
      return false
    }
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
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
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
    }),
    open: vi.fn()
  }

  const globals = globalThis as unknown as Record<string, unknown>
  if (!globals.HTMLIFrameElement) globals.HTMLIFrameElement = class HTMLIFrameElement {}
  if (!globals.SVGElement) globals.SVGElement = class SVGElement {}
  if (!globals.Element) globals.Element = class Element {}
  if (!globals.HTMLElement) globals.HTMLElement = class HTMLElement {}
  if (!globals.Node) globals.Node = class Node {}
  if (!globals.navigator) {
    globals.navigator = { platform: 'Win32', userAgent: 'Windows NT 10.0', language: 'en-US' }
  }
  if (!globals.localStorage) {
    const store = new Map<string, string>()
    globals.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear()
    }
  }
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

function isDisabled(node?: MockDomNode | null): boolean {
  if (!node) return false
  return Boolean(getProps(node)?.disabled ?? node.disabled)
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

async function clickNode(node: MockDomNode): Promise<void> {
  const onClick = getProps(node)?.onClick as
    | ((e: { stopPropagation: () => void; preventDefault: () => void }) => void | Promise<void>)
    | undefined
  if (!onClick) {
    throw new Error(`Node "${getText(node)}" has no onClick handler`)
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
    handsFreeHotkey: DEFAULT_HANDS_FREE_HOTKEY,
    dictationDoubleTapEnabled: true,
    agentDoubleTapEnabled: true,
    asrMode: 'nemo',
    appearanceTheme: 'light',
    onboardingCompleted: false,
    onboardingStep: 1,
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

function createFakeState(settings: KestrelSettings, overrides: Partial<KestrelRuntimeState> = {}): KestrelRuntimeState {
  return {
    hotkey: settings.hotkey,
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
    settings,
    asrMode: 'nemo',
    asrReady: true,
    asrError: null,
    apiUrl: '',
    ...overrides
  }
}

describe('VoiceOS Onboarding Screens & Shortcut Wiring', () => {
  let container: MockDomNode
  let root: Root | null = null
  let currentSettings: KestrelSettings
  let currentState: KestrelRuntimeState
  let settingsListeners: Set<(settings: KestrelSettings) => void>
  let stateListeners: Set<(state: KestrelRuntimeState) => void>
  let keyEventListeners: Set<(event: KeyEventPayload) => void>
  let setShortcutCaptureSpy: ReturnType<typeof vi.fn<(enabled: boolean) => void>>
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

  const emitKeyEvent = async (type: 'keydown' | 'keyup', key: string): Promise<void> => {
    await act(async () => {
      for (const cb of [...keyEventListeners]) {
        cb({ type, key, eventTimeMs: Date.now() })
      }
      await Promise.resolve()
    })
  }

  const tapKeyEvent = async (key: string): Promise<void> => {
    await emitKeyEvent('keydown', key)
    await emitKeyEvent('keyup', key)
  }

  beforeEach(() => {
    docListeners.clear()
    winListeners.clear()
    settingsListeners = new Set()
    stateListeners = new Set()
    keyEventListeners = new Set()
    container = doc.createElement('div')
    doc.body.appendChild(container)

    currentSettings = createFakeSettings({
      hotkey: 'Control+Alt',
      agentHotkeys: ['Control+Alt'],
      dictationHotkey: 'Control+Shift',
      dictationHotkeys: ['Control+Shift'],
      handsFreeHotkey: 'Control+Alt+Space'
    })
    currentState = createFakeState(currentSettings)
    setShortcutCaptureSpy = vi.fn<(enabled: boolean) => void>()

    saveSettingsSpy = vi.fn(async (patch: Partial<KestrelSettings>) => {
      currentSettings = createFakeSettings({
        ...currentSettings,
        ...patch,
        hotkey: patch.agentHotkeys?.[0] ?? patch.hotkey ?? currentSettings.hotkey,
        dictationHotkey:
          patch.dictationHotkeys?.[0] ?? patch.dictationHotkey ?? currentSettings.dictationHotkey
      })
      currentState = createFakeState(currentSettings)
      for (const cb of [...settingsListeners]) {
        cb(currentSettings)
      }
      return { state: currentState, settings: currentSettings }
    })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettingsSync: vi.fn(() => currentSettings),
      getSettings: vi.fn(async () => currentSettings),
      saveSettings: saveSettingsSpy,
      getState: vi.fn(async () => currentState),
      setShortcutCapture: setShortcutCaptureSpy,
      onKeyEvent: vi.fn((cb) => {
        keyEventListeners.add(cb)
        return () => {
          keyEventListeners.delete(cb)
        }
      }),
      onSettingsChanged: vi.fn((cb) => {
        settingsListeners.add(cb)
        return () => {
          settingsListeners.delete(cb)
        }
      }),
      onState: vi.fn((cb) => {
        stateListeners.add(cb)
        return () => {
          stateListeners.delete(cb)
        }
      }),
      getAuthState: vi.fn(async () => ({
        status: 'authenticated' as const,
        user: { id: 'usr-1', email: 'test@voicedesk.app', name: 'Test' },
        tokens: { accessToken: 'test-token' }
      })),
      onAuthStateChanged: vi.fn(() => () => {}),
      getSystemPermissions: vi.fn(async () => ({
        microphone: 'granted' as const,
        accessibility: 'granted' as const,
        screen: 'granted' as const
      }))
    }
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    doc.body.childNodes = []
    vi.useRealTimers()
  })

  async function render(element: ReturnType<typeof createElement>): Promise<void> {
    await act(async () => {
      root = createRoot(container as unknown as Element)
      root.render(element)
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  describe('Screen2AgentKeyTester & Screen4DictationKeyTester', () => {
    it('reads configured agent shortcut from settings, lights keys blue on onKeyEvent, shows tooltip while incomplete, and advances on Yes', async () => {
      currentSettings = createFakeSettings({
        hotkey: 'Control+Space',
        agentHotkeys: ['Control+Space']
      })
      const onNext = vi.fn()

      await render(createElement(Screen2AgentKeyTester, { onNext }))

      expect(setShortcutCaptureSpy).toHaveBeenCalledWith(true)
      expect(getText(container)).toContain('When pressing')
      expect(getText(container)).toContain('control (left)')
      expect(getText(container)).toContain('space')
      expect(getText(container)).toContain('at the same time, do the keys light up blue?')

      const yesBtn = findAllNodes(container, (n) => isTag(n, 'button') && getText(n) === 'Yes')[0]
      expect(yesBtn).toBeTruthy()
      expect(isDisabled(yesBtn)).toBe(true)

      const yesWrapper = findAllNodes(
        container,
        (n) => isTag(n, 'div') && typeof getProps(n)?.onClick === 'function' && getText(n).includes('Yes')
      )[0]
      expect(yesWrapper).toBeTruthy()
      await clickNode(yesWrapper!)

      expect(onNext).not.toHaveBeenCalled()
      expect(getText(doc.body)).toContain('Press control + space at the same time until they light up blue.')

      // Press first key only -> still disabled
      await emitKeyEvent('keydown', 'ControlLeft')
      const blueKeycapsAfterOne = findAllNodes(
        container,
        (n) => getClassString(n).includes('bg-blue-100/90')
      )
      expect(blueKeycapsAfterOne.length).toBeGreaterThan(0)
      expect(isDisabled(yesBtn)).toBe(true)

      // Press second key while holding first -> latches Yes enabled
      await emitKeyEvent('keydown', 'Space')
      expect(isDisabled(yesBtn)).toBe(false)

      await clickNode(yesWrapper!)
      expect(onNext).toHaveBeenCalledTimes(1)

      // Unmount releases shortcut capture
      await act(async () => {
        root?.unmount()
        root = null
      })
      expect(setShortcutCaptureSpy).toHaveBeenLastCalledWith(false)
    })

    it('reads dictation shortcut in Screen4DictationKeyTester and resets latched state when shortcut changes', async () => {
      currentSettings = createFakeSettings({
        dictationHotkey: 'Control+Shift',
        dictationHotkeys: ['Control+Shift']
      })
      const onComplete = vi.fn()

      await render(createElement(Screen4DictationKeyTester, { onComplete }))

      await emitKeyEvent('keydown', 'ControlLeft')
      await emitKeyEvent('keydown', 'ShiftLeft')

      const yesBtn = findAllNodes(container, (n) => isTag(n, 'button') && getText(n) === 'Yes')[0]
      expect(isDisabled(yesBtn)).toBe(false)

      // Shortcut changes in settings -> must reset pressed state and require new keys
      await act(async () => {
        currentSettings = createFakeSettings({
          dictationHotkey: 'Alt+Space',
          dictationHotkeys: ['Alt+Space']
        })
        for (const cb of [...settingsListeners]) {
          cb(currentSettings)
        }
        await Promise.resolve()
      })

      expect(isDisabled(yesBtn)).toBe(true)
      expect(getText(container)).toContain('alt (left)')
      expect(getText(container)).toContain('space')
    })

    it('shows native hook error card when hookRunning is false or hookError is set', async () => {
      currentState = createFakeState(currentSettings, {
        hookRunning: false,
        hookError: 'Global keyboard hook failed to initialize.'
      })

      await render(createElement(Screen2AgentKeyTester, { onNext: vi.fn() }))

      expect(getText(container)).toContain('Keyboard shortcuts are unavailable')
      expect(getText(container)).toContain('Global keyboard hook failed to initialize.')
    })
  })

  describe('TroubleshootModal & KeyboardShortcutEditor', () => {
    it('opens TroubleshootModal on "No, change key", captures ControlLeft+Space and ShiftLeft+CapsLock, validates errors, saves to settings, and updates underlying key tester', async () => {
      const onNext = vi.fn()
      await render(createElement(Screen2AgentKeyTester, { onNext }))

      const noChangeBtn = findAllNodes(
        container,
        (n) => isTag(n, 'button') && getText(n) === 'No, change key'
      )[0]
      expect(noChangeBtn).toBeTruthy()
      await clickNode(noChangeBtn!)

      expect(getText(doc.body)).toContain('Troubleshoot')
      expect(getText(doc.body)).toContain('Trigger Key')

      const changeBtn = findAllNodes(
        doc.body,
        (n) => isTag(n, 'button') && getText(n) === 'Change'
      )[0]
      expect(changeBtn).toBeTruthy()
      await clickNode(changeBtn!)

      // Reserved shortcut Control+C shows validation error and keeps Save disabled
      await tapKeyEvent('ControlLeft')
      await tapKeyEvent('KeyC')
      expect(getText(doc.body)).toContain('Reserved for copying')
      const saveBtnDisabled = findAllNodes(
        doc.body,
        (n) => isTag(n, 'button') && getText(n) === 'Save'
      )[0]
      expect(isDisabled(saveBtnDisabled)).toBe(true)

      // Toggle ControlLeft & KeyC off, then capture duplicate dictation shortcut Control+Shift -> fails save validation
      await tapKeyEvent('ControlLeft')
      await tapKeyEvent('KeyC')
      await tapKeyEvent('ControlLeft')
      await tapKeyEvent('ShiftLeft')

      const saveBtnDup = findAllNodes(
        doc.body,
        (n) => isTag(n, 'button') && getText(n) === 'Save'
      )[0]
      expect(isDisabled(saveBtnDup)).toBe(false)
      await clickNode(saveBtnDup!)
      expect(saveSettingsSpy).not.toHaveBeenCalled()
      expect(getText(doc.body)).toContain('already used by your dictation trigger')

      // Toggle off ShiftLeft, capture ControlLeft+Space -> valid and saves
      await tapKeyEvent('ShiftLeft')
      await tapKeyEvent('Space')
      const saveBtnValid = findAllNodes(
        doc.body,
        (n) => isTag(n, 'button') && getText(n) === 'Save'
      )[0]
      await clickNode(saveBtnValid!)

      expect(saveSettingsSpy).toHaveBeenCalledWith({
        hotkey: 'Control+Space',
        agentHotkeys: ['Control+Space']
      })
      // Underlying tester updates immediately to Control + Space
      expect(getText(container)).toContain('space')

      // Also verify ShiftLeft + CapsLock capture works cleanly
      const changeBtnAgain = findAllNodes(
        doc.body,
        (n) => isTag(n, 'button') && getText(n) === 'Change'
      )[0]
      await clickNode(changeBtnAgain!)
      await tapKeyEvent('ShiftLeft')
      await tapKeyEvent('CapsLock')
      const saveCapsBtn = findAllNodes(
        doc.body,
        (n) => isTag(n, 'button') && getText(n) === 'Save'
      )[0]
      await clickNode(saveCapsBtn!)
      expect(saveSettingsSpy).toHaveBeenLastCalledWith({
        hotkey: 'Shift+CapsLock',
        agentHotkeys: ['Shift+CapsLock']
      })
    })

    it('copies faizjamadar18@gmail.com via IPC, shows toast and subtitle, and opens Gmail compose URL on "Talk to us"', async () => {
      const copyToClipboardSpy = vi.fn()
      const api = (globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel
      api.copyToClipboard = copyToClipboardSpy
      const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null)
      const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
        globalThis.navigator,
        'clipboard'
      )
      Object.defineProperty(globalThis.navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText: vi.fn().mockRejectedValue(new Error('Clipboard blocked'))
        }
      })

      try {
        await render(
          createElement(
            ToastProvider,
            null,
            createElement(TroubleshootModal, {
              isOpen: true,
              onClose: vi.fn()
            })
          )
        )

        const talkToUsBtn = findAllNodes(
          doc.body,
          (n) => isTag(n, 'button') && getText(n).includes('Talk to us')
        )[0]
        expect(talkToUsBtn).toBeTruthy()
        await clickNode(talkToUsBtn!)

        expect(copyToClipboardSpy).toHaveBeenCalledWith('faizjamadar18@gmail.com')
        expect(getText(talkToUsBtn)).toContain('faizjamadar18@gmail.com')
        const toast = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'status')[0]
        expect(getText(toast)).toContain('Copied to clipboard')
        expect(openSpy).toHaveBeenCalledWith(
          'https://mail.google.com/mail/?view=cm&fs=1&to=faizjamadar18%40gmail.com&su=VoiceDesk%20Support%20Request'
        )
        expect(openSpy).not.toHaveBeenCalledWith(expect.stringContaining('mailto:'))
        expect(openSpy).not.toHaveBeenCalledWith(expect.stringContaining('support@voicedesk.app'))
      } finally {
        openSpy.mockRestore()
        if (originalClipboardDescriptor) {
          Object.defineProperty(globalThis.navigator, 'clipboard', originalClipboardDescriptor)
        } else {
          delete (globalThis.navigator as unknown as Record<string, unknown>).clipboard
        }
      }
    })
  })

  describe('Screen3DictationIntro & OnboardingFlow persistence', () => {
    it('passes live dictation keys to DictationDemo and opens Skip confirmation modal before calling onSkip', async () => {
      currentSettings = createFakeSettings({
        dictationHotkey: 'Alt+Space',
        dictationHotkeys: ['Alt+Space']
      })
      const onNext = vi.fn()
      const onSkip = vi.fn()

      await render(createElement(Screen3DictationIntro, { onNext, onSkip }))

      // DictationDemo displays Alt + space
      expect(getText(container)).toContain('Alt')
      expect(getText(container)).toContain('space')

      const skipTriggerBtn = findAllNodes(
        container,
        (n) => isTag(n, 'button') && getText(n) === 'Skip dictation'
      )[0]
      expect(skipTriggerBtn).toBeTruthy()
      await clickNode(skipTriggerBtn!)

      expect(getText(doc.body)).toContain('Skip dictation setup?')
      expect(getText(doc.body)).toContain('alt (left)')

      const confirmSkipBtn = findAllNodes(
        doc.body,
        (n) => isTag(n, 'button') && getText(n) === 'Skip'
      )[0]
      expect(confirmSkipBtn).toBeTruthy()
      await clickNode(confirmSkipBtn!)
      expect(onSkip).toHaveBeenCalledTimes(1)
    })

    it('hydrates onboardingStep, persists step navigation, renders Back without music button, and persists skippedDictation on skip', async () => {
      currentSettings = createFakeSettings({
        onboardingStep: 3,
        dictationHotkey: 'Control+Shift',
        dictationHotkeys: ['Control+Shift']
      })
      const onComplete = vi.fn()

      await render(createElement(OnboardingFlow, { onComplete }))

      // Hydrated to step 3 (Agent Key Tester)
      expect(getText(container)).toContain('When pressing')
      const backBtn = findAllNodes(
        container,
        (n) => isTag(n, 'button') && getText(n) === 'Back'
      )[0]
      expect(getClassString(backBtn!)).toContain('onboarding-back-button')
      expect(getClassString(backBtn!)).toContain('onboarding-navigation-back-button')

      const musicButtons = findAllNodes(
        container,
        (n) =>
          isTag(n, 'button') &&
          (getClassString(n).includes('onboarding-music-button') ||
            getAttr(n, 'aria-label') === 'Mute music' ||
            getAttr(n, 'aria-label') === 'Unmute music')
      )
      expect(musicButtons).toHaveLength(0)

      // Complete step 3 -> advances to step 4 & persists onboardingStep: 4
      await emitKeyEvent('keydown', 'ControlLeft')
      await emitKeyEvent('keydown', 'AltLeft')
      const yesWrapper = findAllNodes(
        container,
        (n) => isTag(n, 'div') && typeof getProps(n)?.onClick === 'function' && getText(n).includes('Yes')
      )[0]
      await clickNode(yesWrapper!)
      expect(saveSettingsSpy).toHaveBeenCalledWith({ onboardingStep: 4 })
      expect(getText(container)).toContain('Dictation Mode')

      // Skip dictation on step 4 -> persists skippedDictation & onboardingCompleted and completes
      const skipBtn = findAllNodes(
        container,
        (n) => isTag(n, 'button') && getText(n) === 'Skip dictation'
      )[0]
      await clickNode(skipBtn!)
      const confirmSkipBtn = findAllNodes(
        doc.body,
        (n) => isTag(n, 'button') && getText(n) === 'Skip'
      )[0]
      await clickNode(confirmSkipBtn!)

      expect(saveSettingsSpy).toHaveBeenCalledWith({
        skippedDictation: true,
        onboardingCompleted: true
      })
      expect(onComplete).toHaveBeenCalledTimes(1)
    })

    it('starts history spotlight on Step 3 Yes, stays on Step 3 until finished, and ignores double-clicks', async () => {
      currentSettings = createFakeSettings({
        onboardingStep: 3,
        dictationHotkey: 'Control+Shift',
        dictationHotkeys: ['Control+Shift']
      })
      const api = (globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel
      const spotlightEndedListeners = new Set<(payload: { reason: 'finished' | 'dismissed' }) => void>()
      const unsubscribeSpy = vi.fn()
      const prepareHistorySpotlight = vi.fn(async () => true)
      const startHistorySpotlight = vi.fn(async () => true)
      api.prepareHistorySpotlight = prepareHistorySpotlight
      api.startHistorySpotlight = startHistorySpotlight
      api.onSpotlightEnded = vi.fn((cb) => {
        spotlightEndedListeners.add(cb)
        return () => {
          unsubscribeSpy()
          spotlightEndedListeners.delete(cb)
        }
      })

      await render(createElement(OnboardingFlow, { onComplete: vi.fn() }))
      expect(prepareHistorySpotlight).toHaveBeenCalledTimes(1)

      await emitKeyEvent('keydown', 'ControlLeft')
      await emitKeyEvent('keydown', 'AltLeft')
      const yesWrapper = findAllNodes(
        container,
        (n) => isTag(n, 'div') && typeof getProps(n)?.onClick === 'function' && getText(n).includes('Yes')
      )[0]
      const yesOnClick = getProps(yesWrapper!)?.onClick as (e: {
        stopPropagation: () => void
        preventDefault: () => void
      }) => void
      await act(async () => {
        yesOnClick({ stopPropagation: () => {}, preventDefault: () => {} })
        yesOnClick({ stopPropagation: () => {}, preventDefault: () => {} })
        await Promise.resolve()
        await Promise.resolve()
      })

      expect(startHistorySpotlight).toHaveBeenCalledTimes(1)
      expect(getText(container)).toContain('When pressing')
      expect(saveSettingsSpy).not.toHaveBeenCalledWith({ onboardingStep: 4 })

      await act(async () => {
        for (const cb of [...spotlightEndedListeners]) {
          cb({ reason: 'finished' })
        }
        await Promise.resolve()
      })

      expect(unsubscribeSpy).toHaveBeenCalledTimes(1)
      expect(saveSettingsSpy).toHaveBeenCalledWith({ onboardingStep: 4 })
      expect(getText(container)).toContain('Dictation Mode')
    })

    it('advances from Step 3 to Step 4 when history spotlight is dismissed', async () => {
      currentSettings = createFakeSettings({
        onboardingStep: 3,
        dictationHotkey: 'Control+Shift',
        dictationHotkeys: ['Control+Shift']
      })
      const api = (globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel
      const spotlightEndedListeners = new Set<(payload: { reason: 'finished' | 'dismissed' }) => void>()
      const unsubscribeSpy = vi.fn()
      api.startHistorySpotlight = vi.fn(async () => true)
      api.onSpotlightEnded = vi.fn((cb) => {
        spotlightEndedListeners.add(cb)
        return () => {
          unsubscribeSpy()
          spotlightEndedListeners.delete(cb)
        }
      })

      await render(createElement(OnboardingFlow, { onComplete: vi.fn() }))

      await emitKeyEvent('keydown', 'ControlLeft')
      await emitKeyEvent('keydown', 'AltLeft')
      const yesWrapper = findAllNodes(
        container,
        (n) => isTag(n, 'div') && typeof getProps(n)?.onClick === 'function' && getText(n).includes('Yes')
      )[0]
      await clickNode(yesWrapper!)

      expect(getText(container)).toContain('When pressing')

      await act(async () => {
        for (const cb of [...spotlightEndedListeners]) {
          cb({ reason: 'dismissed' })
        }
        await Promise.resolve()
      })

      expect(unsubscribeSpy).toHaveBeenCalledTimes(1)
      expect(saveSettingsSpy).toHaveBeenCalledWith({ onboardingStep: 4 })
      expect(getText(container)).toContain('Dictation Mode')
    })

    it('falls back to Step 4 immediately when startHistorySpotlight returns false or rejects', async () => {
      currentSettings = createFakeSettings({
        onboardingStep: 3,
        dictationHotkey: 'Control+Shift',
        dictationHotkeys: ['Control+Shift']
      })
      const api = (globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel
      const unsubscribeFalse = vi.fn()
      api.startHistorySpotlight = vi.fn(async () => false)
      api.onSpotlightEnded = vi.fn(() => unsubscribeFalse)

      await render(createElement(OnboardingFlow, { onComplete: vi.fn() }))

      await emitKeyEvent('keydown', 'ControlLeft')
      await emitKeyEvent('keydown', 'AltLeft')
      const yesWrapperFalse = findAllNodes(
        container,
        (n) => isTag(n, 'div') && typeof getProps(n)?.onClick === 'function' && getText(n).includes('Yes')
      )[0]
      await clickNode(yesWrapperFalse!)

      expect(unsubscribeFalse).toHaveBeenCalledTimes(1)
      expect(saveSettingsSpy).toHaveBeenCalledWith({ onboardingStep: 4 })
      expect(getText(container)).toContain('Dictation Mode')

      await act(async () => {
        root?.unmount()
        root = null
      })

      saveSettingsSpy.mockClear()
      currentSettings = createFakeSettings({
        onboardingStep: 3,
        dictationHotkey: 'Control+Shift',
        dictationHotkeys: ['Control+Shift']
      })
      const unsubscribeReject = vi.fn()
      api.startHistorySpotlight = vi.fn(async () => {
        throw new Error('IPC failed')
      })
      api.onSpotlightEnded = vi.fn(() => unsubscribeReject)

      await render(createElement(OnboardingFlow, { onComplete: vi.fn() }))

      await emitKeyEvent('keydown', 'ControlLeft')
      await emitKeyEvent('keydown', 'AltLeft')
      const yesWrapperReject = findAllNodes(
        container,
        (n) => isTag(n, 'div') && typeof getProps(n)?.onClick === 'function' && getText(n).includes('Yes')
      )[0]
      await clickNode(yesWrapperReject!)

      expect(unsubscribeReject).toHaveBeenCalledTimes(1)
      expect(saveSettingsSpy).toHaveBeenCalledWith({ onboardingStep: 4 })
      expect(getText(container)).toContain('Dictation Mode')
    })

    it('completes onboarding on step 5 and persists onboardingCompleted: true', async () => {
      currentSettings = createFakeSettings({
        onboardingStep: 5,
        dictationHotkey: 'Control+Shift',
        dictationHotkeys: ['Control+Shift']
      })
      const onComplete = vi.fn()

      await render(createElement(OnboardingFlow, { onComplete }))

      await emitKeyEvent('keydown', 'ControlLeft')
      await emitKeyEvent('keydown', 'ShiftLeft')
      const yesWrapper = findAllNodes(
        container,
        (n) => isTag(n, 'div') && typeof getProps(n)?.onClick === 'function' && getText(n).includes('Yes')
      )[0]
      await clickNode(yesWrapper!)

      expect(saveSettingsSpy).toHaveBeenCalledWith({ onboardingCompleted: true })
      expect(onComplete).toHaveBeenCalledTimes(1)
    })

    it('surfaces saveSettings IPC errors inside TroubleshootModal without exiting edit mode', async () => {
      saveSettingsSpy.mockRejectedValueOnce(new Error('Error invoking remote method: Error: Shortcut unavailable'))
      await render(createElement(Screen2AgentKeyTester, { onNext: vi.fn() }))

      const changeKeyBtn = findAllNodes(
        container,
        (n) => isTag(n, 'button') && getText(n) === 'No, change key'
      )[0]
      await clickNode(changeKeyBtn!)

      const changeBtn = findAllNodes(
        doc.body,
        (n) => isTag(n, 'button') && getText(n) === 'Change'
      )[0]
      await clickNode(changeBtn!)

      await tapKeyEvent('ControlLeft')
      await tapKeyEvent('Space')

      const saveBtn = findAllNodes(
        doc.body,
        (n) => isTag(n, 'button') && getText(n) === 'Save'
      )[0]
      await clickNode(saveBtn!)

      expect(getText(doc.body)).toContain('Shortcut unavailable')
      expect(
        findAllNodes(doc.body, (n) => isTag(n, 'button') && getText(n) === 'Save').length
      ).toBe(1)
    })
  })

  describe('Screen1Permissions', () => {
    it('renders the VoiceDesk screen permission demo without any VoiceOS text or video element', async () => {
      await render(
        createElement(Screen1Permissions, {
          onNext: vi.fn(),
          screenPermissionGranted: false,
          onGrantScreenPermission: vi.fn()
        })
      )

      const text = getText(container)
      expect(text).toContain('Enable core features')
      expect(text).toContain('Screen & System Audio Recording')
      expect(text).toContain('VoiceDesk')
      expect(text).not.toContain('VoiceOS')
      expect(findAllNodes(container, (n) => isTag(n, 'video'))).toHaveLength(0)
    })
  })

  describe('Screen2LocalModel', () => {
    function configureLocalModelApi(
      ensureKokoro?: () => Promise<void>
    ): void {
      const api = (globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel
      api.ensureKokoro = ensureKokoro
      api.cancelKokoro = vi.fn(async () => {})
      api.startLocalSpeechDownload = vi.fn(() => new Promise<SpeechActionResult>(() => {}))
      api.cancelLocalSpeechDownload = vi.fn(() => new Promise<SpeechActionResult>(() => {}))
    }

    async function clickDownloadModel(): Promise<void> {
      const button = findAllNodes(
        container,
        (n) => isTag(n, 'button') && getText(n).includes('Download model')
      )[0]
      expect(button).toBeTruthy()
      await clickNode(button!)
    }

    function getAlertText(): string {
      const alert = findAllNodes(container, (n) => getAttr(n, 'role') === 'alert')[0]
      expect(alert).toBeTruthy()
      return getText(alert)
    }

    it('renders clean local device subtitle without Kokoro or 92 MB', async () => {
      configureLocalModelApi(() => new Promise(() => {}))
      await render(createElement(Screen2LocalModel, { onNext: vi.fn() }))

      const text = getText(container)
      expect(text).toContain('Speech recognition and voices run on your device.')
      expect(text).not.toContain('Kokoro')
      expect(text).not.toContain('92 MB')
    })

    it('hides raw Kokoro file paths, SHA-256 hashes, and HTTP details in the voice setup error alert', async () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const rawError = new Error(
          'SHA-256 mismatch for Kokoro onnx/model_quantized.onnx: expected fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478, got deadbeef (HTTP 502)'
        )
        configureLocalModelApi(async () => {
          throw rawError
        })

        await render(createElement(Screen2LocalModel, { onNext: vi.fn() }))
        await clickDownloadModel()

        const alertText = getAlertText()
        expect(alertText).toBe('Could not prepare voices. Please try again.')
        expect(alertText).not.toContain('Kokoro')
        expect(alertText).not.toContain('onnx/model_quantized.onnx')
        expect(alertText).not.toContain('fbae9257')
        expect(alertText).not.toContain('HTTP 502')
        expect(warnSpy).toHaveBeenCalledWith('Voice setup failed:', rawError)
      } finally {
        warnSpy.mockRestore()
      }
    })

    it('formats disk space errors without Kokoro, paths, double periods, or duplicate retry prompts', async () => {
      configureLocalModelApi(async () => {
        throw new Error(
          'Not enough disk space to download Kokoro onnx/model_quantized.onnx. Free at least 95 MB and try again.'
        )
      })

      await render(createElement(Screen2LocalModel, { onNext: vi.fn() }))
      await clickDownloadModel()

      const alertText = getAlertText()
      expect(alertText).toBe(
        'Not enough disk space to prepare voices. Free at least 95 MB and try again.'
      )
      expect(alertText).not.toContain('Kokoro')
      expect(alertText).not.toContain('onnx/model_quantized.onnx')
      expect(alertText).not.toContain('Please try again.')
      expect(alertText).not.toContain('..')
    })

    it('formats generic disk space errors cleanly when no MB amount is present', async () => {
      configureLocalModelApi(async () => {
        throw new Error('Not enough disk space for Kokoro at C:\\models\\kokoro-q8')
      })

      await render(createElement(Screen2LocalModel, { onNext: vi.fn() }))
      await clickDownloadModel()

      expect(getAlertText()).toBe(
        'Not enough disk space to prepare voices. Free some space and try again.'
      )
    })

    it('keeps Voice setup is unavailable. and handles non-Error rejections without Kokoro or duplicate prompts', async () => {
      configureLocalModelApi(undefined)
      await render(createElement(Screen2LocalModel, { onNext: vi.fn() }))
      await clickDownloadModel()
      expect(getAlertText()).toBe('Voice setup is unavailable.')

      await act(async () => {
        root?.unmount()
        root = null
      })

      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        configureLocalModelApi(() => Promise.reject('raw Kokoro HTTP 500'))
        await render(createElement(Screen2LocalModel, { onNext: vi.fn() }))
        await clickDownloadModel()

        const alertText = getAlertText()
        expect(alertText).toBe('Could not prepare voices. Please try again.')
        expect(alertText).not.toContain('Kokoro')
        expect(warnSpy).toHaveBeenCalledWith('Voice setup failed:', 'raw Kokoro HTTP 500')
      } finally {
        warnSpy.mockRestore()
      }
    })
  })
})
