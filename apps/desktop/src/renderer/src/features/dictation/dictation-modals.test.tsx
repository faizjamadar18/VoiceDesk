// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SendFeedbackModal } from '../../components/SendFeedbackModal'
import { AccountSettingsTab } from '../profile/AccountSettingsTab'
import { LanguageSelector } from '../profile/LanguageSelector'
import { ReplacementsSection } from './ReplacementsSection'
import { SpellingSection } from './SpellingSection'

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

function setupMockDom() {
  const doc = minDocument as unknown as {
    body: MockDomNode & { appendChild: (child: MockDomNode) => void }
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

  const textProto = Object.getPrototypeOf(doc.createTextNode('')) as Record<string, unknown>
  if (!Object.getOwnPropertyDescriptor(textProto, 'nodeValue')) {
    Object.defineProperty(textProto, 'nodeValue', {
      get() {
        return (this as { data?: string }).data ?? ''
      },
      set(val: unknown) {
        ;(this as { data: string; length: number }).data = String(val ?? '')
        ;(this as { data: string; length: number }).length = String(val ?? '').length
      }
    })
  }

  const elProto = Object.getPrototypeOf(doc.createElement('div')) as Record<string, unknown>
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
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    },
    cancelAnimationFrame: () => {},
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    matchMedia: () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {}
    })
  }
  ;(globalThis as unknown as { requestAnimationFrame: typeof requestAnimationFrame }).requestAnimationFrame =
    (cb: FrameRequestCallback) => {
      cb(0)
      return 1
    }
  ;(globalThis as unknown as { cancelAnimationFrame: typeof cancelAnimationFrame }).cancelAnimationFrame =
    () => {}
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

  return doc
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
  if (typeof node.getAttribute === 'function') {
    const val = node.getAttribute(name)
    if (val !== null && val !== undefined) return val
  }
  return node.attributes?.[name] ?? null
}

function isTag(node: MockDomNode, tag: string): boolean {
  return (node.tagName ?? node.nodeName ?? '').toLowerCase() === tag.toLowerCase()
}

function getText(node: MockDomNode | null | undefined): string {
  if (!node) return ''
  if (node.nodeName === '#text') return node.data ?? ''
  if (typeof node.textContent === 'string' && (!node.childNodes || node.childNodes.length === 0)) {
    return node.textContent
  }
  return (node.childNodes ?? []).map((child) => getText(child)).join('')
}

function findAllNodes(root: MockDomNode, predicate: (node: MockDomNode) => boolean): MockDomNode[] {
  const results: MockDomNode[] = []
  const visit = (node: MockDomNode): void => {
    if (predicate(node)) results.push(node)
    for (const child of node.childNodes ?? []) {
      visit(child)
    }
  }
  visit(root)
  return results
}

function getClassString(node: MockDomNode): string {
  const props = getProps(node)
  if (typeof props?.className === 'string') return props.className
  return typeof node.className === 'string' ? node.className : ''
}

async function clickNode(node: MockDomNode): Promise<void> {
  const props = getProps(node)
  const onClick = props?.onClick as ((e: { stopPropagation: () => void }) => void) | undefined
  if (!onClick) throw new Error('Node has no onClick handler')
  await act(async () => {
    onClick({ stopPropagation: () => {} })
    await Promise.resolve()
  })
}

const doc = setupMockDom()

