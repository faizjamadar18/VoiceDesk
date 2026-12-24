// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  NotchBrowseFolderResult,
  NotchCancelPayload,
  NotchOpenResult,
  NotchPointerPayload,
  NotchStartPayload,
  NotchStatePayload,
  NotchStopPayload,
  TimeLimitWarningPayload
} from '../../shared/types'

const soundSpies = vi.hoisted(() => ({
  playSound: vi.fn(),
  preloadSounds: vi.fn(async () => {})
}))

vi.mock('./voiceos-notch/sound', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./voiceos-notch/sound')>()
  return {
    ...actual,
    playSound: soundSpies.playSound,
    preloadSounds: soundSpies.preloadSounds
  }
})

import Notch, {
  deriveHasExpandedContent,
  deriveShowBottomHint
} from './Notch'

interface MockDomNode {
  childNodes?: MockDomNode[]
  nodeName?: string
  tagName?: string
  textContent?: string
  data?: string
  className?: string
  value?: string
  style?: Record<string, unknown>
  attributes?: Record<string, string>
  getAttribute?: (name: string) => string | null
  [key: string]: unknown
}

let latestProcessor: {
  onaudioprocess: ((event: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null
  connect: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
} | null = null

let audioSinkHooks: {
  onCreateBuffer?: (channels: number, length: number, sampleRate: number) => void
  onDecodeAudioData?: () => void
  onStart?: (triggerEnd: () => void) => void
} | null = null

const windowListeners = new Map<string, Set<(event: Record<string, unknown>) => void>>()
const documentListeners = new Map<string, Set<(event: Record<string, unknown>) => void>>()

function setupMockEnvironment(): void {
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
  const docWithNs = doc as unknown as { createElementNS?: (ns: string, tag: string) => MockDomNode }
  if (!docWithNs.createElementNS) {
    docWithNs.createElementNS = (_ns: string, tag: string) => doc.createElement(tag)
  }

  const patchElProto = (el: MockDomNode): void => {
    const proto = Object.getPrototypeOf(el) as Record<string, unknown>
    if (!proto) return
    if (!proto.getBoundingClientRect) {
      proto.getBoundingClientRect = () => ({
        left: 0,
        top: 0,
        right: 320,
        bottom: 60,
        width: 320,
        height: 60
      })
    }
    if (!proto.getContext) {
      proto.getContext = () => ({
        clearRect: () => {},
        save: () => {},
        restore: () => {},
        scale: () => {},
        beginPath: () => {},
        arc: () => {},
        fill: () => {},
        stroke: () => {},
        createRadialGradient: () => ({ addColorStop: () => {} }),
        createLinearGradient: () => ({ addColorStop: () => {} }),
        fillRect: () => {},
        moveTo: () => {},
        lineTo: () => {},
        quadraticCurveTo: () => {},
        closePath: () => {},
        roundRect: () => {}
      })
    }
    proto.focus = vi.fn()
    proto.blur = vi.fn()
    if (!proto.play) proto.play = () => Promise.resolve()
    if (!proto.pause) proto.pause = () => {}
    if (!proto.select) proto.select = () => {}
    if (!proto.setSelectionRange) proto.setSelectionRange = () => {}
    if (!Object.getOwnPropertyDescriptor(proto, 'value')) {
      Object.defineProperty(proto, 'value', {
        get() {
          return (this as { _value?: string })._value ?? ''
        },
        set(val: unknown) {
          ;(this as { _value?: string })._value = String(val ?? '')
        },
        configurable: true
      })
    }
    if (!proto.addEventListener) proto.addEventListener = () => {}
    if (!proto.removeEventListener) proto.removeEventListener = () => {}
  }

  patchElProto(doc.createElement('div'))
  patchElProto(doc.createElement('canvas'))
  patchElProto(doc.createElement('video'))
  patchElProto(doc.createElement('textarea'))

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

  if (typeof globalThis.document === 'undefined') {
    globals.document = minDocument
  }
  if (typeof globalThis.window === 'undefined') {
    globals.window = {}
  }
  const win = globals.window as Record<string, unknown>
  if (!win.document) win.document = globalThis.document
  if (!win.innerWidth) win.innerWidth = 1024
  if (!win.innerHeight) win.innerHeight = 768
  if (!win.screen) win.screen = { availHeight: 900 }
  if (!win.devicePixelRatio) win.devicePixelRatio = 1
  if (!win.HTMLIFrameElement) win.HTMLIFrameElement = globals.HTMLIFrameElement
  if (!win.SVGElement) win.SVGElement = globals.SVGElement
  if (!win.Element) win.Element = globals.Element
  if (!win.HTMLElement) win.HTMLElement = globals.HTMLElement
  if (!win.Node) win.Node = globals.Node
  win.addEventListener = (type: string, fn: (event: Record<string, unknown>) => void) => {
    const bucket = windowListeners.get(type) ?? new Set()
    bucket.add(fn)
    windowListeners.set(type, bucket)
  }
  win.removeEventListener = (type: string, fn: (event: Record<string, unknown>) => void) => {
    windowListeners.get(type)?.delete(fn)
  }
  const docMutable = doc as unknown as {
    addEventListener?: (type: string, fn: (event: Record<string, unknown>) => void) => void
    removeEventListener?: (type: string, fn: (event: Record<string, unknown>) => void) => void
  }
  docMutable.addEventListener = (type, fn) => {
    const bucket = documentListeners.get(type) ?? new Set()
    bucket.add(fn)
    documentListeners.set(type, bucket)
  }
  docMutable.removeEventListener = (type, fn) => {
    documentListeners.get(type)?.delete(fn)
  }
  if (!win.matchMedia) {
    win.matchMedia = () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {}
    })
  }
  if (!win.speechSynthesis) {
    win.speechSynthesis = {
      getVoices: () => [],
      cancel: () => {},
      addEventListener: () => {},
      removeEventListener: () => {}
    }
  }
  const docRecord = doc as unknown as Record<string, unknown>
  if (!docRecord.defaultView) docRecord.defaultView = win
  const defaultView = docRecord.defaultView as Record<string, unknown>
  if (!defaultView.HTMLIFrameElement) defaultView.HTMLIFrameElement = globals.HTMLIFrameElement
  if (!defaultView.document) defaultView.document = docRecord
  if (!globals.ResizeObserver) {
    globals.ResizeObserver = class ResizeObserver {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    }
  }
  if (!globals.AudioContext) {
    globals.AudioContext = class FakeAudioContext {
      sampleRate = 16000
      currentTime = 0
      state = 'running'
      destination = {}
      async resume(): Promise<void> {}
      async close(): Promise<void> {}
      async decodeAudioData(): Promise<{ duration: number }> {
        audioSinkHooks?.onDecodeAudioData?.()
        return { duration: 0.35 }
      }
      createBuffer(channels: number, length: number, sampleRate: number) {
        audioSinkHooks?.onCreateBuffer?.(channels, length, sampleRate)
        return {
          numberOfChannels: channels,
          length,
          sampleRate,
          duration: length / sampleRate,
          getChannelData: () => new Float32Array(length)
        }
      }
      createMediaStreamSource() {
        return { connect: vi.fn(), disconnect: vi.fn() }
      }
      createScriptProcessor() {
        latestProcessor = {
          onaudioprocess: null,
          connect: vi.fn(),
          disconnect: vi.fn()
        }
        return latestProcessor
      }
      createAnalyser() {
        return {
          fftSize: 256,
          smoothingTimeConstant: 0.3,
          connect: vi.fn(),
          disconnect: vi.fn(),
          getFloatTimeDomainData: vi.fn()
        }
      }
      createBufferSource() {
        const source = {
          buffer: null,
          onended: null as (() => void) | null,
          connect: vi.fn(),
          disconnect: vi.fn(),
          start: vi.fn(() => {
            audioSinkHooks?.onStart?.(() => source.onended?.())
          }),
          stop: vi.fn()
        }
        return source
      }
      createGain() {
        return { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() }
      }
    }
  }
  if (!globals.navigator) {
    globals.navigator = {
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: vi.fn() }]
        }))
      }
    }
  } else if (!(globals.navigator as { mediaDevices?: unknown }).mediaDevices) {
    ;(globals.navigator as Record<string, unknown>).mediaDevices = {
      getUserMedia: vi.fn(async () => ({
        getTracks: () => [{ stop: vi.fn() }]
      }))
    }
  }
  if (typeof globalThis.requestAnimationFrame === 'undefined') {
    globals.requestAnimationFrame = (cb: FrameRequestCallback) =>
      setTimeout(() => cb(performance.now()), 16) as unknown as number
    globals.cancelAnimationFrame = (id: number) => clearTimeout(id)
  }
  globals.IS_REACT_ACT_ENVIRONMENT = true
}

setupMockEnvironment()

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

function findNode(node: MockDomNode, predicate: (n: MockDomNode) => boolean): MockDomNode | null {
  if (predicate(node)) return node
  if (node.childNodes) {
    for (const child of node.childNodes) {
      const hit = findNode(child, predicate)
      if (hit) return hit
    }
  }
  return null
}

function findNodes(
  node: MockDomNode,
  predicate: (n: MockDomNode) => boolean,
  out: MockDomNode[] = []
): MockDomNode[] {
  if (predicate(node)) out.push(node)
  for (const child of node.childNodes ?? []) findNodes(child, predicate, out)
  return out
}

function textOf(node: MockDomNode): string {
  if (typeof node.data === 'string') return node.data
  if (!node.childNodes || node.childNodes.length === 0) {
    return typeof node.textContent === 'string' ? node.textContent : ''
  }
  return node.childNodes.map(textOf).join('')
}

function clickNode(node: MockDomNode): void {
  const props = getProps(node)
  const onClick = props?.onClick as ((event: { stopPropagation: () => void; preventDefault: () => void }) => void) | undefined
  if (onClick) {
    onClick({ stopPropagation: () => {}, preventDefault: () => {} })
  }
}

interface NotchCallbacks {
  onSettingsChanged?: (settings: Record<string, unknown>) => void
  onStart?: (payload: NotchStartPayload) => void
  onStop?: (payload?: NotchStopPayload) => void
  onCancel?: (payload?: NotchCancelPayload) => void
  onState?: (payload: NotchStatePayload) => void
  onHide?: () => void
  onCollapse?: () => void
  onPointer?: (payload: NotchPointerPayload) => void
  onDismiss?: () => void
  onFocusInput?: () => void
  onTimeLimitWarning?: (payload: TimeLimitWarningPayload) => void
  onAutoEnded?: () => void
  onRestoreHistory?: (payload: { prompt: string; reply: string }) => void
}

