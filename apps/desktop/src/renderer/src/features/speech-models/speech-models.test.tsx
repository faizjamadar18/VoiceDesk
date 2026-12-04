// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  CLOUD_BYOK_SPEECH_MODEL_IDS,
  CLOUD_SPEECH_PROVIDER_CATALOG,
  isCloudByokSpeechModelId,
  type CloudByokSpeechModelId,
  type CloudSpeechProviderStatusEntry,
  type DisconnectSpeechProviderInput,
  type KestrelApi,
  type LocalSpeechDownloadCompletePayload,
  type LocalSpeechDownloadErrorPayload,
  type LocalSpeechDownloadProgressPayload,
  type LocalSpeechModelId,
  type LocalSpeechModelStatus,
  type OpenRouterSttModelOption,
  type ParakeetDownloadCompletePayload,
  type ParakeetDownloadErrorPayload,
  type ParakeetDownloadProgressPayload,
  type SaveCloudSpeechKeyInput,
  type SaveCustomSpeechServerInput,
  type SaveDeepgramSpeechKeyInput,
  type SaveGroqSpeechKeyInput,
  type SpeechActionResult,
  type SpeechModelId,
  type SpeechProviderStatus
} from '../../../../shared/types'
import { DEFAULT_SPEECH_STATUS, SpeechModelsPage } from './SpeechModelsPage'

interface MockDomNode {
  childNodes?: MockDomNode[]
  nodeName?: string
  tagName?: string
  textContent?: string
  data?: string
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
    throw new Error(`Button with text "${text}" not found in: ${getNodeText(root)}`)
  }
  return btn
}

async function clickNode(node: MockDomNode): Promise<void> {
  const props = getProps(node)
  const onClick = props?.onClick
  if (typeof onClick === 'function') {
    await act(async () => {
      ;(onClick as (e: { stopPropagation: () => void }) => void)({
        stopPropagation: () => {}
      })
    })
  }
}

