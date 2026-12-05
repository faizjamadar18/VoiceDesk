// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_VOICE_OPTIONS as SHARED_VOICE_OPTIONS,
  DEFAULT_AGENT_VOICE_ID,
  DEFAULT_AGENT_VOICE_SPEED
} from '../../../../shared/agent-voices'
import type { KestrelApi, KestrelSettings } from '../../../../shared/types'
import {
  getNotchSpeechPlan,
  resolveNotchAgentVoiceSettings,
  toggleNotchAgentVoice
} from '../../notch-voice'
import {
  AGENT_VOICE_OPTIONS as NOTCH_VOICE_OPTIONS,
  getAgentVoiceOptionById as getNotchVoiceById
} from '../../voiceos-notch/voices'
import { AgentPage } from './AgentPage'
import { AgentVoiceOrb } from './AgentVoiceOrb'
import { AgentVoiceSection } from './AgentVoiceSection'
import {
  AGENT_SPEED_OPTIONS,
  AGENT_VOICE_OPTIONS as AGENT_FEATURE_VOICE_OPTIONS,
  getVoiceById
} from './dummy-data'
import {
  clearAgentVoicePreviewCache,
  shouldRouteAgentVoicePreviewThroughWebAudio,
  useAgentVoicePreview
} from './useAgentVoicePreview'
import { DashboardApp } from '../../App'
import { ThemeProvider } from '../../context/ThemeContext'
import { ToastProvider } from '../../components/Toast'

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

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void } }
    createElement: (tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
    addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void
    removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void
  }
  if (!doc.documentElement.classList) {
    doc.documentElement.classList = {
      add: () => {},
      remove: () => {}
    }
  }
  if (!doc.addEventListener) {
    doc.addEventListener = () => {}
  }
  if (!doc.removeEventListener) {
    doc.removeEventListener = () => {}
  }
  const docAny = doc as unknown as { __kestrelAgentVoicePatched?: boolean }
  if (!docAny.__kestrelAgentVoicePatched) {
    docAny.__kestrelAgentVoicePatched = true
    const origCreateElement = doc.createElement
    doc.createElement = function wrappedCreateElement(tag: string): MockDomNode {
      const el = origCreateElement.call(this, tag)
      if (tag.toLowerCase() === 'video') {
        el.play = () => Promise.resolve()
      }
      return el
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

interface MockAudioInstance {
  src: string
  listeners: Record<string, Array<() => void>>
  pause: ReturnType<typeof vi.fn>
  play: ReturnType<typeof vi.fn>
  addEventListener: (
    event: string,
    cb: () => void,
    options?: boolean | { once?: boolean }
  ) => void
  emitEnded: () => void
  emitError: () => void
}

function installAudioMocks(): {
  audioInstances: MockAudioInstance[]
  blobUrls: string[]
  revokedUrls: string[]
} {
  const audioInstances: MockAudioInstance[] = []
  const blobUrls: string[] = []
  const revokedUrls: string[] = []
  let seq = 0

  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
    const url = `blob:mock-audio-${++seq}`
    blobUrls.push(url)
    return url
  })
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
    revokedUrls.push(url)
  })

  const MockAudio = vi.fn(function MockAudioCtor(this: MockAudioInstance, src = '') {
    this.src = src
    this.listeners = {}
    this.pause = vi.fn()
    this.play = vi.fn(async () => undefined)
    this.addEventListener = (
      event: string,
      cb: () => void,
      options?: boolean | { once?: boolean }
    ) => {
      if (!this.listeners[event]) this.listeners[event] = []
      const once = typeof options === 'object' && options !== null && options.once
      if (once) {
        const wrapped = (): void => {
          this.listeners[event] = (this.listeners[event] ?? []).filter(
            (fn) => fn !== wrapped
          )
          cb()
        }
        this.listeners[event].push(wrapped)
      } else {
        this.listeners[event].push(cb)
      }
    }
    this.emitEnded = () => {
      for (const cb of [...(this.listeners['ended'] ?? [])]) cb()
    }
    this.emitError = () => {
      for (const cb of [...(this.listeners['error'] ?? [])]) cb()
    }
    audioInstances.push(this)
  })

  ;(globalThis as unknown as { Audio: unknown }).Audio = MockAudio
  ;(globalThis.window as unknown as { Audio: unknown }).Audio = MockAudio

  return { audioInstances, blobUrls, revokedUrls }
}

function createDeferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (err: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('Agent Voice personas, preview hook, orbs, settings & notch wiring', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    clearAgentVoicePreviewCache()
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
    delete (globalThis.window as unknown as { api?: unknown }).api
    delete (globalThis.window as unknown as { electron?: unknown }).electron
    delete (globalThis.window as unknown as { navigator?: unknown }).navigator
    delete (globalThis.window as unknown as { AudioContext?: unknown }).AudioContext
    delete (globalThis.window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext
    delete (globalThis as unknown as { Audio?: unknown }).Audio
    delete (globalThis.window as unknown as { Audio?: unknown }).Audio
    vi.restoreAllMocks()
  })

  it('has a valid PNG header on jarvisReactor.png (no stray leading bytes)', () => {
    const fsModule = (
      globalThis as unknown as {
        process?: {
          getBuiltinModule?: (name: string) => {
            readFileSync: (fileUrl: URL) => Uint8Array
          }
        }
      }
    ).process?.getBuiltinModule?.('node:fs')
    expect(fsModule).toBeDefined()
    const pngUrl = new URL('../../voiceos-notch/assets/jarvisReactor.png', import.meta.url)
    const bytes = fsModule!.readFileSync(pngUrl)
    expect(Array.from(bytes.subarray(0, 8))).toEqual([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a
    ])
  })

  it('aligns voiceos-notch/voices.ts and features/agent/dummy-data.ts with shared/agent-voices.ts', () => {
    expect(NOTCH_VOICE_OPTIONS).toEqual(SHARED_VOICE_OPTIONS)
    expect(AGENT_FEATURE_VOICE_OPTIONS).toEqual(SHARED_VOICE_OPTIONS)
    expect(getNotchVoiceById('fish-jarvis').id).toBe('xai-leo')
    expect(getVoiceById('fish-jarvis').id).toBe('xai-leo')
    expect(getVoiceById('gemini-live-midnight').kokoroVoice).toBe('am_michael')
    expect(AGENT_SPEED_OPTIONS.map((o) => ({ id: o.id, speed: o.speed }))).toEqual([
      { id: 'slow', speed: 0.85 },
      { id: 'normal', speed: DEFAULT_AGENT_VOICE_SPEED },
      { id: 'fast', speed: 2.0 }
    ])
  })

  describe('AgentVoiceOrb', () => {
    it('renders distinct cloudTone textures & glow for Sky/Dawn/Dusk/Midnight and jarvisReactor for Jarvis', async () => {
      const sky = SHARED_VOICE_OPTIONS[0]
      const dawn = SHARED_VOICE_OPTIONS[1]
      const dusk = SHARED_VOICE_OPTIONS[2]
      const midnight = SHARED_VOICE_OPTIONS[3]
      const jarvis = SHARED_VOICE_OPTIONS[4]

      const snapshots: Array<{
        tone: string
        bgImage: unknown
        glow: unknown
      }> = []

      for (const voice of [sky, dawn, dusk, midnight]) {
        await act(async () => {
          root.render(createElement(AgentVoiceOrb, { voice, size: 28 }))
        })
        const cloud = findNode(container, (n) => hasClass(n, 'cloud-viewport'))
        expect(cloud).not.toBeNull()
        const cloudProps = getProps(cloud!)
        const style = cloudProps?.style as Record<string, unknown> | undefined
        const glowNode = findNode(
          container,
          (n) => getAttr(n, 'data-glow-color') === voice.glowColor
        )
        expect(glowNode).not.toBeNull()
        const imgs = findAllNodes(container, (n) => isTag(n, 'img'))
        expect(imgs.length).toBe(1) // lens.png overlay
        snapshots.push({
          tone: voice.cloudTone,
          bgImage: style?.backgroundImage,
          glow: voice.glowColor
        })
      }

      // All 4 cloud tones have distinct cloud background textures
      const uniqueBgImages = new Set(snapshots.map((s) => s.bgImage))
      expect(uniqueBgImages.size).toBe(4)

      // Jarvis renders custom jarvisReactor img without .cloud-viewport
      await act(async () => {
        root.render(createElement(AgentVoiceOrb, { voice: jarvis, size: 28 }))
      })
      expect(findNode(container, (n) => hasClass(n, 'cloud-viewport'))).toBeNull()
      const jarvisImg = findNode(container, (n) => isTag(n, 'img'))
      expect(jarvisImg).not.toBeNull()
      expect(String(getProps(jarvisImg!)?.src ?? '')).toContain('jarvisReactor')
    })
  })

  describe('useAgentVoicePreview', () => {
    function mountHook(
      options: Parameters<typeof useAgentVoicePreview>[0]
    ): { current: ReturnType<typeof useAgentVoicePreview> } {
      const result: { current: ReturnType<typeof useAgentVoicePreview> } = {
        current: undefined as unknown as ReturnType<typeof useAgentVoicePreview>
      }
      function Harness() {
        result.current = useAgentVoicePreview(options)
        return null
      }
      act(() => {
        root.render(createElement(Harness))
      })
      return result
    }

    it('caches synthesized clips by voice+speed+text and deduplicates in-flight requests', async () => {
      const { audioInstances } = installAudioMocks()
      const deferred = createDeferred<Uint8Array>()
      const synthesizeSpeech = vi
        .fn()
        .mockReturnValueOnce(deferred.promise)
        .mockResolvedValueOnce(new Uint8Array([4, 5, 6]))

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        synthesizeSpeech
      }

      let currentSpeed = 1.2
      const hook = mountHook({
        resolvePlaybackRate: () => currentSpeed
      })

      const sky = SHARED_VOICE_OPTIONS[0]

      // Start two concurrent calls for the same voice/speed -> single synthesis call
      let p1!: Promise<void>
      let p2!: Promise<void>
      act(() => {
        p1 = hook.current.playPreview(sky)
        p2 = hook.current.playPreview(sky)
      })
      expect(synthesizeSpeech).toHaveBeenCalledTimes(1)
      expect(synthesizeSpeech).toHaveBeenCalledWith(sky.previewText, {
        voice: sky.id,
        speed: 1.2
      })

      await act(async () => {
        deferred.resolve(new Uint8Array([1, 2, 3]))
        await Promise.all([p1, p2])
      })

      expect(hook.current.playingVoiceId).toBe(sky.id)
      expect(audioInstances.length).toBe(1)

      // Third call with same voice & speed hits cache
      await act(async () => {
        await hook.current.playPreview(sky)
      })
      expect(synthesizeSpeech).toHaveBeenCalledTimes(1)

      // Changing speed misses cache and synthesizes with new speed
      currentSpeed = 2.0
      hook.current.setPlaybackRate(2.0)
      await act(async () => {
        await hook.current.playPreview(sky)
      })
      expect(synthesizeSpeech).toHaveBeenCalledTimes(2)
      expect(synthesizeSpeech).toHaveBeenLastCalledWith(sky.previewText, {
        voice: sky.id,
        speed: 2.0
      })
    })

    it('applies latest-wins cancellation and cleans up audio, WebAudio source, and blob URL on stopPreview', async () => {
      const { audioInstances, blobUrls, revokedUrls } = installAudioMocks()
      const skyDeferred = createDeferred<Uint8Array>()
      const dawnDeferred = createDeferred<Uint8Array>()

      const synthesizeSpeech = vi.fn((_text: string, opts?: { voice?: string }) => {
        if (opts?.voice === 'gemini-live-zephyr') return skyDeferred.promise
        return dawnDeferred.promise
      })

      const sourceDisconnect = vi.fn()
      const sourceConnect = vi.fn()
      const analyserConnect = vi.fn()
      const mockAnalyser = {
        fftSize: 0,
        smoothingTimeConstant: 0,
        connect: analyserConnect,
        getByteTimeDomainData: vi.fn()
      }
      const MockAudioContext = vi.fn(function MockCtx(this: Record<string, unknown>) {
        this.state = 'running'
        this.destination = {}
        this.resume = vi.fn(async () => undefined)
        this.close = vi.fn(async () => undefined)
        this.createAnalyser = vi.fn(() => mockAnalyser)
        this.createMediaElementSource = vi.fn(() => ({
          connect: sourceConnect,
          disconnect: sourceDisconnect
        }))
      })

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        synthesizeSpeech
      }
      ;(globalThis.window as unknown as { AudioContext: unknown }).AudioContext =
        MockAudioContext

      const hook = mountHook({
        resolvePlaybackRate: () => 1.2
      })

      const sky = SHARED_VOICE_OPTIONS[0]
      const dawn = SHARED_VOICE_OPTIONS[1]

      let skyPromise!: Promise<void>
      let dawnPromise!: Promise<void>
      act(() => {
        skyPromise = hook.current.playPreview(sky)
        dawnPromise = hook.current.playPreview(dawn)
      })
      expect(hook.current.loadingVoiceId).toBe(dawn.id)

      // Stale sky resolves first — must be ignored
      await act(async () => {
        skyDeferred.resolve(new Uint8Array([1, 1]))
        await skyPromise
      })
      expect(audioInstances).toHaveLength(0)
      expect(hook.current.playingVoiceId).toBeNull()

      // Latest dawn resolves and plays through AnalyserNode
      await act(async () => {
        dawnDeferred.resolve(new Uint8Array([2, 2]))
        await dawnPromise
      })
      expect(audioInstances).toHaveLength(1)
      expect(hook.current.playingVoiceId).toBe(dawn.id)
      expect(hook.current.loadingVoiceId).toBeNull()
      expect(mockAnalyser.fftSize).toBe(256)
      expect(mockAnalyser.smoothingTimeConstant).toBe(0.7)
      expect(sourceConnect).toHaveBeenCalledWith(mockAnalyser)
      expect(hook.current.analyserRef.current).toBe(mockAnalyser)

      // stopPreview pauses audio, disconnects source, revokes blob URL, clears state
      act(() => {
        hook.current.stopPreview()
      })
      expect(audioInstances[0].pause).toHaveBeenCalledTimes(1)
      expect(sourceDisconnect).toHaveBeenCalledTimes(1)
      expect(revokedUrls).toContain(blobUrls[0])
      expect(hook.current.playingVoiceId).toBeNull()
      expect(hook.current.loadingVoiceId).toBeNull()
    })

    it('runs prefetchAll sequentially priority-first and pauses background prefetch while user playPreview starts', async () => {
      installAudioMocks()
      const callOrder: string[] = []
      const deferredByVoice = new Map<string, ReturnType<typeof createDeferred<Uint8Array>>>()

      const synthesizeSpeech = vi.fn((_text: string, opts?: { voice?: string }) => {
        const voiceId = opts?.voice ?? 'unknown'
        callOrder.push(voiceId)
        const d = createDeferred<Uint8Array>()
        deferredByVoice.set(voiceId, d)
        return d.promise
      })

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        synthesizeSpeech
      }

      const hook = mountHook({
        prefetchVoices: SHARED_VOICE_OPTIONS,
        priorityVoiceId: 'xai-leo',
        resolvePlaybackRate: () => 1.2
      })

      // Start prefetchAll: should immediately issue ONLY priority voice ('xai-leo')
      let prefetchPromise!: Promise<void>
      act(() => {
        prefetchPromise = hook.current.prefetchAll()
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(callOrder).toEqual(['xai-leo'])

      // While 'xai-leo' is synthesizing, user clicks Dusk ('gemini-live-laomedeia')
      const dusk = SHARED_VOICE_OPTIONS[2]
      let playPromise!: Promise<void>
      act(() => {
        playPromise = hook.current.playPreview(dusk)
      })
      await act(async () => {
        await Promise.resolve()
      })
      expect(callOrder).toEqual(['xai-leo', 'gemini-live-laomedeia'])

      // Priority prefetch finishes — queue must PAUSE before synthesizing Sky because user preview is still loading
      await act(async () => {
        deferredByVoice.get('xai-leo')!.resolve(new Uint8Array([1]))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(callOrder).toEqual(['xai-leo', 'gemini-live-laomedeia'])

      // User's Dusk preview finishes synthesis and starts playing -> prefetch resumes sequentially
      await act(async () => {
        deferredByVoice.get('gemini-live-laomedeia')!.resolve(new Uint8Array([2]))
        await playPromise
      })
      expect(hook.current.playingVoiceId).toBe('gemini-live-laomedeia')
      expect(callOrder).toEqual(['xai-leo', 'gemini-live-laomedeia', 'gemini-live-zephyr'])

      // Resolve remaining queued voices one by one sequentially
      await act(async () => {
        deferredByVoice.get('gemini-live-zephyr')!.resolve(new Uint8Array([3]))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(callOrder).toEqual([
        'xai-leo',
        'gemini-live-laomedeia',
        'gemini-live-zephyr',
        'gemini-live-umbriel'
      ])

      await act(async () => {
        deferredByVoice.get('gemini-live-umbriel')!.resolve(new Uint8Array([4]))
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(callOrder).toEqual([
        'xai-leo',
        'gemini-live-laomedeia',
        'gemini-live-zephyr',
        'gemini-live-umbriel',
        'gemini-live-midnight'
      ])

      await act(async () => {
        deferredByVoice.get('gemini-live-midnight')!.resolve(new Uint8Array([5]))
        await prefetchPromise
      })
      // Dusk was already cached by playPreview, so it was not synthesized twice
      expect(synthesizeSpeech).toHaveBeenCalledTimes(5)
    })
  })

  describe('AgentVoiceSection & AgentPage settings persistence', () => {
    it('hydrates from getSettings(), reacts to onSettingsChanged, previews & persists voice/speed, and stops preview on toggle off', async () => {
      const { audioInstances } = installAudioMocks()
      const synthesizeSpeech = vi.fn(async () => new Uint8Array([9, 8, 7]))
      const saveSettings = vi.fn(async () => ({}))
      let settingsChangedCb: ((next: KestrelSettings) => void) | null = null

      const initialLoadedSettings: Partial<KestrelSettings> = {
        agentVoiceId: 'gemini-live-umbriel',
        agentVoiceSpeed: 2.0,
        agentVoiceEnabled: true
      }

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        getSettings: vi.fn(async () => initialLoadedSettings as KestrelSettings),
        saveSettings: saveSettings as unknown as KestrelApi['saveSettings'],
        onSettingsChanged: vi.fn((cb) => {
          settingsChangedCb = cb
          return () => {}
        }),
        synthesizeSpeech
      }

      await act(async () => {
        root.render(createElement(AgentPage))
      })
      await act(async () => {
        await Promise.resolve()
      })

      // Hydrated to Dawn + Fast + enabled
      const selectorBtn = findNode(
        container,
        (n) => hasClass(n, 'agent-voice-selector-btn')
      )!
      expect(getAttr(selectorBtn, 'aria-label')).toBe('Selected Agent voice: Dawn')

      const fastBtn = findNode(
        container,
        (n) => hasClass(n, 'agent-speed-btn') && getNodeText(n) === 'Fast'
      )!
      expect(getAttr(fastBtn, 'aria-pressed')).toBe('true')

      // Open dropdown and select Jarvis -> persists agentVoiceId and triggers preview with speed 2.0
      await clickNode(selectorBtn)
      const jarvisItem = findAllNodes(container, (n) =>
        hasClass(n, 'agent-voice-menu-item')
      ).find((n) => getNodeText(n).includes('Jarvis'))!
      await clickNode(jarvisItem)
      await act(async () => {
        await Promise.resolve()
      })

      expect(saveSettings).toHaveBeenCalledWith({ agentVoiceId: 'xai-leo' })
      expect(synthesizeSpeech).toHaveBeenCalledWith(
        SHARED_VOICE_OPTIONS[4].previewText,
        { voice: 'xai-leo', speed: 2.0 }
      )
      expect(audioInstances.length).toBeGreaterThanOrEqual(1)
      expect(findNode(container, (n) => hasClass(n, 'agent-voice-menu'))).not.toBeNull()
      expect(getAttr(selectorBtn, 'aria-expanded')).toBe('true')

      // Change speed to Slow -> persists agentVoiceSpeed: 0.85
      const slowBtn = findNode(
        container,
        (n) => hasClass(n, 'agent-speed-btn') && getNodeText(n) === 'Slow'
      )!
      await clickNode(slowBtn)
      expect(saveSettings).toHaveBeenCalledWith({ agentVoiceSpeed: 0.85 })

      // Toggle off -> stops active preview and persists agentVoiceEnabled: false
      const switchBtn = findNode(
        container,
        (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Enable Agent voice'
      )!
      await clickNode(switchBtn)
      expect(saveSettings).toHaveBeenCalledWith({ agentVoiceEnabled: false })
      expect(audioInstances[audioInstances.length - 1].pause).toHaveBeenCalled()

      // External settings change syncs UI
      await act(async () => {
        settingsChangedCb?.({
          agentVoiceId: 'gemini-live-laomedeia',
          agentVoiceSpeed: 1.2,
          agentVoiceEnabled: true
        } as KestrelSettings)
      })
      const updatedSelector = findNode(
        container,
        (n) => hasClass(n, 'agent-voice-selector-btn')
      )!
      expect(getAttr(updatedSelector, 'aria-label')).toBe('Selected Agent voice: Dusk')
    })

    it('calls stopPreview when confirmationEnabled switches to false in AgentVoiceSection', async () => {
      const { audioInstances } = installAudioMocks()
      const deferred = createDeferred<Uint8Array>()
      const synthesizeSpeech = vi.fn(() => deferred.promise)

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        synthesizeSpeech
      }

      const renderSection = async (enabled: boolean) => {
        await act(async () => {
          root.render(
            createElement(AgentVoiceSection, {
              selectedVoiceId: DEFAULT_AGENT_VOICE_ID,
              selectedSpeed: 'normal',
              confirmationEnabled: enabled,
              onSelectVoice: vi.fn(),
              onSelectSpeed: vi.fn(),
              onToggleConfirmation: vi.fn()
            })
          )
        })
      }

      await renderSection(true)
      const selectorBtn = findNode(container, (n) =>
        hasClass(n, 'agent-voice-selector-btn')
      )!
      await clickNode(selectorBtn)
      const skyItem = findAllNodes(container, (n) =>
        hasClass(n, 'agent-voice-menu-item')
      )[0]
      await clickNode(skyItem)

      await act(async () => {
        deferred.resolve(new Uint8Array([1, 2, 3]))
        await Promise.resolve()
      })
      expect(audioInstances.length).toBeGreaterThanOrEqual(1)

      await renderSection(false)
      expect(audioInstances[audioInstances.length - 1].pause).toHaveBeenCalled()
    })
  })

  describe('Notch voice helpers', () => {
    it('resolves voice settings, passes { voice, speed } when enabled, and suppresses speech when muted', () => {
      expect(
        resolveNotchAgentVoiceSettings({
          agentVoiceId: 'fish-jarvis',
          agentVoiceSpeed: 1.5,
          agentVoiceEnabled: true
        })
      ).toEqual({
        voiceId: 'xai-leo',
        speed: 2.0,
        enabled: true
      })

      expect(
        getNotchSpeechPlan({
          spoken: '  Done!  ',
          voiceId: 'xai-leo',
          speed: 0.85,
          enabled: true
        })
      ).toEqual({
        shouldSpeak: true,
        text: 'Done!',
        options: { voice: 'xai-leo', speed: 0.85 }
      })

      expect(
        getNotchSpeechPlan({
          spoken: 'Done!',
          voiceId: 'xai-leo',
          speed: 0.85,
          enabled: false
        })
      ).toEqual({
        shouldSpeak: false
      })
    })

    it('stops speech and persists agentVoiceEnabled on toggle', () => {
      const stopSpeech = vi.fn()
      const saveSettings = vi.fn(async () => ({}) as never)

      const nextMuted = toggleNotchAgentVoice({
        currentEnabled: true,
        stopSpeech,
        saveSettings
      })
      expect(nextMuted).toBe(false)
      expect(stopSpeech).toHaveBeenCalledTimes(1)
      expect(saveSettings).toHaveBeenCalledWith({ agentVoiceEnabled: false })

      const nextUnmuted = toggleNotchAgentVoice({
        currentEnabled: false,
        stopSpeech,
        saveSettings
      })
      expect(nextUnmuted).toBe(true)
      expect(stopSpeech).toHaveBeenCalledTimes(1)
      expect(saveSettings).toHaveBeenCalledWith({ agentVoiceEnabled: true })
    })
  })

  describe('VoiceOS parity fixes', () => {
    function mountPreviewHook(
      options: Parameters<typeof useAgentVoicePreview>[0] = {}
    ): { current: ReturnType<typeof useAgentVoicePreview> } {
      const result: { current: ReturnType<typeof useAgentVoicePreview> } = {
        current: undefined as unknown as ReturnType<typeof useAgentVoicePreview>
      }
      function Harness() {
        result.current = useAgentVoicePreview(options)
        return null
      }
      act(() => {
        root.render(createElement(Harness))
      })
      return result
    }

    it('permits self, data:, and blob: in main window index.html media-src CSP', () => {
      const fsModule = (
        globalThis as unknown as {
          process?: {
            getBuiltinModule?: (name: string) => {
              readFileSync: (fileUrl: URL, encoding: string) => string
            }
          }
        }
      ).process?.getBuiltinModule?.('node:fs')
      expect(fsModule).toBeDefined()

      const html = fsModule!.readFileSync(
        new URL('../../../index.html', import.meta.url),
        'utf-8'
      )
      const cspMatch = html.match(
        /http-equiv=["']Content-Security-Policy["'][\s\S]*?content="([^"]+)"/i
      )
      expect(cspMatch).not.toBeNull()

      const directives = cspMatch![1]
        .split(';')
        .map((part) => part.trim())
        .filter(Boolean)
      const mediaSrc = directives.find((d) => d.startsWith('media-src '))
      expect(mediaSrc).toBeDefined()
      const tokens = mediaSrc!.split(/\s+/)
      expect(tokens).toContain("'self'")
      expect(tokens).toContain('data:')
      expect(tokens).toContain('blob:')
    })

    it('matches VoiceOS shouldRouteAgentVoicePreviewThroughWebAudio and skips WebAudio routing on Windows', async () => {
      expect(shouldRouteAgentVoicePreviewThroughWebAudio('win32')).toBe(false)
      expect(shouldRouteAgentVoicePreviewThroughWebAudio('darwin')).toBe(true)
      expect(shouldRouteAgentVoicePreviewThroughWebAudio('linux')).toBe(true)
      expect(shouldRouteAgentVoicePreviewThroughWebAudio(undefined)).toBe(true)

      const { audioInstances, blobUrls, revokedUrls } = installAudioMocks()
      const synthesizeSpeech = vi.fn(async () => new Uint8Array([1, 2, 3, 4]))
      const createMediaElementSource = vi.fn()
      const MockAudioContext = vi.fn(function MockCtx(this: Record<string, unknown>) {
        this.state = 'running'
        this.destination = {}
        this.resume = vi.fn(async () => undefined)
        this.close = vi.fn(async () => undefined)
        this.createAnalyser = vi.fn()
        this.createMediaElementSource = createMediaElementSource
      })

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        synthesizeSpeech
      }
      ;(globalThis.window as unknown as { AudioContext: unknown }).AudioContext =
        MockAudioContext
      ;(
        globalThis.window as unknown as {
          electron?: { process?: { platform?: string } }
        }
      ).electron = { process: { platform: 'win32' } }

      const hook = mountPreviewHook()
      const sky = SHARED_VOICE_OPTIONS[0]

      await act(async () => {
        await hook.current.playPreview(sky)
      })

      expect(MockAudioContext).not.toHaveBeenCalled()
      expect(createMediaElementSource).not.toHaveBeenCalled()
      expect(hook.current.analyserRef.current).toBeNull()
      expect(audioInstances).toHaveLength(1)
      expect(audioInstances[0].play).toHaveBeenCalledTimes(1)
      expect(hook.current.playingVoiceId).toBe(sky.id)

      await act(async () => {
        audioInstances[0].emitEnded()
      })
      expect(hook.current.playingVoiceId).toBeNull()
      expect(revokedUrls).toContain(blobUrls[0])

      // Also detects Windows from navigator.platform starting with 'Win'
      clearAgentVoicePreviewCache()
      delete (globalThis.window as unknown as { electron?: unknown }).electron
      ;(
        globalThis.window as unknown as { navigator?: { platform?: string } }
      ).navigator = { platform: 'Win32' }

      await act(async () => {
        await hook.current.playPreview(sky)
      })
      expect(MockAudioContext).not.toHaveBeenCalled()
      expect(audioInstances).toHaveLength(2)
      expect(hook.current.playingVoiceId).toBe(sky.id)
    })

    it('cleans up state and revokes blob URL when audio errors without WebAudio fallback', async () => {
      const { audioInstances, blobUrls, revokedUrls } = installAudioMocks()
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const synthesizeSpeech = vi.fn(async () => new Uint8Array([10, 20, 30]))

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        synthesizeSpeech
      }
      ;(
        globalThis.window as unknown as {
          electron?: { process?: { platform?: string } }
        }
      ).electron = { process: { platform: 'win32' } }

      const hook = mountPreviewHook()
      const sky = SHARED_VOICE_OPTIONS[0]

      await act(async () => {
        await hook.current.playPreview(sky)
      })
      expect(hook.current.playingVoiceId).toBe(sky.id)

      await act(async () => {
        audioInstances[0].emitError()
        await Promise.resolve()
      })

      expect(hook.current.playingVoiceId).toBeNull()
      expect(hook.current.loadingVoiceId).toBeNull()
      expect(revokedUrls).toContain(blobUrls[0])
      expect(warnSpy).toHaveBeenCalled()
    })

    it('falls back once to AudioContext.decodeAudioData -> AudioBufferSourceNode on audio error/reject and stops cleanly on stopPreview', async () => {
      const { audioInstances, blobUrls, revokedUrls } = installAudioMocks()
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const clipBytes = new Uint8Array([82, 73, 70, 70])
      const synthesizeSpeech = vi.fn(async () => clipBytes)

      const mockDecodedBuffer = { duration: 1.5 }
      const bufferSources: Array<{
        buffer: unknown
        onended: (() => void) | null
        connect: ReturnType<typeof vi.fn>
        start: ReturnType<typeof vi.fn>
        stop: ReturnType<typeof vi.fn>
        disconnect: ReturnType<typeof vi.fn>
      }> = []
      const mockDestination = { kind: 'audio-destination' }
      const decodeAudioData = vi.fn(async (buf: ArrayBuffer) => {
        expect(Array.from(new Uint8Array(buf))).toEqual([82, 73, 70, 70])
        return mockDecodedBuffer
      })
      const createBufferSource = vi.fn(() => {
        const src = {
          buffer: null as unknown,
          onended: null as (() => void) | null,
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
          disconnect: vi.fn()
        }
        bufferSources.push(src)
        return src
      })
      const MockAudioContext = vi.fn(function MockCtx(this: Record<string, unknown>) {
        this.state = 'running'
        this.destination = mockDestination
        this.resume = vi.fn(async () => undefined)
        this.close = vi.fn(async () => undefined)
        this.decodeAudioData = decodeAudioData
        this.createBufferSource = createBufferSource
      })

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        synthesizeSpeech
      }
      ;(globalThis.window as unknown as { AudioContext: unknown }).AudioContext =
        MockAudioContext
      ;(
        globalThis.window as unknown as {
          electron?: { process?: { platform?: string } }
        }
      ).electron = { process: { platform: 'win32' } }

      const hook = mountPreviewHook()
      const sky = SHARED_VOICE_OPTIONS[0]

      // Start playback where audio.play() rejects AND 'error' fires -> fallback runs exactly once
      let playPromise!: Promise<void>
      act(() => {
        playPromise = hook.current.playPreview(sky)
      })
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(audioInstances).toHaveLength(1)
      const firstAudio = audioInstances[0]
      firstAudio.play.mockRejectedValueOnce(new Error('NotSupportedError'))
      await act(async () => {
        firstAudio.emitError()
        await playPromise
      })

      expect(revokedUrls).toContain(blobUrls[0])
      expect(decodeAudioData).toHaveBeenCalledTimes(1)
      expect(createBufferSource).toHaveBeenCalledTimes(1)
      expect(bufferSources[0].buffer).toBe(mockDecodedBuffer)
      expect(bufferSources[0].connect).toHaveBeenCalledWith(mockDestination)
      expect(bufferSources[0].start).toHaveBeenCalledTimes(1)
      expect(hook.current.playingVoiceId).toBe(sky.id)
      expect(hook.current.loadingVoiceId).toBeNull()
      expect(warnSpy).not.toHaveBeenCalled()
      // Cached clip buffer must not have been detached by decodeAudioData
      expect(clipBytes.byteLength).toBe(4)

      // stopPreview stops and disconnects the active AudioBufferSourceNode immediately
      act(() => {
        hook.current.stopPreview()
      })
      expect(bufferSources[0].stop).toHaveBeenCalledTimes(1)
      expect(bufferSources[0].disconnect).toHaveBeenCalledTimes(1)
      expect(hook.current.playingVoiceId).toBeNull()

      // Async 'error' after audio.play() resolved triggers decodeAudioData fallback once and onended clears playingVoiceId
      const dawn = SHARED_VOICE_OPTIONS[1]
      await act(async () => {
        await hook.current.playPreview(dawn)
      })
      expect(audioInstances).toHaveLength(2)
      expect(hook.current.playingVoiceId).toBe(dawn.id)

      await act(async () => {
        audioInstances[1].emitError()
        await Promise.resolve()
        await Promise.resolve()
      })
      expect(decodeAudioData).toHaveBeenCalledTimes(2)
      expect(bufferSources).toHaveLength(2)
      expect(bufferSources[1].start).toHaveBeenCalledTimes(1)
      expect(hook.current.playingVoiceId).toBe(dawn.id)

      await act(async () => {
        bufferSources[1].onended?.()
      })
      expect(bufferSources[1].disconnect).toHaveBeenCalledTimes(1)
      expect(hook.current.playingVoiceId).toBeNull()

      // If decodeAudioData itself rejects, logs console.warn and leaves state clean
      decodeAudioData.mockRejectedValueOnce(new Error('decode failed'))
      const dusk = SHARED_VOICE_OPTIONS[2]
      const OrigAudio = (globalThis.window as unknown as { Audio: new (src?: string) => MockAudioInstance }).Audio
      const RejectingAudio = vi.fn(function RejectingAudioCtor(this: MockAudioInstance, src = '') {
        const inst = new OrigAudio(src)
        inst.play.mockRejectedValueOnce(new Error('audio rejected'))
        return inst
      })
      ;(globalThis as unknown as { Audio: unknown }).Audio = RejectingAudio
      ;(globalThis.window as unknown as { Audio: unknown }).Audio = RejectingAudio

      await act(async () => {
        await hook.current.playPreview(dusk)
      })
      expect(warnSpy).toHaveBeenCalled()
      expect(hook.current.playingVoiceId).toBeNull()
      expect(hook.current.loadingVoiceId).toBeNull()
    })

    it('keeps dropdown open when clicking personas sequentially in AgentVoiceSection and closes on trigger click', async () => {
      const { audioInstances } = installAudioMocks()
      const synthesizeSpeech = vi.fn(async () => new Uint8Array([1, 2, 3]))
      const onSelectVoice = vi.fn()

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        synthesizeSpeech
      }

      await act(async () => {
        root.render(
          createElement(AgentVoiceSection, {
            selectedVoiceId: DEFAULT_AGENT_VOICE_ID,
            selectedSpeed: 'fast',
            confirmationEnabled: true,
            onSelectVoice,
            onSelectSpeed: vi.fn(),
            onToggleConfirmation: vi.fn()
          })
        )
      })

      const selectorBtn = findNode(container, (n) =>
        hasClass(n, 'agent-voice-selector-btn')
      )!
      await clickNode(selectorBtn)
      expect(findNode(container, (n) => hasClass(n, 'agent-voice-menu'))).not.toBeNull()

      const dawnItem = findAllNodes(container, (n) =>
        hasClass(n, 'agent-voice-menu-item')
      ).find((n) => getNodeText(n).includes('Dawn'))!
      await clickNode(dawnItem)
      await act(async () => {
        await Promise.resolve()
      })

      expect(onSelectVoice).toHaveBeenCalledWith('gemini-live-umbriel')
      expect(synthesizeSpeech).toHaveBeenCalledWith(
        SHARED_VOICE_OPTIONS[1].previewText,
        { voice: 'gemini-live-umbriel', speed: 2.0 }
      )
      expect(findNode(container, (n) => hasClass(n, 'agent-voice-menu'))).not.toBeNull()
      expect(getAttr(selectorBtn, 'aria-expanded')).toBe('true')

      const jarvisItem = findAllNodes(container, (n) =>
        hasClass(n, 'agent-voice-menu-item')
      ).find((n) => getNodeText(n).includes('Jarvis'))!
      await clickNode(jarvisItem)
      await act(async () => {
        await Promise.resolve()
      })

      expect(onSelectVoice).toHaveBeenCalledWith('xai-leo')
      expect(synthesizeSpeech).toHaveBeenCalledWith(
        SHARED_VOICE_OPTIONS[4].previewText,
        { voice: 'xai-leo', speed: 2.0 }
      )
      expect(audioInstances[0].pause).toHaveBeenCalled()
      expect(findNode(container, (n) => hasClass(n, 'agent-voice-menu'))).not.toBeNull()

      // Clicking trigger button closes the dropdown
      await clickNode(selectorBtn)
      expect(findNode(container, (n) => hasClass(n, 'agent-voice-menu'))).toBeNull()
      expect(getAttr(selectorBtn, 'aria-expanded')).toBe('false')
    })

    it('stays silent when toggling Agent voice ON or changing speed presets', async () => {
      const { audioInstances } = installAudioMocks()
      const synthesizeSpeech = vi.fn(async () => new Uint8Array([5, 6, 7]))
      const onSelectSpeed = vi.fn()
      const onToggleConfirmation = vi.fn()

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        synthesizeSpeech
      }

      const renderSection = async (
        enabled: boolean,
        speed: 'slow' | 'normal' | 'fast'
      ) => {
        await act(async () => {
          root.render(
            createElement(AgentVoiceSection, {
              selectedVoiceId: DEFAULT_AGENT_VOICE_ID,
              selectedSpeed: speed,
              confirmationEnabled: enabled,
              onSelectVoice: vi.fn(),
              onSelectSpeed,
              onToggleConfirmation
            })
          )
        })
      }

      await renderSection(false, 'normal')
      const switchBtn = findNode(
        container,
        (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Enable Agent voice'
      )!
      await clickNode(switchBtn)
      expect(onToggleConfirmation).toHaveBeenCalledWith(true)

      await renderSection(true, 'normal')
      await act(async () => {
        await Promise.resolve()
      })
      expect(audioInstances).toHaveLength(0)

      for (const [label, preset] of [
        ['Slow', 'slow'],
        ['Normal', 'normal'],
        ['Fast', 'fast']
      ] as const) {
        const speedBtn = findNode(
          container,
          (n) => hasClass(n, 'agent-speed-btn') && getNodeText(n) === label
        )!
        await clickNode(speedBtn)
        expect(onSelectSpeed).toHaveBeenCalledWith(preset)
        await renderSection(true, preset)
        await act(async () => {
          await Promise.resolve()
        })
        expect(audioInstances).toHaveLength(0)
      }
    })

    it('syncs DashboardApp header orb with selected persona and handles missing getSettings cleanly', async () => {
      const settingsListeners: Array<(next: KestrelSettings) => void> = []

      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        listHistory: vi.fn(async () => []),
        getAuthState: vi.fn(async () => ({
          status: 'authenticated' as const,
          user: { id: 'u1', email: 'test@example.com', name: 'Test' },
          tokens: { accessToken: 'test-token' }
        })),
        onAuthStateChanged: vi.fn(() => () => {})
      }

      await act(async () => {
        root.render(
          createElement(
            ThemeProvider,
            null,
            createElement(ToastProvider, null, createElement(DashboardApp))
          )
        )
      })
      await act(async () => {
        await Promise.resolve()
      })

      const defaultOrb = findNode(
        container,
        (n) => getAttr(n, 'data-testid') === 'voice-orb'
      )
      expect(defaultOrb).not.toBeNull()
      expect(findNode(defaultOrb!, (n) => isTag(n, 'video'))).not.toBeNull()

      await act(async () => {
        root.unmount()
      })
      root = createRoot(container as unknown as HTMLElement)

      // Now mount with Jarvis in getSettings() and update via onSettingsChanged()
      ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
        listHistory: vi.fn(async () => []),
        getAuthState: vi.fn(async () => ({
          status: 'authenticated' as const,
          user: { id: 'u1', email: 'test@example.com', name: 'Test' },
          tokens: { accessToken: 'test-token' }
        })),
        onAuthStateChanged: vi.fn(() => () => {}),
        getSettings: vi.fn(
          async () => ({ agentVoiceId: 'xai-leo' }) as KestrelSettings
        ),
        onSettingsChanged: vi.fn((cb) => {
          settingsListeners.push(cb)
          return () => {
            const idx = settingsListeners.indexOf(cb)
            if (idx >= 0) settingsListeners.splice(idx, 1)
          }
        })
      }

      await act(async () => {
        root.render(
          createElement(
            ThemeProvider,
            null,
            createElement(ToastProvider, null, createElement(DashboardApp))
          )
        )
      })
      await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
      })

      const jarvisOrb = findNode(
        container,
        (n) => getAttr(n, 'data-testid') === 'voice-orb'
      )!
      const jarvisImg = findNode(jarvisOrb, (n) => isTag(n, 'img'))
      expect(jarvisImg).not.toBeNull()
      expect(String(getProps(jarvisImg!)?.src ?? '')).toContain('jarvisReactor')

      await act(async () => {
        for (const cb of [...settingsListeners]) {
          cb({
            agentVoiceId: 'gemini-live-zephyr'
          } as KestrelSettings)
        }
      })

      const skyOrb = findNode(
        container,
        (n) => getAttr(n, 'data-testid') === 'voice-orb'
      )!
      expect(findNode(skyOrb, (n) => isTag(n, 'img'))).toBeNull()
      expect(findNode(skyOrb, (n) => isTag(n, 'video'))).not.toBeNull()
    })
  })
})
