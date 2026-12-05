// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  Toast,
  ToastProvider,
  useToast,
  type ShowToastOptions,
  type ToastContextValue,
  type ToastType
} from './Toast'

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

describe('Toast system', () => {
  let container: MockDomNode
  let root: Root
  let toastApi: ToastContextValue

  function Harness(): null {
    toastApi = useToast()
    return null
  }

  beforeEach(() => {
    vi.useFakeTimers()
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
    vi.useRealTimers()
  })

  async function mountProvider(): Promise<MockDomNode> {
    await act(async () => {
      root.render(createElement(ToastProvider, null, createElement(Harness)))
    })
    return (minDocument as unknown as { body: MockDomNode }).body
  }

  function triggerShowToast(
    message: string,
    type?: ToastType,
    duration?: number,
    options?: ShowToastOptions
  ): void {
    act(() => {
      toastApi.showToast(message, type, duration, options)
    })
  }

  it('returns safe no-op handlers when useToast is called outside ToastProvider', async () => {
    let outsideApi: ToastContextValue | null = null
    function OutsideHarness(): null {
      outsideApi = useToast()
      return null
    }

    await act(async () => {
      root.render(createElement(OutsideHarness))
    })

    expect(outsideApi).not.toBeNull()
    expect(() => {
      outsideApi!.showToast('Ignored', 'info', 2000)
      outsideApi!.removeToast(123)
      outsideApi!.clearToasts()
    }).not.toThrow()
  })

  it('adds a toast via showToast and renders exact variant classes, ARIA attributes, and Vowen icons', async () => {
    const body = await mountProvider()

    const toastContainer = findNode(body, (n) => hasClass(n, 'toast-container'))
    expect(toastContainer).not.toBeNull()
    expect(getAttr(toastContainer!, 'aria-live')).toBe('polite')
    expect(getAttr(toastContainer!, 'aria-atomic')).toBe('false')

    const variants: ToastType[] = ['info', 'success', 'error', 'warning', 'loading']
    for (const variant of variants) {
      triggerShowToast(`Message ${variant}`, variant, 0)
    }

    const toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(5)

    variants.forEach((variant, idx) => {
      const toastEl = toasts[idx]
      expect(hasClass(toastEl, `toast-${variant}`)).toBe(true)
      expect(getAttr(toastEl, 'role')).toBe('status')
      expect(getAttr(toastEl, 'aria-live')).toBe('polite')

      const messageEl = findNode(toastEl, (n) => hasClass(n, 'toast-message'))
      expect(getNodeText(messageEl)).toBe(`Message ${variant}`)

      const closeBtn = findNode(toastEl, (n) => hasClass(n, 'toast-close'))
      expect(closeBtn).not.toBeNull()
      expect(getAttr(closeBtn!, 'aria-label')).toBe('Dismiss')

      const spinnerEl = findNode(toastEl, (n) => hasClass(n, 'toast-spinner'))
      if (variant === 'loading') {
        expect(spinnerEl).not.toBeNull()
      } else {
        expect(spinnerEl).toBeNull()
      }
    })
  })

  it('deduplicates identical (message, type) in place, updates action, resets timer, and toggles icon-pop for 400ms', async () => {
    const body = await mountProvider()
    const firstClick = vi.fn()
    const secondClick = vi.fn()

    triggerShowToast('Copied to clipboard', 'success', 4000, {
      action: { label: 'Undo', onClick: firstClick }
    })

    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(1)
    const initialIcon = findNode(body, (n) => hasClass(n, 'toast-icon'))
    expect(hasClass(initialIcon!, 'icon-pop')).toBe(false)

    // Advance 3000ms (1000ms remaining on original 4000ms timer)
    act(() => {
      vi.advanceTimersByTime(3000)
    })

    // Re-trigger identical (message, type) with a new action
    triggerShowToast('Copied to clipboard', 'success', 4000, {
      action: { label: 'Redo', onClick: secondClick }
    })

    const toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(1)

    const poppedIcon = findNode(toasts[0], (n) => hasClass(n, 'toast-icon'))
    expect(hasClass(poppedIcon!, 'icon-pop')).toBe(true)

    const actionBtn = findNode(toasts[0], (n) => hasClass(n, 'toast-action'))
    expect(getNodeText(actionBtn)).toBe('Redo')

    // After 399ms, icon-pop is still active; at 400ms it is removed
    act(() => {
      vi.advanceTimersByTime(399)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast-icon'))!, 'icon-pop')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast-icon'))!, 'icon-pop')).toBe(false)

    // Original timer would have fired at 3000+1000ms, so at 3500ms after reset it must still NOT be closing
    act(() => {
      vi.advanceTimersByTime(3100)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast'))!, 'toast-closing')).toBe(false)

    // At 4000ms after reset, closing starts; 300ms later it is removed
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast'))!, 'toast-closing')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)
  })

  it('stacks distinct (message, type) toasts without dropping earlier ones', async () => {
    const body = await mountProvider()

    triggerShowToast('Checking...', 'info', 0)
    triggerShowToast('Checking...', 'success', 0)
    triggerShowToast('Saved!', 'success', 0)

    const toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(3)
    expect(getNodeText(findNode(toasts[0], (n) => hasClass(n, 'toast-message')))).toBe('Checking...')
    expect(hasClass(toasts[0], 'toast-info')).toBe(true)
    expect(getNodeText(findNode(toasts[1], (n) => hasClass(n, 'toast-message')))).toBe('Checking...')
    expect(hasClass(toasts[1], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[2], (n) => hasClass(n, 'toast-message')))).toBe('Saved!')
  })

  it('auto-dismisses after duration ms by adding .toast-closing, then removes after 300ms', async () => {
    const onClose = vi.fn()
    await act(async () => {
      root.render(
        createElement(Toast, {
          message: 'Auto dismiss test',
          type: 'info',
          duration: 2000,
          onClose
        })
      )
    })

    const toastEl = () => findNode(container, (n) => hasClass(n, 'toast'))
    expect(toastEl()).not.toBeNull()
    expect(hasClass(toastEl()!, 'toast-closing')).toBe(false)

    act(() => {
      vi.advanceTimersByTime(1999)
    })
    expect(hasClass(toastEl()!, 'toast-closing')).toBe(false)
    expect(onClose).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(hasClass(toastEl()!, 'toast-closing')).toBe(true)
    expect(onClose).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(299)
    })
    expect(onClose).not.toHaveBeenCalled()

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('keeps persistent toasts (duration <= 0) open until manually dismissed or cleared', async () => {
    const body = await mountProvider()

    triggerShowToast('Checking for updates...', 'loading', 0)
    triggerShowToast('Still working...', 'info', -1)

    act(() => {
      vi.advanceTimersByTime(60000)
    })

    const toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(2)
    expect(hasClass(toasts[0], 'toast-closing')).toBe(false)
    expect(hasClass(toasts[1], 'toast-closing')).toBe(false)

    // Dismiss first toast via close button
    const firstCloseBtn = findNode(toasts[0], (n) => hasClass(n, 'toast-close'))
    await clickNode(firstCloseBtn!)
    expect(hasClass(findAllNodes(body, (n) => hasClass(n, 'toast'))[0], 'toast-closing')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(1)

    // Clear remaining toast immediately
    act(() => {
      toastApi.clearToasts()
    })
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)
  })

  it('closes manually on close click and invokes action.onClick() before closing on action click', async () => {
    const body = await mountProvider()
    const onAction = vi.fn()

    triggerShowToast('Summaries will use Codex', 'success', 5000, {
      action: { label: 'Change', onClick: onAction }
    })

    const actionBtn = findNode(
      body,
      (n) => isTag(n, 'button') && hasClass(n, 'toast-action')
    )
    expect(actionBtn).not.toBeNull()
    expect(getNodeText(actionBtn)).toBe('Change')

    await clickNode(actionBtn!)
    expect(onAction).toHaveBeenCalledTimes(1)

    const closingToast = findNode(body, (n) => hasClass(n, 'toast'))
    expect(closingToast).not.toBeNull()
    expect(hasClass(closingToast!, 'toast-closing')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)
  })

  it('defaults to info variant and 4000ms auto-dismiss when type and duration are omitted', async () => {
    const body = await mountProvider()

    triggerShowToast('Default toast')

    const toastEl = findNode(body, (n) => hasClass(n, 'toast'))
    expect(toastEl).not.toBeNull()
    expect(hasClass(toastEl!, 'toast-info')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(3999)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast'))!, 'toast-closing')).toBe(false)

    act(() => {
      vi.advanceTimersByTime(1)
    })
    expect(hasClass(findNode(body, (n) => hasClass(n, 'toast'))!, 'toast-closing')).toBe(true)

    act(() => {
      vi.advanceTimersByTime(300)
    })
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)
  })

  it('clearToasts() removes all active toasts immediately', async () => {
    const body = await mountProvider()

    triggerShowToast('One', 'info', 4000)
    triggerShowToast('Two', 'success', 4000)
    triggerShowToast('Three', 'error', 4000)
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(3)

    act(() => {
      toastApi.clearToasts()
    })

    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)
  })
})