async function changeInput(node: MockDomNode, value: string): Promise<void> {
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
  if (!form) {
    throw new Error('Form not found')
  }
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

function buildDefaultCloudStatus(): Record<
  CloudByokSpeechModelId,
  CloudSpeechProviderStatusEntry
> {
  const cloud = {} as Record<CloudByokSpeechModelId, CloudSpeechProviderStatusEntry>
  for (const id of CLOUD_BYOK_SPEECH_MODEL_IDS) {
    const defaultModel = CLOUD_SPEECH_PROVIDER_CATALOG[id].defaultModel
    cloud[id] = {
      configured: false,
      maskedKey: null,
      hasReusableKey: false,
      ...(defaultModel ? { model: defaultModel } : {})
    }
  }
  return cloud
}

function mockMaskedKeyForCloudModel(modelId: CloudByokSpeechModelId): string {
  if (modelId === 'whisper-large-v3-turbo-groq' || modelId === 'whisper-large-v3-groq') {
    return 'gsk_••••1234'
  }
  if (modelId === 'nova-2-deepgram' || modelId === 'nova-3-deepgram') {
    return 'dg_••••1234'
  }
  if (modelId === 'saaras-v3-sarvam') return 'sarv••••1234'
  if (modelId === 'openai-transcribe') return 'sk-o••••1234'
  if (modelId === 'gemini-transcribe') return 'AIza••••1234'
  return 'sk-r••••1234'
}

function cloneStatus(overrides: Partial<SpeechProviderStatus> = {}): SpeechProviderStatus {
  const defaultCloud = buildDefaultCloudStatus()
  const baseCloud = (DEFAULT_SPEECH_STATUS as Partial<SpeechProviderStatus>).cloud
  const cloud = {} as Record<CloudByokSpeechModelId, CloudSpeechProviderStatusEntry>

  for (const id of CLOUD_BYOK_SPEECH_MODEL_IDS) {
    cloud[id] = {
      ...defaultCloud[id],
      ...baseCloud?.[id],
      ...overrides.cloud?.[id]
    }
  }

  if (overrides.groqTurbo && !overrides.cloud?.['whisper-large-v3-turbo-groq']) {
    cloud['whisper-large-v3-turbo-groq'] = {
      ...cloud['whisper-large-v3-turbo-groq'],
      ...overrides.groqTurbo
    }
  }
  if (overrides.groqV3 && !overrides.cloud?.['whisper-large-v3-groq']) {
    cloud['whisper-large-v3-groq'] = {
      ...cloud['whisper-large-v3-groq'],
      ...overrides.groqV3
    }
  }
  if (overrides.deepgramNova2 && !overrides.cloud?.['nova-2-deepgram']) {
    cloud['nova-2-deepgram'] = {
      ...cloud['nova-2-deepgram'],
      ...overrides.deepgramNova2
    }
  }
  if (overrides.deepgramNova3 && !overrides.cloud?.['nova-3-deepgram']) {
    cloud['nova-3-deepgram'] = {
      ...cloud['nova-3-deepgram'],
      ...overrides.deepgramNova3
    }
  }
  if (overrides.hasReusableGroqKey !== undefined) {
    if (!overrides.cloud?.['whisper-large-v3-turbo-groq']) {
      cloud['whisper-large-v3-turbo-groq'].hasReusableKey = overrides.hasReusableGroqKey
    }
    if (!overrides.cloud?.['whisper-large-v3-groq']) {
      cloud['whisper-large-v3-groq'].hasReusableKey = overrides.hasReusableGroqKey
    }
  }
  if (overrides.hasReusableDeepgramKey !== undefined) {
    if (!overrides.cloud?.['nova-2-deepgram']) {
      cloud['nova-2-deepgram'].hasReusableKey = overrides.hasReusableDeepgramKey
    }
    if (!overrides.cloud?.['nova-3-deepgram']) {
      cloud['nova-3-deepgram'].hasReusableKey = overrides.hasReusableDeepgramKey
    }
  }

  return {
    ...DEFAULT_SPEECH_STATUS,
    ...overrides,
    cloud,
    parakeet: {
      ...DEFAULT_SPEECH_STATUS.parakeet,
      ...overrides.parakeet
    },
    nemotron: {
      ...DEFAULT_SPEECH_STATUS.nemotron,
      ...overrides.nemotron
    },
    whisper: {
      'tiny.en': {
        ...DEFAULT_SPEECH_STATUS.whisper['tiny.en'],
        ...overrides.whisper?.['tiny.en']
      },
      'base.en': {
        ...DEFAULT_SPEECH_STATUS.whisper['base.en'],
        ...overrides.whisper?.['base.en']
      },
      'small.en': {
        ...DEFAULT_SPEECH_STATUS.whisper['small.en'],
        ...overrides.whisper?.['small.en']
      },
      'medium.en': {
        ...DEFAULT_SPEECH_STATUS.whisper['medium.en'],
        ...overrides.whisper?.['medium.en']
      }
    },
    groqTurbo: {
      configured: cloud['whisper-large-v3-turbo-groq'].configured,
      maskedKey: cloud['whisper-large-v3-turbo-groq'].maskedKey
    },
    groqV3: {
      configured: cloud['whisper-large-v3-groq'].configured,
      maskedKey: cloud['whisper-large-v3-groq'].maskedKey
    },
    deepgramNova2: {
      configured: cloud['nova-2-deepgram'].configured,
      maskedKey: cloud['nova-2-deepgram'].maskedKey
    },
    deepgramNova3: {
      configured: cloud['nova-3-deepgram'].configured,
      maskedKey: cloud['nova-3-deepgram'].maskedKey
    },
    hasReusableGroqKey:
      overrides.hasReusableGroqKey ??
      (cloud['whisper-large-v3-turbo-groq'].hasReusableKey ||
        cloud['whisper-large-v3-groq'].hasReusableKey),
    hasReusableDeepgramKey:
      overrides.hasReusableDeepgramKey ??
      (cloud['nova-2-deepgram'].hasReusableKey || cloud['nova-3-deepgram'].hasReusableKey),
    customServer: {
      ...DEFAULT_SPEECH_STATUS.customServer,
      ...overrides.customServer
    }
  }
}

interface SpeechMockRig {
  api: Partial<KestrelApi>
  saveCloudSpeechKey: ReturnType<
    typeof vi.fn<(input: SaveCloudSpeechKeyInput) => Promise<SpeechActionResult>>
  >
  fetchOpenRouterSpeechModels: ReturnType<
    typeof vi.fn<(forceRefresh?: boolean) => Promise<OpenRouterSttModelOption[]>>
  >
  saveGroqSpeechKey: ReturnType<typeof vi.fn<(input: SaveGroqSpeechKeyInput) => Promise<SpeechActionResult>>>
  saveDeepgramSpeechKey: ReturnType<typeof vi.fn<(input: SaveDeepgramSpeechKeyInput) => Promise<SpeechActionResult>>>
  testAndSaveCustomSpeechServer: ReturnType<typeof vi.fn<(input: SaveCustomSpeechServerInput) => Promise<SpeechActionResult>>>
  selectSpeechModel: ReturnType<typeof vi.fn<(modelId: SpeechModelId) => Promise<SpeechActionResult>>>
  disconnectSpeechProvider: ReturnType<typeof vi.fn<(input: DisconnectSpeechProviderInput) => Promise<SpeechActionResult>>>
  startParakeetDownload: ReturnType<typeof vi.fn<() => Promise<SpeechActionResult>>>
  cancelParakeetDownload: ReturnType<typeof vi.fn<() => Promise<SpeechActionResult>>>
  deleteParakeetModel: ReturnType<typeof vi.fn<() => Promise<SpeechActionResult>>>
  startLocalSpeechDownload: ReturnType<typeof vi.fn<(modelId: LocalSpeechModelId) => Promise<SpeechActionResult>>>
  cancelLocalSpeechDownload: ReturnType<typeof vi.fn<(modelId: LocalSpeechModelId) => Promise<SpeechActionResult>>>
  deleteLocalSpeechModel: ReturnType<typeof vi.fn<(modelId: LocalSpeechModelId) => Promise<SpeechActionResult>>>
  emitProgress: (payload: ParakeetDownloadProgressPayload) => Promise<void>
  emitComplete: (payload: ParakeetDownloadCompletePayload) => Promise<void>
  emitError: (payload: ParakeetDownloadErrorPayload) => Promise<void>
  emitLocalProgress: (payload: LocalSpeechDownloadProgressPayload) => Promise<void>
  emitLocalComplete: (payload: LocalSpeechDownloadCompletePayload) => Promise<void>
  emitLocalError: (payload: LocalSpeechDownloadErrorPayload) => Promise<void>
}

function createSpeechMock(initial: SpeechProviderStatus): SpeechMockRig {
  let latestStatus = cloneStatus(initial)
  let progressCb: ((payload: ParakeetDownloadProgressPayload) => void) | null = null
  let completeCb: ((payload: ParakeetDownloadCompletePayload) => void) | null = null
  let errorCb: ((payload: ParakeetDownloadErrorPayload) => void) | null = null
  let localProgressCb: ((payload: LocalSpeechDownloadProgressPayload) => void) | null = null
  let localCompleteCb: ((payload: LocalSpeechDownloadCompletePayload) => void) | null = null
  let localErrorCb: ((payload: LocalSpeechDownloadErrorPayload) => void) | null = null

  const applyCloudSave = (
    modelId: CloudByokSpeechModelId,
    modelOverride?: string,
    activate = true
  ): SpeechProviderStatus => {
    const existing = latestStatus.cloud[modelId]
    const defaultModel = CLOUD_SPEECH_PROVIDER_CATALOG[modelId].defaultModel
    const resolvedModel = modelOverride?.trim() || existing.model || defaultModel
    const maskedKey = existing.maskedKey ?? mockMaskedKeyForCloudModel(modelId)

    const nextCloud: Record<CloudByokSpeechModelId, CloudSpeechProviderStatusEntry> = {
      ...latestStatus.cloud,
      [modelId]: {
        ...existing,
        configured: true,
        maskedKey,
        ...(resolvedModel ? { model: resolvedModel } : {})
      }
    }

    const isGroq = modelId === 'whisper-large-v3-turbo-groq' || modelId === 'whisper-large-v3-groq'
    const isDeepgram = modelId === 'nova-2-deepgram' || modelId === 'nova-3-deepgram'
    if (isGroq) {
      nextCloud['whisper-large-v3-turbo-groq'].hasReusableKey = true
      nextCloud['whisper-large-v3-groq'].hasReusableKey = true
    }
    if (isDeepgram) {
      nextCloud['nova-2-deepgram'].hasReusableKey = true
      nextCloud['nova-3-deepgram'].hasReusableKey = true
    }

    latestStatus = cloneStatus({
      ...latestStatus,
      activeModelId: activate ? modelId : latestStatus.activeModelId,
      cloud: nextCloud,
      hasReusableGroqKey: isGroq ? true : latestStatus.hasReusableGroqKey,
      hasReusableDeepgramKey: isDeepgram ? true : latestStatus.hasReusableDeepgramKey
    })
    return latestStatus
  }

  const saveCloudSpeechKey = vi.fn(
    async (input: SaveCloudSpeechKeyInput): Promise<SpeechActionResult> => {
      const next = applyCloudSave(input.modelId, input.model, input.activate !== false)
      return { ok: true, status: next }
    }
  )

  const fetchOpenRouterSpeechModels = vi.fn(
    async (): Promise<OpenRouterSttModelOption[]> => [
      { value: 'microsoft/mai-transcribe-2', label: 'MicrosoftAI: MAI-Transcribe 2' },
      { value: 'openai/whisper-large-v3', label: 'OpenAI: Whisper Large V3' },
      { value: 'deepgram/nova-3', label: 'Deepgram: Nova-3' }
    ]
  )

  const saveGroqSpeechKey = vi.fn(async (input: SaveGroqSpeechKeyInput): Promise<SpeechActionResult> => {
    const next = applyCloudSave(input.modelId, undefined, input.activate !== false)
    return { ok: true, status: next }
  })

  const saveDeepgramSpeechKey = vi.fn(
    async (input: SaveDeepgramSpeechKeyInput): Promise<SpeechActionResult> => {
      const next = applyCloudSave(input.modelId, undefined, input.activate !== false)
      return { ok: true, status: next }
    }
  )

  const testAndSaveCustomSpeechServer = vi.fn(
    async (input: SaveCustomSpeechServerInput): Promise<SpeechActionResult> => {
      latestStatus = cloneStatus({
        ...latestStatus,
        activeModelId: 'custom-server',
        customServer: {
          configured: true,
          baseUrl: input.baseUrl,
          model: input.model,
          hasApiKey: Boolean(input.apiKey),
          maskedKey: input.apiKey ? 'sk-c••••9999' : null
        }
      })
      return { ok: true, status: latestStatus }
    }
  )

  const selectSpeechModel = vi.fn(async (modelId: SpeechModelId): Promise<SpeechActionResult> => {
    latestStatus = cloneStatus({ ...latestStatus, activeModelId: modelId })
    return { ok: true, status: latestStatus }
  })

  const disconnectSpeechProvider = vi.fn(
    async (input: DisconnectSpeechProviderInput): Promise<SpeechActionResult> => {
      const nextCloud = { ...latestStatus.cloud }
      if (isCloudByokSpeechModelId(input.modelId)) {
        const defaultModel = CLOUD_SPEECH_PROVIDER_CATALOG[input.modelId].defaultModel
        nextCloud[input.modelId] = {
          configured: false,
          maskedKey: null,
          hasReusableKey: latestStatus.cloud[input.modelId]?.hasReusableKey ?? false,
          ...(defaultModel ? { model: defaultModel } : {})
        }
      }
      latestStatus = cloneStatus({
        ...latestStatus,
        activeModelId:
          latestStatus.activeModelId === input.modelId || input.fallbackModelId !== undefined
            ? (input.fallbackModelId ?? null)
            : latestStatus.activeModelId,
        cloud: nextCloud,
        customServer:
          input.modelId === 'custom-server'
            ? { ...DEFAULT_SPEECH_STATUS.customServer }
            : latestStatus.customServer
      })
      return { ok: true, status: latestStatus }
    }
  )

  const startParakeetDownload = vi.fn(async (): Promise<SpeechActionResult> => ({
    ok: true,
    status: cloneStatus({
      ...initial,
      parakeet: {
        ...initial.parakeet,
        downloading: true,
        progress: 0,
        downloadedMB: '0.0',
        error: null
      }
    })
  }))

  const cancelParakeetDownload = vi.fn(async (): Promise<SpeechActionResult> => ({
    ok: true,
    status: cloneStatus({
      ...initial,
      parakeet: {
        ...initial.parakeet,
        downloading: false,
        progress: 0,
        error: null
      }
    })
  }))

  const deleteParakeetModel = vi.fn(async (): Promise<SpeechActionResult> => ({
    ok: true,
    status: cloneStatus({
      ...initial,
      activeModelId: initial.activeModelId === 'parakeet-tdt-0.6b-v2' ? null : initial.activeModelId,
      parakeet: {
        ...initial.parakeet,
        downloaded: false,
        downloading: false,
        progress: 0
      }
    })
  }))

  const updateLocalMockStatus = (
    base: SpeechProviderStatus,
    modelId: LocalSpeechModelId,
    patch: Partial<LocalSpeechModelStatus>,
    activeModelId = base.activeModelId
  ): SpeechProviderStatus => {
    if (modelId === 'parakeet-tdt-0.6b-v2') {
      return cloneStatus({ ...base, activeModelId, parakeet: { ...base.parakeet, ...patch } })
    }
    if (modelId === 'nemotron-streaming-en') {
      return cloneStatus({ ...base, activeModelId, nemotron: { ...base.nemotron, ...patch } })
    }
    return cloneStatus({
      ...base,
      activeModelId,
      whisper: {
        ...base.whisper,
        [modelId]: { ...base.whisper[modelId], ...patch }
      }
    })
  }

  const startLocalSpeechDownload = vi.fn(
    async (modelId: LocalSpeechModelId): Promise<SpeechActionResult> => {
      if (modelId === 'parakeet-tdt-0.6b-v2') {
        return startParakeetDownload()
      }
      latestStatus = updateLocalMockStatus(latestStatus, modelId, {
        downloading: true,
        progress: 0,
        downloadedMB: '0.0',
        error: null
      })
      return { ok: true, status: latestStatus }
    }
  )

  const cancelLocalSpeechDownload = vi.fn(
    async (modelId: LocalSpeechModelId): Promise<SpeechActionResult> => {
      if (modelId === 'parakeet-tdt-0.6b-v2') {
        return cancelParakeetDownload()
      }
      latestStatus = updateLocalMockStatus(latestStatus, modelId, {
        downloading: false,
        progress: 0,
        error: null
      })
      return { ok: true, status: latestStatus }
    }
  )

  const deleteLocalSpeechModel = vi.fn(
    async (modelId: LocalSpeechModelId): Promise<SpeechActionResult> => {
      if (modelId === 'parakeet-tdt-0.6b-v2') {
        return deleteParakeetModel()
      }
      latestStatus = updateLocalMockStatus(
        latestStatus,
        modelId,
        {
          downloaded: false,
          downloading: false,
          progress: 0
        },
        latestStatus.activeModelId === modelId ? null : latestStatus.activeModelId
      )
      return { ok: true, status: latestStatus }
    }
  )

  const api: Partial<KestrelApi> = {
    getSpeechStatus: vi.fn(async () => initial),
    saveCloudSpeechKey,
    fetchOpenRouterSpeechModels,
    saveGroqSpeechKey,
    saveDeepgramSpeechKey,
    testAndSaveCustomSpeechServer,
    selectSpeechModel,
    disconnectSpeechProvider,
    onSpeechStatusChanged: vi.fn(() => () => {}),
    startParakeetDownload,
    cancelParakeetDownload,
    deleteParakeetModel,
    onParakeetDownloadProgress: vi.fn((cb) => {
      progressCb = cb
      return () => {
        progressCb = null
      }
    }),
    onParakeetDownloadComplete: vi.fn((cb) => {
      completeCb = cb
      return () => {
        completeCb = null
      }
    }),
    onParakeetDownloadError: vi.fn((cb) => {
      errorCb = cb
      return () => {
        errorCb = null
      }
    }),
    startLocalSpeechDownload,
    cancelLocalSpeechDownload,
    deleteLocalSpeechModel,
    onLocalSpeechDownloadProgress: vi.fn((cb) => {
      localProgressCb = cb
      return () => {
        localProgressCb = null
      }
    }),
    onLocalSpeechDownloadComplete: vi.fn((cb) => {
      localCompleteCb = cb
      return () => {
        localCompleteCb = null
      }
    }),
    onLocalSpeechDownloadError: vi.fn((cb) => {
      localErrorCb = cb
      return () => {
        localErrorCb = null
      }
    })
  }

  ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = api

  return {
    api,
    saveCloudSpeechKey,
    fetchOpenRouterSpeechModels,
    saveGroqSpeechKey,
    saveDeepgramSpeechKey,
    testAndSaveCustomSpeechServer,
    selectSpeechModel,
    disconnectSpeechProvider,
    startParakeetDownload,
    cancelParakeetDownload,
    deleteParakeetModel,
    startLocalSpeechDownload,
    cancelLocalSpeechDownload,
    deleteLocalSpeechModel,
    emitProgress: async (payload) => {
      await act(async () => {
        progressCb?.(payload)
        localProgressCb?.(payload)
      })
    },
    emitComplete: async (payload) => {
      latestStatus = cloneStatus(payload.status)
      await act(async () => {
        completeCb?.(payload)
        localCompleteCb?.(payload)
      })
    },
    emitError: async (payload) => {
      latestStatus = cloneStatus(payload.status)
      await act(async () => {
        errorCb?.(payload)
        localErrorCb?.(payload)
      })
    },
    emitLocalProgress: async (payload) => {
      await act(async () => {
        localProgressCb?.(payload)
      })
    },
    emitLocalComplete: async (payload) => {
      latestStatus = cloneStatus(payload.status)
      await act(async () => {
        localCompleteCb?.(payload)
      })
    },
    emitLocalError: async (payload) => {
      latestStatus = cloneStatus(payload.status)
      await act(async () => {
        localErrorCb?.(payload)
      })
    }
  }
}

describe('SpeechModelsPage interactive flows', () => {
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

  async function renderPage(initial?: SpeechProviderStatus): Promise<void> {
    await act(async () => {
      root.render(createElement(SpeechModelsPage, { initialStatus: initial, isDarkMode: true, portal: false }))
    })
    // Allow initial mount effects to settle
    await act(async () => {
      await Promise.resolve()
    })
  }

  it('reuses a saved Groq key in Groq speech setup without requiring re-entry', async () => {
    const initial = cloneStatus({
      hasReusableGroqKey: true,
      groqTurbo: { configured: false, maskedKey: null }
    })
    const rig = createSpeechMock(initial)
    await renderPage()

    const turboCard = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Groq Whisper Large v3 Turbo'
    )
    expect(turboCard).not.toBeNull()
    const setupBtn = findButtonByText(turboCard!, 'Setup')
    await clickNode(setupBtn)

    // Blank submission without reuse shows inline validation error
    await submitForm(container)
    expect(getNodeText(container)).toContain('Groq API key is required.')
    expect(rig.saveCloudSpeechKey).not.toHaveBeenCalled()

    // Clicking "Reuse saved Groq key" arms reuse mode and saves on submit
    const reuseBtn = findButtonByText(container, 'Reuse saved Groq key')
    await clickNode(reuseBtn)
    expect(getNodeText(container)).toContain('Using saved Groq key')

    await submitForm(container)
    expect(rig.saveCloudSpeechKey).toHaveBeenCalledWith({
      modelId: 'whisper-large-v3-turbo-groq',
      apiKey: undefined,
      reuseSavedKey: true,
      activate: true
    })
    // Modal closes and active badge appears
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Active')).not.toBeNull()
  })

  it('switches active speech model on configured card click and disconnects with fallback', async () => {
    const initial = cloneStatus({
      activeModelId: 'whisper-large-v3-turbo-groq',
      groqTurbo: { configured: true, maskedKey: 'gsk_••••1111' },
      groqV3: { configured: true, maskedKey: 'gsk_••••2222' }
    })
    const rig = createSpeechMock(initial)
    await renderPage()

    // Clicking inactive configured Whisper Large v3 card activates it immediately
    const v3Card = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Groq Whisper Large v3'
    )
    await clickNode(v3Card!)
    expect(rig.selectSpeechModel).toHaveBeenCalledWith('whisper-large-v3-groq')

    // Clicking gear on Turbo opens modal without calling selectSpeechModel again
    const turboGear = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure Groq Whisper Large v3 Turbo'
    )
    await clickNode(turboGear!)
    expect(rig.selectSpeechModel).toHaveBeenCalledTimes(1)

    const disconnectBtn = findButtonByText(container, 'Disconnect')
    await clickNode(disconnectBtn)
    const confirmDisconnect = findButtonByText(container, 'Confirm Disconnect')
    await clickNode(confirmDisconnect)

    expect(rig.disconnectSpeechProvider).toHaveBeenCalledWith({
      modelId: 'whisper-large-v3-turbo-groq',
      fallbackModelId: undefined
    })
  })

  it('verifies manual Groq API key on both Groq models with Connecting state, dismissible error, and activation', async () => {
    const cases: Array<{ cardLabel: string; modelId: 'whisper-large-v3-turbo-groq' | 'whisper-large-v3-groq' }> = [
      { cardLabel: 'Groq Whisper Large v3 Turbo', modelId: 'whisper-large-v3-turbo-groq' },
      { cardLabel: 'Groq Whisper Large v3', modelId: 'whisper-large-v3-groq' }
    ]

    for (const { cardLabel, modelId } of cases) {
      const initial = cloneStatus()
      const rig = createSpeechMock(initial)
      let resolveSave: ((res: SpeechActionResult) => void) | null = null
      rig.saveCloudSpeechKey.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveSave = resolve
          })
      )

      await renderPage()

      const card = findNode(container, (n) => getAttr(n, 'aria-label') === cardLabel)!
      await clickNode(findButtonByText(card, 'Setup'))

      const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
      const keyInput = findNode(
        dialog,
        (n) => isTag(n, 'input') && getAttr(n, 'id') === `groq-speech-key-${modelId}`
      )!
      expect(getAttr(keyInput, 'placeholder')).toBe('Enter your Groq API key')
      await changeInput(keyInput, 'gsk_manual_test_123456')

      const form = findNode(dialog, (n) => isTag(n, 'form'))!
      const onSubmit = getProps(form)!.onSubmit as (e: { preventDefault: () => void }) => void
      act(() => {
        onSubmit({ preventDefault: () => {} })
      })

      expect(getNodeText(dialog)).toContain('Connecting...')
      expect(getNodeText(dialog)).not.toContain('Saving...')
      expect(rig.saveCloudSpeechKey).toHaveBeenCalledWith({
        modelId,
        apiKey: 'gsk_manual_test_123456',
        reuseSavedKey: undefined,
        activate: true
      })

      // Verification failure keeps modal open and shows dismissible inline error
      await act(async () => {
        resolveSave?.({
          ok: false,
          status: initial,
          error: 'Invalid Groq API key.'
        })
      })
      const alertNode = findNode(dialog, (n) => getAttr(n, 'role') === 'alert')!
      expect(alertNode).not.toBeNull()
      expect(getNodeText(alertNode)).toContain('Invalid Groq API key.')
      expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).not.toBeNull()

      const dismissBtn = findNode(
        alertNode,
        (n) => isTag(n, 'button') && hasClass(n, 'ai-error-dismiss-btn')
      )!
      expect(dismissBtn).not.toBeNull()
      await clickNode(dismissBtn)
      expect(findNode(dialog, (n) => getAttr(n, 'role') === 'alert')).toBeNull()

      // Retry succeeds: modal closes and card shows Active
      await submitForm(dialog)
      expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
      const updatedCard = findNode(container, (n) => getAttr(n, 'aria-label') === cardLabel)!
      expect(findNode(updatedCard, (n) => getAttr(n, 'aria-label') === 'Active')).not.toBeNull()
    }
  })

  it('hides outer footer buttons and ignores form submission while confirming disconnect in CloudSpeechConfigModal', async () => {
    const initial = cloneStatus({
      activeModelId: 'whisper-large-v3-turbo-groq',
      hasReusableGroqKey: true,
      groqTurbo: { configured: true, maskedKey: 'gsk_••••1111' }
    })
    const rig = createSpeechMock(initial)
    await renderPage()

    const turboGear = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure Groq Whisper Large v3 Turbo'
    )!
    await clickNode(turboGear)

    const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    const keyInput = findNode(
      dialog,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'groq-speech-key-whisper-large-v3-turbo-groq'
    )!
    expect(getAttr(keyInput, 'placeholder')).toBe('••••••••••••••••')
    expect(getNodeText(dialog)).toContain('Leave blank to keep your existing API key.')
    expect(getNodeText(dialog)).not.toContain('Reuse saved Groq key')

    await clickNode(findButtonByText(dialog, 'Disconnect'))

    const confirmPanel = findNode(dialog, (n) => hasClass(n, 'disconnect-modal-panel'))!
    expect(confirmPanel).not.toBeNull()
    expect(findNode(dialog, (n) => hasClass(n, 'mgr-expand-config-actions'))).toBeNull()
    const cancelButtons = findAllNodes(
      dialog,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Cancel'
    )
    expect(cancelButtons).toHaveLength(1)
    expect(findNode(dialog, (n) => isTag(n, 'button') && getNodeText(n) === 'Save')).toBeNull()

    // Submitting form while confirming disconnect is ignored
    await changeInput(keyInput, 'gsk_should_not_submit')
    await submitForm(dialog)
    expect(rig.saveCloudSpeechKey).not.toHaveBeenCalled()
    expect(rig.selectSpeechModel).not.toHaveBeenCalled()
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).not.toBeNull()

    // Cancelling disconnect confirmation restores outer footer buttons
    await clickNode(cancelButtons[0])
    expect(findNode(dialog, (n) => hasClass(n, 'disconnect-modal-panel'))).toBeNull()
    expect(findNode(dialog, (n) => hasClass(n, 'mgr-expand-config-actions'))).not.toBeNull()
    expect(findButtonByText(dialog, 'Save')).toBeDefined()
    expect(findButtonByText(dialog, 'Disconnect')).toBeDefined()
  })

  it('disconnects active Groq model with selected fallback model and clears configured/active state', async () => {
    const initial = cloneStatus({
      activeModelId: 'whisper-large-v3-turbo-groq',
      groqTurbo: { configured: true, maskedKey: 'gsk_••••1111' },
      groqV3: { configured: true, maskedKey: 'gsk_••••2222' },
      parakeet: {
        ...DEFAULT_SPEECH_STATUS.parakeet,
        downloaded: true,
        progress: 100
      }
    })
    const rig = createSpeechMock(initial)
    await renderPage()

    const turboGear = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure Groq Whisper Large v3 Turbo'
    )!
    await clickNode(turboGear)

    const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    await clickNode(findButtonByText(dialog, 'Disconnect'))

    const confirmPanel = findNode(dialog, (n) => hasClass(n, 'disconnect-modal-panel'))!
    const fallbackSelect = findNode(confirmPanel, (n) => isTag(n, 'select'))!
    await changeInput(fallbackSelect, 'parakeet-tdt-0.6b-v2')

    await clickNode(findButtonByText(confirmPanel, 'Confirm Disconnect'))

    expect(rig.disconnectSpeechProvider).toHaveBeenCalledWith({
      modelId: 'whisper-large-v3-turbo-groq',
      fallbackModelId: 'parakeet-tdt-0.6b-v2'
    })
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()

    const turboCard = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Groq Whisper Large v3 Turbo'
    )!
    expect(findButtonByText(turboCard, 'Setup')).toBeDefined()
    expect(findNode(turboCard, (n) => getAttr(n, 'aria-label') === 'Active')).toBeNull()
    expect(
      findNode(
        turboCard,
        (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure Groq Whisper Large v3 Turbo'
      )
    ).toBeNull()

    const parakeetCard = findNode(container, (n) => getAttr(n, 'aria-label') === 'Parakeet V2')!
    expect(findNode(parakeetCard, (n) => getAttr(n, 'aria-label') === 'Active')).not.toBeNull()
  })

  it('validates Custom Server URL, shows Connecting state, and preserves or clears saved API key', async () => {
    const initial = cloneStatus()
    const rig = createSpeechMock(initial)
    let resolveTest: ((res: SpeechActionResult) => void) | null = null
    rig.testAndSaveCustomSpeechServer.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveTest = resolve
        })
    )

    await renderPage()

    const customCard = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Local / Self-hosted Custom Server'
    )
    await clickNode(findButtonByText(customCard!, 'Setup'))

    expect(getNodeText(container)).toContain(
      "Leave blank for single-model local servers, or enter the exact model ID from the server's /v1/models endpoint."
    )

    // Empty URL validation
    await submitForm(container)
    expect(getNodeText(container)).toContain('Server URL is required.')
    expect(rig.testAndSaveCustomSpeechServer).not.toHaveBeenCalled()

    // Invalid URL validation
    const urlInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'custom-speech-server-url'
    )!
    await changeInput(urlInput, 'localhost:52625')
    await submitForm(container)
    expect(getNodeText(container)).toContain('Include http:// or https://')
    expect(rig.testAndSaveCustomSpeechServer).not.toHaveBeenCalled()

    // Valid URL triggers live connection check and shows "Connecting..."
    await changeInput(urlInput, 'http://127.0.0.1:52625')
    const modelInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'custom-speech-server-model'
    )!
    await changeInput(modelInput, 'whisper-large-v3')

    const form = findNode(container, (n) => isTag(n, 'form'))!
    const onSubmit = getProps(form)!.onSubmit as (e: { preventDefault: () => void }) => void
    act(() => {
      onSubmit({ preventDefault: () => {} })
    })
    expect(getNodeText(container)).toContain('Connecting...')
    expect(rig.testAndSaveCustomSpeechServer).toHaveBeenCalledWith({
      baseUrl: 'http://127.0.0.1:52625',
      model: 'whisper-large-v3',
      apiKey: undefined,
      activate: true
    })

    // Failure keeps modal open with returned error
    await act(async () => {
      resolveTest?.({
        ok: false,
        status: initial,
        error: 'Nothing is listening at http://127.0.0.1:52625.'
      })
    })
    expect(getNodeText(container)).toContain('Nothing is listening at http://127.0.0.1:52625.')
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).not.toBeNull()

    // Second attempt succeeds
    rig.testAndSaveCustomSpeechServer.mockResolvedValueOnce({
      ok: true,
      status: cloneStatus({
        activeModelId: 'custom-server',
        customServer: {
          configured: true,
          baseUrl: 'http://127.0.0.1:52625',
          model: 'whisper-large-v3',
          hasApiKey: true,
          maskedKey: 'sk-c••••1234'
        }
      })
    })
    await submitForm(container)
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    expect(getNodeText(container)).toContain('http://127.0.0.1:52625 · whisper-large-v3')

    // Re-open with saved key and click "Remove saved key" -> passes apiKey: ''
    const customGear = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure Local / Self-hosted Custom Server'
    )!
    await clickNode(customGear)
    await clickNode(findButtonByText(container, 'Remove saved key'))
    rig.testAndSaveCustomSpeechServer.mockResolvedValueOnce({
      ok: true,
      status: cloneStatus({
        activeModelId: 'custom-server',
        customServer: {
          configured: true,
          baseUrl: 'http://127.0.0.1:52625',
          model: 'whisper-large-v3',
          hasApiKey: false,
          maskedKey: null
        }
      })
    })
    await submitForm(container)
    expect(rig.testAndSaveCustomSpeechServer).toHaveBeenLastCalledWith({
      baseUrl: 'http://127.0.0.1:52625',
      model: 'whisper-large-v3',
      apiKey: '',
      activate: true
    })
  })

  it('tracks Parakeet download progress, error/retry, cancel, and delete confirmation', async () => {
    const initial = cloneStatus()
    const rig = createSpeechMock(initial)
    await renderPage()

    expect(getNodeText(container)).toContain('451 MB')

    // Start download
    await clickNode(findButtonByText(container, 'Download'))
    expect(rig.startParakeetDownload).toHaveBeenCalledTimes(1)
    expect(getNodeText(container)).toContain('Cancel')

    // Live progress event updates bar and MB text
    await rig.emitProgress({
      modelId: 'parakeet-tdt-0.6b-v2',
      downloaded: 200_000_000,
      total: 473_166_028,
      progress: 42,
      downloadedMB: '190.7',
      totalMB: '451.2'
    })
    expect(getNodeText(container)).toContain('42% · 190.7 / 451.2 MB')

    // Cancel download
    await clickNode(findButtonByText(container, 'Cancel'))
    expect(rig.cancelParakeetDownload).toHaveBeenCalledTimes(1)

    // Download error surfaces retry button
    await rig.emitError({
      modelId: 'parakeet-tdt-0.6b-v2',
      error: 'Checksum mismatch',
      cancelled: false,
      status: cloneStatus({
        parakeet: {
          ...DEFAULT_SPEECH_STATUS.parakeet,
          downloading: false,
          error: 'Checksum mismatch'
        }
      })
    })
    expect(getNodeText(container)).toContain('Checksum mismatch')
    expect(findButtonByText(container, 'Retry')).toBeDefined()

    // Download completion updates to downloaded + active and supports Delete confirmation
    await rig.emitComplete({
      modelId: 'parakeet-tdt-0.6b-v2',
      status: cloneStatus({
        activeModelId: 'parakeet-tdt-0.6b-v2',
        parakeet: {
          ...DEFAULT_SPEECH_STATUS.parakeet,
          downloaded: true,
          downloading: false,
          progress: 100
        }
      })
    })

    const deleteBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Delete Parakeet V2'
    )!
    await clickNode(deleteBtn)
    expect(getNodeText(container)).toContain('Delete Parakeet V2 (451 MB) from disk?')

    // Cancelling confirmation does not delete
    const confirmCancel = findAllNodes(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Cancel'
    )[0]
    await clickNode(confirmCancel)
    expect(rig.deleteParakeetModel).not.toHaveBeenCalled()

    // Re-open and confirm delete
    await clickNode(
      findNode(
        container,
        (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Delete Parakeet V2'
      )!
    )
    await clickNode(findButtonByText(container, 'Confirm Delete'))
    expect(rig.deleteParakeetModel).toHaveBeenCalledTimes(1)
    expect(getNodeText(container)).toContain('Download')
  })

  it('tracks Nemotron EN download progress, error/retry, cancel, selection, and delete confirmation', async () => {
    const initial = cloneStatus()
    const rig = createSpeechMock(initial)
    await renderPage()

    expect(getNodeText(container)).toContain('667 MB')

    const nemotronCard = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Nemotron EN'
    )!
    expect(nemotronCard).not.toBeNull()

    await clickNode(findButtonByText(nemotronCard, 'Download'))
    expect(rig.startLocalSpeechDownload).toHaveBeenCalledWith('nemotron-streaming-en')
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()

    await rig.emitLocalProgress({
      modelId: 'nemotron-streaming-en',
      downloaded: 350_000_000,
      total: 699_872_960,
      progress: 50,
      downloadedMB: '333.8',
      totalMB: '667.5'
    })
    expect(getNodeText(container)).toContain('50% · 333.8 / 667.5 MB')

    await clickNode(findButtonByText(container, 'Cancel'))
    expect(rig.cancelLocalSpeechDownload).toHaveBeenCalledWith('nemotron-streaming-en')

    await rig.emitLocalError({
      modelId: 'nemotron-streaming-en',
      error: 'Missing KESTREL_NEMOTRON_MODEL_URL',
      cancelled: false,
      status: cloneStatus({
        nemotron: {
          ...DEFAULT_SPEECH_STATUS.nemotron,
          downloading: false,
          error: 'Missing KESTREL_NEMOTRON_MODEL_URL'
        }
      })
    })
    expect(getNodeText(container)).toContain('Missing KESTREL_NEMOTRON_MODEL_URL')

    await rig.emitLocalComplete({
      modelId: 'nemotron-streaming-en',
      status: cloneStatus({
        activeModelId: 'nemotron-streaming-en',
        nemotron: {
          ...DEFAULT_SPEECH_STATUS.nemotron,
          downloaded: true,
          downloading: false,
          progress: 100
        }
      })
    })

    const updatedNemotronCard = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Nemotron EN'
    )!
    await clickNode(updatedNemotronCard)
    expect(rig.selectSpeechModel).toHaveBeenCalledWith('nemotron-streaming-en')

    const deleteBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Delete Nemotron EN'
    )!
    await clickNode(deleteBtn)
    expect(getNodeText(container)).toContain('Delete Nemotron EN (667 MB) from disk?')
    await clickNode(findButtonByText(container, 'Confirm Delete'))
    expect(rig.deleteLocalSpeechModel).toHaveBeenCalledWith('nemotron-streaming-en')
  })

  it('wires all 4 Whisper English cards for download without opening a Coming Soon modal', async () => {
    const cases: Array<{ label: string; modelId: LocalSpeechModelId }> = [
      { label: 'Medium', modelId: 'medium.en' },
      { label: 'Small', modelId: 'small.en' },
      { label: 'Base', modelId: 'base.en' },
      { label: 'Tiny', modelId: 'tiny.en' }
    ]

    for (const { label, modelId } of cases) {
      const rig = createSpeechMock(cloneStatus())
      await renderPage()

      const card = findNode(container, (n) => getAttr(n, 'aria-label') === label)!
      expect(card).not.toBeNull()

      await clickNode(findButtonByText(card, 'Download'))
      expect(rig.startLocalSpeechDownload).toHaveBeenCalledWith(modelId)
      expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    }
  })

  it('tracks Whisper Base download progress, error/retry, cancel, selection, and delete confirmation', async () => {
    const initial = cloneStatus()
    const rig = createSpeechMock(initial)
    await renderPage()

    const baseCard = findNode(container, (n) => getAttr(n, 'aria-label') === 'Base')!
    expect(getNodeText(baseCard)).toContain('141 MB')

    await clickNode(findButtonByText(baseCard, 'Download'))
    expect(rig.startLocalSpeechDownload).toHaveBeenCalledWith('base.en')

    await rig.emitLocalProgress({
      modelId: 'base.en',
      downloaded: 73_982_105,
      total: 147_964_211,
      progress: 50,
      downloadedMB: '70.6',
      totalMB: '141.1'
    })
    expect(getNodeText(container)).toContain('50% · 70.6 / 141.1 MB')
    const progressBar = findNode(
      container,
      (n) => getAttr(n, 'role') === 'progressbar' && getAttr(n, 'aria-label') === 'Base download progress'
    )
    expect(progressBar).not.toBeNull()
    expect(getProps(progressBar!)?.['aria-valuenow']).toBe(50)

    await clickNode(findButtonByText(container, 'Cancel'))
    expect(rig.cancelLocalSpeechDownload).toHaveBeenCalledWith('base.en')

    await rig.emitLocalError({
      modelId: 'base.en',
      error: 'Network timeout',
      cancelled: false,
      status: cloneStatus({
        whisper: {
          ...DEFAULT_SPEECH_STATUS.whisper,
          'base.en': {
            ...DEFAULT_SPEECH_STATUS.whisper['base.en'],
            downloading: false,
            error: 'Network timeout'
          }
        }
      })
    })
    expect(getNodeText(container)).toContain('Network timeout')
    expect(findButtonByText(findNode(container, (n) => getAttr(n, 'aria-label') === 'Base')!, 'Retry')).toBeDefined()

    await rig.emitLocalComplete({
      modelId: 'base.en',
      status: cloneStatus({
        activeModelId: 'base.en',
        whisper: {
          ...DEFAULT_SPEECH_STATUS.whisper,
          'base.en': {
            ...DEFAULT_SPEECH_STATUS.whisper['base.en'],
            downloaded: true,
            downloading: false,
            progress: 100
          }
        }
      })
    })

    const updatedBaseCard = findNode(container, (n) => getAttr(n, 'aria-label') === 'Base')!
    await clickNode(updatedBaseCard)
    expect(rig.selectSpeechModel).toHaveBeenCalledWith('base.en')

    const deleteBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Delete Base'
    )!
    await clickNode(deleteBtn)
    expect(getNodeText(container)).toContain('Delete Base (141 MB) from disk?')
    await clickNode(findButtonByText(container, 'Confirm Delete'))
    expect(rig.deleteLocalSpeechModel).toHaveBeenCalledWith('base.en')
  })

  it('supports selecting and deleting a downloaded Whisper Medium model', async () => {
    const initial = cloneStatus({
      whisper: {
        ...DEFAULT_SPEECH_STATUS.whisper,
        'medium.en': {
          ...DEFAULT_SPEECH_STATUS.whisper['medium.en'],
          downloaded: true,
          progress: 100,
          downloadedMB: '1462.7'
        }
      }
    })
    const rig = createSpeechMock(initial)
    await renderPage()

    const mediumCard = findNode(container, (n) => getAttr(n, 'aria-label') === 'Medium')!
    expect(getNodeText(mediumCard)).toContain('1463 MB')

    await clickNode(mediumCard)
    expect(rig.selectSpeechModel).toHaveBeenCalledWith('medium.en')

    const deleteBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Delete Medium'
    )!
    await clickNode(deleteBtn)
    expect(getNodeText(container)).toContain('Delete Medium (1463 MB) from disk?')
    await clickNode(findButtonByText(container, 'Confirm Delete'))
    expect(rig.deleteLocalSpeechModel).toHaveBeenCalledWith('medium.en')
  })

  it('excludes Parakeet Phonon 2 from the English Only local speech models section', async () => {
    createSpeechMock(cloneStatus())
    await renderPage()

    for (const label of ['Parakeet V2', 'Nemotron EN', 'Medium', 'Small', 'Base', 'Tiny']) {
      expect(findNode(container, (n) => getAttr(n, 'aria-label') === label)).not.toBeNull()
    }

    expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Parakeet Phonon 2')).toBeNull()
    expect(getNodeText(container)).not.toContain('Parakeet Phonon 2')
    expect(getNodeText(container)).not.toContain('211 MB')
  })

  it('renders Deepgram Nova 2 and Nova 3 cards with Setup badge and English-only modal details', async () => {
    const openSpy = vi.fn()
    ;(globalThis.window as unknown as { open: unknown }).open = openSpy

    createSpeechMock(cloneStatus())
    await renderPage()

    const cases: Array<{
      cardLabel: string
      modelId: 'nova-2-deepgram' | 'nova-3-deepgram'
      title: string
      modelLabel: string
      description: string
    }> = [
      {
        cardLabel: 'Deepgram Nova 2',
        modelId: 'nova-2-deepgram',
        title: 'Nova 2 (Deepgram)',
        modelLabel: 'Nova 2',
        description: "Deepgram's Nova 2 model for fast, accurate, and cost-effective transcription"
      },
      {
        cardLabel: 'Deepgram Nova 3',
        modelId: 'nova-3-deepgram',
        title: 'Nova 3 (Deepgram)',
        modelLabel: 'Nova 3',
        description: "Deepgram's most advanced Nova 3 model with enhanced accuracy and performance"
      }
    ]

    for (const { cardLabel, modelId, title, modelLabel, description } of cases) {
      const card = findNode(container, (n) => getAttr(n, 'aria-label') === cardLabel)!
      expect(card).not.toBeNull()
      expect(findButtonByText(card, 'Setup')).toBeDefined()

      await clickNode(card)

      const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
      expect(dialog).not.toBeNull()
      const dialogText = getNodeText(dialog)
      expect(dialogText).toContain(title)
      expect(dialogText).toContain(description)
      expect(dialogText).toContain('English-only')
      expect(dialogText).toContain('Provider')
      expect(dialogText).toContain('Deepgram')
      expect(dialogText).toContain('Model')
      expect(dialogText).toContain(modelLabel)
      expect(dialogText).not.toContain('Coming soon')

      const keyInput = findNode(
        dialog,
        (n) => isTag(n, 'input') && getAttr(n, 'id') === `api-key-${modelId}`
      )!
      expect(keyInput).not.toBeNull()
      expect(getAttr(keyInput, 'placeholder')).toBe('Enter your API key')

      const helpBtn = findButtonByText(dialog, 'Get your Deepgram API key here')
      await clickNode(helpBtn)
      expect(openSpy).toHaveBeenCalledWith(
        'https://console.deepgram.com/project',
        '_blank',
        'noopener,noreferrer'
      )

      await clickNode(findButtonByText(dialog, 'Cancel'))
      expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    }
  })

  it('saves Deepgram Nova 3 API key with Connecting state, dismissible error, and activation', async () => {
    const initial = cloneStatus()
    const rig = createSpeechMock(initial)
    let resolveSave: ((res: SpeechActionResult) => void) | null = null
    rig.saveCloudSpeechKey.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSave = resolve
        })
    )

    await renderPage()

    const nova3Card = findNode(container, (n) => getAttr(n, 'aria-label') === 'Deepgram Nova 3')!
    await clickNode(findButtonByText(nova3Card, 'Setup'))

    const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!

    // Blank submission shows validation error
    await submitForm(dialog)
    expect(getNodeText(dialog)).toContain('Deepgram API key is required.')
    expect(rig.saveCloudSpeechKey).not.toHaveBeenCalled()

    const keyInput = findNode(
      dialog,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'api-key-nova-3-deepgram'
    )!
    await changeInput(keyInput, 'dg_test_key_123456')

    const form = findNode(dialog, (n) => isTag(n, 'form'))!
    const onSubmit = getProps(form)!.onSubmit as (e: { preventDefault: () => void }) => void
    act(() => {
      onSubmit({ preventDefault: () => {} })
    })

    expect(getNodeText(dialog)).toContain('Connecting...')
    expect(rig.saveCloudSpeechKey).toHaveBeenCalledWith({
      modelId: 'nova-3-deepgram',
      apiKey: 'dg_test_key_123456',
      reuseSavedKey: undefined,
      activate: true
    })

    await act(async () => {
      resolveSave?.({
        ok: false,
        status: initial,
        error: 'Invalid Deepgram API key.'
      })
    })
    const alertNode = findNode(dialog, (n) => getAttr(n, 'role') === 'alert')!
    expect(getNodeText(alertNode)).toContain('Invalid Deepgram API key.')

    const dismissBtn = findNode(
      alertNode,
      (n) => isTag(n, 'button') && hasClass(n, 'ai-error-dismiss-btn')
    )!
    await clickNode(dismissBtn)
    expect(findNode(dialog, (n) => getAttr(n, 'role') === 'alert')).toBeNull()

    await submitForm(dialog)
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()

    const updatedNova3Card = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Deepgram Nova 3'
    )!
    expect(findNode(updatedNova3Card, (n) => getAttr(n, 'aria-label') === 'Active')).not.toBeNull()
  })

  it('reuses a saved Deepgram key without requiring re-entry', async () => {
    const initial = cloneStatus({
      hasReusableDeepgramKey: true,
      deepgramNova2: { configured: false, maskedKey: null }
    })
    const rig = createSpeechMock(initial)
    await renderPage()

    const nova2Card = findNode(container, (n) => getAttr(n, 'aria-label') === 'Deepgram Nova 2')!
    await clickNode(findButtonByText(nova2Card, 'Setup'))

    const reuseBtn = findButtonByText(container, 'Reuse saved Deepgram key')
    await clickNode(reuseBtn)
    expect(getNodeText(container)).toContain('Using saved Deepgram key')

    await submitForm(container)
    expect(rig.saveCloudSpeechKey).toHaveBeenCalledWith({
      modelId: 'nova-2-deepgram',
      apiKey: undefined,
      reuseSavedKey: true,
      activate: true
    })
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    const updatedNova2Card = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Deepgram Nova 2'
    )!
    expect(findNode(updatedNova2Card, (n) => getAttr(n, 'aria-label') === 'Active')).not.toBeNull()
  })

  it('switches active Deepgram model on configured card click and disconnects with fallback', async () => {
    const initial = cloneStatus({
      activeModelId: 'nova-3-deepgram',
      hasReusableDeepgramKey: true,
      deepgramNova2: { configured: true, maskedKey: 'dg_••••1111' },
      deepgramNova3: { configured: true, maskedKey: 'dg_••••2222' }
    })
    const rig = createSpeechMock(initial)
    await renderPage()

    // Clicking inactive configured Nova 2 card activates it immediately
    const nova2Card = findNode(container, (n) => getAttr(n, 'aria-label') === 'Deepgram Nova 2')!
    await clickNode(nova2Card)
    expect(rig.selectSpeechModel).toHaveBeenCalledWith('nova-2-deepgram')

    // Clicking gear on Nova 3 opens modal; blank Save activates Nova 3 without re-saving key
    const nova3Gear = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure Deepgram Nova 3'
    )!
    await clickNode(nova3Gear)
    expect(rig.selectSpeechModel).toHaveBeenCalledTimes(1)

    const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    const keyInput = findNode(
      dialog,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'api-key-nova-3-deepgram'
    )!
    expect(getAttr(keyInput, 'placeholder')).toBe('••••••••••••••••')
    expect(getNodeText(dialog)).toContain('Saved: dg_••••2222')
    expect(getNodeText(dialog)).toContain('Leave blank to keep your existing API key.')
    expect(getNodeText(dialog)).not.toContain('Reuse saved Deepgram key')

    await submitForm(dialog)
    expect(rig.selectSpeechModel).toHaveBeenCalledWith('nova-3-deepgram')
    expect(rig.saveCloudSpeechKey).not.toHaveBeenCalled()
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()

    // Re-open Nova 3 gear and disconnect with Nova 2 fallback
    await clickNode(
      findNode(
        container,
        (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure Deepgram Nova 3'
      )!
    )

    const disconnectDialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    await clickNode(findButtonByText(disconnectDialog, 'Disconnect'))

    const confirmPanel = findNode(disconnectDialog, (n) => hasClass(n, 'disconnect-modal-panel'))!
    expect(getNodeText(confirmPanel)).toContain('Disconnect Deepgram')
    expect(getNodeText(confirmPanel)).toContain(
      'Your Deepgram API key will be cleared. Are you sure you want to proceed?'
    )
    expect(findNode(disconnectDialog, (n) => hasClass(n, 'mgr-expand-config-actions'))).toBeNull()

    const fallbackSelect = findNode(confirmPanel, (n) => isTag(n, 'select'))!
    const fallbackOptions = findAllNodes(fallbackSelect, (n) => isTag(n, 'option'))
    expect(fallbackOptions.map((o) => getNodeText(o))).toContain('Nova 2 (Deepgram)')
    await changeInput(fallbackSelect, 'nova-2-deepgram')

    await clickNode(findButtonByText(confirmPanel, 'Confirm Disconnect'))

    expect(rig.disconnectSpeechProvider).toHaveBeenCalledWith({
      modelId: 'nova-3-deepgram',
      fallbackModelId: 'nova-2-deepgram'
    })
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()

    const updatedNova3Card = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Deepgram Nova 3'
    )!
    expect(findButtonByText(updatedNova3Card, 'Setup')).toBeDefined()
    expect(findNode(updatedNova3Card, (n) => getAttr(n, 'aria-label') === 'Active')).toBeNull()

    const updatedNova2Card = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Deepgram Nova 2'
    )!
    expect(findNode(updatedNova2Card, (n) => getAttr(n, 'aria-label') === 'Active')).not.toBeNull()
  })

  it('opens unified config modal (not Coming Soon) for Sarvam AI, OpenAI, Google Gemini, and OpenRouter while keeping Mistral as Coming Soon', async () => {
    const openSpy = vi.fn()
    ;(globalThis.window as unknown as { open: unknown }).open = openSpy

    createSpeechMock(cloneStatus())
    await renderPage()

    const wiredCases: Array<{
      cardLabel: string
      modelId: 'saaras-v3-sarvam' | 'openai-transcribe' | 'gemini-transcribe' | 'openrouter-transcribe'
      title: string
      providerValue: string
      modelValue?: string
      helpLabel: string
      helpUrl: string
    }> = [
      {
        cardLabel: 'Sarvam AI Saaras v4',
        modelId: 'saaras-v3-sarvam',
        title: 'Saaras v4 (Sarvam AI)',
        providerValue: 'Sarvam AI',
        modelValue: 'Saaras v4',
        helpLabel: 'Get your Sarvam AI API key here',
        helpUrl: 'https://dashboard.sarvam.ai'
      },
      {
        cardLabel: 'OpenAI OpenAI',
        modelId: 'openai-transcribe',
        title: 'OpenAI (gpt-transcribe)',
        providerValue: 'OpenAI',
        modelValue: 'gpt-transcribe',
        helpLabel: 'Get your OpenAI API key here',
        helpUrl: 'https://platform.openai.com/api-keys'
      },
      {
        cardLabel: 'Google Gemini',
        modelId: 'gemini-transcribe',
        title: 'Gemini (gemini-3.5-transcribe)',
        providerValue: 'Google',
        modelValue: 'gemini-3.5-transcribe',
        helpLabel: 'Get your Google Gemini API key here',
        helpUrl: 'https://aistudio.google.com/app/apikey'
      },
      {
        cardLabel: 'OpenRouter OpenRouter',
        modelId: 'openrouter-transcribe',
        title: 'OpenRouter',
        providerValue: 'OpenRouter',
        helpLabel: 'Get your OpenRouter API key here',
        helpUrl: 'https://openrouter.ai/keys'
      }
    ]

    for (const c of wiredCases) {
      const card = findNode(container, (n) => getAttr(n, 'aria-label') === c.cardLabel)!
      expect(card).not.toBeNull()
      expect(findButtonByText(card, 'Setup')).toBeDefined()

      await clickNode(card)

      const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
      expect(dialog).not.toBeNull()
      const dialogText = getNodeText(dialog)
      expect(dialogText).toContain(c.title)
      expect(dialogText).toContain('English-only')
      expect(dialogText).toContain(c.providerValue)
      if (c.modelValue) {
        expect(dialogText).toContain(c.modelValue)
      }
      expect(dialogText).not.toContain('Coming soon')

      const keyInput = findNode(
        dialog,
        (n) => isTag(n, 'input') && getAttr(n, 'id') === `api-key-${c.modelId}`
      )!
      expect(keyInput).not.toBeNull()
      expect(getAttr(keyInput, 'placeholder')).toBe('Enter your API key')

      const helpBtn = findButtonByText(dialog, c.helpLabel)
      await clickNode(helpBtn)
      expect(openSpy).toHaveBeenCalledWith(c.helpUrl, '_blank', 'noopener,noreferrer')

      await clickNode(findButtonByText(dialog, 'Cancel'))
      expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    }

    for (const comingSoonLabel of ['Mistral Voxtral Mini']) {
      const card = findNode(container, (n) => getAttr(n, 'aria-label') === comingSoonLabel)!
      await clickNode(card)
      const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
      expect(getNodeText(dialog)).toContain('Coming soon')
      await clickNode(findButtonByText(dialog, 'Close'))
    }
  })

  it('validates blank key, saves API key, shows saved masked key, activates, and disconnects Sarvam AI, OpenAI, and Google Gemini', async () => {
    const cases: Array<{
      cardLabel: string
      gearLabel: string
      modelId: 'saaras-v3-sarvam' | 'openai-transcribe' | 'gemini-transcribe'
      requiredError: string
      apiKey: string
      maskedKey: string
      disconnectTitle: string
      disconnectMsg: string
    }> = [
      {
        cardLabel: 'Sarvam AI Saaras v4',
        gearLabel: 'Configure Sarvam AI Saaras v4',
        modelId: 'saaras-v3-sarvam',
        requiredError: 'Sarvam AI API key is required.',
        apiKey: 'sarvam_live_key_1234',
        maskedKey: 'sarv••••1234',
        disconnectTitle: 'Disconnect Sarvam AI',
        disconnectMsg: 'Your Sarvam AI API key will be cleared. Are you sure you want to proceed?'
      },
      {
        cardLabel: 'OpenAI OpenAI',
        gearLabel: 'Configure OpenAI OpenAI',
        modelId: 'openai-transcribe',
        requiredError: 'OpenAI API key is required.',
        apiKey: 'sk-openai-live-1234',
        maskedKey: 'sk-o••••1234',
        disconnectTitle: 'Disconnect OpenAI',
        disconnectMsg: 'Your OpenAI API key will be cleared. Are you sure you want to proceed?'
      },
      {
        cardLabel: 'Google Gemini',
        gearLabel: 'Configure Google Gemini',
        modelId: 'gemini-transcribe',
        requiredError: 'Google Gemini API key is required.',
        apiKey: 'AIzaGeminiLive1234',
        maskedKey: 'AIza••••1234',
        disconnectTitle: 'Disconnect Google Gemini',
        disconnectMsg: 'Your Google Gemini API key will be cleared. Are you sure you want to proceed?'
      }
    ]

    for (const c of cases) {
      await act(async () => {
        root.unmount()
      })
      container = (minDocument as unknown as { createElement: (t: string) => MockDomNode }).createElement('div')
      root = createRoot(container as unknown as HTMLElement)

      const initial = cloneStatus({
        parakeet: {
          ...DEFAULT_SPEECH_STATUS.parakeet,
          downloaded: true,
          progress: 100
        }
      })
      const rig = createSpeechMock(initial)
      await renderPage()

      const card = findNode(container, (n) => getAttr(n, 'aria-label') === c.cardLabel)!
      await clickNode(findButtonByText(card, 'Setup'))

      const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
      await submitForm(dialog)
      expect(getNodeText(dialog)).toContain(c.requiredError)
      expect(rig.saveCloudSpeechKey).not.toHaveBeenCalled()

      const keyInput = findNode(
        dialog,
        (n) => isTag(n, 'input') && getAttr(n, 'id') === `api-key-${c.modelId}`
      )!
      await changeInput(keyInput, c.apiKey)
      await submitForm(dialog)

      expect(rig.saveCloudSpeechKey).toHaveBeenCalledWith({
        modelId: c.modelId,
        apiKey: c.apiKey,
        reuseSavedKey: undefined,
        activate: true
      })
      expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()

      const activeCard = findNode(container, (n) => getAttr(n, 'aria-label') === c.cardLabel)!
      expect(findNode(activeCard, (n) => getAttr(n, 'aria-label') === 'Active')).not.toBeNull()

      // Switch to Parakeet, then click configured card to re-activate
      await clickNode(findNode(container, (n) => getAttr(n, 'aria-label') === 'Parakeet V2')!)
      expect(rig.selectSpeechModel).toHaveBeenCalledWith('parakeet-tdt-0.6b-v2')

      await clickNode(findNode(container, (n) => getAttr(n, 'aria-label') === c.cardLabel)!)
      expect(rig.selectSpeechModel).toHaveBeenCalledWith(c.modelId)

      // Open gear -> displays saved masked key & supports disconnect with fallback
      const gearBtn = findNode(
        container,
        (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === c.gearLabel
      )!
      await clickNode(gearBtn)

      const configDialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
      expect(getNodeText(configDialog)).toContain(`Saved: ${c.maskedKey}`)
      expect(getNodeText(configDialog)).toContain('Leave blank to keep your existing API key.')

      await clickNode(findButtonByText(configDialog, 'Disconnect'))
      const confirmPanel = findNode(configDialog, (n) => hasClass(n, 'disconnect-modal-panel'))!
      expect(getNodeText(confirmPanel)).toContain(c.disconnectTitle)
      expect(getNodeText(confirmPanel)).toContain(c.disconnectMsg)

      const fallbackSelect = findNode(confirmPanel, (n) => isTag(n, 'select'))!
      await changeInput(fallbackSelect, 'parakeet-tdt-0.6b-v2')
      await clickNode(findButtonByText(confirmPanel, 'Confirm Disconnect'))

      expect(rig.disconnectSpeechProvider).toHaveBeenCalledWith({
        modelId: c.modelId,
        fallbackModelId: 'parakeet-tdt-0.6b-v2'
      })
      expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    }
  })

  it('supports key reuse (hasReusableKey) for Sarvam AI, OpenAI, Google Gemini, and OpenRouter', async () => {
    const cases: Array<{
      cardLabel: string
      modelId: 'saaras-v3-sarvam' | 'openai-transcribe' | 'gemini-transcribe' | 'openrouter-transcribe'
      reuseBtnText: string
      usingText: string
      expectedModel?: string
    }> = [
      {
        cardLabel: 'Sarvam AI Saaras v4',
        modelId: 'saaras-v3-sarvam',
        reuseBtnText: 'Reuse saved Sarvam AI key',
        usingText: 'Using saved Sarvam AI key'
      },
      {
        cardLabel: 'OpenAI OpenAI',
        modelId: 'openai-transcribe',
        reuseBtnText: 'Reuse saved OpenAI key',
        usingText: 'Using saved OpenAI key'
      },
      {
        cardLabel: 'Google Gemini',
        modelId: 'gemini-transcribe',
        reuseBtnText: 'Reuse saved Google Gemini key',
        usingText: 'Using saved Google Gemini key'
      },
      {
        cardLabel: 'OpenRouter OpenRouter',
        modelId: 'openrouter-transcribe',
        reuseBtnText: 'Reuse saved OpenRouter key',
        usingText: 'Using saved OpenRouter key',
        expectedModel: 'microsoft/mai-transcribe-2'
      }
    ]

    for (const c of cases) {
      await act(async () => {
        root.unmount()
      })
      container = (minDocument as unknown as { createElement: (t: string) => MockDomNode }).createElement('div')
      root = createRoot(container as unknown as HTMLElement)

      const initial = cloneStatus({
        cloud: {
          ...buildDefaultCloudStatus(),
          [c.modelId]: {
            configured: false,
            maskedKey: null,
            hasReusableKey: true,
            ...(c.expectedModel ? { model: c.expectedModel } : {})
          }
        }
      })
      const rig = createSpeechMock(initial)
      await renderPage()

      const card = findNode(container, (n) => getAttr(n, 'aria-label') === c.cardLabel)!
      await clickNode(findButtonByText(card, 'Setup'))

      const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
      await act(async () => {
        await Promise.resolve()
      })

      const reuseBtn = findButtonByText(dialog, c.reuseBtnText)
      await clickNode(reuseBtn)
      expect(getNodeText(dialog)).toContain(c.usingText)

      await submitForm(dialog)
      expect(rig.saveCloudSpeechKey).toHaveBeenCalledWith({
        modelId: c.modelId,
        apiKey: undefined,
        reuseSavedKey: true,
        ...(c.expectedModel ? { model: c.expectedModel } : {}),
        activate: true
      })
      expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    }
  })

  it('loads OpenRouter STT models, defaults to microsoft/mai-transcribe-2, saves selected model, and updates model without re-entering API key', async () => {
    const initial = cloneStatus({
      cloud: {
        ...buildDefaultCloudStatus(),
        'saaras-v3-sarvam': { configured: true, maskedKey: 'sarv••••1111', hasReusableKey: false }
      }
    })
    const rig = createSpeechMock(initial)
    await renderPage()

    const openRouterCard = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'OpenRouter OpenRouter'
    )!
    await clickNode(findButtonByText(openRouterCard, 'Setup'))

    await act(async () => {
      await Promise.resolve()
    })

    expect(rig.fetchOpenRouterSpeechModels).toHaveBeenCalledTimes(1)
    const dialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    const modelSelect = findNode(
      dialog,
      (n) => isTag(n, 'select') && getAttr(n, 'id') === 'speech-model-openrouter-transcribe'
    )!
    expect(modelSelect).not.toBeNull()
    expect(getProps(modelSelect)?.value).toBe('microsoft/mai-transcribe-2')

    const optionValues = findAllNodes(modelSelect, (n) => isTag(n, 'option')).map((o) =>
      getAttr(o, 'value')
    )
    expect(optionValues).toEqual([
      'microsoft/mai-transcribe-2',
      'openai/whisper-large-v3',
      'deepgram/nova-3'
    ])

    await changeInput(modelSelect, 'openai/whisper-large-v3')
    const keyInput = findNode(
      dialog,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'api-key-openrouter-transcribe'
    )!
    await changeInput(keyInput, 'sk-or-live-test-1234')
    await submitForm(dialog)

    expect(rig.saveCloudSpeechKey).toHaveBeenCalledWith({
      modelId: 'openrouter-transcribe',
      apiKey: 'sk-or-live-test-1234',
      reuseSavedKey: undefined,
      model: 'openai/whisper-large-v3',
      activate: true
    })
    expect(findNode(container, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()

    // Re-open configured OpenRouter modal, change model without typing API key -> calls saveCloudSpeechKey with new model
    const openRouterGear = findNode(
      container,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure OpenRouter OpenRouter'
    )!
    await clickNode(openRouterGear)
    await act(async () => {
      await Promise.resolve()
    })

    const reopenDialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(reopenDialog)).toContain('Saved: sk-r••••1234')
    const reopenSelect = findNode(
      reopenDialog,
      (n) => isTag(n, 'select') && getAttr(n, 'id') === 'speech-model-openrouter-transcribe'
    )!
    expect(getProps(reopenSelect)?.value).toBe('openai/whisper-large-v3')

    await changeInput(reopenSelect, 'deepgram/nova-3')
    await submitForm(reopenDialog)

    expect(rig.saveCloudSpeechKey).toHaveBeenLastCalledWith({
      modelId: 'openrouter-transcribe',
      apiKey: undefined,
      reuseSavedKey: undefined,
      model: 'deepgram/nova-3',
      activate: true
    })

    // Disconnect OpenRouter with Sarvam AI as fallback option
    await clickNode(
      findNode(
        container,
        (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Configure OpenRouter OpenRouter'
      )!
    )
    const discDialog = findNode(container, (n) => getAttr(n, 'role') === 'dialog')!
    await clickNode(findButtonByText(discDialog, 'Disconnect'))
    const confirmPanel = findNode(discDialog, (n) => hasClass(n, 'disconnect-modal-panel'))!
    const fallbackSelect = findNode(confirmPanel, (n) => isTag(n, 'select'))!
    const fallbackLabels = findAllNodes(fallbackSelect, (n) => isTag(n, 'option')).map((o) =>
      getNodeText(o)
    )
    expect(fallbackLabels).toContain('Saaras v4 (Sarvam AI)')
    await changeInput(fallbackSelect, 'saaras-v3-sarvam')
    await clickNode(findButtonByText(confirmPanel, 'Confirm Disconnect'))

    expect(rig.disconnectSpeechProvider).toHaveBeenCalledWith({
      modelId: 'openrouter-transcribe',
      fallbackModelId: 'saaras-v3-sarvam'
    })
  })

  it('falls back to legacy saveGroqSpeechKey/saveDeepgramSpeechKey when saveCloudSpeechKey is absent on a partial mock', async () => {
    const rig = createSpeechMock(cloneStatus())
    delete rig.api.saveCloudSpeechKey
    await renderPage()

    const turboCard = findNode(
      container,
      (n) => getAttr(n, 'aria-label') === 'Groq Whisper Large v3 Turbo'
    )!
    await clickNode(findButtonByText(turboCard, 'Setup'))
    const groqInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'groq-speech-key-whisper-large-v3-turbo-groq'
    )!
    await changeInput(groqInput, 'gsk_legacy_fallback_123')
    await submitForm(container)
    expect(rig.saveGroqSpeechKey).toHaveBeenCalledWith({
      modelId: 'whisper-large-v3-turbo-groq',
      apiKey: 'gsk_legacy_fallback_123',
      reuseSavedGroqKey: undefined,
      activate: true
    })

    const nova2Card = findNode(container, (n) => getAttr(n, 'aria-label') === 'Deepgram Nova 2')!
    await clickNode(findButtonByText(nova2Card, 'Setup'))
    const dgInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'id') === 'api-key-nova-2-deepgram'
    )!
    await changeInput(dgInput, 'dg_legacy_fallback_123')
    await submitForm(container)
    expect(rig.saveDeepgramSpeechKey).toHaveBeenCalledWith({
      modelId: 'nova-2-deepgram',
      apiKey: 'dg_legacy_fallback_123',
      reuseSavedDeepgramKey: undefined,
      activate: true
    })
  })
})
