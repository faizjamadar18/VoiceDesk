// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  KestrelApi,
  KestrelSettings,
  SidebarForceOpenPayload,
  SidebarInteractiveRegion,
  SidebarPointerPayload
} from '../../../shared/types'
import { SLIVER_HOVER_WIDTH } from './geometry'
import { VoiceOsSidebar } from './VoiceOsSidebar'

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
  contains?: (other: unknown) => boolean
  [key: string]: unknown
}

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void; toggle: () => void } }
    createElement: (tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
    addEventListener: () => void
    removeEventListener: () => void
  }

  if (!doc.documentElement.classList) {
    doc.documentElement.classList = { add: () => {}, remove: () => {}, toggle: () => {} }
  }
  doc.addEventListener = () => {}
  doc.removeEventListener = () => {}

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

  const sampleEl = doc.createElement('div')
  const elProto = Object.getPrototypeOf(sampleEl) as Record<string, unknown>
  if (!elProto.contains) {
    elProto.contains = function contains(this: MockDomNode, target: unknown): boolean {
      if (this === target) return true
      for (const child of this.childNodes ?? []) {
        if (child === target || (typeof child.contains === 'function' && child.contains(target))) {
          return true
        }
      }
      return false
    }
  }
  const origCreateElement = doc.createElement.bind(doc)
  doc.createElement = (tag: string) => {
    const el = origCreateElement(tag)
    if (!el.style) el.style = {}
    if (typeof el.style.setProperty !== 'function') {
      el.style.setProperty = function setProperty(this: Record<string, unknown>, name: string, value: unknown) {
        this[name] = value
      }
      el.style.removeProperty = function removeProperty(this: Record<string, unknown>, name: string) {
        delete this[name]
      }
    }
    return el
  }

  ;(globalThis as unknown as { document: unknown }).document = minDocument
  ;(globalThis as unknown as { window: unknown }).window = {
    document: minDocument,
    innerWidth: 1280,
    innerHeight: 800,
    HTMLIFrameElement: class HTMLIFrameElement {},
    SVGElement: class SVGElement {},
    Element: class Element {},
    HTMLElement: class HTMLElement {},
    Node: class Node {},
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    setInterval: globalThis.setInterval.bind(globalThis),
    clearInterval: globalThis.clearInterval.bind(globalThis),
    addEventListener: () => {},
    removeEventListener: () => {}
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
  if (!globals.localStorage) {
    const store = new Map<string, string>()
    globals.localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, String(v)),
      removeItem: (k: string) => void store.delete(k),
      clear: () => store.clear()
    }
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

function getClassString(node: MockDomNode): string {
  const propClass = typeof node.className === 'string' ? node.className : ''
  const attrClass = getAttr(node, 'class') ?? ''
  const reactClass = getAttr(node, 'className') ?? ''
  return [propClass, attrClass, reactClass].join(' ')
}

function findAllNodes(node: MockDomNode, predicate: (n: MockDomNode) => boolean): MockDomNode[] {
  const results: MockDomNode[] = []
  if (predicate(node)) results.push(node)
  for (const child of node.childNodes ?? []) {
    results.push(...findAllNodes(child, predicate))
  }
  return results
}

function getSliverButton(root: MockDomNode): MockDomNode {
  const btn = findAllNodes(root, (n) => getClassString(n).includes('agent-history-notch-sliver') && (n.tagName || n.nodeName || '').toLowerCase() === 'button')[0]
  if (!btn) {
    throw new Error('Could not find sliver button')
  }
  return btn
}

