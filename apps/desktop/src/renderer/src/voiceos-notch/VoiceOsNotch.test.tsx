// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VoiceOsNotch } from './VoiceOsNotch'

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
  setAttribute?: (name: string, val: string) => void
  [key: string]: unknown
}

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void } }
    createElement: (tag: string) => MockDomNode
    createElementNS?: (ns: string, tag: string) => MockDomNode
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
        left: 0,
        top: 0,
        right: 200,
        bottom: 40,
        width: 200,
        height: 40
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
        fillRect: () => {},
        moveTo: () => {},
        lineTo: () => {},
        quadraticCurveTo: () => {},
        closePath: () => {},
        createLinearGradient: () => ({ addColorStop: () => {} }),
        roundRect: () => {}
      })
    }
    if (!proto.focus) proto.focus = () => {}
    if (!proto.blur) proto.blur = () => {}
    if (!proto.play) proto.play = () => Promise.resolve()
    if (!proto.pause) proto.pause = () => {}
    if (!proto.addEventListener) proto.addEventListener = () => {}
    if (!proto.removeEventListener) proto.removeEventListener = () => {}
  }

  patchElProto(doc.createElement('div'))
  patchElProto(doc.createElement('canvas'))
  patchElProto(doc.createElement('video'))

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
  if (typeof globalThis.requestAnimationFrame === 'undefined') {
    globals.requestAnimationFrame = (cb: FrameRequestCallback) =>
      setTimeout(() => cb(performance.now()), 16) as unknown as number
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

function clickNode(node: MockDomNode): void {
  const props = getProps(node)
  const onClick = props?.onClick as ((event: { stopPropagation: () => void; preventDefault: () => void }) => void) | undefined
  if (onClick) {
    onClick({ stopPropagation: () => {}, preventDefault: () => {} })
  }
}

describe('VoiceOsNotch hands-free UI & time-limit warning', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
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
      // ignore if already removed
    }
  })

  it('renders the right-slot hands-free padlock-to-X cancel button only when listening in hands-free without showCancel', async () => {
    const onCancelHandsFree = vi.fn()
    const onCancel = vi.fn()

    await act(async () => {
      root.render(
        createElement(VoiceOsNotch, {
          mode: 'listening',
          showCancel: false,
          handsFree: true,
          onCancel,
          onCancelHandsFree
        })
      )
    })

    const lockCancelBtn = findNode(
      container,
      (n) => hasClass(n, 'agent-notch-hands-free-cancel') && hasClass(n, 'group/recording-cancel')
    )
    expect(lockCancelBtn).not.toBeNull()

    const svgs = lockCancelBtn
      ? collectNodes(lockCancelBtn, (n) => (n.tagName || n.nodeName || '').toLowerCase() === 'svg')
      : []
    expect(svgs.length).toBeGreaterThanOrEqual(2)

    await act(async () => {
      clickNode(lockCancelBtn!)
    })
    expect(onCancelHandsFree).toHaveBeenCalledTimes(1)
    expect(onCancel).not.toHaveBeenCalled()

    // Hidden when showCancel is true
    await act(async () => {
      root.render(
        createElement(VoiceOsNotch, {
          mode: 'listening',
          showCancel: true,
          handsFree: true,
          onCancel,
          onCancelHandsFree
        })
      )
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-hands-free-cancel'))).toBeNull()

    // Hidden when handsFree is false
    await act(async () => {
      root.render(
        createElement(VoiceOsNotch, {
          mode: 'listening',
          showCancel: false,
          handsFree: false,
          onCancelHandsFree
        })
      )
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-hands-free-cancel'))).toBeNull()

    // Hidden when not listening
    await act(async () => {
      root.render(
        createElement(VoiceOsNotch, {
          mode: 'thinking',
          showCancel: false,
          handsFree: true,
          onCancelHandsFree
        })
      )
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-hands-free-cancel'))).toBeNull()
  })

  it('offsets bandAccessory left by 26px when collapsed in hands-free mode', async () => {
    const accessory = createElement('span', { 'data-testid': 'band-acc' }, '1 sel')

    await act(async () => {
      root.render(
        createElement(VoiceOsNotch, {
          mode: 'listening',
          expanded: false,
          handsFree: true,
          bandAccessory: accessory
        })
      )
    })

    const accSpan = findNode(container, (n) => getAttr(n, 'data-testid') === 'band-acc')
    expect(accSpan).not.toBeNull()
    const wrapper = findNode(container, (n) =>
      Boolean(n.childNodes?.includes(accSpan!))
    )
    const rightVal = wrapper?.style?.right ?? getProps(wrapper ?? {})?.style
    expect(String((wrapper?.style as Record<string, unknown> | undefined)?.right ?? (rightVal as Record<string, unknown>)?.right)).toMatch(/^26(px)?$/)

    // When handsFree is false, sits flush at right: 0
    await act(async () => {
      root.render(
        createElement(VoiceOsNotch, {
          mode: 'listening',
          expanded: false,
          handsFree: false,
          bandAccessory: accessory
        })
      )
    })
    const accSpan2 = findNode(container, (n) => getAttr(n, 'data-testid') === 'band-acc')
    const wrapper2 = findNode(container, (n) =>
      Boolean(n.childNodes?.includes(accSpan2!))
    )
    const rightVal2 = (wrapper2?.style as Record<string, unknown> | undefined)?.right ?? (getProps(wrapper2 ?? {})?.style as Record<string, unknown> | undefined)?.right
    expect(String(rightVal2)).toMatch(/^0(px)?$/)
  })

  it('renders AgentRecordingTimeLimitWarning while listening with remainingSeconds > 0', async () => {
    await act(async () => {
      root.render(
        createElement(VoiceOsNotch, {
          mode: 'listening',
          remainingSeconds: 45
        })
      )
    })

    expect(textOf(container)).toContain('20 min limit · sending in 45s')

    await act(async () => {
      root.render(
        createElement(VoiceOsNotch, {
          mode: 'listening',
          remainingSeconds: 0
        })
      )
    })

    expect(textOf(container)).not.toContain('20 min limit · sending in')
  })

  it('keeps measured geometry and data-popover-inset-bottom finite when expanded body offsetHeight is unavailable', async () => {
    const onGeometryChange = vi.fn()

    await act(async () => {
      root.render(
        createElement(
          VoiceOsNotch,
          {
            mode: 'responding',
            expanded: true,
            onGeometryChange
          },
          createElement('p', null, 'Expanded reply content')
        )
      )
    })

    const boundary = findNode(container, (n) => getAttr(n, 'data-popover-inset-bottom') !== undefined)
    expect(boundary).not.toBeNull()
    const insetBottom = Number(getAttr(boundary!, 'data-popover-inset-bottom'))
    expect(Number.isFinite(insetBottom)).toBe(true)
    const lastGeo = onGeometryChange.mock.calls.at(-1)?.[0] as
      | { width: number; height: number }
      | undefined
    expect(lastGeo).toBeDefined()
    expect(Number.isFinite(lastGeo!.width)).toBe(true)
    expect(Number.isFinite(lastGeo!.height)).toBe(true)
  })
})
