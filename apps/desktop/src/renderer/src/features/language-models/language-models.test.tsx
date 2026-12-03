// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GROQ_LANGUAGE_MODELS,
  LANGUAGE_MODEL_CATALOGS,
  LANGUAGE_MODEL_PROVIDERS,
  OPENROUTER_FALLBACK_MODELS,
  type ConnectLanguageModelInput,
  type DisconnectLanguageModelInput,
  type FetchOpenRouterModelsResult,
  type KestrelApi,
  type LanguageModelActionResult,
  type LanguageModelProviderId,
  type LanguageModelStatus,
  type LanguageProviderStatusEntry,
  type SettingsNavigationTab
} from '../../../../shared/types'
import { DashboardApp } from '../../App'
import { BrainIcon, LanguageModelsIcon } from '../../components/dashboard-icons'
import { SIDEBAR_NAV_ITEMS } from '../../components/Sidebar'
import { ThemeProvider } from '../../context/ThemeContext'
import { DEFAULT_SPEECH_STATUS } from '../speech-models/SpeechModelsPage'
import { DEFAULT_LANGUAGE_MODEL_STATUS, LanguageModelsPage } from './LanguageModelsPage'

interface MockDomNode {
  childNodes?: MockDomNode[]
  nodeName?: string
  tagName?: string
  textContent?: string
  data?: string
  style?: Record<string, string>
  getAttribute?: (name: string) => string | null
  [key: string]: unknown
}

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    documentElement: { classList?: { add: () => void; remove: () => void } }
    createElement: (tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
  }
  if (!doc.documentElement.classList) {
    doc.documentElement.classList = {
      add: () => {},
      remove: () => {}
    }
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
  const origCreateElement = doc.createElement
  doc.createElement = function wrappedCreateElement(tag: string): MockDomNode {
    const el = origCreateElement.call(this, tag)
    if (tag.toLowerCase() === 'select') {
      el.options = el.childNodes
    } else if (tag.toLowerCase() === 'video') {
      el.play = () => Promise.resolve()
    }
    return el
  }
  if (typeof globalThis.document === 'undefined') {
    ;(globalThis as unknown as { document: unknown }).document = minDocument
  }
  if (typeof globalThis.window === 'undefined') {
    ;(globalThis as unknown as { window: unknown }).window = {
      document: globalThis.document,
      innerWidth: 1024,
      innerHeight: 768,
      HTMLIFrameElement: class HTMLIFrameElement {},
      SVGElement: class SVGElement {},
      Element: class Element {},
      HTMLElement: class HTMLElement {},
      Node: class Node {},
      addEventListener: () => {},
      removeEventListener: () => {},
      open: vi.fn(),
      matchMedia: () => ({
        matches: true,
        addEventListener: () => {},
        removeEventListener: () => {}
      })
    }
  } else {
    ;(globalThis.window as unknown as { open: unknown }).open = vi.fn()
  }
  const globals = globalThis as unknown as Record<string, unknown>
  if (!globals.HTMLIFrameElement) globals.HTMLIFrameElement = class HTMLIFrameElement {}
  if (!globals.SVGElement) globals.SVGElement = class SVGElement {}
  if (!globals.Element) globals.Element = class Element {}
  if (!globals.HTMLElement) globals.HTMLElement = class HTMLElement {}
  if (!globals.Node) globals.Node = class Node {}
  if (typeof globalThis.requestAnimationFrame === 'undefined') {
    globals.requestAnimationFrame = (cb: FrameRequestCallback) =>
      setTimeout(cb, 0) as unknown as number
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
  if (props && typeof props[attr] === 'string') {
    return props[attr] as string
  }
  return undefined
}

function hasClass(node: MockDomNode, className: string): boolean {
  const propClass = typeof node.className === 'string' ? node.className : ''
  const attrClass = getAttr(node, 'class') ?? ''
  const reactClass = getAttr(node, 'className') ?? ''
  return [propClass, attrClass, reactClass]
    .join(' ')
    .split(/\s+/)
    .filter(Boolean)
    .includes(className)
}

function findNode(
  node: MockDomNode,
  predicate: (n: MockDomNode) => boolean
): MockDomNode | null {
  if (predicate(node)) return node
  if (node.childNodes) {
    for (const child of node.childNodes) {
      const match = findNode(child, predicate)
      if (match) return match
    }
  }
  return null
}

function findAllNodes(
  node: MockDomNode,
  predicate: (n: MockDomNode) => boolean
): MockDomNode[] {
  const matches: MockDomNode[] = []
  if (predicate(node)) matches.push(node)
  if (node.childNodes) {
    for (const child of node.childNodes) {
      matches.push(...findAllNodes(child, predicate))
    }
  }
  return matches
}

function getNodeText(node?: MockDomNode | null): string {
  if (!node) return ''
  let text = node.textContent || node.data || ''
  if (node.childNodes) {
    for (const child of node.childNodes) {
      text += ' ' + getNodeText(child)
    }
  }
  return text.replace(/\s+/g, ' ').trim()
}

function isTag(node: MockDomNode, tag: string): boolean {
  const name = (node.nodeName || node.tagName || '').toLowerCase()
  return name === tag.toLowerCase()
}

function findButtonByText(root: MockDomNode, text: string): MockDomNode {
  const btn = findNode(
    root,
    (n) => isTag(n, 'button') && getNodeText(n).includes(text)
  )
  if (!btn) {
    throw new Error(`Button "${text}" not found in: ${getNodeText(root)}`)
  }
  return btn
}

function findProviderCard(root: MockDomNode, providerName: string): MockDomNode {
  const card = findNode(root, (n) => {
    if (!hasClass(n, 'mgr-list-card')) return false
    const titleNode = findNode(n, (child) => hasClass(child, 'mgr-list-card-name'))
    return getNodeText(titleNode) === providerName
  })
  if (!card) {
    throw new Error(`Provider card "${providerName}" not found in: ${getNodeText(root)}`)
  }
  return card
}

async function clickNode(node: MockDomNode): Promise<void> {
  const props = getProps(node)
  const onClick = props?.onClick
  if (typeof onClick === 'function') {
    await act(async () => {
      ;(onClick as (e: { stopPropagation: () => void; preventDefault: () => void }) => void)({
        stopPropagation: () => {},
        preventDefault: () => {}
      })
    })
  }
}

async function changeControl(node: MockDomNode, value: string): Promise<void> {
  const props = getProps(node)
  const onChange = props?.onChange
  if (typeof onChange === 'function') {
    await act(async () => {
      ;(onChange as (e: { target: { value: string }; stopPropagation: () => void }) => void)({
        target: { value },
        stopPropagation: () => {}
      })
    })
  }
}

async function submitForm(root: MockDomNode): Promise<void> {
  const form = findNode(root, (n) => isTag(n, 'form'))
  if (!form) throw new Error('Form not found')
  const props = getProps(form)
  const onSubmit = props?.onSubmit
  if (typeof onSubmit === 'function') {
    await act(async () => {
      await (onSubmit as (e: { preventDefault: () => void }) => Promise<void> | void)({
        preventDefault: () => {}
      })
    })
  }
}

function buildDefaultProvidersMap(
  overrides: Partial<Record<string, Partial<LanguageProviderStatusEntry>>> = {}
): Record<string, LanguageProviderStatusEntry> {
  const map: Record<string, LanguageProviderStatusEntry> = {}
  for (const meta of LANGUAGE_MODEL_PROVIDERS) {
    const patch = overrides[meta.id]
    map[meta.id] = {
      provider: meta.id,
      connected: false,
      model: meta.defaultModel,
      maskedKey: null,
      hasSavedKey: false,
      ...patch
    }
  }
  for (const [key, patch] of Object.entries(overrides)) {
    if (!(key in map) && patch) {
      map[key] = {
        provider: key as LanguageModelProviderId,
        connected: false,
        model: '',
        maskedKey: null,
        hasSavedKey: false,
        ...patch
      }
    }
  }
  return map
}

function cloneLanguageStatus(overrides: Partial<LanguageModelStatus> = {}): LanguageModelStatus {
  const provider = overrides.provider ?? DEFAULT_LANGUAGE_MODEL_STATUS.provider
  const connected = overrides.connected ?? DEFAULT_LANGUAGE_MODEL_STATUS.connected
  const model = overrides.model ?? DEFAULT_LANGUAGE_MODEL_STATUS.model
  const maskedKey = overrides.maskedKey ?? DEFAULT_LANGUAGE_MODEL_STATUS.maskedKey

  const providers =
    overrides.providers ??
    buildDefaultProvidersMap({
      [provider]: {
        provider,
        connected,
        model,
        maskedKey,
        hasSavedKey: Boolean(maskedKey),
        ...(overrides.baseUrl ? { baseUrl: overrides.baseUrl } : {}),
        ...(overrides.customName ? { customName: overrides.customName } : {}),
        ...(typeof overrides.acceptsImages === 'boolean'
          ? { acceptsImages: overrides.acceptsImages }
          : {})
      }
    })

  return {
    ...DEFAULT_LANGUAGE_MODEL_STATUS,
    availableModels: GROQ_LANGUAGE_MODELS.map((m) => ({ ...m })),
    customApiEntries: [],
    learnedTextOnlyModels: {},
    ...overrides,
    providers
  }
}

function extractSvgPathDs(markup: string): string[] {
  return Array.from(markup.matchAll(/<path[^>]*\sd="([^"]+)"/g), (match) => match[1])
}

function assertPageShellWithoutTabsOrStatusBanner(rootNode: MockDomNode): void {
  const text = getNodeText(rootNode)
  expect(text).toContain('Language models')
  expect(text).toContain('AI Providers')
  expect(text).toContain('Providers')
  expect(text).toContain('Groq')
  expect(text).toContain('Add Custom API')

  // No tabs / Memory panel
  expect(findNode(rootNode, (n) => getAttr(n, 'role') === 'tablist')).toBeNull()
  expect(findNode(rootNode, (n) => getAttr(n, 'role') === 'tab')).toBeNull()
  expect(findNode(rootNode, (n) => hasClass(n, 'apps-tabs-wrapper'))).toBeNull()
  expect(findNode(rootNode, (n) => hasClass(n, 'models-tab-panel'))).toBeNull()
  expect(text).not.toContain('Configuration')
  expect(text).not.toContain('Memory')

  // No Groq preview/status banner
  expect(findNode(rootNode, (n) => hasClass(n, 'models-status-banner'))).toBeNull()
  expect(text).not.toContain('Enhance Transcription')
  expect(
    findNode(rootNode, (n) => isTag(n, 'button') && getNodeText(n) === 'Setup Groq')
  ).toBeNull()
  expect(text).not.toContain('Screen vision:')
  expect(text).not.toContain('qwen/qwen3.8-27b')
  expect(
    findNode(rootNode, (n) => isTag(n, 'button') && getNodeText(n) === 'Configure')
  ).toBeNull()

  // Providers section sits directly inside .apps-sections-container
  const sectionsContainer = findNode(rootNode, (n) => hasClass(n, 'apps-sections-container'))
  expect(sectionsContainer).not.toBeNull()
  const directProviderSection = (sectionsContainer?.childNodes ?? []).find(
    (child) =>
      isTag(child, 'section') &&
      hasClass(child, 'apps-section') &&
      hasClass(child, 'mgr-section') &&
      getAttr(child, 'aria-labelledby') === 'language-providers-heading'
  )
  expect(directProviderSection).toBeDefined()

  // AI Providers header icon renders LanguageModelsIcon rather than BrainIcon
  const cardHeader = findNode(rootNode, (n) => hasClass(n, 'apps-card-header'))
  expect(cardHeader).not.toBeNull()
  const headerIcon = findNode(
    cardHeader!,
    (n) => isTag(n, 'svg') && hasClass(n, 'apps-section-icon')
  )
  expect(headerIcon).not.toBeNull()
  const renderedPathDs = findAllNodes(headerIcon!, (n) => isTag(n, 'path')).map((p) =>
    getAttr(p, 'd')
  )
  const expectedLanguageIconDs = extractSvgPathDs(
    renderToStaticMarkup(createElement(LanguageModelsIcon, { className: 'apps-section-icon' }))
  )
  const brainIconDs = extractSvgPathDs(
    renderToStaticMarkup(createElement(BrainIcon, { className: 'apps-section-icon' }))
  )
  expect(renderedPathDs).toEqual(expectedLanguageIconDs)
  expect(renderedPathDs).not.toEqual(brainIconDs)
}

describe('LanguageModelsPage interactive flows and navigation', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    container = (minDocument as unknown as { createElement: (t: string) => MockDomNode }).createElement('div')
    root = createRoot(container as unknown as HTMLElement)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
  })

  it('omits removed toggles and executes live Groq connect, custom model, error, and disconnect flows', async () => {
    const initial = cloneLanguageStatus({
      connected: false,
      hasReusableSpeechGroqKey: true
    })

    let resolveConnect: ((res: LanguageModelActionResult) => void) | null = null
    const connectGroqLanguageModel = vi.fn(
      (_input: ConnectGroqLanguageModelInput): Promise<LanguageModelActionResult> =>
        new Promise((resolve) => {
          resolveConnect = resolve
        })
    )
    const disconnectGroqLanguageModel = vi.fn(
      async (): Promise<LanguageModelActionResult> => ({
        ok: true,
        status: cloneLanguageStatus({ connected: false })
      })
    )

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getLanguageModelStatus: vi.fn(async () => initial),
      onLanguageModelChanged: vi.fn(() => () => {}),
      connectGroqLanguageModel,
      disconnectGroqLanguageModel
    }

    await act(async () => {
      root.render(createElement(LanguageModelsPage, { isDarkMode: true, portal: false }))
    })
    await act(async () => {
      await Promise.resolve()
    })

    const initialText = getNodeText(container)
    expect(initialText).toContain('Language models')
    expect(initialText).not.toContain('Enhance transcription with AI')
    expect(initialText).not.toContain('Custom Instructions')

    // Open setup modal
    await clickNode(findButtonByText(container, 'Setup'))

    // Submitting without key or reuse shows inline error
    await submitForm(container)
    expect(getNodeText(container)).toContain('Please enter your API key')
    expect(connectGroqLanguageModel).not.toHaveBeenCalled()

    // Reuse saved Groq key & select Custom model...
    await clickNode(findButtonByText(container, 'Reuse saved Groq key'))
    const select = findNode(
      container,
      (n) => isTag(n, 'select') && getAttr(n, 'id') === 'groq-language-model-select'
    )!
    await changeControl(select, '__custom__')

    const customInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'groq-language-custom-model'
    )!
    await changeControl(customInput, 'llama-3.3-70b-versatile')

    // Start live connection test
    const form = findNode(container, (n) => isTag(n, 'form'))!
    const onSubmit = getProps(form)!.onSubmit as (e: { preventDefault: () => void }) => void
    act(() => {
      onSubmit({ preventDefault: () => {} })
    })
    expect(getNodeText(container)).toContain('Connecting...')
    expect(connectGroqLanguageModel).toHaveBeenCalledWith({
      apiKey: undefined,
      model: 'llama-3.3-70b-versatile',
      reuseSavedGroqKey: true
    })

    // First attempt fails with invalid key
    await act(async () => {
      resolveConnect?.({
        ok: false,
        status: initial,
        error: 'Invalid API key. Please check your API key and try again.'
      })
    })
    expect(getNodeText(container)).toContain('Invalid API key. Please check your API key and try again.')
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).not.toBeNull()

    // Second attempt succeeds
    connectGroqLanguageModel.mockResolvedValueOnce({
      ok: true,
      status: cloneLanguageStatus({
        connected: true,
        model: 'llama-3.3-70b-versatile',
        maskedKey: 'gsk_••••8888',
        visionModel: 'qwen/qwen3.8-27b'
      }),
      message: 'Successfully connected to "llama-3.3-70b-versatile"'
    })
    await submitForm(container)

    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    const connectedText = getNodeText(container)
    expect(connectedText).toContain('Connected Groq - llama-3.3-70b-versatile')
    expect(connectedText).toContain('Screen vision: qwen/qwen3.8-27b')
    expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Active')).not.toBeNull()

    // Reopen via gear button and disconnect
    const gear = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure Groq language model settings'
    )!
    await clickNode(gear)
    await clickNode(findButtonByText(container, 'Disconnect'))
    await clickNode(findButtonByText(container, 'Confirm Disconnect'))
    expect(disconnectGroqLanguageModel).toHaveBeenCalledTimes(1)
  })

  it('auto-opens Speech models and Language models when main process emits navigateTab', async () => {
    let navigateListener: ((tab: SettingsNavigationTab) => void) | null = null

    const mockApi: Partial<KestrelApi> = {
      getAuthState: vi.fn(async () => ({
        status: 'authenticated' as const,
        user: { id: 'u1', email: 'test@voicedesk.app', name: 'Tester' },
        tokens: { accessToken: 'tok' }
      })),
      onAuthStateChanged: vi.fn(() => () => {}),
      listHistory: vi.fn(async () => []),
      onHistoryChanged: vi.fn(() => () => {}),
      getSpeechStatus: vi.fn(async () => DEFAULT_SPEECH_STATUS),
      onSpeechStatusChanged: vi.fn(() => () => {}),
      onParakeetDownloadProgress: vi.fn(() => () => {}),
      onParakeetDownloadComplete: vi.fn(() => () => {}),
      onParakeetDownloadError: vi.fn(() => () => {}),
      getLanguageModelStatus: vi.fn(async () => DEFAULT_LANGUAGE_MODEL_STATUS),
      onLanguageModelChanged: vi.fn(() => () => {}),
      onNavigateTab: vi.fn((cb) => {
        navigateListener = cb
        return () => {
          navigateListener = null
        }
      })
    }

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = mockApi

    expect(SIDEBAR_NAV_ITEMS.map((i) => i.id)).toContain('speech-models')
    expect(SIDEBAR_NAV_ITEMS.map((i) => i.id)).toContain('language-models')

    await act(async () => {
      root.render(createElement(ThemeProvider, null, createElement(DashboardApp)))
    })
    await act(async () => {
      await Promise.resolve()
    })

    // Initially on Dashboard
    expect(getNodeText(container)).toContain('Dictation Mode')

    // Main process triggers openMainWindowToTab('speech-models')
    await act(async () => {
      navigateListener?.('speech-models')
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(getNodeText(container)).toContain('Choose your transcription engine.')

    // Main process triggers openMainWindowToTab('language-models')
    await act(async () => {
      navigateListener?.('language-models')
    })
    await act(async () => {
      await Promise.resolve()
    })
    expect(getNodeText(container)).toContain(
      'Connect Groq with your own API key to power AI polishing, Screen Q&A, and Agent Mode.'
    )
  })
})
