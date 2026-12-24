// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  HandsFreeHintPayload,
  NotchInteractiveRegion,
  PillPointerPayload,
  PillStatePayload
} from '../../../shared/types'

const soundSpies = vi.hoisted(() => ({
  playSound: vi.fn(),
  preloadSounds: vi.fn(async () => {})
}))

vi.mock('../voiceos-notch/sound', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../voiceos-notch/sound')>()
  return {
    ...actual,
    playSound: soundSpies.playSound,
    preloadSounds: soundSpies.preloadSounds
  }
})

import { AudioBars } from './AudioBars'
import { MAX_BAR_HEIGHT } from './audio-waveform'
import DictationPill from './DictationPill'

interface MockDomNode {
  childNodes?: MockDomNode[]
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

let latestProcessor: {
  onaudioprocess:
    | ((event: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void)
    | null
  connect: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
} | null = null

let mockBoundingRect = {
  left: 172,
  top: 226,
  right: 208,
  bottom: 234,
  width: 36,
  height: 8
}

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
    proto.getBoundingClientRect = () => ({ ...mockBoundingRect })
    proto.focus = vi.fn()
    proto.blur = vi.fn()
    if (!proto.addEventListener) proto.addEventListener = () => {}
    if (!proto.removeEventListener) proto.removeEventListener = () => {}
  }

  patchElProto(doc.createElement('div'))
  patchElProto(doc.createElement('button'))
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

  if (typeof globalThis.document === 'undefined') {
    globals.document = minDocument
  }
  if (typeof globalThis.window === 'undefined') {
    globals.window = {}
  }
  const win = globals.window as Record<string, unknown>
  if (!win.document) win.document = globalThis.document
  if (!win.innerWidth) win.innerWidth = 380
  if (!win.innerHeight) win.innerHeight = 240
  if (!win.HTMLIFrameElement) win.HTMLIFrameElement = globals.HTMLIFrameElement
  if (!win.SVGElement) win.SVGElement = globals.SVGElement
  if (!win.Element) win.Element = globals.Element
  if (!win.HTMLElement) win.HTMLElement = globals.HTMLElement
  if (!win.Node) win.Node = globals.Node
  if (!win.addEventListener) win.addEventListener = () => {}
  if (!win.removeEventListener) win.removeEventListener = () => {}

  const docMutable = doc as unknown as {
    addEventListener?: () => void
    removeEventListener?: () => void
  }
  if (!docMutable.addEventListener) docMutable.addEventListener = () => {}
  if (!docMutable.removeEventListener) docMutable.removeEventListener = () => {}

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

