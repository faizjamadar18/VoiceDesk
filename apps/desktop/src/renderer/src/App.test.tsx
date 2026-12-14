// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DEFAULT_DICTATION_HOTKEY,
  DEFAULT_HANDS_FREE_HOTKEY,
  DEFAULT_HOTKEY,
  type AuthState,
  type EffectiveTheme,
  type HistoryRecord,
  type InsightsPayload,
  type KestrelApi,
  type KestrelSettings,
  type LanguageModelStatus,
  type LocalSpeechModelStatus,
  type SpeechProviderStatus
} from '../../shared/types'
import { DEFAULT_DICTATION_SETTINGS } from '../../shared/dictation'
import { DashboardApp } from './App'
import { ThemeProvider } from './context/ThemeContext'
import { ToastProvider } from './components/Toast'

interface MockDomNode {
  childNodes?: MockDomNode[]
  parentNode?: MockDomNode | null
  nodeName?: string
  tagName?: string
  textContent?: string
  data?: string
  className?: string
  style?: Record<string, unknown>
  attributes?: Record<string, string>
  getAttribute?: (name: string) => string | null
  [key: string]: unknown
}

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void; toggle: () => void } }
    createElement: (tag: string) => MockDomNode
    createElementNS?: (ns: string, tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
    addEventListener?: () => void
    removeEventListener?: () => void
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

  const rawCreateElement = doc.createElement.bind(doc)
  doc.createElement = (tag: string): MockDomNode => {
    const el = rawCreateElement(tag)
    const styleObj = (el.style ?? {}) as Record<string, unknown> & {
      setProperty?: (name: string, value: string) => void
      removeProperty?: (name: string) => void
    }
    if (!styleObj.setProperty) {
      styleObj.setProperty = (name: string, value: string) => {
        styleObj[name] = value
      }
    }
    if (!styleObj.removeProperty) {
      styleObj.removeProperty = (name: string) => {
        delete styleObj[name]
      }
    }
    el.style = styleObj
    return el
  }
  if (!doc.createElementNS) {
    doc.createElementNS = (_ns: string, tag: string) => doc.createElement(tag)
  }
  if (!doc.addEventListener) doc.addEventListener = () => {}
  if (!doc.removeEventListener) doc.removeEventListener = () => {}

  const patchElProto = (el: MockDomNode): void => {
    const proto = Object.getPrototypeOf(el) as Record<string, unknown>
    if (!proto) return
    if (!proto.getBoundingClientRect) {
      proto.getBoundingClientRect = () => ({
        left: 0,
        top: 0,
        right: 100,
        bottom: 40,
        width: 100,
        height: 40
      })
    }
    if (!proto.scrollTo) proto.scrollTo = () => {}
    if (!proto.play) proto.play = () => Promise.resolve()
    if (!proto.pause) proto.pause = () => {}
    if (!proto.addEventListener) proto.addEventListener = () => {}
    if (!proto.removeEventListener) proto.removeEventListener = () => {}
  }
  patchElProto(doc.createElement('div'))
  patchElProto(doc.createElement('video'))
  patchElProto(doc.createElement('svg'))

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

  const globals = globalThis as unknown as Record<string, unknown>
  if (!globals.HTMLIFrameElement) globals.HTMLIFrameElement = class HTMLIFrameElement {}
  if (!globals.SVGElement) globals.SVGElement = class SVGElement {}
  if (!globals.Element) globals.Element = class Element {}
  if (!globals.HTMLElement) globals.HTMLElement = class HTMLElement {}
  if (!globals.Node) globals.Node = class Node {}
  Object.defineProperty(globals, 'navigator', {
    value: { platform: 'Win32', userAgent: 'Windows NT 10.0', language: 'en-US' },
    configurable: true
  })
  if (!globals.localStorage) {
    const store = new Map<string, string>()
    globals.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear()
    }
  }
  if (!globals.ResizeObserver) {
    globals.ResizeObserver = class ResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  }
  if (typeof globalThis.document === 'undefined') globals.document = minDocument
  if (typeof globalThis.window === 'undefined') globals.window = {}
  const win = globals.window as Record<string, unknown>
  win.document = globals.document
  win.innerWidth = 1280
  win.innerHeight = 800
  win.HTMLIFrameElement = globals.HTMLIFrameElement
  win.SVGElement = globals.SVGElement
  win.Element = globals.Element
  win.HTMLElement = globals.HTMLElement
  win.Node = globals.Node
  if (!win.addEventListener) win.addEventListener = () => {}
  if (!win.removeEventListener) win.removeEventListener = () => {}
  win.matchMedia = () => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {}
  })
  if (!win.getComputedStyle) {
    win.getComputedStyle = () => ({ getPropertyValue: () => '' })
  }
  if (!globals.getComputedStyle) globals.getComputedStyle = win.getComputedStyle
  if (typeof globalThis.requestAnimationFrame === 'undefined') {
    globals.requestAnimationFrame = (cb: FrameRequestCallback) =>
      setTimeout(() => cb(Date.now()), 0) as unknown as number
    globals.cancelAnimationFrame = (id: number) => clearTimeout(id)
  }
  globals.IS_REACT_ACT_ENVIRONMENT = true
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

