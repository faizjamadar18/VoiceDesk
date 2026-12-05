// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KestrelApi, LanguageModelStatus } from '../../../../shared/types'
import { ToastProvider } from '../../components/Toast'
import {
  DEFAULT_LANGUAGE_MODEL_STATUS,
  LanguageModelsPage
} from './LanguageModelsPage'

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

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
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
  const docAny = doc as unknown as { __kestrelSelectPatched?: boolean }
  if (!docAny.__kestrelSelectPatched) {
    docAny.__kestrelSelectPatched = true
    const origCreateElement = doc.createElement
    doc.createElement = function wrappedCreateElement(tag: string): MockDomNode {
      const el = origCreateElement.call(this, tag)
      if (tag.toLowerCase() === 'select') {
        el.options = el.childNodes
      }
      return el
    }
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
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {}
      })
    }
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
  if (props && props[attr] !== undefined && props[attr] !== null) {
    return String(props[attr])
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

function isTag(node: MockDomNode, tag: string): boolean {
  const name = (node.tagName || node.nodeName || '').toLowerCase()
  return name === tag.toLowerCase()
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
  const results: MockDomNode[] = []
  if (predicate(node)) results.push(node)
  if (node.childNodes) {
    for (const child of node.childNodes) {
      results.push(...findAllNodes(child, predicate))
    }
  }
  return results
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

async function clickNode(node: MockDomNode): Promise<void> {
  const props = getProps(node)
  const onClick = props?.onClick as ((e: { stopPropagation: () => void }) => void) | undefined
  if (!onClick) {
    throw new Error('Node has no onClick handler')
  }
  await act(async () => {
    onClick({ stopPropagation: () => {} })
  })
}

async function submitForm(form: MockDomNode): Promise<void> {
  const props = getProps(form)
  const onSubmit = props?.onSubmit as ((e: { preventDefault: () => void }) => void) | undefined
  if (!onSubmit) {
    throw new Error('Form has no onSubmit handler')
  }
  await act(async () => {
    onSubmit({ preventDefault: () => {} })
  })
}

function makeStatus(overrides: Partial<LanguageModelStatus> = {}): LanguageModelStatus {
  return {
    ...DEFAULT_LANGUAGE_MODEL_STATUS,
    providers: {
      ...DEFAULT_LANGUAGE_MODEL_STATUS.providers
    },
    ...overrides
  }
}

describe('LanguageModelsPage floating toasts', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    vi.useFakeTimers()
    const doc = minDocument as unknown as {
      body: MockDomNode & {
        appendChild: (n: MockDomNode) => void
        removeChild: (n: MockDomNode) => void
      }
      createElement: (tag: string) => MockDomNode
    }
    container = doc.createElement('div')
    doc.body.appendChild(container)
    root = createRoot(container as unknown as HTMLElement)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    const doc = minDocument as unknown as {
      body: MockDomNode & { removeChild: (n: MockDomNode) => void }
    }
    while (doc.body.childNodes && doc.body.childNodes.length > 0) {
      doc.body.removeChild(doc.body.childNodes[0])
    }
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
    vi.useRealTimers()
  })

  async function renderPage(initialStatus?: LanguageModelStatus): Promise<MockDomNode> {
    await act(async () => {
      root.render(
        createElement(ToastProvider, {
          portal: false,
          children: createElement(LanguageModelsPage, { initialStatus, portal: false })
        })
      )
    })
    await act(async () => {
      await Promise.resolve()
    })
    return (minDocument as unknown as { body: MockDomNode }).body
  }

  it('shows error toast when loading language model status fails and renders no inline error banner', async () => {
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getLanguageModelStatus: vi.fn(async () => {
        throw new Error('Status fetch failed')
      }),
      onLanguageModelChanged: vi.fn(() => () => {})
    }

    const body = await renderPage()

    expect(findNode(container, (n) => hasClass(n, 'ai-error-container'))).toBeNull()
    const toast = findNode(body, (n) => hasClass(n, 'toast'))
    expect(toast).not.toBeNull()
    expect(hasClass(toast!, 'toast-error')).toBe(true)
    expect(getNodeText(findNode(toast!, (n) => hasClass(n, 'toast-message')))).toBe(
      'Status fetch failed'
    )

    act(() => {
      vi.advanceTimersByTime(4000)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast'))!, 'toast-closing')).toBe(true)
  })

  it('shows success toast on card switch (2000ms) and error toast on failure without .models-toast-banner', async () => {
    const baseProviders = {
      ...DEFAULT_LANGUAGE_MODEL_STATUS.providers,
      groq: {
        provider: 'groq' as const,
        connected: true,
        model: 'openai/gpt-oss-20b',
        maskedKey: 'gsk_...1234',
        hasSavedKey: true
      },
      openai: {
        provider: 'openai' as const,
        connected: true,
        model: 'gpt-5.4-nano',
        maskedKey: 'sk-...9999',
        hasSavedKey: true
      }
    }
    const initialStatus = makeStatus({
      provider: 'groq',
      connected: true,
      model: 'openai/gpt-oss-20b',
      providers: baseProviders
    })
    const switchedToOpenAi = makeStatus({
      provider: 'openai',
      connected: true,
      model: 'gpt-5.4-nano',
      providers: baseProviders
    })

    const switchLanguageModel = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: switchedToOpenAi,
        message: 'Switched to OpenAI'
      })
      .mockResolvedValueOnce({
        ok: false,
        status: switchedToOpenAi,
        error: 'Switch rejected'
      })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      switchLanguageModel,
      onLanguageModelChanged: vi.fn(() => () => {})
    }

    const body = await renderPage(initialStatus)

    const openaiCard = findNode(
      container,
      (n) => hasClass(n, 'mgr-list-card') && getAttr(n, 'aria-label') === 'OpenAI'
    )!
    await clickNode(openaiCard)
    await act(async () => {
      await Promise.resolve()
    })

    expect(findNode(container, (n) => hasClass(n, 'models-toast-banner'))).toBeNull()
    const successToast = findNode(body, (n) => hasClass(n, 'toast'))
    expect(successToast).not.toBeNull()
    expect(hasClass(successToast!, 'toast-success')).toBe(true)
    expect(getNodeText(findNode(successToast!, (n) => hasClass(n, 'toast-message')))).toBe(
      'Switched to OpenAI'
    )

    // Auto-dismisses at 2000ms
    act(() => {
      vi.advanceTimersByTime(2000)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast'))!, 'toast-closing')).toBe(true)
    act(() => {
      vi.advanceTimersByTime(300)
    })

    // Failure -> error toast (4000ms), no page-level .ai-error-container
    const groqCard = findNode(
      container,
      (n) => hasClass(n, 'mgr-list-card') && getAttr(n, 'aria-label') === 'Groq'
    )!
    await clickNode(groqCard)
    await act(async () => {
      await Promise.resolve()
    })

    expect(findNode(container, (n) => hasClass(n, 'ai-error-container'))).toBeNull()
    const errorToast = findNode(body, (n) => hasClass(n, 'toast'))
    expect(errorToast).not.toBeNull()
    expect(hasClass(errorToast!, 'toast-error')).toBe(true)
    expect(getNodeText(findNode(errorToast!, (n) => hasClass(n, 'toast-message')))).toBe(
      'Switch rejected'
    )
  })

  it('shows success toast (3000ms) on modal connect while keeping modal validation errors inline', async () => {
    const initialStatus = makeStatus()
    const connectedStatus = makeStatus({
      provider: 'openai',
      connected: true,
      model: 'gpt-5.4-nano',
      providers: {
        ...DEFAULT_LANGUAGE_MODEL_STATUS.providers,
        openai: {
          provider: 'openai',
          connected: true,
          model: 'gpt-5.4-nano',
          maskedKey: 'sk-...1111',
          hasSavedKey: true
        }
      }
    })
    const connectLanguageModel = vi.fn(async () => ({
      ok: true,
      status: connectedStatus,
      message: 'Successfully connected to "OpenAI - gpt-5.4-nano"'
    }))
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      connectLanguageModel,
      onLanguageModelChanged: vi.fn(() => () => {})
    }

    const body = await renderPage(initialStatus)

    const openaiCard = findNode(
      container,
      (n) => hasClass(n, 'mgr-list-card') && getAttr(n, 'aria-label') === 'OpenAI'
    )!
    await clickNode(openaiCard)

    const form = findNode(container, (n) => isTag(n, 'form'))!
    await submitForm(form)

    // Validation error stays inline inside modal; no floating toast
    const modalError = findNode(container, (n) => hasClass(n, 'ai-error-container'))
    expect(modalError).not.toBeNull()
    expect(getNodeText(modalError)).toContain('Please enter an API key')
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)

    // Enter API key and submit
    const keyInput = findNode(container, (n) => getAttr(n, 'id') === 'ai-key-openai')!
    await act(async () => {
      const props = getProps(keyInput)
      ;(props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'sk-valid-key' }
      })
    })
    await submitForm(form)
    await act(async () => {
      await Promise.resolve()
    })

    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    const toast = findNode(body, (n) => hasClass(n, 'toast'))
    expect(toast).not.toBeNull()
    expect(hasClass(toast!, 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toast!, (n) => hasClass(n, 'toast-message')))).toBe(
      'Successfully connected to "OpenAI - gpt-5.4-nano"'
    )

    act(() => {
      vi.advanceTimersByTime(2999)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast'))!, 'toast-closing')).toBe(false)
    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast'))!, 'toast-closing')).toBe(true)
  })

  it('shows "Switched to <fallback>" or "Disconnected <name>" toast when disconnecting from modal', async () => {
    const withFallback = makeStatus({
      provider: 'openai',
      connected: true,
      model: 'gpt-5.4-nano',
      providers: {
        ...DEFAULT_LANGUAGE_MODEL_STATUS.providers,
        openai: {
          provider: 'openai',
          connected: true,
          model: 'gpt-5.4-nano',
          maskedKey: 'sk-...1111',
          hasSavedKey: true
        },
        groq: {
          provider: 'groq',
          connected: true,
          model: 'openai/gpt-oss-20b',
          maskedKey: 'gsk_...2222',
          hasSavedKey: true
        }
      }
    })
    const afterFallbackDisconnect = makeStatus({
      provider: 'groq',
      connected: true,
      model: 'openai/gpt-oss-20b',
      providers: {
        ...DEFAULT_LANGUAGE_MODEL_STATUS.providers,
        groq: {
          provider: 'groq',
          connected: true,
          model: 'openai/gpt-oss-20b',
          maskedKey: 'gsk_...2222',
          hasSavedKey: true
        }
      }
    })
    const afterFinalDisconnect = makeStatus({
      provider: 'groq',
      connected: false,
      model: 'openai/gpt-oss-20b'
    })

    // Note: main-process disconnect() returns { ok: true, status } with no message field
    const disconnectLanguageModel = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: afterFallbackDisconnect })
      .mockResolvedValueOnce({ ok: true, status: afterFinalDisconnect })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      disconnectLanguageModel,
      onLanguageModelChanged: vi.fn(() => () => {})
    }

    const body = await renderPage(withFallback)

    // 1. Disconnect active OpenAI with Groq fallback
    const openaiGear = findNode(
      container,
      (n) =>
        isTag(n, 'button') &&
        getAttr(n, 'aria-label') === 'Configure OpenAI language model settings'
    )!
    await clickNode(openaiGear)
    const disconnectBtn1 = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Disconnect'
    )!
    await clickNode(disconnectBtn1)
    const confirmBtn1 = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Disconnect'
    )!
    await clickNode(confirmBtn1)
    await act(async () => {
      await Promise.resolve()
    })

    let toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(1)
    expect(hasClass(toasts[0], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[0], (n) => hasClass(n, 'toast-message')))).toBe(
      'Switched to Groq'
    )

    // 2. Disconnect last active provider (Groq) without fallback
    const groqGear = findNode(
      container,
      (n) =>
        isTag(n, 'button') &&
        getAttr(n, 'aria-label') === 'Configure Groq language model settings'
    )!
    await clickNode(groqGear)
    const disconnectBtn2 = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Disconnect'
    )!
    await clickNode(disconnectBtn2)
    const confirmBtn2 = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Disconnect'
    )!
    await clickNode(confirmBtn2)
    await act(async () => {
      await Promise.resolve()
    })

    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(2)
    expect(hasClass(toasts[1], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[1], (n) => hasClass(n, 'toast-message')))).toBe(
      'Disconnected Groq'
    )
  })
})
