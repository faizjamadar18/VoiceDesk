// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { HistoryRecord, KestrelApi } from '../../../shared/types'
import { VoiceTypeModal } from './insights/VoiceTypeModal'
import type { InsightsData } from './insights/types'
import { ToastProvider } from './Toast'
import { AccountSettingsTab } from '../features/profile/AccountSettingsTab'
import { HistoryPage } from '../features/history/HistoryPage'
import { TroubleshootModal } from '../features/onboarding/TroubleshootModal'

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

let canvasToBlobImpl: ((cb: (blob: Blob | null) => void) => void) | null = null
let canvasToDataUrlImpl: ((type?: string) => string) | null = null
let anchorClickSpy: ((download: unknown, href: unknown) => void) | null = null

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void } }
    createElement: (tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
    addEventListener?: (event: string, fn: () => void) => void
    removeEventListener?: (event: string, fn: () => void) => void
  }
  if (!doc.documentElement.classList) {
    doc.documentElement.classList = {
      add: () => {},
      remove: () => {}
    }
  }
  if (!doc.addEventListener) {
    doc.addEventListener = () => {}
    doc.removeEventListener = () => {}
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
  const docAny = doc as unknown as { __kestrelToastCallSitesPatched?: boolean }
  if (!docAny.__kestrelToastCallSitesPatched) {
    docAny.__kestrelToastCallSitesPatched = true
    const origCreateElement = doc.createElement
    doc.createElement = function wrappedCreateElement(tag: string): MockDomNode {
      const el = origCreateElement.call(this, tag)
      const lower = tag.toLowerCase()
      if (lower === 'select') {
        el.options = el.childNodes
      } else if (lower === 'video') {
        el.play = () => Promise.resolve()
      } else if (lower === 'canvas') {
        el.toBlob = (cb: (blob: Blob | null) => void) => {
          if (canvasToBlobImpl) {
            canvasToBlobImpl(cb)
          } else {
            cb(new Blob(['png'], { type: 'image/png' }))
          }
        }
        el.toDataURL = (type?: string) => {
          if (canvasToDataUrlImpl) {
            return canvasToDataUrlImpl(type)
          }
          return 'data:image/png;base64,AAAA'
        }
      } else if (lower === 'a') {
        el.click = () => {
          anchorClickSpy?.(el.download, el.href)
        }
      }
      return el
    }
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
      setTimeout: (...args: Parameters<typeof setTimeout>) => setTimeout(...args),
      clearTimeout: (...args: Parameters<typeof clearTimeout>) => clearTimeout(...args),
      open: vi.fn(),
      matchMedia: () => ({
        matches: false,
        addEventListener: () => {},
        removeEventListener: () => {}
      })
    }
  } else {
    const win = globalThis.window as unknown as Record<string, unknown>
    win.setTimeout = (...args: Parameters<typeof setTimeout>) => setTimeout(...args)
    win.clearTimeout = (...args: Parameters<typeof clearTimeout>) => clearTimeout(...args)
    if (!win.open) win.open = vi.fn()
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

const SAMPLE_INSIGHTS: InsightsData = {
  totalSessions: 42,
  totalWords: 1850,
  timeSavedSeconds: 900,
  weekSessions: 12,
  weekWords: 450,
  weekTimeSavedSeconds: 240,
  avgWPM: 145,
  typingMultiple: 3.6,
  dayMap: new Map(),
  hourCounts: new Array(24).fill(0),
  topApps: [],
  appsUsed: 3,
  agent: {
    prompts: 8,
    sessions: 8,
    timeSavedSeconds: 180,
    weekTimeSavedSeconds: 60,
    conversations: 4
  },
  streak: {
    current: 3,
    longest: 7,
    activeToday: true
  }
}

describe('Toast call sites (AccountSettingsTab, HistoryPage, VoiceTypeModal, TroubleshootModal)', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    vi.useFakeTimers()
    canvasToBlobImpl = null
    canvasToDataUrlImpl = null
    anchorClickSpy = null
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
    vi.unstubAllGlobals()
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
    delete (globalThis.window as unknown as { ClipboardItem?: unknown }).ClipboardItem
    vi.useRealTimers()
  })

  it('AccountSettingsTab shows floating toast on Check updates completion, cleans up timer on unmount, and keeps deleteError inline', async () => {
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      deleteAccount: vi.fn(async () => ({ ok: false, error: 'Deletion blocked' }))
    }

    await act(async () => {
      root.render(
        createElement(ToastProvider, {
          portal: false,
          children: createElement(AccountSettingsTab)
        })
      )
    })
    const body = (minDocument as unknown as { body: MockDomNode }).body

    const checkBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Check updates'
    )!
    await clickNode(checkBtn)

    expect(findNode(container, (n) => hasClass(n, 'voiceos-account-update-status'))).toBeNull()
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)

    act(() => {
      vi.advanceTimersByTime(1200)
    })

    expect(findNode(container, (n) => hasClass(n, 'voiceos-account-update-status'))).toBeNull()
    const toast = findNode(body, (n) => hasClass(n, 'toast'))
    expect(toast).not.toBeNull()
    expect(hasClass(toast!, 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toast!, (n) => hasClass(n, 'toast-message')))).toBe(
      "You're up to date."
    )

    // Delete account error stays inline inside dialog
    const deleteOpenBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Delete account'
    )!
    await clickNode(deleteOpenBtn)
    const confirmInput = findNode(container, (n) => hasClass(n, 'voiceos-delete-dialog-input'))!
    await act(async () => {
      const props = getProps(confirmInput)
      ;(props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'delete account' }
      })
    })
    const confirmDeleteBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Delete Everything'
    )!
    await clickNode(confirmDeleteBtn)
    await act(async () => {
      await Promise.resolve()
    })

    const inlineDeleteErr = findNode(
      container,
      (n) => getAttr(n, 'role') === 'alert'
    )
    expect(inlineDeleteErr).not.toBeNull()
    expect(getNodeText(inlineDeleteErr)).toBe('Deletion blocked')

    // Unmount timer cleanup: trigger check updates, unmount before 1200ms -> no throw/toast
    await clickNode(
      findNode(container, (n) => isTag(n, 'button') && getNodeText(n) === 'Cancel')!
    )
    act(() => {
      vi.advanceTimersByTime(3300)
    })
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)

    await clickNode(
      findNode(container, (n) => isTag(n, 'button') && getNodeText(n) === 'Check updates')!
    )
    await act(async () => {
      root.render(
        createElement(ToastProvider, {
          portal: false,
          children: createElement('div')
        })
      )
    })
    act(() => {
      vi.advanceTimersByTime(1200)
    })
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)
  })

  it('HistoryPage shows Copied to clipboard toast on success, keeps checkmark state, and shows error toast on clipboard failure', async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('Clipboard blocked'))
    vi.stubGlobal('navigator', { clipboard: { writeText } })

    const records: HistoryRecord[] = [
      {
        id: 'rec-1',
        createdAt: new Date().toISOString(),
        prompt: 'Hello world',
        reply: 'Done',
        tool: null,
        mode: 'dictate',
        appName: 'Notes'
      }
    ]

    await act(async () => {
      root.render(
        createElement(ToastProvider, {
          portal: false,
          children: createElement(HistoryPage, { records })
        })
      )
    })
    const body = (minDocument as unknown as { body: MockDomNode }).body

    const copyBtn = findNode(
      container,
      (n) => isTag(n, 'button') && hasClass(n, 'history-copy-button')
    )!
    await clickNode(copyBtn)
    await act(async () => {
      await Promise.resolve()
    })

    expect(writeText).toHaveBeenCalledWith('Hello world')
    expect(getAttr(copyBtn, 'title')).toBe('Copied!')
    let toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(1)
    expect(hasClass(toasts[0], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[0], (n) => hasClass(n, 'toast-message')))).toBe(
      'Copied to clipboard'
    )

    // Second click rejects -> error toast
    await clickNode(copyBtn)
    await act(async () => {
      await Promise.resolve()
    })

    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(2)
    expect(hasClass(toasts[1], 'toast-error')).toBe(true)
    expect(getNodeText(findNode(toasts[1], (n) => hasClass(n, 'toast-message')))).toBe(
      'Failed to copy to clipboard'
    )
  })

  it('VoiceTypeModal shows Copied to clipboard on copy/post-copy, Saved image on download, and error toast on failure', async () => {
    const write = vi.fn().mockResolvedValue(undefined)
    class FakeClipboardItem {
      data: Record<string, Blob>
      constructor(data: Record<string, Blob>) {
        this.data = data
      }
    }
    vi.stubGlobal('navigator', { clipboard: { write } })
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)
    ;(globalThis.window as unknown as { ClipboardItem: unknown }).ClipboardItem = FakeClipboardItem
    const openSpy = vi.fn()
    ;(globalThis.window as unknown as { open: unknown }).open = openSpy
    anchorClickSpy = vi.fn()

    await act(async () => {
      root.render(
        createElement(ToastProvider, {
          portal: false,
          children: createElement(VoiceTypeModal, {
            isOpen: true,
            onClose: () => {},
            data: SAMPLE_INSIGHTS
          })
        })
      )
    })
    const body = (minDocument as unknown as { body: MockDomNode }).body

    // 1. Copy image -> success toast (2000ms)
    const copyImgBtn = findNode(
      body,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Copy image'
    )!
    await clickNode(copyImgBtn)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    let toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(1)
    expect(hasClass(toasts[0], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[0], (n) => hasClass(n, 'toast-message')))).toBe(
      'Copied to clipboard'
    )

    // Clear toast before testing post-copy
    await clickNode(findNode(toasts[0], (n) => hasClass(n, 'toast-close'))!)
    act(() => {
      vi.advanceTimersByTime(300)
    })

    // 2. Post to Twitter -> copies image + shows Copied to clipboard toast
    const twitterBtn = findNode(
      body,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Post to Twitter'
    )!
    await clickNode(twitterBtn)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(openSpy).toHaveBeenCalled()
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(1)
    expect(hasClass(toasts[0], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[0], (n) => hasClass(n, 'toast-message')))).toBe(
      'Copied to clipboard'
    )

    // 3. Save image -> Saved image toast
    const saveImgBtn = findNode(
      body,
      (n) => isTag(n, 'button') && getAttr(n, 'aria-label') === 'Save image'
    )!
    await clickNode(saveImgBtn)
    expect(anchorClickSpy).toHaveBeenCalledWith(
      'voicedesk-milestone.png',
      'data:image/png;base64,AAAA'
    )
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(2)
    expect(hasClass(toasts[1], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[1], (n) => hasClass(n, 'toast-message')))).toBe(
      'Saved image'
    )

    // 4. Error on clipboard failure
    write.mockRejectedValueOnce(new Error('Clipboard unavailable'))
    await clickNode(copyImgBtn)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(3)
    expect(hasClass(toasts[2], 'toast-error')).toBe(true)
  })

  it('TroubleshootModal writes support email to clipboard and shows toast on success and error', async () => {
    const writeText = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('No clipboard'))
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    const openSpy = vi.fn()
    ;(globalThis.window as unknown as { open: unknown }).open = openSpy

    await act(async () => {
      root.render(
        createElement(ToastProvider, {
          portal: false,
          children: createElement(TroubleshootModal, { isOpen: true, onClose: () => {} })
        })
      )
    })
    const body = (minDocument as unknown as { body: MockDomNode }).body

    const talkBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n).includes('Talk to us')
    )!
    await clickNode(talkBtn)
    await act(async () => {
      await Promise.resolve()
    })

    expect(writeText).toHaveBeenCalledWith('support@voicedesk.app')
    expect(openSpy).toHaveBeenCalledWith('mailto:support@voicedesk.app')
    let toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(1)
    expect(hasClass(toasts[0], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[0], (n) => hasClass(n, 'toast-message')))).toBe(
      'Copied to clipboard'
    )

    // Failure -> error toast
    await clickNode(talkBtn)
    await act(async () => {
      await Promise.resolve()
    })
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(2)
    expect(hasClass(toasts[1], 'toast-error')).toBe(true)
  })
})
