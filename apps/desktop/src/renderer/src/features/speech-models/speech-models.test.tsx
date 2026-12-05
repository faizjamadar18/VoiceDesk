// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KestrelApi, SpeechProviderStatus } from '../../../../shared/types'
import { ToastProvider } from '../../components/Toast'
import { DEFAULT_SPEECH_STATUS, SpeechModelsPage } from './SpeechModelsPage'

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

function makeStatus(overrides: Partial<SpeechProviderStatus> = {}): SpeechProviderStatus {
  return {
    ...DEFAULT_SPEECH_STATUS,
    whisper: {
      ...DEFAULT_SPEECH_STATUS.whisper
    },
    cloud: {
      ...DEFAULT_SPEECH_STATUS.cloud
    },
    ...overrides
  }
}

describe('SpeechModelsPage floating toasts', () => {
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

  async function renderPage(initialStatus?: SpeechProviderStatus): Promise<MockDomNode> {
    await act(async () => {
      root.render(
        createElement(ToastProvider, {
          portal: false,
          children: createElement(SpeechModelsPage, { initialStatus, portal: false })
        })
      )
    })
    await act(async () => {
      await Promise.resolve()
    })
    return (minDocument as unknown as { body: MockDomNode }).body
  }

  it('shows error toast when loading speech status fails and renders no page-level error banner', async () => {
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSpeechStatus: vi.fn(async () => {
        throw new Error('Speech load error')
      }),
      onSpeechStatusChanged: vi.fn(() => () => {})
    }

    const body = await renderPage()

    expect(findNode(container, (n) => hasClass(n, 'ai-error-container'))).toBeNull()
    const toast = findNode(body, (n) => hasClass(n, 'toast'))
    expect(toast).not.toBeNull()
    expect(hasClass(toast!, 'toast-error')).toBe(true)
    expect(getNodeText(findNode(toast!, (n) => hasClass(n, 'toast-message')))).toBe(
      'Speech load error'
    )

    act(() => {
      vi.advanceTimersByTime(4000)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast'))!, 'toast-closing')).toBe(true)
  })

  it('shows success toast on select/delete and error toast on action failures while keeping LocalSpeechCard error inline', async () => {
    const parakeetDownloaded = makeStatus({
      activeModelId: 'tiny.en',
      parakeet: { ...DEFAULT_SPEECH_STATUS.parakeet, downloaded: true },
      whisper: {
        ...DEFAULT_SPEECH_STATUS.whisper,
        'tiny.en': {
          ...DEFAULT_SPEECH_STATUS.whisper['tiny.en'],
          downloaded: true
        },
        'base.en': {
          ...DEFAULT_SPEECH_STATUS.whisper['base.en'],
          error: 'Checksum mismatch'
        }
      },
      nemotron: {
        ...DEFAULT_SPEECH_STATUS.nemotron,
        downloading: true,
        progress: 45
      }
    })
    const parakeetSelected = makeStatus({
      ...parakeetDownloaded,
      activeModelId: 'parakeet-tdt-0.6b-v2'
    })
    const afterDelete = makeStatus({
      ...parakeetDownloaded,
      activeModelId: 'tiny.en',
      parakeet: { ...DEFAULT_SPEECH_STATUS.parakeet, downloaded: false }
    })

    const selectSpeechModel = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: parakeetSelected })
      .mockResolvedValueOnce({ ok: false, status: parakeetSelected, error: 'Select failed' })
    const startLocalSpeechDownload = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: parakeetSelected,
      error: 'Download start failed'
    })
    const cancelLocalSpeechDownload = vi.fn().mockRejectedValueOnce(new Error('Cancel failed'))
    const deleteLocalSpeechModel = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: parakeetSelected, error: 'Delete failed' })
      .mockResolvedValueOnce({ ok: true, status: afterDelete })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      selectSpeechModel,
      startLocalSpeechDownload,
      cancelLocalSpeechDownload,
      deleteLocalSpeechModel,
      onSpeechStatusChanged: vi.fn(() => () => {}),
      onLocalSpeechDownloadProgress: vi.fn(() => () => {}),
      onLocalSpeechDownloadComplete: vi.fn(() => () => {}),
      onLocalSpeechDownloadError: vi.fn(() => () => {})
    }

    const body = await renderPage(parakeetDownloaded)

    // LocalSpeechCard inline error remains inside the Base card wrapper
    const baseWrapper = findAllNodes(container, (n) => hasClass(n, 'mgr-list-card-wrapper')).find(
      (w) => getNodeText(w).includes('Base')
    )!
    expect(findNode(baseWrapper, (n) => hasClass(n, 'ai-error-container'))).not.toBeNull()
    expect(getNodeText(findNode(baseWrapper, (n) => hasClass(n, 'ai-error-container')))).toContain(
      'Checksum mismatch'
    )

    // 1. Select Parakeet V2 -> success toast (2000ms)
    const parakeetCard = findNode(
      container,
      (n) => hasClass(n, 'mgr-list-card') && getAttr(n, 'aria-label') === 'Parakeet V2'
    )!
    await clickNode(parakeetCard)
    await act(async () => {
      await Promise.resolve()
    })

    let toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(1)
    expect(hasClass(toasts[0], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[0], (n) => hasClass(n, 'toast-message')))).toBe(
      'Switched to Parakeet V2'
    )

    // 2. Select failure -> error toast
    const tinyCard = findNode(
      container,
      (n) => hasClass(n, 'mgr-list-card') && getAttr(n, 'aria-label') === 'Tiny'
    )!
    await clickNode(tinyCard)
    await act(async () => {
      await Promise.resolve()
    })
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(hasClass(toasts[1], 'toast-error')).toBe(true)
    expect(getNodeText(findNode(toasts[1], (n) => hasClass(n, 'toast-message')))).toBe(
      'Select failed'
    )

    // 3. Start download failure -> error toast
    const smallCard = findNode(
      container,
      (n) => hasClass(n, 'mgr-list-card') && getAttr(n, 'aria-label') === 'Small'
    )!
    await clickNode(smallCard)
    await act(async () => {
      await Promise.resolve()
    })
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(hasClass(toasts[2], 'toast-error')).toBe(true)
    expect(getNodeText(findNode(toasts[2], (n) => hasClass(n, 'toast-message')))).toBe(
      'Download start failed'
    )

    // 4. Cancel download failure -> error toast
    const cancelDownloadBtn = findNode(container, (n) => hasClass(n, 'mgr-dl-cancel'))!
    await clickNode(cancelDownloadBtn)
    await act(async () => {
      await Promise.resolve()
    })
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(hasClass(toasts[3], 'toast-error')).toBe(true)
    expect(getNodeText(findNode(toasts[3], (n) => hasClass(n, 'toast-message')))).toBe(
      'Cancel failed'
    )

    // 5. Delete failure -> error toast, then delete success -> success toast
    const deleteBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Delete Parakeet V2'
    )!
    await clickNode(deleteBtn)
    const confirmDeleteBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Confirm Delete'
    )!
    await clickNode(confirmDeleteBtn)
    await act(async () => {
      await Promise.resolve()
    })
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(hasClass(toasts[4], 'toast-error')).toBe(true)
    expect(getNodeText(findNode(toasts[4], (n) => hasClass(n, 'toast-message')))).toBe(
      'Delete failed'
    )

    await clickNode(confirmDeleteBtn)
    await act(async () => {
      await Promise.resolve()
    })
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(hasClass(toasts[5], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[5], (n) => hasClass(n, 'toast-message')))).toBe(
      'Deleted Parakeet V2'
    )

    // Ensure no page-level error banner was added inside .apps-card directly
    const appsCard = findNode(container, (n) => hasClass(n, 'apps-card'))!
    const topLevelErrorBanner = (appsCard.childNodes ?? []).find((n) =>
      hasClass(n, 'ai-error-container')
    )
    expect(topLevelErrorBanner).toBeUndefined()
  })

  it('shows connect and disconnect toasts for CloudSpeechConfigModal while keeping modal validation errors inline', async () => {
    const initialStatus = makeStatus({
      activeModelId: 'parakeet-tdt-0.6b-v2',
      parakeet: { ...DEFAULT_SPEECH_STATUS.parakeet, downloaded: true }
    })
    const groqConnected = makeStatus({
      ...initialStatus,
      activeModelId: 'whisper-large-v3-turbo-groq',
      cloud: {
        ...initialStatus.cloud,
        'whisper-large-v3-turbo-groq': {
          configured: true,
          maskedKey: 'gsk_...9999',
          hasReusableKey: false
        }
      }
    })
    const afterFallbackDisconnect = makeStatus({
      ...initialStatus,
      activeModelId: 'parakeet-tdt-0.6b-v2'
    })

    const saveCloudSpeechKey = vi.fn(async () => ({ ok: true, status: groqConnected }))
    const disconnectSpeechProvider = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, status: afterFallbackDisconnect })
      .mockResolvedValueOnce({ ok: true, status: DEFAULT_SPEECH_STATUS })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      saveCloudSpeechKey,
      disconnectSpeechProvider,
      onSpeechStatusChanged: vi.fn(() => () => {})
    }

    const body = await renderPage(initialStatus)

    // Open Groq Whisper Large v3 Turbo modal
    const groqCard = findNode(
      container,
      (n) =>
        hasClass(n, 'mgr-list-card') &&
        getAttr(n, 'aria-label') === 'Groq Whisper Large v3 Turbo'
    )!
    await clickNode(groqCard)

    // Empty API key -> inline modal error, no toast
    const form = findNode(container, (n) => isTag(n, 'form'))!
    await submitForm(form)
    expect(findNode(container, (n) => hasClass(n, 'ai-error-container'))).not.toBeNull()
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)

    // Save API key -> success toast (3000ms)
    const keyInput = findNode(
      container,
      (n) => getAttr(n, 'id') === 'groq-speech-key-whisper-large-v3-turbo-groq'
    )!
    await act(async () => {
      const props = getProps(keyInput)
      ;(props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'gsk_valid' }
      })
    })
    await submitForm(form)
    await act(async () => {
      await Promise.resolve()
    })

    let toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(1)
    expect(hasClass(toasts[0], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[0], (n) => hasClass(n, 'toast-message')))).toBe(
      'Successfully connected to "Groq Whisper Large v3 Turbo"'
    )

    // Disconnect active Groq with Parakeet fallback -> "Switched to Parakeet V2"
    const gearBtn = findNode(
      container,
      (n) =>
        isTag(n, 'button') &&
        getAttr(n, 'aria-label') === 'Configure Groq Whisper Large v3 Turbo'
    )!
    await clickNode(gearBtn)
    await clickNode(
      findNode(container, (n) => isTag(n, 'button') && getNodeText(n) === 'Disconnect')!
    )
    await clickNode(
      findNode(container, (n) => isTag(n, 'button') && getNodeText(n) === 'Confirm Disconnect')!
    )
    await act(async () => {
      await Promise.resolve()
    })

    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(2)
    expect(hasClass(toasts[1], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[1], (n) => hasClass(n, 'toast-message')))).toBe(
      'Switched to Parakeet V2'
    )
  })

  it('shows connect and disconnect toasts for CustomSpeechServerModal', async () => {
    const customConnected = makeStatus({
      activeModelId: 'custom-server',
      customServer: {
        configured: true,
        baseUrl: 'http://127.0.0.1:8080',
        model: 'whisper-1',
        hasApiKey: false,
        maskedKey: null
      }
    })
    const testAndSaveCustomSpeechServer = vi.fn(async () => ({
      ok: true,
      status: customConnected
    }))
    const disconnectSpeechProvider = vi.fn(async () => ({
      ok: true,
      status: DEFAULT_SPEECH_STATUS
    }))

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      testAndSaveCustomSpeechServer,
      disconnectSpeechProvider,
      onSpeechStatusChanged: vi.fn(() => () => {})
    }

    const body = await renderPage(DEFAULT_SPEECH_STATUS)

    const customCard = findNode(
      container,
      (n) =>
        hasClass(n, 'mgr-list-card') &&
        getAttr(n, 'aria-label') === 'Local / Self-hosted Custom Server'
    )!
    await clickNode(customCard)

    const urlInput = findNode(container, (n) => getAttr(n, 'id') === 'custom-speech-server-url')!
    await act(async () => {
      const props = getProps(urlInput)
      ;(props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'http://127.0.0.1:8080' }
      })
    })
    await submitForm(findNode(container, (n) => isTag(n, 'form'))!)
    await act(async () => {
      await Promise.resolve()
    })

    let toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(1)
    expect(hasClass(toasts[0], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[0], (n) => hasClass(n, 'toast-message')))).toBe(
      'Successfully connected to "Custom Server"'
    )

    // Disconnect without fallback -> "Disconnected Custom Server"
    const gearBtn = findNode(
      container,
      (n) =>
        isTag(n, 'button') &&
        getAttr(n, 'aria-label') === 'Configure Local / Self-hosted Custom Server'
    )!
    await clickNode(gearBtn)
    await clickNode(
      findNode(container, (n) => isTag(n, 'button') && getNodeText(n) === 'Disconnect')!
    )
    await clickNode(
      findNode(container, (n) => isTag(n, 'button') && getNodeText(n) === 'Confirm Disconnect')!
    )
    await act(async () => {
      await Promise.resolve()
    })

    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(2)
    expect(hasClass(toasts[1], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[1], (n) => hasClass(n, 'toast-message')))).toBe(
      'Disconnected Custom Server'
    )
  })
})
