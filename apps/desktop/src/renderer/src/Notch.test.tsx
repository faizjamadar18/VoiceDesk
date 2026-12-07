// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  NotchCancelPayload,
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
      state = 'running'
      destination = {}
      async resume(): Promise<void> {}
      async close(): Promise<void> {}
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
}

function installFakeKestrelApi() {
  const callbacks: NotchCallbacks = {}
  const api = {
    getSettings: vi.fn(async () => ({ hotkey: 'Control+Space' })),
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
    onNotchRestoreHistory: vi.fn(() => () => {}),
    onSpeechChunk: vi.fn(() => () => {}),
    onSpeechStreamDone: vi.fn(() => () => {}),
    onSpeechStreamError: vi.fn(() => () => {}),
    sendNotchAudio: vi.fn(),
    sendNotchAudioEnd: vi.fn(),
    sendNotchAudioError: vi.fn(),
    notifyNotchSpeech: vi.fn(),
    notifyNotchReady: vi.fn(),
    openNotchResult: vi.fn(async () => ({ ok: true })),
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
    soundSpies.playSound.mockClear()
    soundSpies.preloadSounds.mockClear()
    latestProcessor = null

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
})