describe('Modal portal isolation from Card / container stacking contexts', () => {
  let container: MockDomNode
  let root: Root | null = null

  beforeEach(() => {
    container = doc.createElement('div')
    doc.body.appendChild(container)
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    doc.body.childNodes = []
    vi.clearAllMocks()
  })

  async function render(element: ReturnType<typeof createElement>): Promise<void> {
    await act(async () => {
      root = createRoot(container as unknown as Element)
      root.render(element)
      await Promise.resolve()
    })
  }

  it('portals SpellingSection Add to Dictionary and Import Keywords modals to document.body above toolbar', async () => {
    await render(
      createElement(SpellingSection, {
        entries: [],
        showExamples: false,
        onAddEntry: vi.fn(),
        onDeleteEntry: vi.fn(),
        onDismissExamples: vi.fn(),
        isDarkMode: true
      })
    )

    const addBtn = findAllNodes(container, (n) => isTag(n, 'button') && getText(n).includes('Add'))[0]!
    await clickNode(addBtn)

    expect(findAllNodes(container, (n) => getAttr(n, 'role') === 'dialog')).toHaveLength(0)
    const addDialog = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')[0]
    expect(addDialog).toBeDefined()
    expect(getText(addDialog)).toContain('Add to Dictionary')
    expect(getClassString(addDialog!)).toContain('z-[300]')
    expect((getProps(addDialog!)?.style as Record<string, unknown> | undefined)?.WebkitAppRegion).toBe('no-drag')

    const closeAddBtn = findAllNodes(addDialog!, (n) => getAttr(n, 'aria-label') === 'Close')[0]!
    await clickNode(closeAddBtn)
    expect(findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')).toHaveLength(0)

    const importBtn = findAllNodes(
      container,
      (n) => isTag(n, 'button') && getText(n).includes('Bulk Import')
    )[0]!
    await clickNode(importBtn)

    expect(findAllNodes(container, (n) => getAttr(n, 'role') === 'dialog')).toHaveLength(0)
    const importDialog = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')[0]
    expect(importDialog).toBeDefined()
    expect(getText(importDialog)).toContain('Import Keywords')
    expect(getClassString(importDialog!)).toContain('z-[300]')
    expect((getProps(importDialog!)?.style as Record<string, unknown> | undefined)?.WebkitAppRegion).toBe('no-drag')
  })

  it('portals ReplacementsSection Add Replacement modal to document.body above toolbar', async () => {
    await render(
      createElement(ReplacementsSection, {
        entries: [],
        showExamples: false,
        onAddEntry: vi.fn(),
        onDeleteEntry: vi.fn(),
        onDismissExamples: vi.fn(),
        isDarkMode: true
      })
    )

    const addBtn = findAllNodes(container, (n) => isTag(n, 'button') && getText(n).includes('Add'))[0]!
    await clickNode(addBtn)

    expect(findAllNodes(container, (n) => getAttr(n, 'role') === 'dialog')).toHaveLength(0)
    const dialog = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')[0]
    expect(dialog).toBeDefined()
    expect(getText(dialog)).toContain('Add Replacement')
    expect(getClassString(dialog!)).toContain('z-[300]')
    expect((getProps(dialog!)?.style as Record<string, unknown> | undefined)?.WebkitAppRegion).toBe('no-drag')
  })

  it('portals SendFeedbackModal to document.body above dashboard toolbar', async () => {
    await render(createElement(SendFeedbackModal, { isOpen: true, onClose: vi.fn() }))

    expect(findAllNodes(container, (n) => getAttr(n, 'role') === 'dialog')).toHaveLength(0)
    const dialog = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')[0]
    expect(dialog).toBeDefined()
    expect(getClassString(dialog!)).toContain('send-feedback-overlay')
    expect(getClassString(dialog!)).toContain('z-[300]')
  })

  it('portals AccountSettingsTab Delete Account dialog to document.body above SettingsModal', async () => {
    await render(createElement(AccountSettingsTab, { isDarkMode: true }))

    const deleteTrigger = findAllNodes(
      container,
      (n) => isTag(n, 'button') && getText(n).includes('Delete account')
    )[0]!
    await clickNode(deleteTrigger)

    expect(findAllNodes(container, (n) => getAttr(n, 'role') === 'dialog')).toHaveLength(0)
    const backdrop = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'presentation')[0]
    const dialog = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')[0]
    expect(backdrop).toBeDefined()
    expect(dialog).toBeDefined()
    expect(getClassString(backdrop!)).toContain('z-[120]')
    expect(getClassString(dialog!)).toContain('z-[130]')
    expect((getProps(dialog!)?.style as Record<string, unknown> | undefined)?.WebkitAppRegion).toBe('no-drag')
  })

  it('portals LanguageSelector dialog to document.body above SettingsModal', async () => {
    await render(createElement(LanguageSelector, { selectedLanguages: ['en'], isDarkMode: true }))

    const trigger = findAllNodes(container, (n) => isTag(n, 'button'))[0]!
    await clickNode(trigger)

    expect(findAllNodes(container, (n) => getAttr(n, 'role') === 'dialog')).toHaveLength(0)
    const dialog = findAllNodes(doc.body, (n) => getAttr(n, 'role') === 'dialog')[0]
    expect(dialog).toBeDefined()
    expect(getText(dialog)).toContain('Languages')
  })
})