describe('VoiceOsSidebar onboarding spotlight integration', () => {
  let container: MockDomNode
  let root: Root | null = null
  let forceOpenListeners: Set<(payload: SidebarForceOpenPayload) => void>
  let collapseListeners: Set<() => void>
  let pointerListeners: Set<(payload: SidebarPointerPayload) => void>
  let settingsListeners: Set<(settings: KestrelSettings) => void>
  let notifyExpandedSpy: ReturnType<typeof vi.fn<(expanded: boolean) => void>>
  let setRegionSpy: ReturnType<typeof vi.fn<(region: SidebarInteractiveRegion | null) => void>>
  let resolveSettings: ((settings: KestrelSettings) => void) | null

  const doc = minDocument as unknown as {
    body: MockDomNode & { appendChild: (n: MockDomNode) => void }
    createElement: (tag: string) => MockDomNode
  }

  beforeEach(() => {
    forceOpenListeners = new Set()
    collapseListeners = new Set()
    pointerListeners = new Set()
    settingsListeners = new Set()
    notifyExpandedSpy = vi.fn<(expanded: boolean) => void>()
    setRegionSpy = vi.fn<(region: SidebarInteractiveRegion | null) => void>()
    resolveSettings = null

    container = doc.createElement('div')
    doc.body.appendChild(container)

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      listHistory: vi.fn(async () => []),
      onHistoryChanged: vi.fn(() => () => {}),
      getSettings: vi.fn(
        () =>
          new Promise<KestrelSettings>((resolve) => {
            resolveSettings = resolve
          })
      ),
      onSettingsChanged: vi.fn((cb) => {
        settingsListeners.add(cb)
        return () => {
          settingsListeners.delete(cb)
        }
      }),
      onSidebarPointer: vi.fn((cb) => {
        pointerListeners.add(cb)
        return () => {
          pointerListeners.delete(cb)
        }
      }),
      onSidebarCollapse: vi.fn((cb) => {
        collapseListeners.add(cb)
        return () => {
          collapseListeners.delete(cb)
        }
      }),
      onSidebarForceOpen: vi.fn((cb) => {
        forceOpenListeners.add(cb)
        return () => {
          forceOpenListeners.delete(cb)
        }
      }),
      notifySidebarExpandedChanged: notifyExpandedSpy,
      setSidebarRegion: setRegionSpy,
      setSidebarInteractive: vi.fn(),
      setSidebarFocusable: vi.fn(async () => {})
    }
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    doc.body.childNodes = []
  })

  async function renderSidebar(): Promise<void> {
    await act(async () => {
      root = createRoot(container as unknown as Element)
      root.render(createElement(VoiceOsSidebar))
      await Promise.resolve()
      await Promise.resolve()
    })
  }

  it('hides the sliver before onboardingCompleted loads and reveals it once settings mark onboarding complete', async () => {
    await renderSidebar()

    await act(async () => {
      for (const cb of [...pointerListeners]) {
        cb({ x: 0, y: 400, atLeftEdge: true })
      }
      await Promise.resolve()
    })

    expect(getAttr(getSliverButton(container), 'aria-hidden')).toBe('true')

    await act(async () => {
      resolveSettings?.({ onboardingCompleted: true } as KestrelSettings)
      await Promise.resolve()
      await Promise.resolve()
    })

    await act(async () => {
      for (const cb of [...pointerListeners]) {
        cb({ x: 0, y: 400, atLeftEdge: true })
      }
      await Promise.resolve()
    })

    expect(getAttr(getSliverButton(container), 'aria-hidden')).toBe('false')
  })

  it('forces glowing sliver at hover width, guards collapse, notifies expanded state, and collapses on force-open end', async () => {
    await renderSidebar()

    await act(async () => {
      for (const cb of [...forceOpenListeners]) {
        cb({ active: true, waitForClick: true })
      }
      await Promise.resolve()
    })

    const sliverBtn = getSliverButton(container)
    expect(getAttr(sliverBtn, 'aria-hidden')).toBe('false')
    expect((getProps(sliverBtn)?.style as Record<string, unknown>)?.width).toBe(SLIVER_HOVER_WIDTH)

    const sliverMask = findAllNodes(container, (n) =>
      getClassString(n).includes('agent-history-notch-sliver-mask')
    )[0]
    expect(sliverMask).toBeTruthy()
    const glowNodes = findAllNodes(sliverMask!, (n) =>
      getClassString(n).includes('agent-history-notch-attention-glow')
    )
    expect(glowNodes).toHaveLength(1)

    const lastRegion = setRegionSpy.mock.calls.at(-1)?.[0]
    expect(lastRegion).toMatchObject({ left: 0, width: SLIVER_HOVER_WIDTH + 4 })
    expect(lastRegion && lastRegion.height > 0 && lastRegion.height < 500).toBe(true)

    // Blur/collapse broadcast must not hide attention sliver
    await act(async () => {
      for (const cb of [...collapseListeners]) {
        cb()
      }
      await Promise.resolve()
    })
    expect(getAttr(getSliverButton(container), 'aria-hidden')).toBe('false')

    // Click sliver -> clears glow, expands, notifies main, ignores collapse while force-open
    const onClick = getProps(getSliverButton(container))?.onClick as
      | ((e: { detail: number; ctrlKey: boolean }) => void)
      | undefined
    await act(async () => {
      onClick?.({ detail: 1, ctrlKey: false })
      await Promise.resolve()
    })

    expect(getAttr(getSliverButton(container), 'aria-expanded')).toBe('true')
    expect(notifyExpandedSpy).toHaveBeenLastCalledWith(true)
    expect(
      findAllNodes(container, (n) => getClassString(n).includes('agent-history-notch-attention-glow'))
    ).toHaveLength(0)

    await act(async () => {
      for (const cb of [...collapseListeners]) {
        cb()
      }
      await Promise.resolve()
    })
    expect(getAttr(getSliverButton(container), 'aria-expanded')).toBe('true')

    // Spotlight ends -> clears force-open and collapses
    await act(async () => {
      for (const cb of [...forceOpenListeners]) {
        cb({ active: false })
      }
      await Promise.resolve()
    })
    expect(getAttr(getSliverButton(container), 'aria-expanded')).toBe('false')
    expect(notifyExpandedSpy).toHaveBeenLastCalledWith(false)
  })

  it('expands directly when force-open arrives with waitForClick false and collapses when active turns false', async () => {
    await renderSidebar()

    await act(async () => {
      for (const cb of [...forceOpenListeners]) {
        cb({ active: true, waitForClick: false })
      }
      await Promise.resolve()
    })

    expect(getAttr(getSliverButton(container), 'aria-expanded')).toBe('true')
    expect(notifyExpandedSpy).toHaveBeenLastCalledWith(true)
    expect(
      findAllNodes(container, (n) => getClassString(n).includes('agent-history-notch-attention-glow'))
    ).toHaveLength(0)

    await act(async () => {
      for (const cb of [...forceOpenListeners]) {
        cb({ active: false })
      }
      await Promise.resolve()
    })

    expect(getAttr(getSliverButton(container), 'aria-expanded')).toBe('false')
    expect(notifyExpandedSpy).toHaveBeenLastCalledWith(false)
  })
})
