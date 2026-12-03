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

  it('renders all 8 built-in providers and unlocked Add Custom API without tabs or status banner', async () => {
    await act(async () => {
      root.render(
        createElement(LanguageModelsPage, {
          initialStatus: cloneLanguageStatus({ connected: false }),
          isDarkMode: true,
          portal: false
        })
      )
    })

    assertPageShellWithoutTabsOrStatusBanner(container)

    const text = getNodeText(container)
    expect(text).toContain(
      'Connect your own API key to power AI polishing, Screen Q&A, and Agent Mode.'
    )

    for (const meta of LANGUAGE_MODEL_PROVIDERS) {
      const card = findProviderCard(container, meta.name)
      expect(getNodeText(card)).toContain(meta.sublabel)
      expect(getNodeText(card)).toContain('Setup')
    }

    const addCustomCard = findProviderCard(container, 'Add Custom API')
    expect(getNodeText(addCustomCard)).toContain('OpenAI-compatible')
    expect(findNode(addCustomCard, (n) => hasClass(n, 'vx-pro-tag'))).toBeNull()
    expect(getNodeText(addCustomCard)).not.toContain('Pro')
  })

  it('opens each built-in provider modal with exact catalog, key help URL, __custom_model_id__, and Text only pill', async () => {
    const openSpy = vi.fn()
    ;(globalThis.window as unknown as { open: unknown }).open = openSpy

    await act(async () => {
      root.render(
        createElement(LanguageModelsPage, {
          initialStatus: cloneLanguageStatus({ connected: false }),
          isDarkMode: true,
          portal: false
        })
      )
    })

    const builtInToInspect = LANGUAGE_MODEL_PROVIDERS.filter((p) => p.id !== 'custom')
    for (const meta of builtInToInspect) {
      await clickNode(findProviderCard(container, meta.name))
      const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
      expect(dialog).not.toBeNull()

      const dialogText = getNodeText(dialog)
      expect(dialogText).toContain(`${meta.name} (${meta.sublabel})`)
      expect(dialogText).toContain(`Configure your ${meta.name} API connection`)

      const helpLink = findNode(
        dialog,
        (n) => isTag(n, 'a') && getNodeText(n) === 'here'
      )
      expect(helpLink).not.toBeNull()
      expect(dialogText).toContain('See how to retrieve API key')
      await clickNode(helpLink!)
      expect(openSpy).toHaveBeenCalledWith(meta.apiKeyUrl, '_blank', 'noopener,noreferrer')

      const select = findNode(
        dialog,
        (n) => isTag(n, 'select') && getAttr(n, 'id') === `ai-model-${meta.id}`
      )!
      expect(select).not.toBeNull()
      const optionValues = findAllNodes(select, (n) => isTag(n, 'option')).map((o) =>
        getAttr(o, 'value')
      )
      for (const expectedOpt of LANGUAGE_MODEL_CATALOGS[meta.id]) {
        expect(optionValues).toContain(expectedOpt.id)
      }
      expect(optionValues).toContain('__custom_model_id__')
      expect(getNodeText(select)).toContain('Custom model ID…')

      await clickNode(findButtonByText(dialog, 'Cancel'))
      expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    }

    // Verify __custom_model_id__ flow and Text only pill on OpenAI
    await clickNode(findProviderCard(container, 'OpenAI'))
    let dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(dialog)).not.toContain('Text only')

    const openaiSelect = findNode(
      dialog,
      (n) => isTag(n, 'select') && getAttr(n, 'id') === 'ai-model-openai'
    )!
    await changeControl(openaiSelect, '__custom_model_id__')
    dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(dialog)).toContain(
      "Use the exact ID from the provider's docs. It is tested when you click Connect."
    )

    // Submitting custom model ID mode with empty ID shows validation error
    const keyInput = findNode(
      dialog,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'ai-key-openai'
    )!
    await changeControl(keyInput, 'sk-test-openai')
    await submitForm(dialog)
    expect(getNodeText(dialog)).toContain('Enter a model ID')

    // Entering a text-only model shows Text only pill
    const customModelInput = findNode(
      dialog,
      (n) => isTag(n, 'input') && getAttr(n, 'placeholder') === 'Enter the exact model ID'
    )!
    await changeControl(customModelInput, 'o3-mini')
    expect(getNodeText(dialog)).toContain('Text only')
  })

  it('fetches OpenRouter models on mount with loading state and falls back cleanly on error', async () => {
    let resolveFetch: ((res: FetchOpenRouterModelsResult) => void) | null = null
    const fetchOpenRouterModels = vi.fn(
      (): Promise<FetchOpenRouterModelsResult> =>
        new Promise((resolve) => {
          resolveFetch = resolve
        })
    )

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getLanguageModelStatus: vi.fn(async () => cloneLanguageStatus({ connected: false })),
      onLanguageModelChanged: vi.fn(() => () => {}),
      fetchOpenRouterModels
    }

    await act(async () => {
      root.render(createElement(LanguageModelsPage, { isDarkMode: true, portal: false }))
    })
    await act(async () => {
      await Promise.resolve()
    })

    expect(fetchOpenRouterModels).toHaveBeenCalledTimes(1)

    await clickNode(findProviderCard(container, 'OpenRouter'))
    let dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(dialog)).toContain('Loading models...')

    await act(async () => {
      resolveFetch?.({
        ok: true,
        models: [
          { id: 'anthropic/claude-sonnet-4.5', label: 'Claude Sonnet 4.5' },
          { id: 'meta-llama/llama-3.3-70b', label: 'Llama 3.3 70B', images: false }
        ]
      })
    })

    dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(dialog)).not.toContain('Loading models...')
    expect(getNodeText(dialog)).toContain('Claude Sonnet 4.5')
    expect(getNodeText(dialog)).toContain('Llama 3.3 70B')

    const orSelect = findNode(
      dialog,
      (n) => isTag(n, 'select') && getAttr(n, 'id') === 'ai-model-openrouter'
    )!
    await changeControl(orSelect, 'meta-llama/llama-3.3-70b')
    expect(getNodeText(dialog)).toContain('Text only')

    // Unmount and verify fallback when fetch fails
    await act(async () => {
      root.unmount()
    })
    container = (minDocument as unknown as { createElement: (t: string) => MockDomNode }).createElement('div')
    root = createRoot(container as unknown as HTMLElement)
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getLanguageModelStatus: vi.fn(async () => cloneLanguageStatus({ connected: false })),
      onLanguageModelChanged: vi.fn(() => () => {}),
      fetchOpenRouterModels: vi.fn(async () => {
        throw new Error('network error')
      })
    }

    await act(async () => {
      root.render(createElement(LanguageModelsPage, { isDarkMode: true, portal: false }))
    })
    await act(async () => {
      await Promise.resolve()
    })
    await clickNode(findProviderCard(container, 'OpenRouter'))
    dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    const fallbackSelect = findNode(
      dialog,
      (n) => isTag(n, 'select') && getAttr(n, 'id') === 'ai-model-openrouter'
    )!
    const fallbackValues = findAllNodes(fallbackSelect, (n) => isTag(n, 'option')).map((o) =>
      getAttr(o, 'value')
    )
    expect(fallbackValues).toContain(OPENROUTER_FALLBACK_MODELS[0].id)
  })

  it('supports Custom API and unlocked Add Custom API (custom_*) with Base URL, optional API key, and Accepts images toggle', async () => {
    const connectLanguageModel = vi.fn(
      async (input: ConnectLanguageModelInput): Promise<LanguageModelActionResult> => {
        const entryName = input.customName || 'Custom API'
        const isDyn = input.provider.startsWith('custom_')
        return {
          ok: true,
          message: `Successfully connected to "${entryName} - ${input.model}"`,
          status: cloneLanguageStatus({
            provider: input.provider,
            connected: true,
            model: input.model,
            baseUrl: input.baseUrl,
            customName: input.customName,
            acceptsImages: input.acceptsImages,
            customApiEntries: isDyn
              ? [{ id: input.provider as `custom_${string}`, name: entryName }]
              : [],
            providers: buildDefaultProvidersMap({
              [input.provider]: {
                provider: input.provider,
                connected: true,
                model: input.model,
                maskedKey: input.apiKey ? 'sk-c••••99' : null,
                hasSavedKey: Boolean(input.apiKey),
                baseUrl: input.baseUrl,
                customName: input.customName,
                acceptsImages: input.acceptsImages
              }
            })
          })
        }
      }
    )

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getLanguageModelStatus: vi.fn(async () => cloneLanguageStatus({ connected: false })),
      onLanguageModelChanged: vi.fn(() => () => {}),
      connectLanguageModel
    }

    await act(async () => {
      root.render(createElement(LanguageModelsPage, { isDarkMode: true, portal: false }))
    })
    await act(async () => {
      await Promise.resolve()
    })

    // Built-in Custom API card
    await clickNode(findProviderCard(container, 'Custom API'))
    let dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(dialog)).toContain('API Key (optional)')
    expect(getNodeText(dialog)).toContain('Base URL')
    expect(getNodeText(dialog)).toContain('Accepts images')
    expect(getNodeText(dialog)).toContain('Text only')

    // Missing Base URL shows inline error
    await submitForm(dialog)
    expect(getNodeText(dialog)).toContain('Base URL is required for custom API')

    // Toggle Accepts images ON -> Text only pill disappears
    const visionSwitch = findNode(
      dialog,
      (n) => isTag(n, 'button') && getAttr(n, 'role') === 'switch'
    )!
    expect(getAttr(visionSwitch, 'aria-checked')).toBe('false')
    await clickNode(visionSwitch)
    expect(getAttr(visionSwitch, 'aria-checked')).toBe('true')
    expect(getNodeText(dialog)).not.toContain('Text only')

    await clickNode(findButtonByText(dialog, 'Cancel'))

    // Unlocked Add Custom API flow (custom_*)
    await clickNode(findProviderCard(container, 'Add Custom API'))
    dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(dialog)).toContain('New Custom API (OpenAI-compatible)')
    expect(getNodeText(dialog)).toContain('Configure your custom API connection')

    await submitForm(dialog)
    expect(getNodeText(dialog)).toContain('Name is required for custom API')

    const nameInput = findNode(
      dialog,
      (n) => isTag(n, 'input') && getAttr(n, 'placeholder') === 'e.g., My Ollama, Local LLM'
    )!
    const baseUrlInput = findNode(
      dialog,
      (n) =>
        isTag(n, 'input') &&
        getAttr(n, 'placeholder') === 'e.g., http://localhost:11434/v1 (Ollama)'
    )!
    const modelInput = findNode(
      dialog,
      (n) => isTag(n, 'input') && getAttr(n, 'placeholder') === 'e.g., llama3.2, mistral:7b-instruct'
    )!

    await changeControl(nameInput, 'My Ollama')
    expect(getNodeText(dialog)).toContain('My Ollama (OpenAI-compatible)')

    await changeControl(baseUrlInput, 'http://localhost:11434/v1')
    await changeControl(modelInput, 'llama3.2')
    await submitForm(dialog)

    expect(connectLanguageModel).toHaveBeenCalledWith(
      expect.objectContaining({
        model: 'llama3.2',
        baseUrl: 'http://localhost:11434/v1',
        customName: 'My Ollama',
        acceptsImages: false
      })
    )
    const sentProvider = connectLanguageModel.mock.calls[0]?.[0]?.provider
    expect(sentProvider).toMatch(/^custom_/)

    // New dynamic entry card appears with Active check and OpenAI-compatible sublabel
    const ollamaCard = findProviderCard(container, 'My Ollama')
    expect(getNodeText(ollamaCard)).toContain('OpenAI-compatible')
    expect(findNode(ollamaCard, (n) => getAttr(n, 'aria-label') === 'Active')).not.toBeNull()

    const toast = findNode(
      container,
      (n) => getAttr(n, 'role') === 'status' && hasClass(n, 'models-toast-banner')
    )
    expect(getNodeText(toast)).toContain('Successfully connected to "My Ollama - llama3.2"')
  })

  it('switches between connected providers with one click and executes live Groq connect, error dismiss, and disconnect', async () => {
    const initial = cloneLanguageStatus({
      provider: 'openai',
      connected: true,
      model: 'gpt-5.4-nano',
      maskedKey: 'sk-o••••1111',
      hasReusableSpeechGroqKey: true,
      providers: buildDefaultProvidersMap({
        openai: {
          provider: 'openai',
          connected: true,
          model: 'gpt-5.4-nano',
          maskedKey: 'sk-o••••1111',
          hasSavedKey: true
        },
        anthropic: {
          provider: 'anthropic',
          connected: true,
          model: 'claude-haiku-4-5',
          maskedKey: 'sk-a••••2222',
          hasSavedKey: true
        }
      })
    })

    let resolveConnect: ((res: LanguageModelActionResult) => void) | null = null
    const connectLanguageModel = vi.fn(
      (_input: ConnectLanguageModelInput): Promise<LanguageModelActionResult> =>
        new Promise((resolve) => {
          resolveConnect = resolve
        })
    )
    const switchLanguageModel = vi.fn(
      async (provider: LanguageModelProviderId): Promise<LanguageModelActionResult> => ({
        ok: true,
        message: 'Switched to Anthropic',
        status: cloneLanguageStatus({
          ...initial,
          provider,
          connected: true,
          model: 'claude-haiku-4-5',
          maskedKey: 'sk-a••••2222'
        })
      })
    )
    const disconnectLanguageModel = vi.fn(
      async (_input: DisconnectLanguageModelInput): Promise<LanguageModelActionResult> => ({
        ok: true,
        status: cloneLanguageStatus({
          provider: 'anthropic',
          connected: true,
          model: 'claude-haiku-4-5',
          maskedKey: 'sk-a••••2222',
          providers: buildDefaultProvidersMap({
            anthropic: {
              provider: 'anthropic',
              connected: true,
              model: 'claude-haiku-4-5',
              maskedKey: 'sk-a••••2222',
              hasSavedKey: true
            }
          })
        })
      })
    )

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getLanguageModelStatus: vi.fn(async () => initial),
      onLanguageModelChanged: vi.fn(() => () => {}),
      connectLanguageModel,
      switchLanguageModel,
      disconnectLanguageModel
    }

    await act(async () => {
      root.render(createElement(LanguageModelsPage, { isDarkMode: true, portal: false }))
    })
    await act(async () => {
      await Promise.resolve()
    })

    assertPageShellWithoutTabsOrStatusBanner(container)

    // Connected non-active Anthropic card shows gear button (no Setup, no Active)
    const anthropicCard = findProviderCard(container, 'Anthropic')
    expect(getNodeText(anthropicCard)).not.toContain('Setup')
    expect(findNode(anthropicCard, (n) => getAttr(n, 'aria-label') === 'Active')).toBeNull()
    expect(
      findNode(
        anthropicCard,
        (n) =>
          isTag(n, 'button') &&
          getAttr(n, 'aria-label') === 'Configure Anthropic language model settings'
      )
    ).not.toBeNull()

    // One-click card switch to Anthropic
    await clickNode(anthropicCard)
    expect(switchLanguageModel).toHaveBeenCalledWith('anthropic')
    let toast = findNode(
      container,
      (n) => getAttr(n, 'role') === 'status' && hasClass(n, 'models-toast-banner')
    )
    expect(getNodeText(toast)).toContain('Switched to Anthropic')

    // Open Groq setup modal specifically
    await clickNode(findProviderCard(container, 'Groq'))
    let dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!

    // Submitting without key or reuse shows inline error
    await submitForm(dialog)
    expect(getNodeText(dialog)).toContain('Please enter an API key')
    expect(connectLanguageModel).not.toHaveBeenCalled()

    // Dismiss error button clears error
    const dismissErrorBtn = findNode(
      dialog,
      (n) => isTag(n, 'button') && hasClass(n, 'ai-error-dismiss-btn')
    )!
    await clickNode(dismissErrorBtn)
    expect(getNodeText(dialog)).not.toContain('Please enter an API key')

    // Reuse saved Groq key & select Custom model ID…
    await clickNode(findButtonByText(dialog, 'Reuse saved Groq key'))
    const select = findNode(
      dialog,
      (n) => isTag(n, 'select') && getAttr(n, 'id') === 'ai-model-groq'
    )!
    await changeControl(select, '__custom_model_id__')

    const customInput = findNode(
      dialog,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'ai-custom-model-groq'
    )!
    await changeControl(customInput, 'llama-3.3-70b-versatile')

    // Start live connection test
    const form = findNode(dialog, (n) => isTag(n, 'form'))!
    const onSubmit = getProps(form)!.onSubmit as (e: { preventDefault: () => void }) => void
    act(() => {
      onSubmit({ preventDefault: () => {} })
    })
    expect(getNodeText(dialog)).toContain('Connecting...')
    expect(connectLanguageModel).toHaveBeenCalledWith({
      provider: 'groq',
      apiKey: undefined,
      model: 'llama-3.3-70b-versatile',
      reuseSavedGroqKey: true
    })

    // First attempt fails with >200 char error (truncated at 200 chars + '...')
    const longErr = 'X'.repeat(230)
    await act(async () => {
      resolveConnect?.({
        ok: false,
        status: initial,
        error: longErr
      })
    })
    const errTextNode = findNode(dialog, (n) => hasClass(n, 'test-result'))!
    expect(getNodeText(errTextNode)).toBe(`${'X'.repeat(200)}...`)
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).not.toBeNull()

    // Second attempt succeeds
    connectLanguageModel.mockResolvedValueOnce({
      ok: true,
      message: 'Successfully connected to "Groq - llama-3.3-70b-versatile"',
      status: cloneLanguageStatus({
        provider: 'groq',
        connected: true,
        model: 'llama-3.3-70b-versatile',
        maskedKey: 'gsk_••••8888',
        providers: buildDefaultProvidersMap({
          openai: initial.providers!.openai,
          anthropic: initial.providers!.anthropic,
          groq: {
            provider: 'groq',
            connected: true,
            model: 'llama-3.3-70b-versatile',
            maskedKey: 'gsk_••••8888',
            hasSavedKey: true
          }
        })
      })
    })
    await submitForm(dialog)

    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    assertPageShellWithoutTabsOrStatusBanner(container)

    toast = findNode(
      container,
      (n) => getAttr(n, 'role') === 'status' && hasClass(n, 'models-toast-banner')
    )
    expect(toast).not.toBeNull()
    expect(getNodeText(toast)).toContain('Successfully connected to "Groq - llama-3.3-70b-versatile"')

    await clickNode(findButtonByText(toast!, 'Dismiss'))
    expect(findNode(container, (n) => getAttr(n, 'role') === 'status')).toBeNull()

    // Reopen Groq via gear button and disconnect (picking Anthropic fallback)
    const gear = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure Groq language model settings'
    )!
    await clickNode(gear)
    dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    await clickNode(findButtonByText(dialog, 'Disconnect'))

    const confirmPanel = findNode(dialog, (n) => hasClass(n, 'disconnect-modal-panel'))!
    expect(getNodeText(confirmPanel)).toContain('Disconnect Groq')
    expect(getNodeText(confirmPanel)).toContain(
      'Your Groq API key will be cleared. Are you sure you want to proceed?'
    )
    expect(getNodeText(confirmPanel)).toContain('Switch to:')

    const anthropicFallback = findNode(
      confirmPanel,
      (n) => hasClass(n, 'disconnect-modal-card') && getNodeText(n).includes('Anthropic')
    )!
    await clickNode(anthropicFallback)
    expect(hasClass(anthropicFallback, 'selected')).toBe(true)

    await clickNode(findButtonByText(confirmPanel, 'Disconnect'))
    expect(disconnectLanguageModel).toHaveBeenCalledWith({
      provider: 'groq',
      fallbackProvider: 'anthropic'
    })
  })

  it('handles disconnect with no fallback and Remove confirmation for custom_* entries', async () => {
    const customId = 'custom_1710000000000' as const
    const statusWithCustomOnly = cloneLanguageStatus({
      provider: customId,
      connected: true,
      model: 'llama3.2',
      baseUrl: 'http://localhost:11434/v1',
      customName: 'Local Ollama',
      customApiEntries: [{ id: customId, name: 'Local Ollama' }],
      providers: buildDefaultProvidersMap({
        [customId]: {
          provider: customId,
          connected: true,
          model: 'llama3.2',
          maskedKey: null,
          hasSavedKey: false,
          baseUrl: 'http://localhost:11434/v1',
          customName: 'Local Ollama'
        }
      })
    })

    const disconnectLanguageModel = vi.fn(
      async (_input: DisconnectLanguageModelInput): Promise<LanguageModelActionResult> => ({
        ok: true,
        status: cloneLanguageStatus({ connected: false })
      })
    )

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getLanguageModelStatus: vi.fn(async () => statusWithCustomOnly),
      onLanguageModelChanged: vi.fn(() => () => {}),
      disconnectLanguageModel
    }

    await act(async () => {
      root.render(createElement(LanguageModelsPage, { isDarkMode: true, portal: false }))
    })
    await act(async () => {
      await Promise.resolve()
    })

    const gear = findNode(
      container,
      (n) =>
        isTag(n, 'button') &&
        getAttr(n, 'aria-label') === 'Configure Local Ollama language model settings'
    )!
    await clickNode(gear)

    const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    await clickNode(findButtonByText(dialog, 'Disconnect'))

    const confirmPanel = findNode(dialog, (n) => hasClass(n, 'disconnect-modal-panel'))!
    expect(getNodeText(confirmPanel)).toContain('Remove Local Ollama')
    expect(getNodeText(confirmPanel)).toContain(
      'This custom API Local Ollama will be removed. Are you sure?'
    )
    expect(getNodeText(confirmPanel)).toContain(
      'No other providers are configured. You can set one up after disconnecting.'
    )

    await clickNode(findButtonByText(confirmPanel, 'Remove'))
    expect(disconnectLanguageModel).toHaveBeenCalledWith({
      provider: customId,
      fallbackProvider: null
    })
  })

  it('renders Providers directly without tabs or preview banner when already connected', async () => {
    const connected = cloneLanguageStatus({
      connected: true,
      model: 'openai/gpt-oss-20b',
      maskedKey: 'gsk_••••1234',
      visionModel: 'qwen/qwen3.8-27b'
    })

    await act(async () => {
      root.render(
        createElement(LanguageModelsPage, {
          initialStatus: connected,
          isDarkMode: true,
          portal: false
        })
      )
    })

    assertPageShellWithoutTabsOrStatusBanner(container)
    expect(getNodeText(container)).not.toContain('Connected Groq -')
    expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Active')).not.toBeNull()
    expect(
      findNode(
        container,
        (n) =>
          isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure Groq language model settings'
      )
    ).not.toBeNull()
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
