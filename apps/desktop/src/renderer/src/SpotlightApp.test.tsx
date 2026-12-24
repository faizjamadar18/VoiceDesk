// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KestrelApi, SpotlightStatePayload } from '../../shared/types'
import SpotlightApp from './SpotlightApp'

interface MockDomNode {
  childNodes?: MockDomNode[]
  nodeName?: string
  tagName?: string
  textContent?: string
  data?: string
  style?: Record<string, unknown>
  getAttribute?: (name: string) => string | null
  [key: string]: unknown
}

const winListeners = new Map<string, Array<(event: unknown) => void>>()
let rafQueue: Array<FrameRequestCallback> = []
let nextRafId = 1

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    createElement: (tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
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

  ;(globalThis as unknown as { document: unknown }).document = minDocument
  ;(globalThis as unknown as { window: unknown }).window = {
    document: minDocument,
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      const list = winListeners.get(type) ?? []
      list.push(listener)
      winListeners.set(type, list)
    },
    removeEventListener: (type: string, listener: (event: unknown) => void) => {
      const list = winListeners.get(type) ?? []
      winListeners.set(
        type,
        list.filter((entry) => entry !== listener)
      )
    },
    HTMLIFrameElement: class HTMLIFrameElement {},
    SVGElement: class SVGElement {},
    Element: class Element {},
    HTMLElement: class HTMLElement {},
    Node: class Node {}
  }

  const globals = globalThis as unknown as Record<string, unknown>
  if (!globals.HTMLIFrameElement) globals.HTMLIFrameElement = class HTMLIFrameElement {}
  if (!globals.SVGElement) globals.SVGElement = class SVGElement {}
  if (!globals.Element) globals.Element = class Element {}
  if (!globals.HTMLElement) globals.HTMLElement = class HTMLElement {}
  if (!globals.Node) globals.Node = class Node {}
  globals.requestAnimationFrame = (cb: FrameRequestCallback) => {
    rafQueue.push(cb)
    return nextRafId++
  }
  globals.cancelAnimationFrame = () => {}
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

