// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotchSlackCard, NotchSlackTargetItem } from '../../../shared/types'
import { SlackConfirmationCard } from './SlackConfirmationCard'

interface MockDomNode {
  childNodes?: MockDomNode[]
  parentNode?: MockDomNode | null
  nodeName?: string
  tagName?: string
  textContent?: string
  data?: string
  className?: string
  value?: string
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
    createElementNS?: (ns: string, tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
    addEventListener?: (type: string, fn: unknown, capture?: unknown) => void
    removeEventListener?: (type: string, fn: unknown, capture?: unknown) => void
  }

  if (!doc.documentElement.classList) {
    doc.documentElement.classList = { add: () => {}, remove: () => {} }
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

  const sample = doc.createElement('div')
  const proto = Object.getPrototypeOf(sample) as Record<string, unknown>
  if (proto) {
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
    if (!proto.closest) {
      proto.closest = () => null
    }
    if (!proto.contains) {
      proto.contains = () => false
    }
  }

  const win = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb: () => void) => setTimeout(cb, 0),
    cancelAnimationFrame: (id: ReturnType<typeof setTimeout>) => clearTimeout(id),
    HTMLElement: Object,
    HTMLIFrameElement: class {},
    Element: Object,
    Node: Object,
    kestrel: undefined as unknown
  }
  ;(doc as unknown as { defaultView?: unknown }).defaultView = win

  Object.defineProperty(globalThis, 'window', { value: win, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'document', { value: doc, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'Node', { value: Object, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'HTMLElement', { value: Object, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'requestAnimationFrame', { value: win.requestAnimationFrame, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'cancelAnimationFrame', { value: win.cancelAnimationFrame, configurable: true, writable: true })
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { value: true, configurable: true, writable: true })
}

function getProps(node: MockDomNode): Record<string, unknown> | null {
  for (const key of Object.keys(node)) {
    if (key.startsWith('__reactProps$')) {
      return node[key] as Record<string, unknown>
    }
  }
  return null
}

function getAttr(node: MockDomNode, name: string): string | null {
  if (node.attributes && name in node.attributes) return String(node.attributes[name])
  if (typeof node.getAttribute === 'function') return node.getAttribute(name)
  return null
}

function findNode(root: MockDomNode, predicate: (node: MockDomNode) => boolean): MockDomNode | null {
  if (predicate(root)) return root
  for (const child of root.childNodes ?? []) {
    const found = findNode(child, predicate)
    if (found) return found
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

function clearBody(): void {
  const body = (globalThis.document as unknown as { body: MockDomNode }).body
  while ((body.childNodes?.length ?? 0) > 0) {
    const child = body.childNodes![0]
    ;(body as unknown as { removeChild: (n: MockDomNode) => void }).removeChild(child)
  }
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('SlackConfirmationCard recipient selection', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    setupMockDom()
    clearBody()
    container = (globalThis.document as unknown as { createElement: (t: string) => MockDomNode }).createElement('div')
    ;((globalThis.document as unknown as { body: { appendChild: (n: MockDomNode) => void } }).body).appendChild(container)
    root = createRoot(container as unknown as Element)
  })

  afterEach(() => {
    act(() => {
      root.unmount()
    })
    clearBody()
    vi.restoreAllMocks()
  })

  it('passes the selected person channelId, target, and targetType dm to onConfirm', async () => {
    const targets: NotchSlackTargetItem[] = [
      { id: 'C0ALLFAIZ', name: 'all-faiz-hq', type: 'channel' },
      { id: 'U0FAIZ999', name: 'Faiz', type: 'dm', email: 'faiz@example.com' }
    ]
    const slackListChannels = vi.fn(async () => ({ success: true, targets }))
    const slackFetchMessages = vi.fn(async () => ({ success: true, messages: [], users: {} }))
    ;(globalThis.window as unknown as { kestrel: Record<string, unknown> }).kestrel = {
      slackListChannels,
      slackFetchMessages
    }

    const onConfirm = vi.fn()
    const card: NotchSlackCard = {
      kind: 'slack_message',
      mode: 'send',
      target: '#all-faiz-hq',
      channelId: 'C0ALLFAIZ',
      isDm: false,
      message: 'Be ready for launch',
      when: null,
      recentMessages: []
    }

    await act(async () => {
      root.render(createElement(SlackConfirmationCard, { card, onConfirm }))
      await flushMicrotasks()
    })

    // Open target dropdown
    const switcher = findNode(container, (n) => getAttr(n, 'aria-label') === 'Select channel or person')!
    expect(switcher).not.toBeNull()
    await act(async () => {
      ;(getProps(switcher)?.onClick as () => void)()
      await flushMicrotasks()
    })

    // Select Faiz from the portaled menu rendered into document.body
    const body = (globalThis.document as unknown as { body: MockDomNode }).body
    const faizBtn = findNode(
      body,
      (n) =>
        (n.tagName?.toUpperCase() === 'BUTTON' || n.nodeName?.toUpperCase() === 'BUTTON') &&
        textOf(n).includes('Faiz') &&
        !textOf(n).includes('all-faiz-hq')
    )!
    expect(faizBtn).not.toBeNull()
    await act(async () => {
      ;(getProps(faizBtn)?.onClick as () => void)()
      await flushMicrotasks()
    })

    // Click Send
    const sendBtn = findNode(container, (n) => getAttr(n, 'aria-label') === 'Send message')!
    expect(sendBtn).not.toBeNull()
    await act(async () => {
      ;(getProps(sendBtn)?.onClick as () => void)()
      await flushMicrotasks()
    })

    expect(onConfirm).toHaveBeenCalledTimes(1)
    expect(onConfirm).toHaveBeenCalledWith({
      message: 'Be ready for launch',
      channelId: 'U0FAIZ999',
      target: 'Faiz',
      targetType: 'dm'
    })
  })

  it('does not overwrite an already-selected DM with a same-named channel when slackListChannels resolves', async () => {
    let resolveList!: (value: { success: boolean; targets: NotchSlackTargetItem[] }) => void
    const listPromise = new Promise<{ success: boolean; targets: NotchSlackTargetItem[] }>((resolve) => {
      resolveList = resolve
    })
    const slackListChannels = vi.fn(() => listPromise)
    const slackFetchMessages = vi.fn(async () => ({ success: true, messages: [], users: {} }))
    ;(globalThis.window as unknown as { kestrel: Record<string, unknown> }).kestrel = {
      slackListChannels,
      slackFetchMessages
    }

    const onConfirm = vi.fn()
    const card: NotchSlackCard = {
      kind: 'slack_message',
      mode: 'send',
      target: 'alex',
      channelId: 'D0ALEXDM1',
      isDm: true,
      message: 'Hey Alex',
      when: null,
      recentMessages: []
    }

    await act(async () => {
      root.render(createElement(SlackConfirmationCard, { card, onConfirm }))
      await flushMicrotasks()
    })

    // Channel with the same name appears BEFORE the DM in the fetched list
    await act(async () => {
      resolveList({
        success: true,
        targets: [
          { id: 'C0ALEXCH1', name: 'alex', type: 'channel' },
          { id: 'D0ALEXDM2', name: 'alex', type: 'dm' }
        ]
      })
      await flushMicrotasks()
    })

    const sendBtn = findNode(container, (n) => getAttr(n, 'aria-label') === 'Send message')!
    await act(async () => {
      ;(getProps(sendBtn)?.onClick as () => void)()
      await flushMicrotasks()
    })

    expect(onConfirm).toHaveBeenCalledWith({
      message: 'Hey Alex',
      channelId: 'D0ALEXDM2',
      target: 'alex',
      targetType: 'dm'
    })
  })

  it('does not reuse card.avatar after switching to a different target without an avatar', async () => {
    const targets: NotchSlackTargetItem[] = [
      {
        id: 'D0ALICE01',
        name: 'Alice',
        type: 'dm',
        avatar: 'https://example.com/alice.png'
      },
      {
        id: 'U0NOBODY2',
        name: 'Alice',
        type: 'dm'
      }
    ]
    ;(globalThis.window as unknown as { kestrel: Record<string, unknown> }).kestrel = {
      slackListChannels: vi.fn(async () => ({ success: true, targets })),
      slackFetchMessages: vi.fn(async () => ({ success: true, messages: [], users: {} }))
    }

    const card: NotchSlackCard = {
      kind: 'slack_message',
      mode: 'send',
      target: 'Alice',
      channelId: 'D0ALICE01',
      isDm: true,
      avatar: 'https://example.com/alice.png',
      message: 'Hi',
      when: null,
      recentMessages: []
    }

    await act(async () => {
      root.render(createElement(SlackConfirmationCard, { card, onConfirm: vi.fn() }))
      await flushMicrotasks()
    })

    const header = findNode(container, (n) => getAttr(n, 'aria-label') === 'Select channel or person')!
    expect(
      findNode(header, (n) => (n.tagName?.toUpperCase() === 'IMG' || n.nodeName?.toUpperCase() === 'IMG') && getAttr(n, 'src') === 'https://example.com/alice.png')
    ).not.toBeNull()

    // Open dropdown and select the second Alice (no avatar)
    await act(async () => {
      ;(getProps(header)?.onClick as () => void)()
      await flushMicrotasks()
    })

    const body = (globalThis.document as unknown as { body: MockDomNode }).body
    const aliceButtons: MockDomNode[] = []
    const walk = (node: MockDomNode): void => {
      if (
        (node.tagName?.toUpperCase() === 'BUTTON' || node.nodeName?.toUpperCase() === 'BUTTON') &&
        textOf(node).includes('Alice') &&
        getAttr(node, 'aria-label') !== 'Select channel or person'
      ) {
        aliceButtons.push(node)
      }
      for (const child of node.childNodes ?? []) walk(child)
    }
    walk(body)
    expect(aliceButtons.length).toBe(2)

    await act(async () => {
      ;(getProps(aliceButtons[1])?.onClick as () => void)()
      await flushMicrotasks()
    })

    const headerAfter = findNode(container, (n) => getAttr(n, 'aria-label') === 'Select channel or person')!
    const reusedAvatarImg = findNode(
      headerAfter,
      (n) => (n.tagName?.toUpperCase() === 'IMG' || n.nodeName?.toUpperCase() === 'IMG') && getAttr(n, 'src') === 'https://example.com/alice.png'
    )
    expect(reusedAvatarImg === null).toBe(true)
  })
})
