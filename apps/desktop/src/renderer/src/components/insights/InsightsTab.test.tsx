// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  AuthState,
  InsightsPayload,
  InstalledAppInfo,
  KestrelApi
} from '../../../../shared/types'
import { InsightsTab } from './InsightsTab'
import { StreakCard } from './StreakCard'
import { EMPTY_INSIGHTS_DATA, toDayKey, toInsightsData } from './insightsData'

interface MockDomNode {
  childNodes?: MockDomNode[]
  parentNode?: MockDomNode | null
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

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void; toggle: () => void } }
    createElement: (tag: string) => MockDomNode
    createElementNS?: (ns: string, tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
    addEventListener?: () => void
    removeEventListener?: () => void
  }

  if (!doc.documentElement.classList) {
    doc.documentElement.classList = {
      add: () => {},
      remove: () => {},
      toggle: () => {}
    }
  } else if (!doc.documentElement.classList.toggle) {
    doc.documentElement.classList.toggle = () => {}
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
  if (!doc.createElementNS) {
    doc.createElementNS = (_ns: string, tag: string) => doc.createElement(tag)
  }
  if (!doc.addEventListener) doc.addEventListener = () => {}
  if (!doc.removeEventListener) doc.removeEventListener = () => {}

  const patchElProto = (el: MockDomNode): void => {
    const proto = Object.getPrototypeOf(el) as Record<string, unknown>
    if (!proto) return
    if (!proto.getBoundingClientRect) {
      proto.getBoundingClientRect = () => ({
        left: 100,
        top: 100,
        right: 111,
        bottom: 111,
        width: 11,
        height: 11
      })
    }
    if (!proto.addEventListener) proto.addEventListener = () => {}
    if (!proto.removeEventListener) proto.removeEventListener = () => {}
  }
  patchElProto(doc.createElement('div'))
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
  if (!globals.navigator) {
    globals.navigator = { platform: 'Win32', userAgent: 'Windows NT 10.0', language: 'en-US' }
  }
  if (typeof globalThis.document === 'undefined') globals.document = minDocument
  if (typeof globalThis.window === 'undefined') globals.window = {}
  const win = globals.window as Record<string, unknown>
  win.document = globals.document
  win.innerWidth = 1024
  win.innerHeight = 768
  win.HTMLIFrameElement = globals.HTMLIFrameElement
  win.SVGElement = globals.SVGElement
  win.Element = globals.Element
  win.HTMLElement = globals.HTMLElement
  win.Node = globals.Node
  if (!win.addEventListener) win.addEventListener = () => {}
  if (!win.removeEventListener) win.removeEventListener = () => {}
  if (!win.matchMedia) {
    win.matchMedia = () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {}
    })
  }
  if (!win.getComputedStyle) {
    win.getComputedStyle = () => ({ getPropertyValue: () => '' })
  }
  if (!globals.getComputedStyle) globals.getComputedStyle = win.getComputedStyle
  if (typeof globalThis.requestAnimationFrame === 'undefined') {
    globals.requestAnimationFrame = (cb: FrameRequestCallback) =>
      setTimeout(() => cb(Date.now()), 0) as unknown as number
    globals.cancelAnimationFrame = (id: number) => clearTimeout(id)
  }
  globals.IS_REACT_ACT_ENVIRONMENT = true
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

function getClassString(node: MockDomNode): string {
  const propClass = typeof node.className === 'string' ? node.className : ''
  const attrClass = getAttr(node, 'class') ?? ''
  const reactClass = getAttr(node, 'className') ?? ''
  return [propClass, attrClass, reactClass].join(' ')
}

function findAllNodes(node: MockDomNode, predicate: (n: MockDomNode) => boolean): MockDomNode[] {
  const results: MockDomNode[] = []
  if (predicate(node)) results.push(node)
  if (node.childNodes) {
    for (const child of node.childNodes) {
      results.push(...findAllNodes(child, predicate))
    }
  }
  return results
}

function getText(node?: MockDomNode | null): string {
  if (!node) return ''
  const own =
    typeof node.data === 'string'
      ? node.data
      : typeof node.textContent === 'string'
        ? node.textContent
        : ''
  return `${own}${(node.childNodes ?? []).map(getText).join('')}`
}

function createDeferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (reason?: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function makePayload(overrides: Partial<InsightsPayload> = {}): InsightsPayload {
  return {
    totalSessions: 0,
    totalWords: 0,
    timeSavedSeconds: 0,
    weekSessions: 0,
    weekWords: 0,
    weekTimeSavedSeconds: 0,
    avgWPM: null,
    typingMultiple: null,
    dayMap: {},
    hourCounts: Array.from({ length: 24 }, () => 0),
    topApps: [],
    appsUsed: 0,
    agent: {
      prompts: 0,
      sessions: 0,
      timeSavedSeconds: 0,
      weekTimeSavedSeconds: 0,
      conversations: 0
    },
    streak: {
      current: 0,
      longest: 0,
      activeToday: false
    },
    ...overrides
  }
}

interface InsightsHarness {
  getInsights: ReturnType<typeof vi.fn<() => Promise<InsightsPayload>>>
  getAppIcons: ReturnType<typeof vi.fn<() => Promise<Record<string, string>>>> | undefined
  getInstalledApps: ReturnType<typeof vi.fn<() => Promise<InstalledAppInfo[]>>> | undefined
  emitInsightsChanged: () => void
  emitHistoryChanged: () => void
  emitAuthStateChanged: (state: AuthState) => void
  unsubInsights: ReturnType<typeof vi.fn>
  unsubHistory: ReturnType<typeof vi.fn>
  unsubAuth: ReturnType<typeof vi.fn>
}

interface InsightsHarnessOptions {
  getAppIcons?: () => Promise<Record<string, string>>
  getInstalledApps?: () => Promise<InstalledAppInfo[]>
}

function installInsightsKestrel(
  getInsightsImpl: () => Promise<InsightsPayload>,
  options: InsightsHarnessOptions = {}
): InsightsHarness {
  const insightsListeners = new Set<() => void>()
  const historyListeners = new Set<() => void>()
  const authListeners = new Set<(state: AuthState) => void>()

  const unsubInsights = vi.fn()
  const unsubHistory = vi.fn()
  const unsubAuth = vi.fn()
  const getInsights = vi.fn(getInsightsImpl)
  const getAppIcons = options.getAppIcons ? vi.fn(options.getAppIcons) : undefined
  const getInstalledApps = options.getInstalledApps ? vi.fn(options.getInstalledApps) : undefined

  const api: Partial<KestrelApi> = {
    getInsights,
    ...(getAppIcons ? { getAppIcons } : {}),
    ...(getInstalledApps ? { getInstalledApps } : {}),
    onInsightsChanged: vi.fn((cb: () => void) => {
      insightsListeners.add(cb)
      return () => {
        unsubInsights()
        insightsListeners.delete(cb)
      }
    }),
    onHistoryChanged: vi.fn((cb: () => void) => {
      historyListeners.add(cb)
      return () => {
        unsubHistory()
        historyListeners.delete(cb)
      }
    }),
    onAuthStateChanged: vi.fn((cb: (state: AuthState) => void) => {
      authListeners.add(cb)
      return () => {
        unsubAuth()
        authListeners.delete(cb)
      }
    })
  }

  ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = api

  return {
    getInsights,
    getAppIcons,
    getInstalledApps,
    emitInsightsChanged: () => {
      for (const cb of [...insightsListeners]) cb()
    },
    emitHistoryChanged: () => {
      for (const cb of [...historyListeners]) cb()
    },
    emitAuthStateChanged: (state) => {
      for (const cb of [...authListeners]) cb(state)
    },
    unsubInsights,
    unsubHistory,
    unsubAuth
  }
}

describe('InsightsTab real-time updates & StreakCard midnight recomputation', () => {
  let container: MockDomNode | null = null
  let root: Root | null = null

  beforeEach(() => {
    const doc = minDocument as unknown as {
      body: MockDomNode & { appendChild: (n: MockDomNode) => void; removeChild: (n: MockDomNode) => void }
      createElement: (tag: string) => MockDomNode
    }
    container = doc.createElement('div')
    doc.body.appendChild(container)
    root = createRoot(container as unknown as Element)
  })

  afterEach(async () => {
    vi.useRealTimers()
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    if (container && container.parentNode) {
      const doc = minDocument as unknown as { body: { removeChild: (n: MockDomNode) => void } }
      doc.body.removeChild(container)
    }
    container = null
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
  })

  async function flushMicrotasks(): Promise<void> {
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  it('loads insights, keeps PERSONAL MILESTONE card intact, and updates all cards in real time (0 -> populated -> updated -> 0)', async () => {
    const emptyPayload = makePayload()
    const populatedPayload = makePayload({
      totalSessions: 12,
      totalWords: 1200,
      timeSavedSeconds: 480,
      weekSessions: 12,
      weekWords: 1200,
      dayMap: { '2026-12-14': { sessions: 12, words: 1200 } },
      hourCounts: Array.from({ length: 24 }, (_, h) => (h === 14 ? 9 : 0)),
      topApps: [{ appName: 'Antigravity', sessions: 12, words: 1200, relative: 1, share: 1 }],
      appsUsed: 2,
      agent: {
        prompts: 4,
        sessions: 3,
        timeSavedSeconds: 180,
        weekTimeSavedSeconds: 180,
        conversations: 2
      },
      streak: { current: 5, longest: 7, activeToday: true }
    })
    const updatedPayload = makePayload({
      totalSessions: 30,
      totalWords: 2800,
      timeSavedSeconds: 900,
      weekSessions: 20,
      weekWords: 2800,
      dayMap: { '2026-12-14': { sessions: 30, words: 2800 } },
      hourCounts: Array.from({ length: 24 }, (_, h) => (h === 16 ? 15 : 0)),
      topApps: [
        { appName: 'Antigravity', sessions: 20, words: 1900, relative: 1, share: 0.67 },
        { appName: 'Slack', sessions: 10, words: 900, relative: 0.5, share: 0.33 }
      ],
      appsUsed: 3,
      agent: {
        prompts: 9,
        sessions: 6,
        timeSavedSeconds: 360,
        weekTimeSavedSeconds: 240,
        conversations: 4
      },
      streak: { current: 6, longest: 7, activeToday: true }
    })

    let current = emptyPayload
    const harness = installInsightsKestrel(async () => current)

    await act(async () => {
      root!.render(createElement(InsightsTab))
    })
    await flushMicrotasks()

    expect(getText(container)).toContain(
      'Nothing yet. Your insights will appear here once you start dictating.'
    )

    // 0 -> populated via onInsightsChanged
    current = populatedPayload
    await act(async () => {
      harness.emitInsightsChanged()
      await Promise.resolve()
      await Promise.resolve()
    })
    await flushMicrotasks()

    const populatedText = getText(container)
    expect(populatedText).toContain('Level 1')
    expect(populatedText).toContain('PERSONAL MILESTONE')
    expect(populatedText).toContain('1,200')
    expect(populatedText).toContain('TOTAL WORDS DICTATED')
    expect(populatedText).toContain('AGENT PROMPTS')
    expect(populatedText).toContain('4')
    expect(populatedText).toContain('App usage')
    expect(populatedText).toContain('APPS USED | 2')
    expect(populatedText).toContain('5 day streak')
    expect(populatedText).toContain('LONGEST | 7 DAYS')
    expect(populatedText).toContain('Peak hours')
    expect(populatedText).toContain('BUSIEST | 2 PM')

    // populated -> updated via onHistoryChanged
    current = updatedPayload
    await act(async () => {
      harness.emitHistoryChanged()
      await Promise.resolve()
      await Promise.resolve()
    })
    await flushMicrotasks()

    const updatedText = getText(container)
    expect(updatedText).toContain('Level 2')
    expect(updatedText).toContain('PERSONAL MILESTONE')
    expect(updatedText).toContain('2,800')
    expect(updatedText).toContain('9')
    expect(updatedText).toContain('APPS USED | 3')
    expect(updatedText).toContain('6 day streak')
    expect(updatedText).toContain('BUSIEST | 4 PM')

    // updated -> 0 via onAuthStateChanged (account switch/sign-out)
    current = emptyPayload
    await act(async () => {
      harness.emitAuthStateChanged({ status: 'unauthenticated' })
      await Promise.resolve()
      await Promise.resolve()
    })
    await flushMicrotasks()

    expect(getText(container)).toContain(
      'Nothing yet. Your insights will appear here once you start dictating.'
    )
  })

  it('coalesces synchronous onHistoryChanged + onInsightsChanged into one fetch and ignores stale out-of-order responses', async () => {
    const initialDeferred = createDeferred<InsightsPayload>()
    const followUp1Deferred = createDeferred<InsightsPayload>()
    const followUp2Deferred = createDeferred<InsightsPayload>()
    const coalescedDeferred = createDeferred<InsightsPayload>()

    const queue = [initialDeferred, followUp1Deferred, followUp2Deferred, coalescedDeferred]
    let callIndex = 0
    const harness = installInsightsKestrel(() => {
      const next = queue[callIndex++]
      if (!next) throw new Error(`Unexpected getInsights call #${callIndex}`)
      return next.promise
    })

    await act(async () => {
      root!.render(createElement(InsightsTab))
    })
    expect(harness.getInsights).toHaveBeenCalledTimes(1)

    await act(async () => {
      initialDeferred.resolve(makePayload({ totalSessions: 2, totalWords: 100 }))
      await Promise.resolve()
    })
    await flushMicrotasks()
    expect(getText(container)).toContain('100')

    // Trigger in-flight fetch #2, then while it is still pending emit another update (#3)
    await act(async () => {
      harness.emitInsightsChanged()
      await Promise.resolve()
    })
    expect(harness.getInsights).toHaveBeenCalledTimes(2)

    await act(async () => {
      harness.emitHistoryChanged()
      await Promise.resolve()
    })
    expect(harness.getInsights).toHaveBeenCalledTimes(3)

    // Resolve newer #3 FIRST
    await act(async () => {
      followUp2Deferred.resolve(makePayload({ totalSessions: 15, totalWords: 950 }))
      await Promise.resolve()
    })
    await flushMicrotasks()
    expect(getText(container)).toContain('950')

    // Resolve stale #2 SECOND — must NOT overwrite 950 with 300
    await act(async () => {
      followUp1Deferred.resolve(makePayload({ totalSessions: 5, totalWords: 300 }))
      await Promise.resolve()
    })
    await flushMicrotasks()
    expect(getText(container)).toContain('950')
    expect(getText(container)).not.toContain('300')

    // Synchronous back-to-back broadcast (onHistoryChanged + onInsightsChanged) coalesces to ONE call
    await act(async () => {
      harness.emitHistoryChanged()
      harness.emitInsightsChanged()
      await Promise.resolve()
    })
    expect(harness.getInsights).toHaveBeenCalledTimes(4)

    await act(async () => {
      coalescedDeferred.resolve(makePayload({ totalSessions: 16, totalWords: 1100 }))
      await Promise.resolve()
    })
    await flushMicrotasks()
    expect(getText(container)).toContain('1,100')

    // Unmount while a fetch is in flight and ensure late resolution does not error or mutate
    const inflightOnUnmount = createDeferred<InsightsPayload>()
    queue.push(inflightOnUnmount)
    await act(async () => {
      harness.emitInsightsChanged()
      await Promise.resolve()
    })
    expect(harness.getInsights).toHaveBeenCalledTimes(5)

    // Unmount cleans up all listeners before late resolution settles
    await act(async () => {
      root?.unmount()
      root = null
    })
    expect(harness.unsubInsights).toHaveBeenCalledTimes(1)
    expect(harness.unsubHistory).toHaveBeenCalledTimes(1)
    expect(harness.unsubAuth).toHaveBeenCalledTimes(1)

    await act(async () => {
      inflightOnUnmount.resolve(makePayload({ totalSessions: 99, totalWords: 9999 }))
      await Promise.resolve()
    })
    expect(getText(container)).toBe('')
  })

  it('StreakCard recomputes todayKey and heatmap cells when the day crosses midnight', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 14, 23, 59, 0)) // Mon Dec 14, 2026

    const dec14Data = toInsightsData(
      makePayload({
        totalSessions: 1,
        totalWords: 120,
        dayMap: { '2026-12-14': { sessions: 1, words: 120 } },
        streak: { current: 1, longest: 1, activeToday: true }
      })
    )

    await act(async () => {
      root!.render(createElement(StreakCard, { data: dec14Data, isDarkMode: true }))
    })

    const getInteractiveCells = (): MockDomNode[] =>
      findAllNodes(
        container!,
        (node) => typeof getProps(node)?.onMouseEnter === 'function'
      )

    const cellsDec14 = getInteractiveCells()
    const todayCellsDec14 = cellsDec14.filter((node) =>
      String(node.style?.boxShadow ?? '').includes('inset 0 0 0 1.5px')
    )
    expect(todayCellsDec14).toHaveLength(1)

    const lastCellDec14 = cellsDec14[cellsDec14.length - 1]
    expect(lastCellDec14).toBe(todayCellsDec14[0])

    await act(async () => {
      const onMouseEnter = getProps(lastCellDec14)!.onMouseEnter as (e: {
        currentTarget: MockDomNode
      }) => void
      onMouseEnter({ currentTarget: lastCellDec14 })
    })
    const docBody = (minDocument as unknown as { body: MockDomNode }).body
    expect(getText(docBody)).toContain('Dec 14')
    expect(getText(docBody)).toContain('1 sessions · 120 words')

    // Cross midnight to Tue Dec 15, 2026 and receive a live session update
    vi.setSystemTime(new Date(2026, 11, 15, 0, 1, 0))
    expect(toDayKey(new Date())).toBe('2026-12-15')

    const dec15Data = toInsightsData(
      makePayload({
        totalSessions: 2,
        totalWords: 370,
        dayMap: {
          '2026-12-14': { sessions: 1, words: 120 },
          '2026-12-15': { sessions: 1, words: 250 }
        },
        streak: { current: 2, longest: 2, activeToday: true }
      })
    )

    await act(async () => {
      root!.render(createElement(StreakCard, { data: dec15Data, isDarkMode: true }))
    })

    const cellsDec15 = getInteractiveCells()
    expect(cellsDec15.length).toBe(cellsDec14.length + 1)

    const todayCellsDec15 = cellsDec15.filter((node) =>
      String(node.style?.boxShadow ?? '').includes('inset 0 0 0 1.5px')
    )
    expect(todayCellsDec15).toHaveLength(1)

    const newTodayCell = cellsDec15[cellsDec15.length - 1]
    expect(newTodayCell).toBe(todayCellsDec15[0])
    expect(newTodayCell.style?.backgroundColor).toBe('rgba(10, 132, 255, 0.55)')

    await act(async () => {
      const onMouseEnter = getProps(newTodayCell)!.onMouseEnter as (e: {
        currentTarget: MockDomNode
      }) => void
      onMouseEnter({ currentTarget: newTodayCell })
    })
    expect(getText(docBody)).toContain('Dec 15')
    expect(getText(docBody)).toContain('1 sessions · 250 words')
    expect(getClassString(container!.childNodes![0])).toContain('squircle-card')
    expect(EMPTY_INSIGHTS_DATA.totalSessions).toBe(0)
  })

  it('loads and merges getAppIcons over getInstalledApps and passes them to AppUsageCard', async () => {
    const payload = makePayload({
      totalSessions: 5,
      totalWords: 200,
      appsUsed: 3,
      topApps: [
        { appName: 'Slack', sessions: 3, words: 120, relative: 1, share: 0.6 },
        { appName: 'Antigravity', sessions: 1, words: 40, relative: 0.33, share: 0.2 },
        { appName: 'toString', sessions: 1, words: 40, relative: 0.33, share: 0.2 }
      ]
    })

    const dbIcons = Object.create(null) as Record<string, string>
    dbIcons.Slack = 'data:image/png;base64,DB_SLACK'
    dbIcons['toString'] = 'data:image/png;base64,DB_TOSTRING'

    const harness = installInsightsKestrel(async () => payload, {
      getAppIcons: async () => dbIcons,
      getInstalledApps: async () => [
        { name: 'slack', icon: 'data:image/png;base64,INSTALLED_SLACK' },
        { name: 'Antigravity', icon: 'data:image/png;base64,INSTALLED_AG' }
      ]
    })

    await act(async () => {
      root!.render(createElement(InsightsTab))
    })
    await flushMicrotasks()

    expect(harness.getAppIcons).toHaveBeenCalledTimes(1)
    expect(harness.getInstalledApps).toHaveBeenCalledTimes(1)

    const imgs = findAllNodes(
      container!,
      (n) => String(n.tagName ?? n.nodeName ?? '').toLowerCase() === 'img'
    )
    expect(imgs.map((img) => getProps(img)?.src)).toEqual([
      'data:image/png;base64,DB_SLACK',
      'data:image/png;base64,INSTALLED_AG',
      'data:image/png;base64,DB_TOSTRING'
    ])
  })

  it('refreshes app icons on history/insights/auth events, guards stale responses, and clears stale DB icons on auth switch', async () => {
    const payload = makePayload({
      totalSessions: 2,
      totalWords: 80,
      appsUsed: 1,
      topApps: [{ appName: 'Slack', sessions: 2, words: 80, relative: 1, share: 1 }]
    })

    const iconInitial = createDeferred<Record<string, string>>()
    const iconHistory = createDeferred<Record<string, string>>()
    const iconInsights = createDeferred<Record<string, string>>()
    const iconAuth = createDeferred<Record<string, string>>()
    const iconQueue = [iconInitial, iconHistory, iconInsights, iconAuth]
    let iconCall = 0

    const harness = installInsightsKestrel(async () => payload, {
      getAppIcons: () => {
        const next = iconQueue[iconCall++]
        if (!next) throw new Error(`Unexpected getAppIcons call #${iconCall}`)
        return next.promise
      },
      getInstalledApps: async () => []
    })

    const getImgSrcs = (): unknown[] =>
      findAllNodes(
        container!,
        (n) => String(n.tagName ?? n.nodeName ?? '').toLowerCase() === 'img'
      ).map((img) => getProps(img)?.src)

    await act(async () => {
      root!.render(createElement(InsightsTab))
    })
    expect(harness.getAppIcons).toHaveBeenCalledTimes(1)

    await act(async () => {
      iconInitial.resolve({ Slack: 'data:image/png;base64,USER1_SLACK' })
      await Promise.resolve()
    })
    await flushMicrotasks()
    expect(getImgSrcs()).toEqual(['data:image/png;base64,USER1_SLACK'])

    // Trigger #2 (history) and #3 (insights), resolve #3 first then stale #2
    await act(async () => {
      harness.emitHistoryChanged()
      await Promise.resolve()
    })
    expect(harness.getAppIcons).toHaveBeenCalledTimes(2)

    await act(async () => {
      harness.emitInsightsChanged()
      await Promise.resolve()
    })
    expect(harness.getAppIcons).toHaveBeenCalledTimes(3)

    await act(async () => {
      iconInsights.resolve({ Slack: 'data:image/png;base64,NEW_SLACK' })
      await Promise.resolve()
    })
    await flushMicrotasks()
    expect(getImgSrcs()).toEqual(['data:image/png;base64,NEW_SLACK'])

    await act(async () => {
      iconHistory.resolve({ Slack: 'data:image/png;base64,STALE_SLACK' })
      await Promise.resolve()
    })
    await flushMicrotasks()
    expect(getImgSrcs()).toEqual(['data:image/png;base64,NEW_SLACK'])

    // Auth switch clears DB icons immediately before new user's icons arrive
    await act(async () => {
      harness.emitAuthStateChanged({ status: 'unauthenticated' })
    })
    expect(getImgSrcs()).toEqual([])

    await flushMicrotasks()
    expect(harness.getAppIcons).toHaveBeenCalledTimes(4)

    await act(async () => {
      iconAuth.resolve({ Slack: 'data:image/png;base64,USER2_SLACK' })
      await Promise.resolve()
    })
    await flushMicrotasks()
    expect(getImgSrcs()).toEqual(['data:image/png;base64,USER2_SLACK'])
  })

  it('degrades gracefully when getAppIcons and getInstalledApps reject', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const payload = makePayload({
        totalSessions: 1,
        totalWords: 50,
        appsUsed: 1,
        topApps: [{ appName: 'Slack', sessions: 1, words: 50, relative: 1, share: 1 }]
      })
      installInsightsKestrel(async () => payload, {
        getAppIcons: async () => {
          throw new Error('icons failed')
        },
        getInstalledApps: async () => {
          throw new Error('installed apps failed')
        }
      })

      await act(async () => {
        root!.render(createElement(InsightsTab))
      })
      await flushMicrotasks()

      expect(getText(container)).toContain('App usage')
      expect(getText(container)).toContain('Slack')
      expect(
        findAllNodes(
          container!,
          (n) => String(n.tagName ?? n.nodeName ?? '').toLowerCase() === 'img'
        )
      ).toHaveLength(0)
    } finally {
      errorSpy.mockRestore()
    }
  })
})