function isTag(node: MockDomNode, tag: string): boolean {
  return (node.tagName || node.nodeName || '').toLowerCase() === tag.toLowerCase()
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

function findAllNodes(node: MockDomNode, predicate: (n: MockDomNode) => boolean): MockDomNode[] {
  const results: MockDomNode[] = []
  if (predicate(node)) results.push(node)
  for (const child of node.childNodes ?? []) {
    results.push(...findAllNodes(child, predicate))
  }
  return results
}

function flushRaf(): void {
  const callbacks = rafQueue
  rafQueue = []
  for (const cb of callbacks) {
    cb(Date.now())
  }
}

describe('SpotlightApp', () => {
  let container: MockDomNode
  let root: Root | null = null
  let stateListeners: Set<(payload: SpotlightStatePayload) => void>
  let callOrder: string[]
  let spotlightReadySpy: ReturnType<typeof vi.fn<() => void>>
  let spotlightFinishSpy: ReturnType<typeof vi.fn<() => void>>
  let spotlightDismissSpy: ReturnType<typeof vi.fn<() => void>>
  let spotlightOpenHistorySpy: ReturnType<typeof vi.fn<() => void>>

  const doc = minDocument as unknown as {
    body: MockDomNode & { appendChild: (n: MockDomNode) => void }
    createElement: (tag: string) => MockDomNode
  }

  beforeEach(() => {
    winListeners.clear()
    rafQueue = []
    stateListeners = new Set()
    callOrder = []
    spotlightReadySpy = vi.fn(() => {
      callOrder.push('spotlightReady')
    })
    spotlightFinishSpy = vi.fn()
    spotlightDismissSpy = vi.fn()
    spotlightOpenHistorySpy = vi.fn()

    container = doc.createElement('div')
    doc.body.appendChild(container)

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      onSpotlightState: vi.fn((cb) => {
        callOrder.push('onSpotlightState')
        stateListeners.add(cb)
        return () => {
          stateListeners.delete(cb)
        }
      }),
      spotlightReady: spotlightReadySpy,
      spotlightFinish: spotlightFinishSpy,
      spotlightDismiss: spotlightDismissSpy,
      spotlightOpenHistory: spotlightOpenHistorySpy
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

  async function renderApp(): Promise<void> {
    await act(async () => {
      root = createRoot(container as unknown as Element)
      root.render(createElement(SpotlightApp))
      await Promise.resolve()
    })
  }

  it('renders fallback dark scrim and dismiss button at opacity 1 before first IPC state and calls spotlightReady after subscribing', async () => {
    await renderApp()

    expect(callOrder).toEqual(['onSpotlightState', 'spotlightReady'])
    const rootDiv = container.childNodes?.[0]
    expect(rootDiv).toBeTruthy()
    expect((getProps(rootDiv!)?.style as Record<string, unknown>)?.opacity).toBe(1)

    const scrimNode = findAllNodes(
      container,
      (n) => (getProps(n)?.style as Record<string, unknown>)?.background === 'rgba(8, 9, 12, 0.82)'
    )[0]
    expect(scrimNode).toBeTruthy()

    const dismissBtn = findAllNodes(
      container,
      (n) => isTag(n, 'button') && getText(n) === '×'
    )[0]
    expect(dismissBtn).toBeTruthy()
    expect(getAttr(dismissBtn!, 'title')).toBe('Skip this walkthrough (Esc)')
  })

  it('renders cutout and callout at opacity 1 immediately, gates motion with double rAF, and finishes/dismisses without delay', async () => {
    await renderApp()

    await act(async () => {
      for (const cb of [...stateListeners]) {
        cb({
          active: true,
          historyExpanded: false,
          cutout: { x: -8, y: 282, width: 64, height: 84, radius: 32 }
        })
      }
      await Promise.resolve()
    })

    const rootDiv = container.childNodes?.[0]
    expect((getProps(rootDiv!)?.style as Record<string, unknown>)?.opacity).toBe(1)

    const cutoutDiv = findAllNodes(
      container,
      (n) => (getProps(n)?.style as Record<string, unknown>)?.borderRadius === '0 32px 32px 0'
    )[0]
    expect(cutoutDiv).toBeTruthy()
    expect((getProps(cutoutDiv!)?.style as Record<string, unknown>)?.transition).toBe('none')

    // Double rAF enables motion transitions
    await act(async () => {
      flushRaf()
    })
    expect((getProps(cutoutDiv!)?.style as Record<string, unknown>)?.transition).toBe('none')
    await act(async () => {
      flushRaf()
    })
    expect(String((getProps(cutoutDiv!)?.style as Record<string, unknown>)?.transition)).toContain(
      'cubic-bezier'
    )

    // Switch to expanded state and click Got it -> immediate spotlightFinish()
    await act(async () => {
      for (const cb of [...stateListeners]) {
        cb({
          active: true,
          historyExpanded: true,
          cutout: { x: 0, y: 146, width: 258, height: 608, radius: 34 }
        })
      }
      await Promise.resolve()
    })

    const gotItBtn = findAllNodes(
      container,
      (n) => isTag(n, 'button') && getText(n) === 'Got it'
    )[0]
    expect(gotItBtn).toBeTruthy()
    await act(async () => {
      ;(getProps(gotItBtn!)?.onClick as () => void)()
    })
    expect(spotlightFinishSpy).toHaveBeenCalledTimes(1)

    // Active again -> Escape dismisses immediately
    await act(async () => {
      for (const cb of [...stateListeners]) {
        cb({
          active: true,
          historyExpanded: false,
          cutout: { x: -8, y: 282, width: 64, height: 84, radius: 32 }
        })
      }
      await Promise.resolve()
    })
    await act(async () => {
      for (const listener of winListeners.get('keydown') ?? []) {
        listener({ key: 'Escape' })
      }
    })
    expect(spotlightDismissSpy).toHaveBeenCalledTimes(1)

    // Inactive state hides overlay with opacity 0 and pointerEvents none
    await act(async () => {
      for (const cb of [...stateListeners]) {
        cb({
          active: false,
          historyExpanded: false,
          cutout: { x: -8, y: 282, width: 64, height: 84, radius: 32 }
        })
      }
      await Promise.resolve()
    })
    const closedRoot = container.childNodes?.[0]
    expect((getProps(closedRoot!)?.style as Record<string, unknown>)?.opacity).toBe(0)
    expect((getProps(closedRoot!)?.style as Record<string, unknown>)?.pointerEvents).toBe('none')
  })
})