function getClassString(node: MockDomNode): string {
  const propClass = typeof node.className === 'string' ? node.className : ''
  const attrClass = getAttr(node, 'class') ?? ''
  const reactClass = getAttr(node, 'className') ?? ''
  return [propClass, attrClass, reactClass].join(' ')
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

function createDeferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
} {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((res) => {
    resolve = res
  })
  return { promise, resolve }
}

function makeSettings(overrides: Partial<KestrelSettings> = {}): KestrelSettings {
  return {
    hotkey: DEFAULT_HOTKEY,
    agentHotkeys: [DEFAULT_HOTKEY],
    dictationHotkey: DEFAULT_DICTATION_HOTKEY,
    dictationHotkeys: [DEFAULT_DICTATION_HOTKEY],
    handsFreeHotkey: DEFAULT_HANDS_FREE_HOTKEY,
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

function makeInsights(overrides: Partial<InsightsPayload> = {}): InsightsPayload {
  return {
    totalSessions: 2,
    totalWords: 150,
    timeSavedSeconds: 120,
    weekSessions: 2,
    weekWords: 150,
    weekTimeSavedSeconds: 120,
    avgWPM: 120,
    typingMultiple: 3,
    dayMap: { '2026-12-14': { sessions: 2, words: 150 } },
    hourCounts: Array.from({ length: 24 }, (_, h) => (h === 11 ? 2 : 0)),
    topApps: [{ appName: 'Antigravity', sessions: 2, words: 150, relative: 1, share: 1 }],
    appsUsed: 1,
    agent: {
      prompts: 1,
      sessions: 1,
      timeSavedSeconds: 60,
      weekTimeSavedSeconds: 60,
      conversations: 1
    },
    streak: { current: 1, longest: 1, activeToday: true },
    ...overrides
  }
}

interface AppHarness {
  emitSettingsChanged: (next: KestrelSettings) => void
  emitInsightsChanged: () => void
  setInsightsPayload: (next: InsightsPayload) => void
}

function installDashboardKestrel(options: {
  syncSettings?: KestrelSettings | null
  getSettings?: () => Promise<KestrelSettings>
  initialInsights?: InsightsPayload
}): AppHarness {
  const settingsListeners = new Set<(s: KestrelSettings) => void>()
  const insightsListeners = new Set<() => void>()
  let insightsPayload = options.initialInsights ?? makeInsights()

  const idleLocalModel: LocalSpeechModelStatus = {
    downloaded: false,
    downloading: false,
    progress: 0,
    downloadedMB: '0 MB',
    totalMB: '0 MB',
    sizeMB: 0,
    error: null
  }

  const api: Partial<KestrelApi> = {
    getSettingsSync: vi.fn(() => options.syncSettings ?? null),
    getSettings: vi.fn(options.getSettings ?? (async () => options.syncSettings ?? makeSettings())),
    onSettingsChanged: vi.fn((cb: (s: KestrelSettings) => void) => {
      settingsListeners.add(cb)
      return () => settingsListeners.delete(cb)
    }),
    getAuthState: vi.fn(
      async (): Promise<AuthState> => ({
        status: 'authenticated',
        user: { id: 'usr-1', email: 'faiz@voicedesk.app', name: 'Faiz' },
        tokens: { accessToken: 'test-token' }
      })
    ),
    onAuthStateChanged: vi.fn(() => () => {}),
    listHistory: vi.fn(async (): Promise<HistoryRecord[]> => []),
    onHistoryChanged: vi.fn(() => () => {}),
    getInsights: vi.fn(async () => insightsPayload),
    onInsightsChanged: vi.fn((cb: () => void) => {
      insightsListeners.add(cb)
      return () => insightsListeners.delete(cb)
    }),
    onNavigateTab: vi.fn(() => () => {}),
    onForceAudioDeviceReload: vi.fn(() => () => {}),
    getSystemTheme: vi.fn(async (): Promise<EffectiveTheme> => 'dark'),
    onSystemThemeChanged: vi.fn(() => () => {}),
    getSpeechStatus: vi.fn(
      async (): Promise<SpeechProviderStatus> => ({
        activeModelId: null,
        parakeet: { ...idleLocalModel },
        nemotron: { ...idleLocalModel },
        whisper: {
          'tiny.en': { ...idleLocalModel },
          'base.en': { ...idleLocalModel },
          'small.en': { ...idleLocalModel },
          'medium.en': { ...idleLocalModel }
        },
        cloud: {} as SpeechProviderStatus['cloud'],
        groqTurbo: { configured: false, maskedKey: null },
        groqV3: { configured: false, maskedKey: null },
        deepgramNova2: { configured: false, maskedKey: null },
        deepgramNova3: { configured: false, maskedKey: null },
        customServer: { configured: false, baseUrl: '', model: '', hasApiKey: false, maskedKey: null },
        hasReusableGroqKey: false,
        hasReusableDeepgramKey: false
      })
    ),
    onSpeechStatusChanged: vi.fn(() => () => {}),
    getLanguageModelStatus: vi.fn(
      async (): Promise<LanguageModelStatus> => ({
        provider: 'groq',
        connected: false,
        model: 'openai/gpt-oss-20b',
        availableModels: [],
        maskedKey: null,
        hasReusableSpeechGroqKey: false
      })
    ),
    onLanguageModelChanged: vi.fn(() => () => {})
  }

  ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = api

  return {
    emitSettingsChanged: (next) => {
      for (const cb of [...settingsListeners]) cb(next)
    },
    emitInsightsChanged: () => {
      for (const cb of [...insightsListeners]) cb()
    },
    setInsightsPayload: (next) => {
      insightsPayload = next
    }
  }
}

describe('DashboardApp top shortcut cards & live insights', () => {
  let container: MockDomNode | null = null
  let root: Root | null = null

  beforeEach(() => {
    const doc = minDocument as unknown as {
      body: MockDomNode & { appendChild: (n: MockDomNode) => void; removeChild: (n: MockDomNode) => void }
      createElement: (tag: string) => MockDomNode
    }
    container = doc.createElement('div')
    doc.body.appendChild(container)
    root = createRoot(container as unknown as Element)
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    if (container && container.parentNode) {
      const doc = minDocument as unknown as { body: { removeChild: (n: MockDomNode) => void } }
      doc.body.removeChild(container)
    }
    container = null
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
  })

  function renderDashboard(): void {
    const appTree = createElement(ToastProvider, null, createElement(DashboardApp))
    root!.render(createElement(ThemeProvider, { defaultTheme: 'dark', children: appTree }))
  }

  function findQuickCards(): { dictationCard: MockDomNode; agentCard: MockDomNode } {
    const sections = findAllNodes(container!, (node) => isTag(node, 'section'))
    const dictationCard = sections.find((s) => getText(s).includes('Dictation Mode'))
    const agentCard = sections.find((s) => getText(s).includes('Agent Mode'))
    if (!dictationCard || !agentCard) {
      throw new Error('Could not find Dictation Mode and Agent Mode quick cards')
    }
    return { dictationCard, agentCard }
  }

  function readCardKeys(card: MockDomNode): { keys: string[]; hasPlus: boolean; kbdClasses: string[] } {
    const kbds = findAllNodes(card, (node) => isTag(node, 'kbd'))
    const plusNodes = findAllNodes(card, (node) => getClassString(node).split(/\s+/).includes('key-plus'))
    return {
      keys: kbds.map((k) => getText(k).trim()),
      hasPlus: plusNodes.length > 0,
      kbdClasses: kbds.map((k) => getClassString(k))
    }
  }

  it('hydrates Dictation Mode, Agent Mode, firstName, and agentVoiceId synchronously from getSettingsSync() using KeyboardKey inline', async () => {
    const pendingGetSettings = createDeferred<KestrelSettings>()
    const syncSettings = makeSettings({
      agentVoiceId: 'xai-leo',
      agentMemory: {
        firstName: 'Jordan',
        lastName: '',
        preferencesMd: '',
        previousPreferencesMd: null,
        updatedAt: null
      },
      dictationHotkeys: ['Alt+Space'],
      dictationHotkey: 'Control+Shift',
      agentHotkeys: ['F8'],
      hotkey: 'Control+Alt'
    })
    installDashboardKestrel({
      syncSettings,
      getSettings: () => pendingGetSettings.promise
    })

    await act(async () => {
      renderDashboard()
    })

    const { dictationCard, agentCard } = findQuickCards()
    const dictation = readCardKeys(dictationCard)
    const agent = readCardKeys(agentCard)

    expect(getText(container)).toContain(', Jordan')
    const orb = findAllNodes(container!, (node) => getAttr(node, 'data-testid') === 'voice-orb')[0]
    expect(orb).toBeDefined()
    expect(findAllNodes(orb, (node) => isTag(node, 'img'))).toHaveLength(1)

    expect(dictation.keys).toEqual(['alt (left)', 'space'])
    expect(dictation.hasPlus).toBe(true)
    expect(dictation.kbdClasses.every((cls) => cls.includes('shadow-input-dark'))).toBe(true)

    expect(agent.keys).toEqual(['f8'])
    expect(agent.hasPlus).toBe(false)
    expect(agent.kbdClasses.every((cls) => cls.includes('shadow-input-dark'))).toBe(true)
  })

  it('hydrates from async getSettings() when sync is null, updates live on onSettingsChanged, and ignores stale getSettings()', async () => {
    const lateHydration = createDeferred<KestrelSettings>()
    const harness = installDashboardKestrel({
      syncSettings: null,
      getSettings: () => lateHydration.promise
    })

    await act(async () => {
      renderDashboard()
    })

    // Defaults before hydration resolves
    let cards = findQuickCards()
    expect(readCardKeys(cards.dictationCard).keys).toEqual(['control (left)', 'shift (left)'])
    expect(readCardKeys(cards.dictationCard).hasPlus).toBe(true)
    expect(readCardKeys(cards.agentCard).keys).toEqual(['alt', 'control'])
    expect(readCardKeys(cards.agentCard).hasPlus).toBe(false)

    // Live broadcast arrives while initial getSettings() is still in flight
    await act(async () => {
      harness.emitSettingsChanged(
        makeSettings({
          dictationHotkeys: ['Alt+Space'],
          agentHotkeys: ['Control+Shift+K'],
          hotkey: 'Control+Alt'
        })
      )
      await Promise.resolve()
    })

    cards = findQuickCards()
    expect(readCardKeys(cards.dictationCard).keys).toEqual(['alt (left)', 'space'])
    expect(readCardKeys(cards.dictationCard).hasPlus).toBe(true)
    // Agent Mode omits directional arrow and + separators
    expect(readCardKeys(cards.agentCard).keys).toEqual(['control', 'shift', 'k'])
    expect(readCardKeys(cards.agentCard).hasPlus).toBe(false)

    // Stale mount-time getSettings() resolves with old shortcuts — must NOT overwrite live broadcast
    await act(async () => {
      lateHydration.resolve(
        makeSettings({
          dictationHotkeys: ['Control+Shift'],
          agentHotkeys: ['F8'],
          hotkey: 'F8'
        })
      )
      await Promise.resolve()
    })

    cards = findQuickCards()
    expect(readCardKeys(cards.dictationCard).keys).toEqual(['alt (left)', 'space'])
    expect(readCardKeys(cards.agentCard).keys).toEqual(['control', 'shift', 'k'])

    // Blank hotkeys array falls back to legacy single hotkey, and empty both falls back to defaults
    await act(async () => {
      harness.emitSettingsChanged(
        makeSettings({
          dictationHotkeys: [''],
          dictationHotkey: 'Meta+D',
          agentHotkeys: [],
          hotkey: 'F9'
        })
      )
      await Promise.resolve()
    })
    cards = findQuickCards()
    expect(readCardKeys(cards.dictationCard).keys).toEqual(['win (left)', 'd'])
    expect(readCardKeys(cards.agentCard).keys).toEqual(['f9'])

    await act(async () => {
      harness.emitSettingsChanged(
        makeSettings({
          dictationHotkeys: [],
          dictationHotkey: '',
          agentHotkeys: [],
          hotkey: ''
        })
      )
      await Promise.resolve()
    })
    cards = findQuickCards()
    expect(readCardKeys(cards.dictationCard).keys).toEqual(['control (left)', 'shift (left)'])
    expect(readCardKeys(cards.agentCard).keys).toEqual(['alt', 'control'])
  })

  it('updates Dashboard Insights metrics live inside DashboardApp when onInsightsChanged fires', async () => {
    const harness = installDashboardKestrel({
      syncSettings: makeSettings(),
      initialInsights: makeInsights({
        totalSessions: 2,
        totalWords: 150,
        agent: {
          prompts: 1,
          sessions: 1,
          timeSavedSeconds: 60,
          weekTimeSavedSeconds: 60,
          conversations: 1
        }
      })
    })

    await act(async () => {
      renderDashboard()
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(getText(container)).toContain('150')
    expect(getText(container)).toContain('Getting started')

    harness.setInsightsPayload(
      makeInsights({
        totalSessions: 6,
        totalWords: 1250,
        agent: {
          prompts: 3,
          sessions: 2,
          timeSavedSeconds: 180,
          weekTimeSavedSeconds: 180,
          conversations: 2
        }
      })
    )

    await act(async () => {
      harness.emitInsightsChanged()
      await Promise.resolve()
      await Promise.resolve()
    })

    const updatedText = getText(container)
    expect(updatedText).toContain('1,250')
    expect(updatedText).toContain('Level 1')
    expect(updatedText).toContain('3')
  })
})
