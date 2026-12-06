// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  HandsFreeHintPayload,
  KestrelSettings,
  PillStatePayload,
  SpaceHandsFreeHintPayload,
  TimeLimitWarningPayload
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

import { DictationPill } from './DictationPill'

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
  onaudioprocess: ((event: { inputBuffer: { getChannelData: (ch: number) => Float32Array } }) => void) | null
  connect: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
} | null = null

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

  const patchElProto = (el: MockDomNode): void => {
    const proto = Object.getPrototypeOf(el) as Record<string, unknown>
    if (!proto) return
    if (!proto.getBoundingClientRect) {
      proto.getBoundingClientRect = () => ({
        left: 139,
        top: 198,
        right: 241,
        bottom: 228,
        width: 102,
        height: 30
      })
    }
    if (!proto.focus) proto.focus = () => {}
    if (!proto.blur) proto.blur = () => {}
    if (!proto.addEventListener) proto.addEventListener = () => {}
    if (!proto.removeEventListener) proto.removeEventListener = () => {}
  }

  patchElProto(doc.createElement('div'))
  patchElProto(doc.createElement('button'))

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
  if (!win.matchMedia) {
    win.matchMedia = () => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {}
    })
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
      platform: 'Win32',
      userAgent: 'Windows',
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

function collectNodes(node: MockDomNode, predicate: (n: MockDomNode) => boolean): MockDomNode[] {
  const matches: MockDomNode[] = []
  if (predicate(node)) matches.push(node)
  if (node.childNodes) {
    for (const child of node.childNodes) {
      matches.push(...collectNodes(child, predicate))
    }
  }
  return matches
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

function triggerEvent(node: MockDomNode, handlerName: string): void {
  const props = getProps(node)
  const fn = props?.[handlerName] as ((event: { stopPropagation: () => void; preventDefault: () => void }) => void) | undefined
  if (fn) {
    fn({ stopPropagation: () => {}, preventDefault: () => {} })
  }
}

interface PillCallbacks {
  onState?: (payload: PillStatePayload) => void
  onAudioWave?: (level: number) => void
  onHandsFreeHint?: (payload: HandsFreeHintPayload) => void
  onSpaceHandsFreeHint?: (payload: SpaceHandsFreeHintPayload) => void
  onTimeLimitWarning?: (payload: TimeLimitWarningPayload) => void
  onAutoEnded?: () => void
  onSettingsChanged?: (settings: KestrelSettings) => void
}

function installFakePillApi(dictationHotkeys: string[] = ['Control+Shift']) {
  const callbacks: PillCallbacks = {}
  const api = {
    getSettings: vi.fn(async () => ({ dictationHotkeys }) as unknown as KestrelSettings),
    onSettingsChanged: vi.fn((cb: (s: KestrelSettings) => void) => {
      callbacks.onSettingsChanged = cb
      return () => {}
    }),
    onPillState: vi.fn((cb: (p: PillStatePayload) => void) => {
      callbacks.onState = cb
      return () => {}
    }),
    onPillAudioWave: vi.fn((cb: (level: number) => void) => {
      callbacks.onAudioWave = cb
      return () => {}
    }),
    onPillHandsFreeHint: vi.fn((cb: (p: HandsFreeHintPayload) => void) => {
      callbacks.onHandsFreeHint = cb
      return () => {}
    }),
    onPillSpaceHandsFreeHint: vi.fn((cb: (p: SpaceHandsFreeHintPayload) => void) => {
      callbacks.onSpaceHandsFreeHint = cb
      return () => {}
    }),
    onPillTimeLimitWarning: vi.fn((cb: (p: TimeLimitWarningPayload) => void) => {
      callbacks.onTimeLimitWarning = cb
      return () => {}
    }),
    onPillAutoEnded: vi.fn((cb: () => void) => {
      callbacks.onAutoEnded = cb
      return () => {}
    }),
    notifyPillReady: vi.fn(),
    stopPillHandsFree: vi.fn(),
    cancelPillHandsFree: vi.fn(),
    setPillRegion: vi.fn(),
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

describe('DictationPill hands-free UI, SoundGate, hit-region, and PillPopup banners', () => {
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

  it('renders 102x30 hands-free capsule with Cancel X, 7 AudioBars, padlock-to-arrow Finish button, and keycap tooltips', async () => {
    const { api, callbacks } = installFakePillApi(['Control+Shift'])

    await act(async () => {
      root.render(createElement(DictationPill))
      await flushMicrotasks()
    })

    // PTT mode: no hands-free buttons
    await act(async () => {
      callbacks.onState?.({ mode: 'recording', handsFree: false })
      await flushMicrotasks()
    })
    expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Cancel')).toBeNull()
    expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Finish & paste')).toBeNull()
    expect(api.setPillRegion).toHaveBeenLastCalledWith(null)

    // Switch to hands-free: 102x30 capsule, Cancel + Finish buttons, setPillRegion reported
    await act(async () => {
      callbacks.onState?.({ mode: 'recording', handsFree: true, skipSound: true })
      await flushMicrotasks()
    })

    const hoverZone = findNode(container, (n) => getAttr(n, 'data-pill-hover-zone') !== undefined)
    expect(hoverZone).not.toBeNull()
    expect(String((hoverZone?.style as Record<string, unknown>)?.width)).toBe('102px')
    expect(String((hoverZone?.style as Record<string, unknown>)?.height)).toBe('30px')

    // 7 audio bars inside AudioBars
    const bars = collectNodes(hoverZone!, (n) => {
      const style = n.style as Record<string, unknown> | undefined
      return Boolean(style && style.width === '2.5px' && style.height === '18px')
    })
    expect(bars.length).toBe(7)

    // Region synced for clickability
    expect(api.setPillRegion).toHaveBeenLastCalledWith({
      left: 139,
      top: 198,
      width: 102,
      height: 30
    })

    // Cancel X button + hover tooltip ("Cancel" + esc keycap)
    const cancelBtn = findNode(container, (n) => getAttr(n, 'aria-label') === 'Cancel')
    expect(cancelBtn).not.toBeNull()
    await act(async () => {
      triggerEvent(cancelBtn!, 'onMouseEnter')
    })
    const cancelTooltip = findNode(container, (n) => getAttr(n, 'role') === 'tooltip')
    expect(cancelTooltip).not.toBeNull()
    expect(textOf(cancelTooltip!)).toContain('Cancel')
    expect(textOf(cancelTooltip!).toLowerCase()).toContain('esc')
    await act(async () => {
      triggerEvent(cancelBtn!, 'onMouseLeave')
      triggerEvent(cancelBtn!, 'onClick')
    })
    expect(api.cancelPillHandsFree).toHaveBeenCalledTimes(1)

    // HandsFreeLockSubmitButton: padlock + submit arrow SVGs + hotkey tooltip + click -> stopPillHandsFree
    const finishBtn = findNode(container, (n) => getAttr(n, 'aria-label') === 'Finish & paste')
    expect(finishBtn).not.toBeNull()
    const finishSvgs = collectNodes(
      finishBtn!,
      (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'svg'
    )
    expect(finishSvgs.length).toBeGreaterThanOrEqual(2)

    await act(async () => {
      triggerEvent(finishBtn!, 'onMouseEnter')
    })
    const finishTooltip = findNode(container, (n) => getAttr(n, 'role') === 'tooltip')
    expect(finishTooltip).not.toBeNull()
    expect(textOf(finishTooltip!)).toContain('Finish & paste')
    const kbds = collectNodes(
      finishTooltip!,
      (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'kbd'
    )
    expect(kbds.length).toBe(2)

    // Hotkey updates dynamically via onSettingsChanged
    await act(async () => {
      callbacks.onSettingsChanged?.({ dictationHotkeys: ['Alt+Space'] } as KestrelSettings)
    })
    const updatedKbds = collectNodes(
      findNode(container, (n) => getAttr(n, 'role') === 'tooltip')!,
      (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'kbd'
    )
    expect(updatedKbds.map((k) => textOf(k).toLowerCase()).join('+')).toContain('space')

    await act(async () => {
      triggerEvent(finishBtn!, 'onClick')
    })
    expect(api.stopPillHandsFree).toHaveBeenCalledTimes(1)

    // Leaving recording resets setPillRegion to null
    await act(async () => {
      callbacks.onState?.({ mode: 'transcribing', skipSound: true })
    })
    expect(api.setPillRegion).toHaveBeenLastCalledWith(null)
  })

  it('plays SoundGate toggleOn on first mic frame, toggleOff on stop unless skipSound, error, and alert sounds', async () => {
    const { callbacks } = installFakePillApi()

    await act(async () => {
      root.render(createElement(DictationPill))
      await flushMicrotasks()
    })
    expect(soundSpies.preloadSounds).toHaveBeenCalled()

    await act(async () => {
      callbacks.onState?.({ mode: 'recording', handsFree: false })
      await flushMicrotasks()
    })
    expect(soundSpies.playSound).not.toHaveBeenCalled()

    await act(async () => {
      latestProcessor?.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) }
      })
    })
    expect(soundSpies.playSound).toHaveBeenCalledWith('toggleOn')
    soundSpies.playSound.mockClear()

    // Upgrade to hands-free with skipSound: true must NOT replay toggleOn
    await act(async () => {
      callbacks.onState?.({ mode: 'recording', handsFree: true, skipSound: true })
    })
    expect(soundSpies.playSound).not.toHaveBeenCalled()

    // Stop recording plays toggleOff when skipSound is falsy
    await act(async () => {
      callbacks.onState?.({ mode: 'transcribing' })
    })
    expect(soundSpies.playSound).toHaveBeenCalledWith('toggleOff')
    soundSpies.playSound.mockClear()

    // Recording cancelled with skipSound: true suppresses toggleOff
    await act(async () => {
      callbacks.onState?.({ mode: 'recording', handsFree: true })
      await flushMicrotasks()
    })
    await act(async () => {
      latestProcessor?.onaudioprocess?.({
        inputBuffer: { getChannelData: () => new Float32Array(2048).fill(0.1) }
      })
    })
    soundSpies.playSound.mockClear()
    await act(async () => {
      callbacks.onState?.({ mode: 'idle', skipSound: true })
    })
    expect(soundSpies.playSound).not.toHaveBeenCalledWith('toggleOff')

    // Error state plays error sound
    await act(async () => {
      callbacks.onState?.({ mode: 'error', error: 'No speech detected' })
    })
    expect(soundSpies.playSound).toHaveBeenCalledWith('error')
    soundSpies.playSound.mockClear()

    // Time limit warning and auto-ended play alert sound
    await act(async () => {
      callbacks.onTimeLimitWarning?.({ remainingSeconds: 60 })
    })
    expect(soundSpies.playSound).toHaveBeenCalledWith('alert')
    soundSpies.playSound.mockClear()

    await act(async () => {
      callbacks.onAutoEnded?.()
    })
    expect(soundSpies.playSound).toHaveBeenCalledWith('alert')
  })

  it('shows and auto-expires PillPopup banners for hands-free hint, space hint, time-limit warning, and auto-ended', async () => {
    const { callbacks } = installFakePillApi()

    await act(async () => {
      root.render(createElement(DictationPill))
      await flushMicrotasks()
    })

    // 1. Hands-free hint (10s duration, clears when entering hands-free or leaving recording)
    await act(async () => {
      callbacks.onState?.({ mode: 'recording', handsFree: false })
      await flushMicrotasks()
      callbacks.onHandsFreeHint?.({
        currentShortcutKeys: ['control', 'shift'],
        handsFreeShortcutKeys: ['control', 'shift', 'space']
      })
    })
    expect(textOf(container)).toContain('Hands-free dictation')
    expect(textOf(container)).toContain('to record without holding')

    // Entering handsFree clears the hint immediately
    await act(async () => {
      callbacks.onState?.({ mode: 'recording', handsFree: true, skipSound: true })
    })
    expect(textOf(container)).not.toContain('Hands-free dictation')

    // 2. Space hands-free hint (6s duration)
    await act(async () => {
      callbacks.onSpaceHandsFreeHint?.({ triggerKeys: ['control', 'shift'] })
    })
    expect(textOf(container)).toContain('Space no longer stops hands-free')
    expect(textOf(container)).toContain('to stop and paste')
    await act(async () => {
      vi.advanceTimersByTime(6_000)
    })
    expect(textOf(container)).not.toContain('Space no longer stops hands-free')

    // 3. Time-limit warning (countdown ticks each second, clears on 0 or close)
    await act(async () => {
      callbacks.onTimeLimitWarning?.({ remainingSeconds: 60 })
    })
    expect(textOf(container)).toContain('20 min limit · pasting text in 60s')
    await act(async () => {
      vi.advanceTimersByTime(1_000)
    })
    expect(textOf(container)).toContain('20 min limit · pasting text in 59s')

    // Leaving recording clears time limit warning
    await act(async () => {
      callbacks.onState?.({ mode: 'transcribing' })
    })
    expect(textOf(container)).not.toContain('20 min limit · pasting text in')

    // 4. Auto-ended banner (5s duration)
    await act(async () => {
      callbacks.onAutoEnded?.()
    })
    expect(textOf(container)).toContain('Dictation auto-pasted (20 min limit)')
    await act(async () => {
      vi.advanceTimersByTime(5_000)
    })
    expect(textOf(container)).not.toContain('Dictation auto-pasted (20 min limit)')
  })
})