function installFakeKestrelApi() {
  const callbacks: NotchCallbacks = {}
  const api = {
    getSettings: vi.fn(async () => ({ hotkey: 'Control+Space' })),
    getSettingsSync: vi.fn((): Record<string, unknown> | null => null),
    onSettingsChanged: vi.fn((cb: (s: Record<string, unknown>) => void) => {
      callbacks.onSettingsChanged = cb
      return () => {}
    }),
    onNotchStart: vi.fn((cb: (p: NotchStartPayload) => void) => {
      callbacks.onStart = cb
      return () => {}
    }),
    onNotchStop: vi.fn((cb: (p?: NotchStopPayload) => void) => {
      callbacks.onStop = cb
      return () => {}
    }),
    onNotchCancel: vi.fn((cb: (p?: NotchCancelPayload) => void) => {
      callbacks.onCancel = cb
      return () => {}
    }),
    onNotchState: vi.fn((cb: (p: NotchStatePayload) => void) => {
      callbacks.onState = cb
      return () => {}
    }),
    onNotchHide: vi.fn((cb: () => void) => {
      callbacks.onHide = cb
      return () => {}
    }),
    onNotchCollapse: vi.fn((cb: () => void) => {
      callbacks.onCollapse = cb
      return () => {}
    }),
    onNotchPointer: vi.fn((cb: (p: NotchPointerPayload) => void) => {
      callbacks.onPointer = cb
      return () => {}
    }),
    onNotchDismiss: vi.fn((cb: () => void) => {
      callbacks.onDismiss = cb
      return () => {}
    }),
    onNotchFocusInput: vi.fn((cb: () => void) => {
      callbacks.onFocusInput = cb
      return () => {}
    }),
    onNotchTimeLimitWarning: vi.fn((cb: (p: TimeLimitWarningPayload) => void) => {
      callbacks.onTimeLimitWarning = cb
      return () => {}
    }),
    onNotchAutoEnded: vi.fn((cb: () => void) => {
      callbacks.onAutoEnded = cb
      return () => {}
    }),
    onNotchActivity: vi.fn(() => () => {}),
    onNotchRestoreHistory: vi.fn((cb: (payload: { prompt: string; reply: string }) => void) => {
      callbacks.onRestoreHistory = cb
      return () => {}
    }),
    onForceAudioDeviceReload: vi.fn(() => () => {}),
    saveSettings: vi.fn(async () => ({ settings: {} })),
    sendMicNoticeAction: vi.fn(),
    onSpeechChunk: vi.fn(() => () => {}),
    onSpeechStreamDone: vi.fn(() => () => {}),
    onSpeechStreamError: vi.fn(() => () => {}),
    sendNotchAudio: vi.fn(),
    sendNotchAudioEnd: vi.fn(),
    sendNotchAudioError: vi.fn(),
    notifyNotchSpeech: vi.fn(),
    notifyNotchReady: vi.fn(),
    openNotchResult: vi.fn(async (): Promise<NotchOpenResult> => ({ ok: true })),
    browseNotchFolder: vi.fn(
      async (): Promise<NotchBrowseFolderResult> => ({ ok: false, message: 'Not mocked' })
    ),
    openNotchFolder: vi.fn(async (): Promise<NotchOpenResult> => ({ ok: true })),
    showNotchResultContextMenu: vi.fn(),
    dismissNotchResult: vi.fn(),
    cancelNotchActive: vi.fn(),
    decideNotch: vi.fn(),
    submitNotchText: vi.fn(),
    removeNotchSelectedText: vi.fn(),
    setNotchFocusable: vi.fn(),
    startNotchTyping: vi.fn(),
    collapseNotch: vi.fn(),
    copyToClipboard: vi.fn(),
    copyNotchDraft: vi.fn(),
    dismissNotchDraft: vi.fn(),
    copyNotchPrompt: vi.fn(),
    dismissNotchPrompt: vi.fn(),
    setNotchRegion: vi.fn()
  }
  ;(globalThis.window as unknown as { kestrel: unknown }).kestrel = api
  return { api, callbacks }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('Notch hands-free, SoundGate skipSound, FocusInput, and Time-Limit integration', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    vi.useFakeTimers()
    windowListeners.clear()
    documentListeners.clear()
    soundSpies.playSound.mockClear()
    soundSpies.preloadSounds.mockClear()
    latestProcessor = null
    audioSinkHooks = null

    const doc = globalThis.document as unknown as {
      body: { appendChild: (n: MockDomNode) => void; removeChild: (n: MockDomNode) => void }
      createElement: (tag: string) => MockDomNode
    }
    container = doc.createElement('div')
    doc.body.appendChild(container)
    root = createRoot(container as unknown as Element)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    const doc = globalThis.document as unknown as {
      body: { removeChild: (n: MockDomNode) => void }
    }
    try {
      doc.body.removeChild(container)
    } catch {
      // ignore
    }
    vi.useRealTimers()
  })

  it('tracks handsFree from start/state without replaying toggleOn on skipSound upgrade, and clears on cancel', async () => {
    const { callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(createElement(Notch))
      await flushMicrotasks()
    })

    // Start PTT listening (handsFree: false)
    await act(async () => {
      callbacks.onStart?.({ sessionId: 1, handsFree: false })
      await flushMicrotasks()
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-hands-free-cancel'))).toBeNull()

    // First mic audio frame triggers toggleOn
    await act(async () => {
      latestProcessor?.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) }
      })
    })
    expect(soundSpies.playSound).toHaveBeenCalledWith('toggleOn')
    soundSpies.playSound.mockClear()

    // Space upgrades to handsFree with skipSound: true -> lock button appears, toggleOn does NOT replay
    await act(async () => {
      callbacks.onState?.({
        phase: 'listening',
        transcript: null,
        selectedText: [],
        message: null,
        at: Date.now(),
        handsFree: true,
        skipSound: true
      })
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-hands-free-cancel'))).not.toBeNull()
    expect(soundSpies.playSound).not.toHaveBeenCalledWith('toggleOn')

    // Cancel with skipSound: true suppresses toggleOff and removes handsFree lock
    await act(async () => {
      callbacks.onCancel?.({ skipSound: true })
    })
    expect(soundSpies.playSound).not.toHaveBeenCalledWith('toggleOff')
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-hands-free-cancel'))).toBeNull()

    // Normal start + mic frame + cancel without skipSound plays toggleOff
    await act(async () => {
      callbacks.onStart?.({ sessionId: 2, handsFree: false })
      await flushMicrotasks()
    })
    await act(async () => {
      latestProcessor?.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) }
      })
    })
    soundSpies.playSound.mockClear()
    await act(async () => {
      callbacks.onCancel?.()
    })
    expect(soundSpies.playSound).toHaveBeenCalledWith('toggleOff')
  })

  it('cancelling hands-free from the notch padlock-to-X button calls cancelNotchActive without toggleOff', async () => {
    const { api, callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(createElement(Notch))
      await flushMicrotasks()
    })

    await act(async () => {
      callbacks.onStart?.({ sessionId: 10, handsFree: true })
      await flushMicrotasks()
    })
    await act(async () => {
      latestProcessor?.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) }
      })
    })
    soundSpies.playSound.mockClear()

    const cancelBtn = findNode(container, (n) => hasClass(n, 'agent-notch-hands-free-cancel'))
    expect(cancelBtn).not.toBeNull()

    await act(async () => {
      clickNode(cancelBtn!)
    })

    expect(api.cancelNotchActive).toHaveBeenCalledTimes(1)
    expect(soundSpies.playSound).not.toHaveBeenCalledWith('toggleOff')

    await act(async () => {
      vi.advanceTimersByTime(250)
    })
    expect(api.dismissNotchResult).toHaveBeenCalled()
  })

  it('handles onNotchFocusInput silently: clears transcript/draft, preserves selectedText, sets focusable, opens composer', async () => {
    const { api, callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(createElement(Notch))
      await flushMicrotasks()
    })

    await act(async () => {
      callbacks.onStart?.({ sessionId: 3, handsFree: true })
      await flushMicrotasks()
    })
    await act(async () => {
      latestProcessor?.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) }
      })
      callbacks.onState?.({
        phase: 'listening',
        transcript: 'stale draft words',
        selectedText: ['Selected snippet from app'],
        message: null,
        at: Date.now(),
        handsFree: true
      })
    })
    soundSpies.playSound.mockClear()

    await act(async () => {
      callbacks.onFocusInput?.()
    })

    expect(soundSpies.playSound).not.toHaveBeenCalledWith('toggleOff')
    expect(api.setNotchFocusable).toHaveBeenCalledWith(true)
    const textarea = findNode(
      container,
      (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'textarea'
    )
    expect(textarea).not.toBeNull()
    expect(textOf(container)).not.toContain('stale draft words')
    expect(textOf(container)).toContain('Selected snippet from app')
  })

  it('drives time-limit warning via main IPC onNotchTimeLimitWarning and clears on onNotchAutoEnded', async () => {
    const { callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(createElement(Notch))
      await flushMicrotasks()
    })

    await act(async () => {
      callbacks.onStart?.({ sessionId: 4, handsFree: true })
      await flushMicrotasks()
    })
    // Local 120s timer must NOT invent a warning at t=65s when main hasn't warned
    await act(async () => {
      vi.advanceTimersByTime(65_000)
    })
    expect(textOf(container)).not.toContain('20 min limit · sending in')

    // Main warns at remainingSeconds: 60
    await act(async () => {
      callbacks.onTimeLimitWarning?.({ remainingSeconds: 60 })
    })
    expect(soundSpies.playSound).toHaveBeenCalledWith('alert')
    expect(textOf(container)).toContain('20 min limit · sending in 60s')

    await act(async () => {
      vi.advanceTimersByTime(1000)
    })
    expect(textOf(container)).toContain('20 min limit · sending in 59s')

    await act(async () => {
      callbacks.onAutoEnded?.()
    })
    expect(textOf(container)).not.toContain('20 min limit · sending in')
  })

  it('respects toggleSounds for toggleOn/toggleOff while leaving alert and manusComplete active, and routes micDeviceId via openMicrophoneStream', async () => {
    const { api, callbacks } = installFakeKestrelApi()
    api.getSettings.mockResolvedValueOnce({
      hotkey: 'Control+Space',
      toggleSounds: false,
      micDeviceId: 'usb-mic-1',
      micSelected: 'Blue Yeti'
    } as never)

    const originalMediaDevices = navigator.mediaDevices
    const getUserMedia = vi.fn(async () => ({
      getTracks: () => [{ stop: vi.fn() }]
    }))
    const enumerateDevices = vi.fn(async () => [
      { kind: 'audioinput', deviceId: 'default', label: 'Default - Blue Yeti', groupId: 'g0' },
      { kind: 'audioinput', deviceId: 'usb-mic-1', label: 'Blue Yeti', groupId: 'g1' }
    ])
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia, enumerateDevices },
      configurable: true,
      writable: true
    })

    try {
      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })
      getUserMedia.mockClear()

      // Start session with toggleSounds: false and non-default mic
      await act(async () => {
        callbacks.onStart?.({ sessionId: 21, handsFree: false })
        await flushMicrotasks()
      })

      expect(getUserMedia).toHaveBeenCalledWith({
        video: false,
        audio: expect.objectContaining({
          deviceId: { exact: 'usb-mic-1' }
        })
      })

      await act(async () => {
        latestProcessor?.onaudioprocess?.({
          inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) }
        })
      })
      expect(soundSpies.playSound).not.toHaveBeenCalledWith('toggleOn')

      // Alert still plays when toggleSounds is false
      await act(async () => {
        callbacks.onTimeLimitWarning?.({ remainingSeconds: 60 })
      })
      expect(soundSpies.playSound).toHaveBeenCalledWith('alert')

      await act(async () => {
        callbacks.onStop?.()
      })
      expect(soundSpies.playSound).not.toHaveBeenCalledWith('toggleOff')

      // Result phase without speech still plays manusComplete
      soundSpies.playSound.mockClear()
      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'Done',
          selectedText: [],
          message: 'Finished',
          spoken: null,
          at: Date.now()
        })
      })
      expect(soundSpies.playSound).toHaveBeenCalledWith('manusComplete')

      // Live update toggles interaction sounds back on
      soundSpies.playSound.mockClear()
      await act(async () => {
        callbacks.onSettingsChanged?.({ toggleSounds: true })
        callbacks.onStart?.({ sessionId: 22, handsFree: false })
        await flushMicrotasks()
      })
      await act(async () => {
        latestProcessor?.onaudioprocess?.({
          inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) }
        })
      })
      expect(soundSpies.playSound).toHaveBeenCalledWith('toggleOn')
    } finally {
      Object.defineProperty(navigator, 'mediaDevices', {
        value: originalMediaDevices,
        configurable: true,
        writable: true
      })
    }
  })

  it('keeps resting notch click-through pre-onboarding and renders interactive 176x4 sliver with hover hysteresis after onboarding', async () => {
    const win = globalThis.window as unknown as { innerWidth: number }
    const prevInnerWidth = win.innerWidth
    win.innerWidth = 720
    try {
      const { api, callbacks } = installFakeKestrelApi()
      api.getSettings.mockResolvedValueOnce({
        hotkey: 'Control+Space',
        onboardingCompleted: false,
        hideTopNotch: false
      } as unknown as { hotkey: string })

      const { default: Notch } = await import('./Notch')
      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      // Pre-onboarding at idle: region cleared (click-through) & transparent veil
      expect(api.setNotchRegion).toHaveBeenLastCalledWith(null)
      const preVeil = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(preVeil!)?.style as Record<string, unknown>)?.background).toBe('transparent')

      // Post-onboarding: renders resting 150x4 (176x4 visual) notch & centered hit region
      await act(async () => {
        callbacks.onSettingsChanged?.({ onboardingCompleted: true, hideTopNotch: false })
        callbacks.onState?.({ phase: 'idle', transcript: null, message: null, at: 100 })
        await flushMicrotasks()
      })

      const restingRoot = findNode(
        container,
        (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined
      )
      expect(getAttr(restingRoot!, 'data-agent-notch-geometry-key')).toBe('150|176|4|4')
      expect(api.setNotchRegion).toHaveBeenLastCalledWith({
        left: 272,
        top: 0,
        width: 176,
        height: 4
      })
      const restingVoiceControl = findNode(container, (n) =>
        hasClass(n, 'agent-notch-voice-control')
      )
      expect((getProps(restingVoiceControl!)?.style as Record<string, unknown>)?.opacity).toBe(0)

      // Hover entry within 2px bottom pad (x=360, y=5) widens & grows with hysteresis
      await act(async () => {
        callbacks.onPointer?.({ inside: false, x: 360, y: 5 })
      })
      const hoveredRoot = findNode(
        container,
        (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined
      )
      expect(getAttr(hoveredRoot!, 'data-agent-notch-geometry-key')).toBe('166|192|10|10')
      expect(api.setNotchRegion).toHaveBeenLastCalledWith({
        left: 264,
        top: 0,
        width: 192,
        height: 10
      })
      const hoveredVoiceControl = findNode(container, (n) =>
        hasClass(n, 'agent-notch-voice-control')
      )
      expect((getProps(hoveredVoiceControl!)?.style as Record<string, unknown>)?.opacity).toBe(0)

      // Stays hovered inside 8px exit hysteresis (y=12), then exits at y=15
      await act(async () => {
        callbacks.onPointer?.({ inside: false, x: 360, y: 12 })
      })
      expect(
        getAttr(
          findNode(container, (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined)!,
          'data-agent-notch-geometry-key'
        )
      ).toBe('166|192|10|10')

      await act(async () => {
        callbacks.onPointer?.({ inside: false, x: 360, y: 15 })
      })
      expect(
        getAttr(
          findNode(container, (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined)!,
          'data-agent-notch-geometry-key'
        )
      ).toBe('150|176|4|4')

      // Click on resting sliver opens composer and main collapse returns smoothly to resting 150x4
      await act(async () => {
        clickNode(
          findNode(container, (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined)!
        )
      })
      expect(api.startNotchTyping).toHaveBeenCalledTimes(1)
      expect(api.setNotchFocusable).toHaveBeenCalledWith(true)
      expect(
        findNode(container, (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'textarea')
      ).not.toBeNull()
      const expandedVoiceControl = findNode(container, (n) =>
        hasClass(n, 'agent-notch-voice-control')
      )
      expect((getProps(expandedVoiceControl!)?.style as Record<string, unknown>)?.opacity).toBe(1)

      await act(async () => {
        callbacks.onCollapse?.()
      })
      expect(api.setNotchFocusable).toHaveBeenLastCalledWith(false)
      expect(
        findNode(container, (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'textarea')
      ).toBeNull()
      expect(
        getAttr(
          findNode(container, (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined)!,
          'data-agent-notch-geometry-key'
        )
      ).toBe('150|176|4|4')
    } finally {
      win.innerWidth = prevInnerWidth
    }
  })

  it('keeps hidden top notch clickable at 176x4 without hover grow/widen when hideTopNotch is true', async () => {
    const win = globalThis.window as unknown as { innerWidth: number }
    const prevInnerWidth = win.innerWidth
    win.innerWidth = 720
    try {
      const { api, callbacks } = installFakeKestrelApi()
      api.getSettings.mockResolvedValueOnce({
        hotkey: 'Control+Space',
        onboardingCompleted: true,
        hideTopNotch: true
      } as unknown as { hotkey: string })

      const { default: Notch } = await import('./Notch')
      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      expect(api.setNotchRegion).toHaveBeenLastCalledWith({
        left: 272,
        top: 0,
        width: 176,
        height: 4
      })
      const hiddenVeil = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(hiddenVeil!)?.style as Record<string, unknown>)?.background).toBe(
        'transparent'
      )

      // Hovering where it sits does not widen or grow when hideTopNotch is true
      await act(async () => {
        callbacks.onPointer?.({ inside: true, x: 360, y: 2 })
      })
      expect(
        getAttr(
          findNode(container, (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined)!,
          'data-agent-notch-geometry-key'
        )
      ).toBe('150|176|4|4')

      // Voice toggle button must stay disabled when hidden at rest so left-side clicks open composer
      const idleVoiceBtn = findNode(container, (n) =>
        hasClass(n, 'agent-notch-voice-toggle-button')
      )
      expect(getProps(idleVoiceBtn!)?.disabled).toBe(true)

      // Clicking where it sits opens the expanded opaque black composer
      await act(async () => {
        clickNode(
          findNode(container, (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined)!
        )
      })
      expect(api.startNotchTyping).toHaveBeenCalledTimes(1)
      expect(api.setNotchFocusable).toHaveBeenCalledWith(true)
      const composerVeil = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(composerVeil!)?.style as Record<string, unknown>)?.background).toBe('#000')

      // Collapsing returns to invisible 176x4 idle target
      await act(async () => {
        callbacks.onCollapse?.()
      })
      expect(api.setNotchFocusable).toHaveBeenLastCalledWith(false)
      expect(api.setNotchRegion).toHaveBeenLastCalledWith({
        left: 272,
        top: 0,
        width: 176,
        height: 4
      })
      const recollapsedVeil = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(recollapsedVeil!)?.style as Record<string, unknown>)?.background).toBe(
        'transparent'
      )
      expect((getProps(recollapsedVeil!)?.style as Record<string, unknown>)?.opacity).toBe(0)
    } finally {
      win.innerWidth = prevInnerWidth
    }
  })

  it('toggles hideTopNotch false -> true -> false in real time with opacity 0/1 while keeping surface clickable and resets stale idle content', async () => {
    const win = globalThis.window as unknown as { innerWidth: number }
    const prevInnerWidth = win.innerWidth
    win.innerWidth = 720
    try {
      const { api, callbacks } = installFakeKestrelApi()
      api.getSettingsSync.mockReturnValue({
        hotkey: 'Control+Space',
        onboardingCompleted: true,
        hideTopNotch: false
      })
      api.getSettings.mockResolvedValueOnce({
        hotkey: 'Control+Space',
        onboardingCompleted: true,
        hideTopNotch: false
      } as unknown as { hotkey: string })

      const { default: Notch } = await import('./Notch')
      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      // Produce a completed turn with transcript/message, then transition to idle via onState
      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'What is the weather?',
          selectedText: [],
          message: 'Sunny 72F',
          spoken: null,
          at: Date.now()
        })
      })
      await act(async () => {
        callbacks.onState?.({
          phase: 'idle',
          transcript: null,
          message: null,
          at: Date.now()
        })
      })

      // Visible at rest when hideTopNotch is false
      const visibleVeil = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(visibleVeil!)?.style as Record<string, unknown>)?.background).toBe('#000')
      expect((getProps(visibleVeil!)?.style as Record<string, unknown>)?.opacity).toBe(1)

      // Toggle hideTopNotch -> true via live broadcast
      await act(async () => {
        callbacks.onSettingsChanged?.({ onboardingCompleted: true, hideTopNotch: true })
        await flushMicrotasks()
      })

      const surfaceNode = findNode(
        container,
        (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined
      )
      expect(getAttr(surfaceNode!, 'data-agent-notch-geometry-key')).toBe('150|176|4|4')
      expect((getProps(surfaceNode!)?.style as Record<string, unknown>)?.pointerEvents).toBe('auto')
      const hiddenVeil = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(hiddenVeil!)?.style as Record<string, unknown>)?.background).toBe(
        'transparent'
      )
      expect((getProps(hiddenVeil!)?.style as Record<string, unknown>)?.opacity).toBe(0)

      // Toggle hideTopNotch -> false via live broadcast
      await act(async () => {
        callbacks.onSettingsChanged?.({ onboardingCompleted: true, hideTopNotch: false })
        await flushMicrotasks()
      })

      const restoredVeil = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(restoredVeil!)?.style as Record<string, unknown>)?.background).toBe('#000')
      expect((getProps(restoredVeil!)?.style as Record<string, unknown>)?.opacity).toBe(1)
    } finally {
      win.innerWidth = prevInnerWidth
    }
  })

  it('paints the hidden resting notch on the first frame from the synchronous settings snapshot', async () => {
    const win = globalThis.window as unknown as { innerWidth: number }
    const prevInnerWidth = win.innerWidth
    win.innerWidth = 720
    try {
      const { api } = installFakeKestrelApi()
      api.getSettingsSync.mockReturnValue({
        hotkey: 'Control+Space',
        onboardingCompleted: true,
        hideTopNotch: true
      })
      // The async reply never lands; the first frame must already use the snapshot.
      api.getSettings.mockReturnValue(new Promise(() => {}))

      const { default: Notch } = await import('./Notch')
      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      const veil = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(veil!)?.style as Record<string, unknown>)?.background).toBe(
        'transparent'
      )
      expect(api.setNotchRegion).toHaveBeenLastCalledWith({
        left: 272,
        top: 0,
        width: 176,
        height: 4
      })
    } finally {
      win.innerWidth = prevInnerWidth
    }
  })

  it('ignores a stale getSettings reply that resolves after a live hideTopNotch broadcast', async () => {
    const win = globalThis.window as unknown as { innerWidth: number }
    const prevInnerWidth = win.innerWidth
    win.innerWidth = 720
    try {
      const { api, callbacks } = installFakeKestrelApi()
      let resolveSettings: ((settings: Record<string, unknown>) => void) | undefined
      api.getSettings.mockReturnValueOnce(
        new Promise<Record<string, unknown>>((resolve) => {
          resolveSettings = resolve
        }) as unknown as Promise<{ hotkey: string }>
      )

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      // Live broadcast hides the notch before the mount hydration resolves.
      await act(async () => {
        callbacks.onSettingsChanged?.({ onboardingCompleted: true, hideTopNotch: true })
        await flushMicrotasks()
      })
      const hiddenVeil = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(hiddenVeil!)?.style as Record<string, unknown>)?.background).toBe(
        'transparent'
      )
      expect(api.setNotchRegion).toHaveBeenLastCalledWith({
        left: 272,
        top: 0,
        width: 176,
        height: 4
      })

      // The late, older hydration must not unhide the notch.
      await act(async () => {
        resolveSettings?.({ hotkey: 'Control+Space', onboardingCompleted: true, hideTopNotch: false })
        await flushMicrotasks()
      })
      const veilAfterStaleHydration = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(veilAfterStaleHydration!)?.style as Record<string, unknown>)?.background).toBe(
        'transparent'
      )
      expect(api.setNotchRegion).toHaveBeenLastCalledWith({
        left: 272,
        top: 0,
        width: 176,
        height: 4
      })
    } finally {
      win.innerWidth = prevInnerWidth
    }
  })

  it('keeps a live unhide after a stale getSettings reply that still has hideTopNotch true', async () => {
    const win = globalThis.window as unknown as { innerWidth: number }
    const prevInnerWidth = win.innerWidth
    win.innerWidth = 720
    try {
      const { api, callbacks } = installFakeKestrelApi()
      let resolveSettings: ((settings: Record<string, unknown>) => void) | undefined
      api.getSettings.mockReturnValueOnce(
        new Promise<Record<string, unknown>>((resolve) => {
          resolveSettings = resolve
        }) as unknown as Promise<{ hotkey: string }>
      )

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      // Start hidden, then a live broadcast unhides it.
      await act(async () => {
        callbacks.onSettingsChanged?.({ onboardingCompleted: true, hideTopNotch: true })
        await flushMicrotasks()
      })
      await act(async () => {
        callbacks.onSettingsChanged?.({ hideTopNotch: false })
        await flushMicrotasks()
      })
      const visibleVeil = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(visibleVeil!)?.style as Record<string, unknown>)?.background).toBe('#000')

      // The late, older hydration still says hidden; it must not hide the notch again.
      await act(async () => {
        resolveSettings?.({ hotkey: 'Control+Space', onboardingCompleted: true, hideTopNotch: true })
        await flushMicrotasks()
      })
      const veilAfterStaleHydration = findNode(
        container,
        (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.clipPath !== undefined
      )
      expect((getProps(veilAfterStaleHydration!)?.style as Record<string, unknown>)?.background).toBe(
        '#000'
      )
      expect(api.setNotchRegion).toHaveBeenLastCalledWith({
        left: 272,
        top: 0,
        width: 176,
        height: 4
      })
    } finally {
      win.innerWidth = prevInnerWidth
    }
  })

  it('renders ScheduleCard for schedule payload card with groups, timeline dots, repeat, footnote, and bottom hint', async () => {
    const { callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(createElement(Notch))
      await flushMicrotasks()
    })

    await act(async () => {
      callbacks.onState?.({
        phase: 'result',
        transcript: 'What reminders do I have?',
        selectedText: [],
        message: 'You have 3 scheduled reminders.',
        card: {
          kind: 'schedule',
          title: 'Reminders',
          trailing: '3',
          groups: [
            {
              label: 'Today',
              entries: [
                { time: '5:00 PM', title: 'Call mom', state: 'next', note: 'in 1h' },
                { time: '9:00 PM', title: 'Take medicine', repeat: true, note: 'Daily' }
              ]
            },
            {
              label: 'Paused',
              entries: [{ title: 'Stretch break', state: 'paused' }]
            }
          ],
          footnote: 'watching Gmail'
        },
        spoken: null,
        at: Date.now()
      })
    })

    const renderedText = textOf(container)
    expect(renderedText).toContain('Reminders')
    expect(renderedText).toContain('3')
    expect(renderedText).toContain('Today')
    expect(renderedText).toContain('5:00 PM')
    expect(renderedText).toContain('Call mom')
    expect(renderedText).toContain('in 1h')
    expect(renderedText).toContain('Take medicine')
    expect(renderedText).toContain('↻')
    expect(renderedText).toContain('Daily')
    expect(renderedText).toContain('Paused')
    expect(renderedText).toContain('Stretch break')
    expect(renderedText).toContain('watching Gmail')
    // Timeline dots: next uses #f28c00 with NEXT_RING; paused uses transparent + border
    const nextDot = findNode(container, (n) => getAttr(n, 'data-schedule-dot') === 'next')
    const pausedDot = findNode(container, (n) => getAttr(n, 'data-schedule-dot') === 'paused')
    expect((getProps(nextDot!)?.style as Record<string, unknown>).background).toBe('#f28c00')
    expect((getProps(nextDot!)?.style as Record<string, unknown>).boxShadow).toBe(
      '0 0 0 3px rgba(242, 140, 0, 0.2)'
    )
    expect((getProps(pausedDot!)?.style as Record<string, unknown>).background).toBe('transparent')

    // Answer text is suppressed while ScheduleCard owns the body
    expect(renderedText).not.toContain('You have 3 scheduled reminders.')
    // Bottom hint stays visible
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-composer'))).not.toBeNull()
  })

  it('recognizes stagedDraft and stagedPrompt in deriveShowBottomHint and deriveHasExpandedContent', () => {
    const stagedPrompt = { promptId: 'p1', text: 'Do work', shots: [] }
    const stagedDraft = { draftId: 'd1', text: 'Draft reply', status: 'editing' as const }

    expect(
      deriveShowBottomHint({
        isEditingText: false,
        phase: 'result',
        showCards: true,
        showAnswer: false,
        results: null,
        weather: null,
        emailList: null,
        hasPreviewModel: false,
        stagedPrompt
      })
    ).toBe(true)

    expect(
      deriveShowBottomHint({
        isEditingText: false,
        phase: 'result',
        showCards: true,
        showAnswer: false,
        results: null,
        weather: null,
        emailList: null,
        hasPreviewModel: false,
        stagedDraft
      })
    ).toBe(true)

    expect(
      deriveHasExpandedContent({
        isEditingText: false,
        hasTranscript: false,
        showAnswer: false,
        showCards: true,
        hasCardContent: false,
        stagedDraft
      })
    ).toBe(true)

    expect(
      deriveHasExpandedContent({
        isEditingText: false,
        hasTranscript: false,
        showAnswer: false,
        showCards: true,
        hasCardContent: false,
        stagedPrompt
      })
    ).toBe(true)
  })

  it('passes gestureShotThumbs into VoiceOsPrompt to render inline shot chips', async () => {
    const { callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(createElement(Notch))
      await flushMicrotasks()
    })

    await act(async () => {
      callbacks.onState?.({
        phase: 'result',
        transcript: 'Inspect [img 1] this button.',
        selectedText: [],
        message: 'Done.',
        gestureShotThumbs: { 1: 'data:image/png;base64,AAA' },
        spoken: null,
        at: Date.now()
      })
    })

    const chip = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-image-ref'))
    expect(chip).not.toBeNull()
    expect(getAttr(chip!, 'aria-label')).toBe('Screenshot 1')

    await act(async () => {
      ;(getProps(chip!)?.onMouseEnter as (() => void) | undefined)?.()
    })
    const docBody = (globalThis.document as unknown as { body: MockDomNode }).body
    const previewImg = findNode(
      docBody,
      (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'img'
    )
    expect(previewImg).not.toBeNull()
    expect(getAttr(previewImg!, 'src')).toBe('data:image/png;base64,AAA')
  })

  it('keeps gestureShotThumbs interactive after result/error, expands notch region windowHeight without resizing card height, and closes pinned preview on first Escape before dismissing', async () => {
    const { api, callbacks } = installFakeKestrelApi()
    const thumb = 'data:image/png;base64,LIVE'
    const docBody = (globalThis.document as unknown as { body: MockDomNode }).body

    await act(async () => {
      root.render(createElement(Notch))
      await flushMicrotasks()
    })

    // Emit acting -> result with gestureShotThumbs
    await act(async () => {
      callbacks.onState?.({
        phase: 'acting',
        transcript: 'Inspect [img 1] card.',
        selectedText: [],
        message: 'Checking...',
        gestureShotThumbs: { 1: thumb },
        spoken: null,
        at: 100
      })
    })
    await act(async () => {
      callbacks.onState?.({
        phase: 'result',
        transcript: 'Inspect [img 1] card.',
        selectedText: [],
        message: 'Looks aligned.',
        gestureShotThumbs: { 1: thumb },
        spoken: null,
        at: 200
      })
    })

    const initialRegion = api.setNotchRegion.mock.calls.at(-1)?.[0] as {
      left: number
      top: number
      width: number
      height: number
      windowHeight?: number
    }
    expect(initialRegion.windowHeight).toBeUndefined()

    const geometryBefore = getAttr(
      findNode(container, (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined)!,
      'data-agent-notch-geometry-key'
    )

    const chip = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-image-ref'))!
    expect(chip).not.toBeNull()

    // Click to pin preview -> expands windowHeight + extraRects, keeps card height & geometry untouched
    await act(async () => {
      ;(getProps(chip)?.onMouseDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: vi.fn(),
        preventDefault: vi.fn()
      })
      ;(getProps(chip)?.onClick as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: vi.fn()
      })
    })

    const expandedRegion = api.setNotchRegion.mock.calls.at(-1)?.[0] as {
      left: number
      top: number
      width: number
      height: number
      windowHeight?: number
      extraRects?: Array<{ left: number; top: number; width: number; height: number }>
    }
    expect(expandedRegion.height).toBe(initialRegion.height)
    expect(expandedRegion.windowHeight).toBeGreaterThan(initialRegion.height)
    expect(expandedRegion.extraRects).toHaveLength(1)
    expect(
      getAttr(
        findNode(container, (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined)!,
        'data-agent-notch-geometry-key'
      )
    ).toBe(geometryBefore)

    const previewImg = () =>
      findNode(docBody, (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'img' && getAttr(n, 'src') === thumb)
    expect(previewImg()).not.toBeNull()

    // First Escape closes pinned preview WITHOUT dismissing the notch
    await act(async () => {
      for (const fn of [...(windowListeners.get('keydown') ?? [])]) {
        fn({
          key: 'Escape',
          repeat: false,
          target: container,
          preventDefault: () => {},
          stopPropagation: () => {}
        })
      }
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(previewImg()).toBeNull()
    expect(api.dismissNotchResult).not.toHaveBeenCalled()
    expect(api.setNotchRegion.mock.calls.at(-1)?.[0]).toEqual(initialRegion)

    // Second Escape dismisses the notch
    await act(async () => {
      for (const fn of [...(windowListeners.get('keydown') ?? [])]) {
        fn({
          key: 'Escape',
          repeat: false,
          target: container,
          preventDefault: () => {},
          stopPropagation: () => {}
        })
      }
      vi.advanceTimersByTime(250)
    })
    expect(api.dismissNotchResult).toHaveBeenCalled()
  })

  it('renders StagedPromptCard, wires copy/focus, suppresses manusComplete, handles Escape inside vs outside edit, and clears on idle', async () => {
    const { api, callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(createElement(Notch))
      await flushMicrotasks()
    })

    soundSpies.playSound.mockClear()
    await act(async () => {
      callbacks.onState?.({
        phase: 'result',
        transcript: 'Make a prompt for [img 1]',
        selectedText: [],
        message: 'Prompt staged.',
        stagedPrompt: {
          promptId: 'prompt-1',
          text: 'Fix [img 1] spacing',
          shots: [{ badge: 1, thumb: 'data:image/png;base64,AAA' }]
        },
        spoken: null,
        at: Date.now()
      })
    })

    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-widget'))).not.toBeNull()
    expect(api.copyNotchPrompt).toHaveBeenCalledWith('prompt-1', 'Fix [img 1] spacing')
    expect(api.copyToClipboard).not.toHaveBeenCalled()
    expect(soundSpies.playSound).not.toHaveBeenCalledWith('manusComplete')
    expect(textOf(container)).not.toContain('Prompt staged.')
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-composer'))).not.toBeNull()

    // Clicking content enters edit mode and requests focus
    const contentBox = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-content'))!
    await act(async () => {
      clickNode(contentBox)
    })
    expect(api.setNotchFocusable).toHaveBeenCalledWith(true)
    const promptTextarea = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))
    expect(promptTextarea).not.toBeNull()

    // Pressing Escape inside textarea exits edit mode WITHOUT dismissing the notch
    await act(async () => {
      for (const fn of windowListeners.get('keydown') ?? []) {
        fn({
          key: 'Escape',
          repeat: false,
          target: promptTextarea,
          preventDefault: () => {},
          stopPropagation: () => {}
        })
      }
      ;(getProps(promptTextarea!)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        key: 'Escape',
        preventDefault: () => {},
        stopPropagation: () => {}
      })
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))).toBeNull()
    expect(api.dismissNotchPrompt).not.toHaveBeenCalled()
    expect(api.setNotchFocusable).toHaveBeenLastCalledWith(false)
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-widget'))).not.toBeNull()

    // Pressing Escape when not editing dismisses the notch and calls dismissNotchPrompt
    await act(async () => {
      for (const fn of windowListeners.get('keydown') ?? []) {
        fn({
          key: 'Escape',
          repeat: false,
          target: container,
          preventDefault: () => {},
          stopPropagation: () => {}
        })
      }
    })
    expect(api.dismissNotchPrompt).toHaveBeenCalledWith('prompt-1')
    await act(async () => {
      vi.advanceTimersByTime(250)
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-widget'))).toBeNull()
  })

  it('renders StagedDraftCard, falls back to copyToClipboard, keeps updating during acting, suppresses chime on skipSound/stagedDraft, and dismisses via dismissNotchDraft', async () => {
    const { api, callbacks } = installFakeKestrelApi()
    delete (api as { copyNotchDraft?: unknown }).copyNotchDraft

    await act(async () => {
      root.render(createElement(Notch))
      await flushMicrotasks()
    })

    soundSpies.playSound.mockClear()
    await act(async () => {
      callbacks.onState?.({
        phase: 'result',
        transcript: 'Reply to this thread',
        selectedText: [],
        message: 'Reply drafted.',
        stagedDraft: {
          draftId: 'draft-1',
          text: 'Thanks, sounds great!',
          status: 'editing'
        },
        spoken: null,
        at: Date.now()
      })
    })

    expect(findNode(container, (n) => hasClass(n, 'agent-notch-draft-card'))).not.toBeNull()
    expect(api.copyToClipboard).toHaveBeenCalledWith('Thanks, sounds great!')
    expect(soundSpies.playSound).not.toHaveBeenCalledWith('manusComplete')
    expect(textOf(container)).not.toContain('Reply drafted.')

    // Updating state during acting keeps StagedDraftCard visible with Updating…
    await act(async () => {
      callbacks.onState?.({
        phase: 'acting',
        transcript: 'Make it shorter',
        selectedText: [],
        message: 'Updating reply...',
        stagedDraft: {
          draftId: 'draft-1',
          text: 'Thanks, sounds great!',
          status: 'updating'
        },
        spoken: null,
        at: Date.now()
      })
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-draft-card'))).not.toBeNull()
    expect(textOf(findNode(container, (n) => hasClass(n, 'agent-notch-copy-btn'))!)).toBe('Updating…')
    expect(textOf(container)).not.toContain('Updating reply...')

    // Return to result and dismiss with Escape -> notifies dismissNotchDraft
    await act(async () => {
      callbacks.onState?.({
        phase: 'result',
        transcript: 'Make it shorter',
        selectedText: [],
        message: null,
        stagedDraft: {
          draftId: 'draft-2',
          text: 'Sounds great!',
          status: 'editing'
        },
        skipSound: true,
        spoken: null,
        at: Date.now()
      })
    })
    await act(async () => {
      for (const fn of windowListeners.get('keydown') ?? []) {
        fn({
          key: 'Escape',
          repeat: false,
          target: container,
          preventDefault: () => {},
          stopPropagation: () => {}
        })
      }
    })
    expect(api.dismissNotchDraft).toHaveBeenCalledWith('draft-2')

    // Idle state resets staged cards cleanly
    await act(async () => {
      callbacks.onState?.({
        phase: 'idle',
        transcript: null,
        selectedText: [],
        message: null,
        at: Date.now()
      })
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-draft-card'))).toBeNull()

    // Non-staged result with skipSound: true also suppresses manusComplete
    soundSpies.playSound.mockClear()
    await act(async () => {
      callbacks.onStart?.({ sessionId: 99, handsFree: false })
      await flushMicrotasks()
    })
    await act(async () => {
      callbacks.onState?.({
        phase: 'result',
        transcript: 'Quiet turn',
        selectedText: [],
        message: 'Done silently.',
        skipSound: true,
        spoken: null,
        at: Date.now()
      })
    })
    expect(soundSpies.playSound).not.toHaveBeenCalledWith('manusComplete')
  })

  describe('Notch activity steps', () => {
    function flattenTree(node: MockDomNode, out: MockDomNode[] = []): MockDomNode[] {
      out.push(node)
      for (const child of node.childNodes ?? []) flattenTree(child, out)
      return out
    }

    it('renders activity footer AFTER VoiceOsPrompt and BEFORE VoiceOsBottomHint, wrapped in footer-morph', async () => {
      const { api, callbacks } = installFakeKestrelApi()
      ;(api as Record<string, unknown>).startSpeechStream = vi.fn()
      ;(api as Record<string, unknown>).cancelSpeechStream = vi.fn()

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'check my gmail and reply',
          selectedText: ['Selected snippet'],
          message: null,
          spoken: 'Checking your inbox now.',
          steps: [
            { id: 'gmail-1', toolName: 'gmail_read_email', label: 'Running Gmail read email…', state: 'done' },
            { id: 'slack-1', toolName: 'slack_send_message', label: 'Running Slack send message…', state: 'running' }
          ],
          at: Date.now()
        })
      })

      const promptReveal = findNode(container, (n) => hasClass(n, 'vos-prompt-reveal'))
      expect(promptReveal).not.toBeNull()
      expect(textOf(promptReveal!)).toBe('check my gmail and reply')
      // Read-only VoiceOsPrompt renders .vos-prompt-reveal directly without <p> margin-bottom wrapper
      expect(findNode(promptReveal!, (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'p')).toBeNull()

      const morph = findNode(container, (n) => hasClass(n, 'agent-notch-footer-morph'))
      expect(morph).not.toBeNull()
      expect(hasClass(morph!, 'is-tags')).toBe(true)

      const face = findNode(morph!, (n) => hasClass(n, 'agent-notch-footer-face-tags'))
      expect(face).not.toBeNull()
      expect(hasClass(face!, 'agent-notch-footer-face')).toBe(true)
      expect(hasClass(face!, 'is-active')).toBe(true)

      const activity = findNode(face!, (n) => hasClass(n, 'agent-notch-activity'))
      expect(activity).not.toBeNull()
      expect(getAttr(activity!, 'aria-label')).toBe('Agent activity')

      const bottomHint = findNode(container, (n) => hasClass(n, 'agent-notch-composer'))
      expect(bottomHint).not.toBeNull()

      const allNodes = flattenTree(container)
      expect(allNodes.indexOf(promptReveal!)).toBeLessThan(allNodes.indexOf(morph!))
      expect(allNodes.indexOf(morph!)).toBeLessThan(allNodes.indexOf(bottomHint!))
    })

    it('renders left StepIcon (preserved when done), gerund label, and DoneCheck SVG as 3rd sibling', async () => {
      const { callbacks } = installFakeKestrelApi()

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      await act(async () => {
        callbacks.onState?.({
          phase: 'acting',
          transcript: 'search the web, check screen, set reminder, open notepad, send email',
          selectedText: [],
          message: 'Working…',
          steps: [
            { id: 's1', toolName: 'gmail_send_email', label: 'Running Send email…', state: 'done' },
            { id: 's2', toolName: 'web_search', label: 'Running Web search…', state: 'done' },
            { id: 's3', toolName: 'look_at_screen', label: 'Running Look at screen…', state: 'done' },
            { id: 's4', toolName: 'list_scheduled', label: 'Running List scheduled…', state: 'done' },
            { id: 's5', toolName: 'open_app', label: 'Running Open app…', state: 'running' }
          ],
          at: Date.now()
        })
      })

      const tags = findNodes(container, (n) => hasClass(n, 'agent-notch-activity-tag'))
      expect(tags).toHaveLength(5)

      const expected = [
        { word: 'Sending', done: true, iconTag: 'img' },
        { word: 'Searching', done: true, iconTag: 'svg' },
        { word: 'Looking', done: true, iconTag: 'svg' },
        { word: 'Scheduling', done: true, iconTag: 'svg' },
        { word: 'Opening', done: false, iconClass: 'agent-notch-activity-dot' }
      ]

      tags.forEach((tag, idx) => {
        const spec = expected[idx]!
        const children = tag.childNodes ?? []
        const iconSlot = children[0]!
        const labelSlot = children[1]!
        expect(hasClass(iconSlot, 'agent-notch-activity-tag-icon')).toBe(true)
        expect(hasClass(labelSlot, 'agent-notch-activity-tag-label')).toBe(true)
        expect(textOf(labelSlot)).toBe(spec.word)

        // Left icon stays in .agent-notch-activity-tag-icon even when done (never replaced by check)
        expect(findNode(iconSlot, (n) => hasClass(n, 'agent-notch-activity-tag-check'))).toBeNull()
        if (spec.iconTag) {
          expect(
            findNode(iconSlot, (n) => (n.tagName || n.nodeName || '').toLowerCase() === spec.iconTag)
          ).not.toBeNull()
        }
        if (spec.iconClass) {
          expect(findNode(iconSlot, (n) => hasClass(n, spec.iconClass!))).not.toBeNull()
        }

        if (spec.done) {
          expect(hasClass(tag, 'is-done')).toBe(true)
          expect(children).toHaveLength(3)
          const checkSlot = children[2]!
          expect(hasClass(checkSlot, 'agent-notch-activity-tag-check')).toBe(true)
          expect(
            findNode(checkSlot, (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'svg')
          ).not.toBeNull()
        } else {
          expect(hasClass(tag, 'is-running')).toBe(true)
          expect(children).toHaveLength(2)
        }
      })
    })

    it('deduplicates steps sharing the same integration iconKey and stays is-running if any is running', async () => {
      const { callbacks } = installFakeKestrelApi()

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      await act(async () => {
        callbacks.onState?.({
          phase: 'acting',
          transcript: 'read and send gmail plus slack',
          selectedText: [],
          message: 'Sending…',
          steps: [
            { id: 'g1', toolName: 'gmail_read_email', label: 'Reading Gmail…', state: 'done' },
            { id: 'g2', toolName: 'gmail_send_email', label: 'Sending email…', state: 'running' },
            { id: 's1', toolName: 'slack_send_message', label: 'Sending Slack…', state: 'done' }
          ],
          at: Date.now()
        })
      })

      const tags = findNodes(container, (n) => hasClass(n, 'agent-notch-activity-tag'))
      expect(tags).toHaveLength(2)
      expect(hasClass(tags[0]!, 'is-running')).toBe(true)
      expect(findNode(tags[0]!, (n) => hasClass(n, 'agent-notch-activity-tag-check'))).toBeNull()
      expect(hasClass(tags[1]!, 'is-done')).toBe(true)
      expect(textOf(findNode(tags[1]!, (n) => hasClass(n, 'agent-notch-activity-tag-label'))!)).toBe('Sending')
    })

    it('clears activity steps when submitting a new typed query', async () => {
      const { callbacks } = installFakeKestrelApi()

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      await act(async () => {
        callbacks.onState?.({
          phase: 'acting',
          transcript: 'check slack',
          selectedText: [],
          message: 'Checking Slack…',
          steps: [{ id: 's1', toolName: 'slack_read_messages', label: 'Reading Slack…', state: 'running' }],
          at: Date.now()
        })
      })
      expect(findNode(container, (n) => hasClass(n, 'agent-notch-activity'))).not.toBeNull()

      const promptBubble = findNode(container, (n) => hasClass(n, 'vos-prompt-reveal'))!
      // Click parent prompt card to start editing
      const promptCard = findNode(
        container,
        (n) => findNode(n, (c) => c === promptBubble) !== null && typeof getProps(n)?.onClick === 'function'
      )!
      await act(async () => {
        clickNode(promptCard)
      })
      const textarea = findNode(container, (n) => hasClass(n, 'agent-notch-composer-input'))!
      await act(async () => {
        ;(getProps(textarea)?.onChange as ((e: { target: { value: string } }) => void) | undefined)?.({
          target: { value: 'new query' }
        })
      })
      await act(async () => {
        ;(getProps(textarea)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
          key: 'Enter',
          shiftKey: false,
          preventDefault: () => {}
        })
      })

      expect(findNode(container, (n) => hasClass(n, 'agent-notch-activity'))).toBeNull()
    })

    it('hides the activity row when the step list is empty', async () => {
      const { callbacks } = installFakeKestrelApi()

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      await act(async () => {
        callbacks.onState?.({
          phase: 'acting',
          transcript: 'open notepad',
          selectedText: [],
          message: 'Working on it…',
          steps: [],
          at: Date.now()
        })
      })

      expect(findNode(container, (n) => hasClass(n, 'agent-notch-activity'))).toBeNull()
    })

    it('does not render the activity row outside thinking', async () => {
      const { callbacks } = installFakeKestrelApi()

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'send an email',
          selectedText: [],
          message: 'Email sent.',
          steps: [{ id: 'g1', toolName: 'gmail_send_email', label: 'Running Send email…', state: 'done' }],
          at: Date.now()
        })
      })

      expect(findNode(container, (n) => hasClass(n, 'agent-notch-activity'))).toBeNull()
    })
  })

  describe('VoiceOS Notch composer, prompt pill, and footer parity', () => {
    it('opens bare transparent bottom composer without top VoiceOsPrompt when clicking resting notch, formats Control+Space keycaps, hides overlay on type, and submits into top gray pill', async () => {
      const { api, callbacks } = installFakeKestrelApi()
      api.getSettingsSync.mockReturnValue({
        hotkey: 'Control+Space',
        onboardingCompleted: true,
        hideTopNotch: false
      })
      api.getSettings.mockResolvedValueOnce({
        hotkey: 'Control+Space',
        onboardingCompleted: true,
        hideTopNotch: false
      } as never)

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      // Click resting top notch
      await act(async () => {
        clickNode(
          findNode(container, (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined)!
        )
      })

      // Must NOT render top gray VoiceOsPrompt or 'Ask anything…' placeholder
      expect(findNode(container, (n) => hasClass(n, 'vos-prompt-reveal'))).toBeNull()
      expect(textOf(container)).not.toContain('Ask anything…')

      // Must render bare transparent VoiceOsBottomComposer with control + space keycaps
      const composer = findNode(container, (n) => hasClass(n, 'agent-notch-composer'))
      expect(composer).not.toBeNull()
      expect(getAttr(composer!, 'data-agent-notch-skip-focus')).toBe('true')

      const textarea = findNode(container, (n) => hasClass(n, 'agent-notch-composer-input'))!
      expect(textarea).not.toBeNull()
      expect(getAttr(textarea, 'aria-label')).toBe('Ask anything')
      expect(getAttr(textarea, 'placeholder')).toBe('')
      const taStyle = getProps(textarea)?.style as Record<string, unknown>
      expect(taStyle.background).toBe('transparent')
      expect(taStyle.caretColor).toBeUndefined()
      expect(taStyle.height).toBe(38)

      const keycaps = findNodes(container, (n) => hasClass(n, 'agent-notch-keycap'))
      expect(keycaps.map((k) => textOf(k))).toEqual(['control', 'space'])
      expect(textOf(composer!)).toContain('Type or hold')
      expect(textOf(composer!)).toContain('to speak')

      // Typing hides the inline hint overlay while keeping textarea transparent
      await act(async () => {
        ;(getProps(textarea)?.onChange as ((e: { target: { value: string } }) => void) | undefined)?.({
          target: { value: 'send hello' }
        })
      })
      expect(findNodes(container, (n) => hasClass(n, 'agent-notch-keycap'))).toHaveLength(0)
      expect(textOf(composer!)).not.toContain('Type or hold')
      expect((getProps(findNode(container, (n) => hasClass(n, 'agent-notch-composer-input'))!)?.style as Record<string, unknown>).background).toBe('transparent')
      expect(findNode(container, (n) => hasClass(n, 'vos-prompt-reveal'))).toBeNull()

      // Submitting with Enter mounts top gray VoiceOsPrompt pill and submits text
      await act(async () => {
        ;(getProps(findNode(container, (n) => hasClass(n, 'agent-notch-composer-input'))!)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
          key: 'Enter',
          shiftKey: false,
          preventDefault: () => {}
        })
      })
      expect(api.submitNotchText).toHaveBeenCalledWith('send hello')
      expect(api.setNotchFocusable).toHaveBeenLastCalledWith(false)
      const promptReveal = findNode(container, (n) => hasClass(n, 'vos-prompt-reveal'))
      expect(promptReveal).not.toBeNull()
      expect(textOf(promptReveal!)).toBe('send hello')
      expect(findNode(container, (n) => hasClass(n, 'agent-notch-composer'))).toBeNull()

      // Pressing Escape on idle-open composer dismisses the notch cleanly
      await act(async () => {
        callbacks.onState?.({ phase: 'idle', transcript: null, message: null, at: Date.now() })
      })
      await act(async () => {
        clickNode(
          findNode(container, (n) => getAttr(n, 'data-agent-notch-geometry-key') !== undefined)!
        )
      })
      await act(async () => {
        for (const fn of windowListeners.get('keydown') ?? []) {
          fn({
            key: 'Escape',
            repeat: false,
            target: container,
            preventDefault: () => {},
            stopPropagation: () => {}
          })
        }
      })
      await act(async () => {
        vi.advanceTimersByTime(250)
      })
      expect(api.dismissNotchResult).toHaveBeenCalled()
    })

    it('renders clamped scrollable SlackConfirmationCard with bottom composer footer even while spoken triggers isSynthesizing, preserves context on focus, and requires two Escapes to dismiss after focusing footer', async () => {
      const { api, callbacks } = installFakeKestrelApi()
      ;(api as Record<string, unknown>).startSpeechStream = vi.fn()
      ;(api as Record<string, unknown>).cancelSpeechStream = vi.fn()

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'send a message to #all-faiz-hq',
          selectedText: ['Important launch context'],
          message: null,
          spoken: 'Ready to send your Slack message.',
          card: {
            kind: 'slack_message',
            mode: 'send',
            target: '#all-faiz-hq',
            message: 'Be ready with launch v4',
            when: null
          },
          decision: {
            kind: 'confirm',
            planId: 'slack-plan-9',
            target: '#all-faiz-hq',
            busy: false
          },
          at: Date.now()
        })
      })

      // Slack card renders even while spoken triggers isSynthesizing, wrapped in clamped scroll clip
      expect(textOf(container)).toContain('all-faiz-hq')
      const clipFrame = findNode(container, (n) => {
        const s = getProps(n)?.style as Record<string, unknown> | undefined
        return (
          s?.overflowY === 'auto' &&
          s?.borderRadius === 20 &&
          typeof s?.maxHeight === 'number' &&
          getAttr(n, 'data-agent-notch-skip-focus') === 'true'
        )
      })
      expect(clipFrame).not.toBeNull()
      expect(Number((getProps(clipFrame!)?.style as Record<string, unknown>).maxHeight)).toBeLessThanOrEqual(440)

      // Bottom composer footer renders below Slack card
      const composer = findNode(container, (n) => hasClass(n, 'agent-notch-composer'))
      expect(composer).not.toBeNull()

      // Clicking bottom composer grants focus without clearing transcript, selectedText, or Slack card
      const bottomTextarea = findNode(composer!, (n) => hasClass(n, 'agent-notch-composer-input'))!
      await act(async () => {
        ;(getProps(bottomTextarea)?.onMouseDown as ((e: { stopPropagation: () => void }) => void) | undefined)?.({
          stopPropagation: () => {}
        })
        ;(getProps(bottomTextarea)?.onFocus as (() => void) | undefined)?.()
      })
      expect(api.setNotchFocusable).toHaveBeenLastCalledWith(true)
      expect(textOf(container)).toContain('send a message to #all-faiz-hq')
      expect(textOf(container)).toContain('Important launch context')
      expect(textOf(container)).toContain('all-faiz-hq')

      // First Escape unfocuses footer without wiping the Slack card
      await act(async () => {
        for (const fn of windowListeners.get('keydown') ?? []) {
          fn({
            key: 'Escape',
            repeat: false,
            target: bottomTextarea,
            preventDefault: () => {},
            stopPropagation: () => {}
          })
        }
      })
      expect(api.setNotchFocusable).toHaveBeenLastCalledWith(false)
      expect(api.dismissNotchResult).not.toHaveBeenCalled()
      expect(textOf(container)).toContain('all-faiz-hq')

      // Second Escape dismisses the notch
      await act(async () => {
        for (const fn of windowListeners.get('keydown') ?? []) {
          fn({
            key: 'Escape',
            repeat: false,
            target: container,
            preventDefault: () => {},
            stopPropagation: () => {}
          })
        }
      })
      await act(async () => {
        vi.advanceTimersByTime(250)
      })
      expect(api.dismissNotchResult).toHaveBeenCalled()
    })

    it('renders bottom composer on generic decision and error screens, and restores composer with is-restoring after Escape from top VoiceOsPrompt edit', async () => {
      const { api, callbacks } = installFakeKestrelApi()

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      // Generic decision screen renders bottom composer
      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'delete temp file',
          selectedText: [],
          message: 'Delete temp.txt?',
          decision: { kind: 'confirm', planId: 'del-1', target: 'temp.txt', busy: false },
          spoken: null,
          at: Date.now()
        })
      })
      expect(findNode(container, (n) => hasClass(n, 'kestrel-decision'))).not.toBeNull()
      expect(findNode(container, (n) => hasClass(n, 'agent-notch-composer'))).not.toBeNull()

      // Error screen renders bottom composer
      await act(async () => {
        callbacks.onState?.({
          phase: 'error',
          transcript: 'bad request',
          selectedText: [],
          message: 'Something failed.',
          spoken: null,
          at: Date.now()
        })
      })
      expect(findNode(container, (n) => hasClass(n, 'agent-notch-response-error'))).not.toBeNull()
      expect(findNode(container, (n) => hasClass(n, 'agent-notch-composer'))).not.toBeNull()

      // Inline editing top VoiceOsPrompt hides bottom composer, then Escape restores it with is-restoring
      const editBtn = findNode(container, (n) => getAttr(n, 'aria-label') === 'Edit message')!
      expect(editBtn).not.toBeNull()
      await act(async () => {
        clickNode(editBtn)
      })
      expect(api.setNotchFocusable).toHaveBeenLastCalledWith(true)
      expect(findNode(container, (n) => hasClass(n, 'agent-notch-composer'))).toBeNull()
      expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Edit your message')).not.toBeNull()

      await act(async () => {
        for (const fn of windowListeners.get('keydown') ?? []) {
          fn({
            key: 'Escape',
            repeat: false,
            target: container,
            preventDefault: () => {},
            stopPropagation: () => {}
          })
        }
      })
      expect(api.setNotchFocusable).toHaveBeenLastCalledWith(false)
      expect(api.dismissNotchResult).not.toHaveBeenCalled()
      const restoredComposer = findNode(container, (n) => hasClass(n, 'agent-notch-composer'))
      expect(restoredComposer).not.toBeNull()
      expect(hasClass(restoredComposer!, 'is-restoring')).toBe(true)
    })

    it('adopts early speech without restarting it and keeps the answer loading until playback is scheduled', async () => {
      const { api, callbacks } = installFakeKestrelApi()
      const startSpeechStream = vi.fn()
      const cancelSpeechStream = vi.fn()
      let onSpeechChunkCb: ((payload: { requestId: string; audio: Uint8Array }) => void) | undefined
      let onSpeechDoneCb: ((payload: { requestId: string }) => void) | undefined
      ;(api as Record<string, unknown>).startSpeechStream = startSpeechStream
      ;(api as Record<string, unknown>).cancelSpeechStream = cancelSpeechStream
      ;(api as Record<string, unknown>).onSpeechChunk = vi.fn((cb) => {
        onSpeechChunkCb = cb
        return () => {}
      })
      ;(api as Record<string, unknown>).onSpeechStreamDone = vi.fn((cb) => {
        onSpeechDoneCb = cb
        return () => {}
      })
      ;(api as Record<string, unknown>).onSpeechStreamError = vi.fn(() => () => {})

      let resolveDecode!: (value: AudioBuffer) => void
      const OrigAudioContext = globalThis.AudioContext
      globalThis.AudioContext = class DeferredDecodeAudioContext extends OrigAudioContext {
        override async decodeAudioData(): Promise<AudioBuffer> {
          return new Promise<AudioBuffer>((resolve) => {
            resolveDecode = resolve
          })
        }
      } as unknown as typeof AudioContext

      try {
        await act(async () => {
          root.render(createElement(Notch))
          await flushMicrotasks()
        })

        // 1. Main starts stream early during acting -> Notch adopts stream without calling startSpeechStream
        await act(async () => {
          callbacks.onState?.({
            phase: 'acting',
            transcript: 'check my inbox',
            message: 'Writing the reply…',
            speechStreamId: 'main-speech-42',
            steps: [{ id: 'gmail-1', toolName: 'gmail_read', label: 'Running Gmail…', state: 'done' }],
            at: Date.now()
          })
        })
        expect(startSpeechStream).not.toHaveBeenCalled()
        expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Stop')).not.toBeNull()

        // 2. Chunk arrives, but decodeAudioData has not settled yet -> not speaking yet (voice orb still loading/hidden)
        await act(async () => {
          onSpeechChunkCb?.({ requestId: 'main-speech-42', audio: new Uint8Array([1, 2, 3]) })
          await flushMicrotasks()
        })
        const muteBeforeDecode = findNode(
          container,
          (n) => getAttr(n, 'aria-label') === 'Mute agent voice'
        )
        expect(muteBeforeDecode === null || getProps(muteBeforeDecode)?.disabled === true).toBe(true)

        // 3. The answer is ready, but the first chunk is still decoding.
        await act(async () => {
          callbacks.onState?.({
            phase: 'result',
            transcript: 'check my inbox',
            message: 'You have two emails from Sarah.',
            spoken: 'You have two emails from Sarah.',
            speechStreamId: 'main-speech-42',
            steps: [{ id: 'gmail-1', toolName: 'gmail_read', label: 'Running Gmail…', state: 'done' }],
            at: Date.now()
          })
        })
        expect(startSpeechStream).not.toHaveBeenCalled()
        expect(textOf(container)).not.toContain('You have two emails from Sarah.')
        expect(findNode(container, (n) => hasClass(n, 'agent-notch-activity'))).not.toBeNull()
        expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Stop')).not.toBeNull()

        // 4. Reveal the answer as soon as playback is scheduled, before stream completion.
        await act(async () => {
          resolveDecode({ duration: 0.25 } as unknown as AudioBuffer)
          await flushMicrotasks()
        })
        expect(findNode(container, (n) => hasClass(n, 'agent-notch-activity'))).toBeNull()
        expect(textOf(container)).toContain('You have two emails from Sarah.')
        expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Stop')).not.toBeNull()
        const muteActive = findNode(container, (n) => getAttr(n, 'aria-label') === 'Mute agent voice')
        expect(muteActive).not.toBeNull()
        expect(getProps(muteActive!)?.disabled).toBe(false)

        await act(async () => {
          onSpeechDoneCb?.({ requestId: 'main-speech-42' })
          await flushMicrotasks()
        })
      } finally {
        globalThis.AudioContext = OrigAudioContext
      }
    })

    it('waits past 10s before chunk 0 on a live mainStreamId without cancelling or restarting, and clears state on genuine stream-error', async () => {
      const { api, callbacks } = installFakeKestrelApi()
      const startSpeechStream = vi.fn()
      const cancelSpeechStream = vi.fn()
      let onSpeechChunkCb:
        | ((payload: { requestId: string; index: number; text: string; audio: Uint8Array; mimeType?: string }) => void)
        | undefined
      let onSpeechDoneCb: ((payload: { requestId: string }) => void) | undefined
      let onSpeechErrorCb: ((payload: { requestId: string; message: string }) => void) | undefined

      ;(api as Record<string, unknown>).startSpeechStream = startSpeechStream
      ;(api as Record<string, unknown>).cancelSpeechStream = cancelSpeechStream
      ;(api as Record<string, unknown>).onSpeechChunk = vi.fn((cb) => {
        onSpeechChunkCb = cb
        return () => {}
      })
      ;(api as Record<string, unknown>).onSpeechStreamDone = vi.fn((cb) => {
        onSpeechDoneCb = cb
        return () => {}
      })
      ;(api as Record<string, unknown>).onSpeechStreamError = vi.fn((cb) => {
        onSpeechErrorCb = cb
        return () => {}
      })

      const decodeAudioData = vi.fn()
      let scheduledEnd: (() => void) | null = null
      const createBuffer = vi.fn()
      audioSinkHooks = {
        onCreateBuffer: createBuffer,
        onDecodeAudioData: decodeAudioData,
        onStart: (triggerEnd) => {
          scheduledEnd = triggerEnd
        }
      }

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      // 1. Live mainStreamId starts during acting; wait 12s before chunk 0 arrives
      await act(async () => {
        callbacks.onState?.({
          phase: 'acting',
          transcript: 'summarize my inbox',
          message: 'Writing the reply…',
          speechStreamId: 'main-speech-slow-1',
          steps: [{ id: 'gmail-1', toolName: 'gmail_read', label: 'Running Gmail…', state: 'done' }],
          at: Date.now()
        })
        vi.advanceTimersByTime(12_000)
        await flushMicrotasks()
      })

      expect(cancelSpeechStream).not.toHaveBeenCalled()
      expect(startSpeechStream).not.toHaveBeenCalled()

      // Even if result text arrives after 12s before chunk 0, do NOT restart a duplicate stream
      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'summarize my inbox',
          message: 'Here is your inbox summary.',
          spoken: 'Here is your inbox summary.',
          speechStreamId: 'main-speech-slow-1',
          at: Date.now()
        })
        await flushMicrotasks()
      })
      expect(cancelSpeechStream).not.toHaveBeenCalled()
      expect(startSpeechStream).not.toHaveBeenCalled()

      // Chunk 0 (short PCM16 < 300ms) finally arrives and stream-done flushes it via createBuffer
      await act(async () => {
        onSpeechChunkCb?.({
          requestId: 'main-speech-slow-1',
          index: 0,
          text: 'Here is your inbox summary.',
          audio: new Uint8Array(400),
          mimeType: 'audio/pcm;rate=24000'
        })
        onSpeechDoneCb?.({ requestId: 'main-speech-slow-1' })
        await flushMicrotasks()
      })
      expect(decodeAudioData).not.toHaveBeenCalled()
      expect(createBuffer).toHaveBeenCalledWith(1, 200, 24_000)
      expect(scheduledEnd).not.toBeNull()

      await act(async () => {
        scheduledEnd?.()
        await flushMicrotasks()
      })
      expect(api.notifyNotchSpeech).toHaveBeenLastCalledWith(false)

      // 2. Genuine stream-error before chunk 0 still cancels and clears speaking/synthesizing state
      cancelSpeechStream.mockClear()
      await act(async () => {
        callbacks.onState?.({
          phase: 'acting',
          transcript: 'next question',
          message: 'Thinking…',
          speechStreamId: 'main-speech-err-2',
          at: Date.now()
        })
        await flushMicrotasks()
      })
      await act(async () => {
        onSpeechErrorCb?.({
          requestId: 'main-speech-err-2',
          message: 'worker crashed'
        })
        await flushMicrotasks()
      })
      expect(cancelSpeechStream).toHaveBeenCalledWith('main-speech-err-2')
      expect(api.notifyNotchSpeech).toHaveBeenLastCalledWith(false)
    })

    it('deriveShowBottomHint renders across idle-focused, result, and error screens and hides on collapse/acting/dismiss/edit', () => {
      expect(
        deriveShowBottomHint({
          isEditingText: false,
          composerIntent: 'focus',
          phase: 'idle',
          showCards: false,
          showAnswer: false,
          results: null,
          weather: null,
          emailList: null,
          hasPreviewModel: false
        })
      ).toBe(true)

      expect(
        deriveShowBottomHint({
          isEditingText: false,
          composerIntent: null,
          phase: 'idle',
          showCards: false,
          showAnswer: false,
          results: null,
          weather: null,
          emailList: null,
          hasPreviewModel: false
        })
      ).toBe(false)

      expect(
        deriveShowBottomHint({
          isEditingText: false,
          composerIntent: null,
          phase: 'error',
          showCards: true,
          showAnswer: true,
          results: null,
          weather: null,
          emailList: null,
          hasPreviewModel: false
        })
      ).toBe(true)

      expect(
        deriveShowBottomHint({
          isEditingText: false,
          composerIntent: null,
          phase: 'result',
          showCards: true,
          showAnswer: false,
          results: null,
          weather: null,
          emailList: null,
          hasPreviewModel: false
        })
      ).toBe(true)

      expect(
        deriveShowBottomHint({
          isEditingText: true,
          composerIntent: 'edit',
          phase: 'result',
          showCards: true,
          showAnswer: true,
          results: null,
          weather: null,
          emailList: null,
          hasPreviewModel: false
        })
      ).toBe(false)

      expect(
        deriveShowBottomHint({
          isEditingText: false,
          composerIntent: null,
          isDismissing: true,
          phase: 'result',
          showCards: true,
          showAnswer: true,
          results: null,
          weather: null,
          emailList: null,
          hasPreviewModel: false
        })
      ).toBe(false)
    })
  })

  describe('VoiceOS Finder-style FilesResultsGallery integration', () => {
    function flattenNodes(node: MockDomNode, out: MockDomNode[] = []): MockDomNode[] {
      out.push(node)
      for (const child of node.childNodes ?? []) flattenNodes(child, out)
      return out
    }

    it('renders FilesResultsGallery ABOVE VoiceOsAnswer with Finder-style table, handles × dismiss locally, preserves dismiss/navStack on progressive thumbnail updates, and resets on new root payload', async () => {
      const { api, callbacks } = installFakeKestrelApi()

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      const rootResults = [
        {
          id: 1,
          name: 'Subfolder',
          kind: 'folder' as const,
          extension: null,
          sizeBytes: null,
          modified: '2026-06-14T12:00:00.000Z',
          thumbnail: null
        },
        {
          id: 2,
          name: '2025-Annual-Tax-Summary-Statement-Final.pdf',
          kind: 'file' as const,
          extension: '.pdf',
          sizeBytes: 4096,
          modified: '2026-06-15T10:00:00.000Z',
          thumbnail: null
        }
      ]
      const rootMeta = { folderName: 'Voice Desk v2', folderId: 10, totalCount: 10 }

      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'show files in Voice Desk v2',
          selectedText: [],
          message: 'Here are the 10 items in Voice Desk v2.',
          results: rootResults,
          resultsLabel: 'Voice Desk v2 — 10 items',
          resultsMeta: rootMeta,
          spoken: null,
          at: 100
        })
      })

      const promptReveal = findNode(container, (n) => hasClass(n, 'vos-prompt-reveal'))!
      const galleryScroll = findNode(container, (n) => hasClass(n, 'voiceos-files-gallery-scroll'))!
      const answerScroll = findNode(container, (n) => hasClass(n, 'agent-notch-response-scroll'))!
      expect(promptReveal).not.toBeNull()
      expect(galleryScroll).not.toBeNull()
      expect(answerScroll).not.toBeNull()

      // Wrapper attributes + order: Prompt -> FilesResultsGallery -> VoiceOsAnswer
      const galleryWrapper = findNode(
        container,
        (n) =>
          hasClass(n, 'agent-notch-card-present') &&
          getAttr(n, 'data-agent-notch-skip-focus') === 'true' &&
          findNode(n, (c) => c === galleryScroll) !== null
      )
      expect(galleryWrapper).not.toBeNull()
      expect((getProps(galleryWrapper!)?.style as Record<string, unknown>).padding).toBe('2px 0 8px')

      const allNodes = flattenNodes(container)
      expect(allNodes.indexOf(promptReveal)).toBeLessThan(allNodes.indexOf(galleryWrapper!))
      expect(allNodes.indexOf(galleryWrapper!)).toBeLessThan(allNodes.indexOf(answerScroll))

      expect(textOf(container)).toContain('Voice Desk v2 — 10 items')
      expect(textOf(container)).toContain('Name')
      expect(textOf(container)).toContain('Size')
      expect(textOf(container)).toContain('Date Modified')
      expect(textOf(container)).toContain('Here are the 10 items in Voice Desk v2.')

      // Click × closes ONLY the file preview card while keeping prompt + answer visible
      const closeBtn = findNode(container, (n) => getAttr(n, 'aria-label') === 'Close file preview')!
      expect(closeBtn).not.toBeNull()
      await act(async () => {
        clickNode(closeBtn)
      })
      expect(api.dismissNotchResult).not.toHaveBeenCalled()
      expect(findNode(container, (n) => hasClass(n, 'voiceos-files-gallery-scroll'))).toBeNull()
      expect(textOf(container)).toContain('show files in Voice Desk v2')
      expect(textOf(container)).toContain('Here are the 10 items in Voice Desk v2.')

      // Progressive thumbnail update for SAME root result set preserves fileCardDismissed = true
      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'show files in Voice Desk v2',
          selectedText: [],
          message: 'Here are the 10 items in Voice Desk v2.',
          results: rootResults.map((r) =>
            r.id === 2 ? { ...r, thumbnail: 'data:image/png;base64,ENRICHED' } : r
          ),
          resultsLabel: 'Voice Desk v2 — 10 items',
          resultsMeta: rootMeta,
          spoken: null,
          skipSound: true,
          at: 200
        })
      })
      expect(findNode(container, (n) => hasClass(n, 'voiceos-files-gallery-scroll'))).toBeNull()

      // Brand new root results payload resets fileCardDismissed and shows the new card
      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'show downloads',
          selectedText: [],
          message: 'Showing Downloads.',
          results: [
            {
              id: 51,
              name: 'setup.exe',
              kind: 'file',
              extension: '.exe',
              sizeBytes: 12_288,
              modified: '2026-06-15T11:00:00.000Z',
              thumbnail: null
            }
          ],
          resultsLabel: 'Downloads — 1 item',
          resultsMeta: { folderName: 'Downloads', folderId: 11, totalCount: 1 },
          spoken: null,
          at: 300
        })
      })
      expect(findNode(container, (n) => hasClass(n, 'voiceos-files-gallery-scroll'))).not.toBeNull()
      expect(textOf(container)).toContain('Downloads — 1 item')
      expect(textOf(container)).toContain('setup.exe')
    })

    it('preserves navStack across root and subfolder thumbnail updates and surfaces open/browse errors', async () => {
      const { api, callbacks } = installFakeKestrelApi()
      api.browseNotchFolder.mockResolvedValueOnce({
        ok: true,
        resultsLabel: 'Receipts — 1 item',
        resultsMeta: { folderName: 'Receipts', folderId: 2, totalCount: 1 },
        results: [
          {
            id: 11,
            name: 'uber.pdf',
            kind: 'file',
            extension: '.pdf',
            sizeBytes: 2048,
            modified: '2026-06-12T10:00:00.000Z',
            thumbnail: null
          }
        ]
      })

      await act(async () => {
        root.render(createElement(Notch))
        await flushMicrotasks()
      })

      const rootResults = [
        {
          id: 1,
          name: 'Receipts',
          kind: 'folder' as const,
          extension: null,
          sizeBytes: null,
          modified: '2026-06-14T12:00:00.000Z',
          thumbnail: null
        },
        {
          id: 2,
          name: 'summary.pdf',
          kind: 'file' as const,
          extension: '.pdf',
          sizeBytes: 1024,
          modified: '2026-06-15T09:00:00.000Z',
          thumbnail: null
        }
      ]
      const rootMeta = { folderName: 'Taxes', folderId: 1, totalCount: 2 }

      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'open Taxes folder',
          selectedText: [],
          message: 'Here is Taxes.',
          results: rootResults,
          resultsLabel: 'Taxes — 2 items',
          resultsMeta: rootMeta,
          spoken: null,
          at: 100
        })
      })

      // Double-click Receipts folder to drill down
      const folderRow = findNode(container, (n) => getAttr(n, 'data-file-id') === '1')!
      await act(async () => {
        ;(getProps(folderRow)?.onDoubleClick as () => void)()
        await flushMicrotasks()
      })
      expect(api.browseNotchFolder).toHaveBeenCalledWith(1)
      expect(textOf(container)).toContain('Receipts — 1 item')
      expect(findNode(container, (n) => getAttr(n, 'title') === 'Back')).not.toBeNull()

      // Main emits async thumbnail enrichment for the browsed subfolder (folderId: 2)
      await act(async () => {
        callbacks.onState?.({
          phase: 'result',
          transcript: 'open Taxes folder',
          selectedText: [],
          message: 'Here is Taxes.',
          results: [
            {
              id: 11,
              name: 'uber.pdf',
              kind: 'file',
              extension: '.pdf',
              sizeBytes: 2048,
              modified: '2026-06-12T10:00:00.000Z',
              thumbnail: 'data:image/png;base64,UBERTHUMB'
            }
          ],
          resultsLabel: 'Receipts — 1 item',
          resultsMeta: { folderName: 'Receipts', folderId: 2, totalCount: 1 },
          spoken: null,
          skipSound: true,
          at: 150
        })
      })
      // navStack / Back button stays intact and child thumbnail appears
      expect(findNode(container, (n) => getAttr(n, 'title') === 'Back')).not.toBeNull()
      const childRow = findNode(container, (n) => getAttr(n, 'data-file-id') === '11')!
      expect(getAttr(findNode(childRow, (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'img')!, 'src')).toBe(
        'data:image/png;base64,UBERTHUMB'
      )

      // Open error displays cleanly inside the card
      api.openNotchResult.mockResolvedValueOnce({ ok: false, message: 'File missing on disk.' })
      await act(async () => {
        ;(getProps(childRow)?.onDoubleClick as () => void)()
        await flushMicrotasks()
      })
      expect(textOf(container)).toContain('File missing on disk.')
    })

    it('renders MicrophoneFailureNotice with inline picker, OS settings action, Escape handling, and composer footer', async () => {
      const { api, callbacks } = installFakeKestrelApi()
      const origMediaDevices = navigator.mediaDevices
      Object.defineProperty(navigator, 'mediaDevices', {
        value: {
          ...origMediaDevices,
          enumerateDevices: vi.fn(async () => [
            { kind: 'audioinput', deviceId: 'default', label: 'Default', groupId: 'g0' },
            { kind: 'audioinput', deviceId: 'mic-1', label: 'Blue Yeti', groupId: 'g1' },
            { kind: 'audioinput', deviceId: 'mic-2', label: 'MacBook Pro Microphone', groupId: 'g2' }
          ])
        },
        configurable: true,
        writable: true
      })

      try {
        await act(async () => {
          root.render(createElement(Notch))
          await flushMicrotasks()
        })

        // Trigger no-signal mic failure with empty transcript and empty spoken string
        await act(async () => {
          callbacks.onState?.({
            phase: 'error',
            transcript: null,
            message: "I couldn't hear you",
            spoken: '',
            micFailureReason: 'no-signal',
            at: 100
          })
          await flushMicrotasks()
        })

        const notice = findNode(container, (n) => getAttr(n, 'aria-label') === "I couldn't hear you")
        expect(notice).not.toBeNull()
        expect(textOf(notice!)).toContain("I couldn't hear you")
        expect(textOf(notice!)).toContain('Change mic')
        expect(textOf(notice!)).toMatch(/Windows audio settings|Mac audio settings|Sound Settings/)
        // Composer footer stays visible below the card
        expect(textOf(container)).toContain('to speak')

        // Open inline microphone picker
        const changeMicBtn = findNode(notice!, (n) => textOf(n).includes('Change mic') && (n.tagName || n.nodeName)?.toLowerCase() === 'button')
        expect(changeMicBtn).not.toBeNull()
        await act(async () => {
          clickNode(changeMicBtn!)
          await flushMicrotasks()
        })

        const fieldset = findNode(notice!, (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'fieldset')
        expect(fieldset).not.toBeNull()
        const radios = findNodes(fieldset!, (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'input')
        expect(radios).toHaveLength(3)
        expect(textOf(fieldset!)).toContain('Auto select')
        expect(textOf(fieldset!)).toContain('Blue Yeti')
        expect(textOf(fieldset!)).toContain('MacBook Pro Microphone')
        expect(getProps(radios[0])?.checked).toBe(true)

        // Pressing Escape while picker is open closes the picker without dismissing the notch
        await act(async () => {
          const handlers = windowListeners.get('keydown') ?? new Set()
          for (const handler of handlers) {
            handler({
              key: 'Escape',
              repeat: false,
              preventDefault: vi.fn(),
              stopPropagation: vi.fn()
            })
          }
          const pickerKeyDown = getProps(
            findNode(notice!, (n) => getAttr(n, 'data-agent-notch-skip-focus') !== undefined && typeof getProps(n)?.onKeyDown === 'function')!
          )?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined
          pickerKeyDown?.({ key: 'Escape', stopPropagation: vi.fn() })
        })
        expect(findNode(notice!, (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'fieldset')).toBeNull()
        expect(findNode(container, (n) => getAttr(n, 'aria-label') === "I couldn't hear you")).not.toBeNull()

        // Re-open and select Blue Yeti -> persists via saveSettings and closes picker
        await act(async () => {
          clickNode(changeMicBtn!)
          await flushMicrotasks()
        })
        const reopenedRadios = findNodes(
          findNode(notice!, (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'fieldset')!,
          (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'input'
        )
        await act(async () => {
          const onChange = getProps(reopenedRadios[1])?.onChange as (() => void) | undefined
          onChange?.()
          await flushMicrotasks()
        })
        expect(api.saveSettings).toHaveBeenCalledWith({
          micDeviceId: 'mic-1',
          micSelected: 'Blue Yeti',
          preferredMicDeviceId: 'mic-1',
          preferredMicSelected: 'Blue Yeti',
          micExplicitlySet: true
        })

        // Clicking settings button sends mic-notice-action
        const settingsBtn = findNode(
          notice!,
          (n) =>
            (n.tagName || n.nodeName)?.toLowerCase() === 'button' &&
            /Windows audio settings|Mac audio settings|Sound Settings/.test(textOf(n))
        )
        expect(settingsBtn).not.toBeNull()
        await act(async () => {
          clickNode(settingsBtn!)
        })
        expect(api.sendMicNoticeAction).toHaveBeenCalledWith('no-signal')

        // Permission-denied shows single Allow button and no Change mic trigger
        await act(async () => {
          callbacks.onState?.({
            phase: 'error',
            transcript: null,
            message: 'Allow microphone access',
            spoken: '',
            micFailureReason: 'permission-denied',
            at: 200
          })
        })
        const blockedNotice = findNode(container, (n) => getAttr(n, 'aria-label') === 'Allow microphone access')
        expect(blockedNotice).not.toBeNull()
        expect(textOf(blockedNotice!)).toContain('Allow')
        expect(textOf(blockedNotice!)).not.toContain('Change mic')

        // Restoring history clears MicrophoneFailureNotice
        await act(async () => {
          callbacks.onRestoreHistory?.({ prompt: 'Hello', reply: 'Hi there' })
        })
        expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Allow microphone access')).toBeNull()
        expect(textOf(container)).toContain('Hi there')
      } finally {
        Object.defineProperty(navigator, 'mediaDevices', {
          value: origMediaDevices,
          configurable: true,
          writable: true
        })
      }
    })
  })
})