  Object.defineProperty(globals, 'navigator', {
    value: {
      platform: 'Win32',
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
      mediaDevices: {
        getUserMedia: vi.fn(async () => ({
          getTracks: () => [{ stop: vi.fn() }]
        })),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn()
      }
    },
    configurable: true,
    writable: true
  })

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

function getStyle(node: MockDomNode): Record<string, unknown> {
  return (getProps(node)?.style as Record<string, unknown> | undefined) ?? {}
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

function invokeHandler(node: MockDomNode, handlerName: string): void {
  const props = getProps(node)
  const handler = props?.[handlerName] as
    | ((event: {
        stopPropagation: () => void
        preventDefault: () => void
        currentTarget: MockDomNode
      }) => void)
    | undefined
  handler?.({ stopPropagation: () => {}, preventDefault: () => {}, currentTarget: node })
}

interface PillCallbacks {
  onSettingsChanged?: (settings: Record<string, unknown>) => void
  onPillState?: (state: PillStatePayload) => void
  onPillAudioWave?: (level: number) => void
  onPillPointer?: (payload: PillPointerPayload) => void
  onPillHandsFreeHint?: (payload: HandsFreeHintPayload) => void
  onPillMicNotice?: (payload: { reason: 'no-signal' | 'permission-denied' | 'device-missing' } | null) => void
}

function installFakeKestrelApi(settingsOverrides: Record<string, unknown> = {}) {
  const callbacks: PillCallbacks = {}
  const api = {
    getSettings: vi.fn(async () => ({
      showBarAlways: true,
      onboardingCompleted: true,
      dictationHotkeys: ['Control+Shift'],
      toggleSounds: true,
      ...settingsOverrides
    })),
    onSettingsChanged: vi.fn((cb: (s: Record<string, unknown>) => void) => {
      callbacks.onSettingsChanged = cb
      return () => {}
    }),
    onPillState: vi.fn((cb: (state: PillStatePayload) => void) => {
      callbacks.onPillState = cb
      return () => {}
    }),
    onPillAudioWave: vi.fn((cb: (level: number) => void) => {
      callbacks.onPillAudioWave = cb
      return () => {}
    }),
    onPillPointer: vi.fn((cb: (payload: PillPointerPayload) => void) => {
      callbacks.onPillPointer = cb
      return () => {}
    }),
    onPillHandsFreeHint: vi.fn((cb: (payload: HandsFreeHintPayload) => void) => {
      callbacks.onPillHandsFreeHint = cb
      return () => {}
    }),
    onPillSpaceHandsFreeHint: vi.fn(() => () => {}),
    onPillTimeLimitWarning: vi.fn(() => () => {}),
    onPillAutoEnded: vi.fn(() => () => {}),
    onPillMicNotice: vi.fn((cb: NonNullable<PillCallbacks['onPillMicNotice']>) => {
      callbacks.onPillMicNotice = cb
      return () => {}
    }),
    sendMicNoticeAction: vi.fn(),
    dismissPillMicNotice: vi.fn(),
    notifyPillReady: vi.fn(),
    notifyAudioDevicesChanged: vi.fn(),
    startDictationFromPill: vi.fn(),
    cancelPillHandsFree: vi.fn(),
    stopPillHandsFree: vi.fn(),
    setPillRegion: vi.fn((_region: NotchInteractiveRegion | null) => {}),
    sendNotchAudio: vi.fn(),
    sendNotchAudioEnd: vi.fn(),
    sendNotchAudioError: vi.fn()
  }
  ;(globalThis.window as unknown as { kestrel: unknown }).kestrel = api
  return { api, callbacks }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

function findPillOuter(container: MockDomNode): MockDomNode {
  const pill = findNode(container, (n) => getAttr(n, 'data-pill-hover-zone') !== undefined)
  if (!pill) throw new Error('Expected pill outer element with data-pill-hover-zone')
  return pill
}

function findWaveformBars(container: MockDomNode): MockDomNode[] {
  return findNodes(container, (n) => {
    const style = getStyle(n)
    return style.width === '2.5px' && style.transition === 'height 60ms linear, background 80ms linear, border-radius 0.1s ease-out'
  })
}

describe('DictationPill UI (VoiceOS parity)', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    vi.useFakeTimers({ now: 100_000 })
    soundSpies.playSound.mockClear()
    soundSpies.preloadSounds.mockClear()
    latestProcessor = null
    mockBoundingRect = {
      left: 172,
      top: 226,
      right: 208,
      bottom: 234,
      width: 36,
      height: 8
    }
    container = (minDocument as unknown as { createElement: (tag: string) => MockDomNode }).createElement('div')
    ;(minDocument as unknown as { body: { appendChild: (n: MockDomNode) => void } }).body.appendChild(container)
    root = createRoot(container as unknown as HTMLElement)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    vi.useRealTimers()
  })

  it('renders 36x8 idle pill with gradient border, expands to 50x30 on hover with hint popup, and immediately enters 102x30 on click', async () => {
    const { api, callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(createElement(DictationPill))
      await flushMicrotasks()
    })

    const rootShell = container.childNodes?.[0]
    expect(rootShell).toBeTruthy()
    expect(getStyle(rootShell!).paddingBottom).toBe('6px')

    const pill = findPillOuter(container)
    expect(hasClass(pill, 'pill-with-border')).toBe(true)
    expect(hasClass(pill, 'pill-gradient-border')).toBe(true)
    expect(getStyle(pill).width).toBe('36px')
    expect(getStyle(pill).height).toBe('8px')
    expect(String(getStyle(pill).transition)).toContain('max-height 0.15s ease')

    // Hover via onPillPointer expands to 50x30 with mic icon and hint popup (no close/settings button)
    await act(async () => {
      callbacks.onPillPointer?.({ inside: true, x: 185, y: 230 })
    })

    expect(getStyle(pill).width).toBe('50px')
    expect(getStyle(pill).height).toBe('30px')
    const micWrapper = findNode(pill, (n) => getAttr(n, 'aria-label') === 'Dictation')
    expect(micWrapper).not.toBeNull()

    const statusPopup = findNode(container, (n) => getAttr(n, 'role') === 'status')
    expect(statusPopup).not.toBeNull()
    expect(textOf(statusPopup!)).toContain('Click or hold')
    expect(textOf(statusPopup!)).toContain('to dictate')
    expect(findNode(statusPopup!, (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'button')).toBeNull()

    // Leave then hover via mouseEnter also expands
    await act(async () => {
      callbacks.onPillPointer?.({ inside: false, x: 0, y: 0 })
    })
    expect(getStyle(pill).width).toBe('36px')
    await act(async () => {
      invokeHandler(pill, 'onMouseEnter')
    })
    expect(getStyle(pill).width).toBe('50px')
    expect(getStyle(pill).height).toBe('30px')

    // Click starts dictation from pill and switches immediately to 102x30 with Cancel + 7 bars + up-arrow Finish
    await act(async () => {
      invokeHandler(pill, 'onClick')
    })
    expect(api.startDictationFromPill).toHaveBeenCalledTimes(1)
    expect(getStyle(pill).width).toBe('102px')
    expect(getStyle(pill).height).toBe('30px')
    expect(findWaveformBars(pill)).toHaveLength(7)

    const finishPreHandsFree = findNode(pill, (n) => getAttr(n, 'aria-label') === 'Finish')
    expect(finishPreHandsFree).not.toBeNull()
    expect(getStyle(finishPreHandsFree!).background).toBe('rgba(255, 255, 255, 0.15)')

    // When main confirms handsFree: true recording, right button switches to lock button (transparent at rest)
    await act(async () => {
      callbacks.onPillState?.({ mode: 'recording', handsFree: true })
    })
    const finishLock = findNode(pill, (n) => getAttr(n, 'aria-label') === 'Finish')
    expect(getStyle(finishLock!).background).toBe('transparent')
  })

  it('renders hands-free 102x30 controls, button backgrounds, crossfades, centered tooltips, and expands interactive hit region', async () => {
    const { api } = installFakeKestrelApi()

    await act(async () => {
      root.render(
        createElement(DictationPill, {
          initialState: { mode: 'recording', handsFree: true }
        })
      )
      await flushMicrotasks()
    })

    const pill = findPillOuter(container)
    expect(getStyle(pill).width).toBe('102px')
    expect(getStyle(pill).height).toBe('30px')

    // Interactive region guarantees >= 102x30 centered at the bottom on frame 1 even if measured rect is 36x8
    expect(api.setPillRegion).toHaveBeenCalled()
    const latestRegion = api.setPillRegion.mock.calls.at(-1)?.[0]
    expect(latestRegion).toEqual({ left: 139, top: 204, width: 102, height: 30 })

    // 7 waveform bars with default marginLeft=3, marginRight=3
    const bars = findWaveformBars(pill)
    expect(bars).toHaveLength(7)
    const audioBarsRoot = findNode(
      pill,
      (n) => getStyle(n).marginLeft === '3px' && getStyle(n).marginRight === '3px'
    )
    expect(audioBarsRoot).not.toBeNull()

    // Left Cancel button: resting rgba(255, 255, 255, 0.15) -> hover rgba(255, 255, 255, 0.3)
    const cancelBtn = findNode(pill, (n) => getAttr(n, 'aria-label') === 'Cancel')
    expect(cancelBtn).not.toBeNull()
    expect(getStyle(cancelBtn!).background).toBe('rgba(255, 255, 255, 0.15)')

    await act(async () => {
      invokeHandler(cancelBtn!, 'onMouseEnter')
    })
    expect(getStyle(cancelBtn!).background).toBe('rgba(255, 255, 255, 0.3)')

    const cancelTooltip = findNode(container, (n) => getAttr(n, 'role') === 'tooltip')
    expect(cancelTooltip).not.toBeNull()
    const cancelTooltipStyle = getStyle(cancelTooltip!)
    expect(cancelTooltipStyle.backdropFilter).toBe('blur(14px)')
    expect(cancelTooltipStyle.WebkitBackdropFilter).toBe('blur(14px)')
    expect(cancelTooltipStyle.bottom).toBe('calc(100% + 14px)')
    expect(cancelTooltipStyle.left).toBe(15)
    expect(cancelTooltipStyle.transform).toBe('translateX(-50%)')
    expect(textOf(cancelTooltip!)).toContain('Cancel ·')
    expect(textOf(cancelTooltip!)).toContain('esc')

    await act(async () => {
      invokeHandler(cancelBtn!, 'onMouseLeave')
    })
    expect(getStyle(cancelBtn!).background).toBe('rgba(255, 255, 255, 0.15)')
    expect(findNode(container, (n) => getAttr(n, 'role') === 'tooltip')).toBeNull()

    // Focus also shows cancel tooltip
    await act(async () => {
      invokeHandler(cancelBtn!, 'onFocus')
    })
    expect(textOf(findNode(container, (n) => getAttr(n, 'role') === 'tooltip')!)).toContain('Cancel ·')
    await act(async () => {
      invokeHandler(cancelBtn!, 'onBlur')
    })

    // Click Cancel
    await act(async () => {
      invokeHandler(cancelBtn!, 'onClick')
    })
    expect(api.cancelPillHandsFree).toHaveBeenCalledTimes(1)

    // Right Finish lock button: resting transparent (lock opacity 1, up-arrow opacity 0) -> hover rgba(255,255,255,0.3) (lock 0, arrow 1)
    const finishBtn = findNode(pill, (n) => getAttr(n, 'aria-label') === 'Finish')
    expect(finishBtn).not.toBeNull()
    expect(getStyle(finishBtn!).background).toBe('transparent')
    const finishSpansAtRest = finishBtn!.childNodes ?? []
    expect(finishSpansAtRest).toHaveLength(2)
    expect(getStyle(finishSpansAtRest[0]).opacity).toBe(1)
    expect(getStyle(finishSpansAtRest[1]).opacity).toBe(0)

    await act(async () => {
      invokeHandler(finishBtn!, 'onMouseEnter')
    })
    expect(getStyle(finishBtn!).background).toBe('rgba(255, 255, 255, 0.3)')
    const finishSpansHovered = finishBtn!.childNodes ?? []
    expect(getStyle(finishSpansHovered[0]).opacity).toBe(0)
    expect(getStyle(finishSpansHovered[1]).opacity).toBe(1)

    const finishTooltip = findNode(container, (n) => getAttr(n, 'role') === 'tooltip')
    expect(finishTooltip).not.toBeNull()
    const finishTooltipStyle = getStyle(finishTooltip!)
    expect(finishTooltipStyle.bottom).toBe('calc(100% + 14px)')
    expect(finishTooltipStyle.right).toBe(15)
    expect(finishTooltipStyle.transform).toBe('translateX(50%)')
    const finishTooltipText = textOf(finishTooltip!)
    expect(finishTooltipText).toContain('Finish ·')
    expect(finishTooltipText).toContain('control (left)')
    expect(finishTooltipText).toContain('shift (left)')
    expect(finishTooltipText).toContain('+')

    await act(async () => {
      invokeHandler(finishBtn!, 'onClick')
    })
    expect(api.stopPillHandsFree).toHaveBeenCalledTimes(1)
  })

  it('renders 7 waveform bars in PTT mode with 0 margins, omits wrapper height: 100%, and sets recordingStartTimeRef synchronously', async () => {
    const { callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(createElement(DictationPill))
      await flushMicrotasks()
    })

    // First recording session at t = 100_000
    await act(async () => {
      callbacks.onPillState?.({ mode: 'recording', handsFree: false })
    })

    const pill = findPillOuter(container)
    expect(getStyle(pill).width).toBe('60px')
    expect(getStyle(pill).height).toBe('30px')
    expect(findWaveformBars(pill)).toHaveLength(7)

    const pttBarsRoot = findNode(
      pill,
      (n) => getStyle(n).marginLeft === '0px' && getStyle(n).marginRight === '0px'
    )
    expect(pttBarsRoot).not.toBeNull()

    const recordingContentWrapper = findNode(
      pill,
      (n) => getStyle(n).animation === 'pillContentFadeIn 100ms ease-out 100ms forwards'
    )
    expect(recordingContentWrapper).not.toBeNull()
    expect(getStyle(recordingContentWrapper!).height).toBeUndefined()

    // Stop session 1 and start session 2 5000ms later WITH targetApp icon:
    // recordingStartTimeRef must be updated synchronously BEFORE render so AppIcon sees timeSinceRecordingStart < 100 and mounts at opacity: 1 immediately
    await act(async () => {
      vi.advanceTimersByTime(1000)
      callbacks.onPillState?.({ mode: 'idle' })
    })

    await act(async () => {
      vi.advanceTimersByTime(5000)
      callbacks.onPillState?.({
        mode: 'recording',
        handsFree: false,
        targetApp: { name: 'Notes', icon: 'data:image/png;base64,AAA' }
      })
    })

    expect(getStyle(pill).width).toBe('80px')
    const appImg = findNode(pill, (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'img')
    expect(appImg).not.toBeNull()
    expect(getStyle(appImg!).opacity).toBe(1)

    // When a targetApp icon arrives late (200ms after recording started), timeSinceRecordingStart >= 100 so AppIcon animates from opacity 0 -> 1
    await act(async () => {
      callbacks.onPillState?.({ mode: 'idle' })
    })
    await act(async () => {
      vi.advanceTimersByTime(1000)
      callbacks.onPillState?.({ mode: 'recording', handsFree: false })
    })
    await act(async () => {
      vi.advanceTimersByTime(200)
      callbacks.onPillState?.({
        mode: 'recording',
        handsFree: false,
        targetApp: { name: 'Slack', icon: 'data:image/png;base64,BBB' },
        skipSound: true
      })
    })
    const lateImg = findNode(pill, (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'img')
    expect(lateImg).not.toBeNull()
    expect(getStyle(lateImg!).opacity).toBe(0)
    await act(async () => {
      vi.advanceTimersByTime(10)
    })
    expect(getStyle(lateImg!).opacity).toBe(1)
  })

  it('uses MAX_BAR_HEIGHT = 17, AudioBars default marginLeft/marginRight = 3, and throttles volumeHistory at 64ms up to 42 samples without throttling sendNotchAudio', async () => {
    expect(MAX_BAR_HEIGHT).toBe(17)

    // Verify standalone AudioBars defaults
    await act(async () => {
      root.render(createElement(AudioBars, { volumeHistory: [0.1] }))
    })
    const standaloneRoot = container.childNodes?.[0]
    expect(standaloneRoot).toBeTruthy()
    expect(getStyle(standaloneRoot!).marginLeft).toBe('3px')
    expect(getStyle(standaloneRoot!).marginRight).toBe('3px')
    expect(findWaveformBars(container)).toHaveLength(5)

    // Verify DictationPill audio throttling & 42-sample window vs unthrottled sendNotchAudio
    const { api, callbacks } = installFakeKestrelApi()
    await act(async () => {
      root.render(createElement(DictationPill))
      await flushMicrotasks()
    })

    await act(async () => {
      callbacks.onPillState?.({ mode: 'recording', handsFree: false })
      await flushMicrotasks()
    })

    expect(latestProcessor?.onaudioprocess).toBeTypeOf('function')

    const makeAudioEvent = (amp: number) => ({
      inputBuffer: {
        getChannelData: () => new Float32Array(2048).fill(amp)
      }
    })

    // At t=0 send silence (accepted), at t=20ms send loud audio (throttled within 64ms!)
    await act(async () => {
      latestProcessor!.onaudioprocess!(makeAudioEvent(0))
    })
    await act(async () => {
      vi.advanceTimersByTime(20)
      latestProcessor!.onaudioprocess!(makeAudioEvent(0.5))
    })
    // Advance 40ms (total 60ms >= TICK_MS 58ms, but still < 64ms since t=0):
    // AudioBars should still see 0 volume (bar height stays 2px) because the 20ms frame was throttled!
    await act(async () => {
      vi.advanceTimersByTime(40)
    })
    const barsWhileThrottled = findWaveformBars(container)
    expect(getStyle(barsWhileThrottled[6]).height).toBe('2px')

    // At t=70ms (>= 64ms since t=0), loud audio IS accepted into volumeHistory
    await act(async () => {
      vi.advanceTimersByTime(10)
      latestProcessor!.onaudioprocess!(makeAudioEvent(0.5))
    })
    // Advance past TICK_MS (58ms) so AudioBars compresses and shifts the loud sample in
    await act(async () => {
      vi.advanceTimersByTime(60)
    })
    const barsAfterThrottle = findWaveformBars(container)
    expect(Number.parseFloat(String(getStyle(barsAfterThrottle[6]).height))).toBeGreaterThan(2)

    // Fire 50 rapid frames 10ms apart -> sendNotchAudio receives every single one without throttling
    api.sendNotchAudio.mockClear()
    for (let i = 0; i < 50; i++) {
      await act(async () => {
        latestProcessor!.onaudioprocess!(makeAudioEvent(0.2))
        vi.advanceTimersByTime(10)
      })
    }
    expect(api.sendNotchAudio).toHaveBeenCalledTimes(50)
  })

  it('renders 30x30 progress ring in transcribing/success inside padding: 0 4px and smoothly steps release on success instead of snapping', async () => {
    const { callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(
        createElement(DictationPill, {
          initialState: { mode: 'transcribing' }
        })
      )
      await flushMicrotasks()
    })

    const pill = findPillOuter(container)
    expect(getStyle(pill).width).toBe('30px')
    expect(getStyle(pill).height).toBe('30px')

    const ringWrapper = findNode(
      pill,
      (n) => getStyle(n).padding === '0 4px' && getStyle(n).display === 'flex'
    )
    expect(ringWrapper).not.toBeNull()

    const svg = findNode(ringWrapper!, (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'svg')
    expect(svg).not.toBeNull()
    expect(getAttr(svg!, 'width')).toBe('16')
    expect(getAttr(svg!, 'height')).toBe('16')

    const circles = findNodes(svg!, (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'circle')
    expect(circles).toHaveLength(2)
    const arcCircle = circles[1]
    expect(getAttr(arcCircle, 'strokeWidth')).toBe('2.5')

    const initialOffset = Number.parseFloat(String(getAttr(arcCircle, 'strokeDashoffset') ?? '0'))
    expect(initialOffset).toBeGreaterThan(40)

    // Step charge frames in transcribing (~80ms so arc moves visibly past round-cap offset)
    await act(async () => {
      vi.advanceTimersByTime(80)
    })
    const chargingOffset = Number.parseFloat(String(arcCircle.style?.strokeDashoffset ?? '999'))
    expect(chargingOffset).toBeGreaterThan(0)
    expect(chargingOffset).toBeLessThan(initialOffset)

    // Transition to success: complete={true} and insertionSucceeded={false} must smoothly step release, NOT snap to 0 on frame 1!
    await act(async () => {
      callbacks.onPillState?.({ mode: 'success' })
    })
    await act(async () => {
      vi.advanceTimersByTime(40)
    })
    const firstSuccessOffset = Number.parseFloat(String(arcCircle.style?.strokeDashoffset ?? '0'))
    expect(firstSuccessOffset).toBeGreaterThan(0)
    expect(firstSuccessOffset).toBeLessThan(chargingOffset)

    // Subsequent frames smoothly reach 0
    await act(async () => {
      vi.advanceTimersByTime(600)
    })
    expect(Number.parseFloat(String(arcCircle.style?.strokeDashoffset ?? '999'))).toBe(0)
  })

  it('renders error state at 38px height without gradient border, solid 1px border, white 14px bold text without BlurSwap, and VoiceOS getInlineErrorWidth', async () => {
    const { callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(
        createElement(DictationPill, {
          initialState: { mode: 'error', error: 'Failed' }
        })
      )
      await flushMicrotasks()
    })

    const pill = findPillOuter(container)
    expect(hasClass(pill, 'pill-with-border')).toBe(true)
    expect(hasClass(pill, 'pill-gradient-border')).toBe(false)
    expect(getStyle(pill).height).toBe('38px')
    expect(getStyle(pill).width).toBe('136px')
    expect(getStyle(pill).border).toBe('1px solid rgba(255, 255, 255, 0.18)')

    // No PillContentBlurSwap wrapper (only outer pillOuter > pillInner > error div > span)
    const errorSpan = findNode(pill, (n) => (n.tagName || n.nodeName)?.toLowerCase() === 'span')
    expect(errorSpan).not.toBeNull()
    expect(textOf(errorSpan!)).toBe('Failed')
    const errorStyle = getStyle(errorSpan!)
    expect(errorStyle.color).toBe('white')
    expect(errorStyle.fontSize).toBe('14px')
    expect(errorStyle.fontWeight).toBe(600)
    expect(errorStyle.textAlign).toBe('center')
    expect(
      findNode(pill, (n) => String(getStyle(n).animation ?? '').includes('pillBlurSwap'))
    ).toBeNull()

    // ASCII + spaces width matching VoiceOS Array.from().reduce(+7.4 / +4) + 44 + Math.ceil
    await act(async () => {
      callbacks.onPillState?.({ mode: 'error', error: 'Network error occurred' })
    })
    expect(getStyle(pill).width).toBe('201px')

    // CJK width: 11 wide chars -> ceil(44 + 11 * 14) = 198px
    await act(async () => {
      callbacks.onPillState?.({ mode: 'error', error: '音声認識に失敗しました' })
    })
    expect(getStyle(pill).width).toBe('198px')

    // Long error clamped to 280px
    await act(async () => {
      callbacks.onPillState?.({
        mode: 'error',
        error: 'This is a very long error message that exceeds the maximum pill width'
      })
    })
    expect(getStyle(pill).width).toBe('280px')
  })

  it('adds subtle hover brightness to PillPopup close button', async () => {
    const { callbacks } = installFakeKestrelApi()

    await act(async () => {
      root.render(
        createElement(DictationPill, {
          initialState: { mode: 'recording', handsFree: false }
        })
      )
      await flushMicrotasks()
    })

    await act(async () => {
      callbacks.onPillHandsFreeHint?.({
        currentShortcutKeys: ['control-left', 'shift-left'],
        handsFreeShortcutKeys: ['control-left', 'shift-left', 'space']
      })
    })

    const closeBtn = findNode(container, (n) => getAttr(n, 'aria-label') === 'Close notification')
    expect(closeBtn).not.toBeNull()
    expect(getStyle(closeBtn!).background).toBe('transparent')
    expect(getStyle(closeBtn!).color).toBe('rgba(255, 255, 255, 0.42)')

    await act(async () => {
      invokeHandler(closeBtn!, 'onMouseEnter')
    })
    expect(getStyle(closeBtn!).background).toBe('rgba(255, 255, 255, 0.1)')
    expect(getStyle(closeBtn!).color).toBe('rgba(255, 255, 255, 0.8)')

    await act(async () => {
      invokeHandler(closeBtn!, 'onMouseLeave')
    })
    expect(getStyle(closeBtn!).background).toBe('transparent')
    expect(getStyle(closeBtn!).color).toBe('rgba(255, 255, 255, 0.42)')
  })

  it('renders VoiceOS micNoticePopup variants without timer bar, updates interactive region, handles action/close, and clears on new recording', async () => {
    const { api, callbacks } = installFakeKestrelApi({ showBarAlways: false })

    await act(async () => {
      root.render(createElement(DictationPill))
      await flushMicrotasks()
    })

    // Show no-signal notice while pill is idle
    await act(async () => {
      callbacks.onPillMicNotice?.({ reason: 'no-signal' })
    })

    const popup = findNode(container, (n) => getAttr(n, 'role') === 'status')
    expect(popup).not.toBeNull()
    expect(getStyle(popup!).border).toBe('0.8px solid rgba(255, 255, 255, 0.18)')
    expect(getStyle(popup!).borderRadius).toBe('10px')
    expect(getStyle(popup!).pointerEvents).toBe('auto')
    expect(textOf(popup!)).toContain("VoiceDesk can't hear your mic")
    expect(textOf(popup!)).toContain("Check it's unmuted and turned up.")
    // No timer bar
    expect(findNode(popup!, (n) => String(getStyle(n).animation ?? '').includes('shrinkWidth'))).toBeNull()

    // Interactive region covers popup even though mode is idle and showBarAlways is false
    expect(api.setPillRegion).toHaveBeenCalled()
    expect(api.setPillRegion.mock.calls.at(-1)?.[0]).not.toBeNull()

    // Action button opens sound settings and dismisses
    const actionBtn = findNode(popup!, (n) => textOf(n) === 'Sound Settings')
    expect(actionBtn).not.toBeNull()
    await act(async () => {
      invokeHandler(actionBtn!, 'onClick')
    })
    expect(api.sendMicNoticeAction).toHaveBeenCalledWith('no-signal')
    expect(api.dismissPillMicNotice).toHaveBeenCalledTimes(1)
    expect(findNode(container, (n) => getAttr(n, 'role') === 'status')).toBeNull()

    // Permission-denied variant
    await act(async () => {
      callbacks.onPillMicNotice?.({ reason: 'permission-denied' })
    })
    expect(textOf(container)).toContain('Microphone access is blocked')
    expect(textOf(container)).toContain("Allow microphone access in your computer's privacy settings.")
    expect(findNode(container, (n) => textOf(n) === 'Allow')).not.toBeNull()

    // Close button dismisses
    const closeBtn = findNode(container, (n) => getAttr(n, 'aria-label') === 'Close notification')
    expect(closeBtn).not.toBeNull()
    await act(async () => {
      invokeHandler(closeBtn!, 'onClick')
    })
    expect(api.dismissPillMicNotice).toHaveBeenCalledTimes(2)
    expect(findNode(container, (n) => getAttr(n, 'role') === 'status')).toBeNull()

    // Device-missing variant clears automatically when a new recording starts
    await act(async () => {
      callbacks.onPillMicNotice?.({ reason: 'device-missing' })
    })
    expect(textOf(container)).toContain('No microphone found')
    expect(textOf(container)).toContain('Connect one, or enable it in Sound settings.')
    await act(async () => {
      callbacks.onPillState?.({ mode: 'recording', handsFree: false })
    })
    expect(findNode(container, (n) => getAttr(n, 'role') === 'status')).toBeNull()
  })

  it('includes error.name when forwarding getUserMedia errors from DictationPill', async () => {
    const { api, callbacks } = installFakeKestrelApi()
    const origGetUserMedia = navigator.mediaDevices.getUserMedia
    navigator.mediaDevices.getUserMedia = vi.fn(async () => {
      throw Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })
    })

    try {
      await act(async () => {
        root.render(createElement(DictationPill))
        await flushMicrotasks()
      })
      await act(async () => {
        callbacks.onPillState?.({ mode: 'recording', handsFree: false })
        await flushMicrotasks()
      })
      expect(api.sendNotchAudioError).toHaveBeenCalledWith(
        expect.stringContaining('NotAllowedError')
      )
    } finally {
      navigator.mediaDevices.getUserMedia = origGetUserMedia
    }
  })
})
