// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  NotchBrowseFolderResult,
  NotchFileResult,
  NotchFileResultsMeta
} from '../../../shared/types'
import {
  formatFileModified,
  formatFileSize,
  middleTruncate
} from '../../../shared/file-display'
import FilesResultsGallery, { sortGalleryItems } from './FilesResultsGallery'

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

  const patchElProto = (el: MockDomNode): void => {
    const proto = Object.getPrototypeOf(el) as Record<string, unknown>
    if (!proto) return
    if (!proto.getBoundingClientRect) {
      proto.getBoundingClientRect = () => ({
        left: 0,
        top: 0,
        right: 400,
        bottom: 240,
        width: 400,
        height: 240
      })
    }
    if (!Object.getOwnPropertyDescriptor(proto, 'scrollTop')) {
      Object.defineProperty(proto, 'scrollTop', {
        get() {
          return (this as { _scrollTop?: number })._scrollTop ?? 0
        },
        set(val: unknown) {
          ;(this as { _scrollTop?: number })._scrollTop = Number(val)
        },
        configurable: true
      })
    }
    if (!Object.getOwnPropertyDescriptor(proto, 'clientHeight')) {
      Object.defineProperty(proto, 'clientHeight', {
        get() {
          return (this as { _clientHeight?: number })._clientHeight ?? 238
        },
        set(val: unknown) {
          ;(this as { _clientHeight?: number })._clientHeight = Number(val)
        },
        configurable: true
      })
    }
    if (!Object.getOwnPropertyDescriptor(proto, 'scrollHeight')) {
      Object.defineProperty(proto, 'scrollHeight', {
        get() {
          return (this as { _scrollHeight?: number })._scrollHeight ?? 140
        },
        set(val: unknown) {
          ;(this as { _scrollHeight?: number })._scrollHeight = Number(val)
        },
        configurable: true
      })
    }
    if (!proto.addEventListener) proto.addEventListener = () => {}
    if (!proto.removeEventListener) proto.removeEventListener = () => {}
  }

  patchElProto(doc.createElement('div'))
  patchElProto(doc.createElement('span'))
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

  if (typeof globalThis.document === 'undefined') globals.document = minDocument
  if (typeof globalThis.window === 'undefined') globals.window = {}
  const win = globals.window as Record<string, unknown>
  if (!win.document) win.document = globalThis.document
  if (!win.HTMLIFrameElement) win.HTMLIFrameElement = globals.HTMLIFrameElement
  if (!win.SVGElement) win.SVGElement = globals.SVGElement
  if (!win.Element) win.Element = globals.Element
  if (!win.HTMLElement) win.HTMLElement = globals.HTMLElement
  if (!win.Node) win.Node = globals.Node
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

function tagOf(node: MockDomNode): string {
  return (node.tagName || node.nodeName || '').toLowerCase()
}

function findNode(node: MockDomNode, predicate: (n: MockDomNode) => boolean): MockDomNode | null {
  if (predicate(node)) return node
  for (const child of node.childNodes ?? []) {
    const hit = findNode(child, predicate)
    if (hit) return hit
  }
  return null
}

function collectNodes(node: MockDomNode, predicate: (n: MockDomNode) => boolean): MockDomNode[] {
  const hits: MockDomNode[] = []
  if (predicate(node)) hits.push(node)
  for (const child of node.childNodes ?? []) {
    hits.push(...collectNodes(child, predicate))
  }
  return hits
}

function textOf(node: MockDomNode): string {
  if (typeof node.data === 'string') return node.data
  if (!node.childNodes || node.childNodes.length === 0) {
    return typeof node.textContent === 'string' ? node.textContent : ''
  }
  return node.childNodes.map(textOf).join('')
}

function makeSampleItems(): NotchFileResult[] {
  return [
    {
      id: 1,
      name: 'Receipts',
      kind: 'folder',
      extension: null,
      sizeBytes: null,
      modified: '2026-06-14T12:00:00.000Z',
      thumbnail: null
    },
    {
      id: 2,
      name: '2025-Q4-Quarterly-Summary-Report-Final.pdf',
      kind: 'file',
      extension: '.pdf',
      sizeBytes: 2_048,
      modified: '2026-06-15T10:30:00.000Z',
      thumbnail: 'data:image/png;base64,PDFTHUMB'
    },
    {
      id: 3,
      name: 'notes-draft.docx',
      kind: 'file',
      extension: '.docx',
      sizeBytes: 512,
      modified: '2025-11-10T09:00:00.000Z',
      thumbnail: null
    },
    {
      id: 4,
      name: 'budget-2026.xlsx',
      kind: 'file',
      extension: '.xlsx',
      sizeBytes: 15_360,
      modified: '2026-03-04T08:15:00.000Z',
      thumbnail: null
    }
  ]
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
  await Promise.resolve()
}

describe('FilesResultsGallery (Finder-style table)', () => {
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
      // ignore
    }
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
  })

  it('renders Finder table chrome, header, column headers, zebra rows, truncated names, sizes, dates, thumbnail imgs, and fallback badges', async () => {
    const items = makeSampleItems()
    const meta: NotchFileResultsMeta = {
      folderName: 'Voice Desk v2',
      folderId: 7,
      totalCount: 10
    }

    await act(async () => {
      root.render(
        createElement(FilesResultsGallery, {
          results: items,
          resultsLabel: 'Voice Desk v2 — 10 items',
          resultsMeta: meta,
          onDismiss: vi.fn()
        })
      )
    })

    const renderedText = textOf(container)
    expect(renderedText).toContain('Voice Desk v2 — 10 items')
    expect(renderedText).toContain('Name')
    expect(renderedText).toContain('Size')
    expect(renderedText).toContain('Date Modified')
    expect(renderedText).toContain(middleTruncate(items[1]!.name, 24))
    expect(renderedText).toContain(formatFileSize(null, 'folder'))
    expect(renderedText).toContain(formatFileSize(2_048, 'file'))
    expect(renderedText).toContain(formatFileModified(items[1]!.modified))

    // Card chrome styling
    const card = container.childNodes?.[0]!
    const cardStyle = getProps(card)?.style as Record<string, unknown>
    expect(cardStyle.borderRadius).toBe('26px')
    expect(cardStyle.background).toBe('rgba(30, 30, 32, 0.94)')
    expect(cardStyle.border).toBe('1px solid rgba(255, 255, 255, 0.1)')

    // Close button & Open folder button
    expect(findNode(container, (n) => getAttr(n, 'aria-label') === 'Close file preview')).not.toBeNull()
    expect(findNode(container, (n) => getAttr(n, 'title') === 'Open folder')).not.toBeNull()
    expect(findNode(container, (n) => getAttr(n, 'title') === 'Back')).toBeNull()

    // Scroll container has .voiceos-files-gallery-scroll and maxHeight 238
    const scrollBox = findNode(container, (n) => hasClass(n, 'voiceos-files-gallery-scroll'))!
    expect(scrollBox).not.toBeNull()
    expect((getProps(scrollBox)?.style as Record<string, unknown>).maxHeight).toBe('238px')

    // Zebra striping on rows (index 0 transparent, index 1 0.055)
    const rows = collectNodes(container, (n) => getAttr(n, 'data-file-id') !== undefined)
    expect(rows).toHaveLength(4)
    expect((getProps(rows[0]!)?.style as Record<string, unknown>).background).toBe('transparent')
    expect((getProps(rows[1]!)?.style as Record<string, unknown>).background).toBe('rgba(255, 255, 255, 0.055)')
    expect((getProps(rows[0]!)?.style as Record<string, unknown>).height).toBe('28px')

    // Thumbnail img for item 2, folder SVG for item 1, file-type badges for null thumbnails
    const thumbImg = findNode(rows[1]!, (n) => tagOf(n) === 'img')
    expect(thumbImg).not.toBeNull()
    expect(getAttr(thumbImg!, 'src')).toBe('data:image/png;base64,PDFTHUMB')

    expect(findNode(rows[0]!, (n) => tagOf(n) === 'img')).toBeNull()
    expect(findNode(rows[0]!, (n) => tagOf(n) === 'svg')).not.toBeNull()
    expect(textOf(rows[2]!)).toContain('DOC')
    expect(textOf(rows[3]!)).toContain('XLS')

    // Folder row has disclosure button; file row has 14px spacer span
    expect(findNode(rows[0]!, (n) => getAttr(n, 'title') === 'Expand')).not.toBeNull()
    expect(findNode(rows[1]!, (n) => getAttr(n, 'title') === 'Expand')).toBeNull()
    const fileRowSpacer = findNode(rows[1]!, (n) => {
      const style = getProps(n)?.style as Record<string, unknown> | undefined
      return tagOf(n) === 'span' && style?.width === '14px'
    })
    expect(fileRowSpacer).not.toBeNull()
  })

  it('supports single-click, Shift range-select, and Ctrl/Meta toggle-select', async () => {
    const items = makeSampleItems()
    await act(async () => {
      root.render(
        createElement(FilesResultsGallery, {
          results: items,
          resultsLabel: 'Docs — 4 items',
          resultsMeta: { folderName: 'Docs', folderId: 1, totalCount: 4 }
        })
      )
    })

    const rows = () => collectNodes(container, (n) => getAttr(n, 'data-file-id') !== undefined)
    const rowBg = (r: MockDomNode) => (getProps(r)?.style as Record<string, unknown>).background

    // Single-click row 0
    await act(async () => {
      ;(getProps(rows()[0]!)?.onClick as ((e: Record<string, unknown>) => void))({})
    })
    expect(rowBg(rows()[0]!)).toBe('rgba(10, 132, 255, 0.82)')
    expect(rowBg(rows()[1]!)).toBe('rgba(255, 255, 255, 0.055)')

    // Shift-click row 2 -> selects 0, 1, 2
    await act(async () => {
      ;(getProps(rows()[2]!)?.onClick as ((e: Record<string, unknown>) => void))({ shiftKey: true })
    })
    expect(rowBg(rows()[0]!)).toBe('rgba(10, 132, 255, 0.82)')
    expect(rowBg(rows()[1]!)).toBe('rgba(10, 132, 255, 0.82)')
    expect(rowBg(rows()[2]!)).toBe('rgba(10, 132, 255, 0.82)')
    expect(rowBg(rows()[3]!)).toBe('rgba(255, 255, 255, 0.055)')

    // Ctrl-click row 1 -> deselects row 1, keeps 0 and 2
    await act(async () => {
      ;(getProps(rows()[1]!)?.onClick as ((e: Record<string, unknown>) => void))({ ctrlKey: true })
    })
    expect(rowBg(rows()[0]!)).toBe('rgba(10, 132, 255, 0.82)')
    expect(rowBg(rows()[1]!)).toBe('rgba(255, 255, 255, 0.055)')
    expect(rowBg(rows()[2]!)).toBe('rgba(10, 132, 255, 0.82)')

    // Meta-click row 3 -> adds row 3
    await act(async () => {
      ;(getProps(rows()[3]!)?.onClick as ((e: Record<string, unknown>) => void))({ metaKey: true })
    })
    expect(rowBg(rows()[3]!)).toBe('rgba(10, 132, 255, 0.82)')
  })

  it('opens files on double-click, drills into folders with Back stack, opens Explorer on ↗, and triggers context menu on right-click', async () => {
    const openNotchResult = vi.fn(async () => ({ ok: true }))
    const browseNotchFolder = vi.fn(
      async (): Promise<NotchBrowseFolderResult> => ({
        ok: true,
        resultsLabel: 'Receipts — 1 item',
        resultsMeta: { folderName: 'Receipts', folderId: 22, totalCount: 1 },
        results: [
          {
            id: 99,
            name: 'uber-receipt.pdf',
            kind: 'file',
            extension: '.pdf',
            sizeBytes: 4096,
            modified: '2026-06-01T10:00:00.000Z',
            thumbnail: null
          }
        ]
      })
    )
    const openNotchFolder = vi.fn(async () => ({ ok: true }))
    const showNotchResultContextMenu = vi.fn()
    ;(globalThis.window as unknown as { kestrel: unknown }).kestrel = {
      openNotchResult,
      browseNotchFolder,
      openNotchFolder,
      showNotchResultContextMenu
    }

    const items = makeSampleItems()
    await act(async () => {
      root.render(
        createElement(FilesResultsGallery, {
          results: items,
          resultsLabel: 'Voice Desk v2 — 10 items',
          resultsMeta: { folderName: 'Voice Desk v2', folderId: 7, totalCount: 10 }
        })
      )
    })

    const rows = () => collectNodes(container, (n) => getAttr(n, 'data-file-id') !== undefined)

    // Double-click file calls openNotchResult
    await act(async () => {
      ;(getProps(rows()[1]!)?.onDoubleClick as (() => void))()
      await flushMicrotasks()
    })
    expect(openNotchResult).toHaveBeenCalledWith(2)

    // Right-click calls preventDefault + showNotchResultContextMenu
    const preventDefault = vi.fn()
    await act(async () => {
      ;(getProps(rows()[2]!)?.onContextMenu as ((e: { preventDefault: () => void }) => void))({
        preventDefault
      })
    })
    expect(preventDefault).toHaveBeenCalledTimes(1)
    expect(showNotchResultContextMenu).toHaveBeenCalledWith(3)

    // Header ↗ calls openNotchFolder(7)
    await act(async () => {
      ;(getProps(findNode(container, (n) => getAttr(n, 'title') === 'Open folder')!)?.onClick as () => void)()
      await flushMicrotasks()
    })
    expect(openNotchFolder).toHaveBeenCalledWith(7)

    // Double-click folder calls browseNotchFolder(1) and shows < Back button
    await act(async () => {
      ;(getProps(rows()[0]!)?.onDoubleClick as (() => void))()
      await flushMicrotasks()
    })
    expect(browseNotchFolder).toHaveBeenCalledWith(1)
    expect(textOf(container)).toContain('Receipts — 1 item')
    expect(textOf(container)).toContain('uber-receipt.pdf')
    const backBtn = findNode(container, (n) => getAttr(n, 'title') === 'Back')
    expect(backBtn).not.toBeNull()

    // Header ↗ now targets child folderId 22
    await act(async () => {
      ;(getProps(findNode(container, (n) => getAttr(n, 'title') === 'Open folder')!)?.onClick as () => void)()
      await flushMicrotasks()
    })
    expect(openNotchFolder).toHaveBeenLastCalledWith(22)

    // Clicking < Back restores parent view and hides Back button
    await act(async () => {
      ;(getProps(backBtn!)?.onClick as () => void)()
    })
    expect(textOf(container)).toContain('Voice Desk v2 — 10 items')
    expect(findNode(container, (n) => getAttr(n, 'title') === 'Back')).toBeNull()
  })

  it('expands and collapses folder child rows inline via disclosure chevron with depth indentation', async () => {
    const browseNotchFolder = vi.fn(
      async (): Promise<NotchBrowseFolderResult> => ({
        ok: true,
        resultsLabel: 'Receipts — 2 items',
        resultsMeta: { folderName: 'Receipts', folderId: 22, totalCount: 2 },
        results: [
          {
            id: 101,
            name: 'sub-invoice.pdf',
            kind: 'file',
            extension: '.pdf',
            sizeBytes: 1024,
            modified: '2026-06-12T10:00:00.000Z',
            thumbnail: null
          },
          {
            id: 102,
            name: 'Archive',
            kind: 'folder',
            extension: null,
            sizeBytes: null,
            modified: '2026-06-10T10:00:00.000Z',
            thumbnail: null
          }
        ]
      })
    )
    ;(globalThis.window as unknown as { kestrel: unknown }).kestrel = { browseNotchFolder }

    await act(async () => {
      root.render(
        createElement(FilesResultsGallery, {
          results: makeSampleItems(),
          resultsLabel: 'Voice Desk v2 — 4 items',
          resultsMeta: { folderName: 'Voice Desk v2', folderId: 7, totalCount: 4 }
        })
      )
    })

    const expandBtn = findNode(container, (n) => getAttr(n, 'title') === 'Expand')!
    await act(async () => {
      ;(getProps(expandBtn)?.onClick as ((e: { stopPropagation: () => void }) => void))({
        stopPropagation: () => {}
      })
      await flushMicrotasks()
    })

    expect(browseNotchFolder).toHaveBeenCalledWith(1)
    const rowsAfterExpand = collectNodes(container, (n) => getAttr(n, 'data-file-id') !== undefined)
    expect(rowsAfterExpand).toHaveLength(6)
    expect(getAttr(rowsAfterExpand[1]!, 'data-file-id')).toBe('101')
    expect((getProps(rowsAfterExpand[1]!)?.style as Record<string, unknown>).paddingLeft).toBe('25px')
    expect(textOf(rowsAfterExpand[1]!)).toContain('sub-invoice.pdf')

    // Collapsing hides child rows again
    const collapseBtn = findNode(container, (n) => getAttr(n, 'title') === 'Collapse')!
    await act(async () => {
      ;(getProps(collapseBtn)?.onClick as ((e: { stopPropagation: () => void }) => void))({
        stopPropagation: () => {}
      })
    })
    const rowsAfterCollapse = collectNodes(container, (n) => getAttr(n, 'data-file-id') !== undefined)
    expect(rowsAfterCollapse).toHaveLength(4)
    expect(textOf(container)).not.toContain('sub-invoice.pdf')
  })

  it('sorts rows by Name, Size, and Date Modified ascending and descending', async () => {
    const items: NotchFileResult[] = [
      {
        id: 1,
        name: 'item10.txt',
        kind: 'file',
        sizeBytes: 300,
        modified: '2026-06-10T10:00:00.000Z',
        thumbnail: null
      },
      {
        id: 2,
        name: 'item2.txt',
        kind: 'file',
        sizeBytes: 100,
        modified: '2026-06-12T10:00:00.000Z',
        thumbnail: null
      },
      {
        id: 3,
        name: 'FolderA',
        kind: 'folder',
        sizeBytes: null,
        modified: '2026-06-11T10:00:00.000Z',
        thumbnail: null
      }
    ]

    expect(sortGalleryItems(items, { key: 'name', ascending: true }).map((i) => i.name)).toEqual([
      'FolderA',
      'item2.txt',
      'item10.txt'
    ])
    expect(sortGalleryItems(items, { key: 'size', ascending: true }).map((i) => i.name)).toEqual([
      'FolderA',
      'item2.txt',
      'item10.txt'
    ])
    expect(sortGalleryItems(items, { key: 'date', ascending: false }).map((i) => i.name)).toEqual([
      'item2.txt',
      'FolderA',
      'item10.txt'
    ])

    await act(async () => {
      root.render(
        createElement(FilesResultsGallery, {
          results: items,
          resultsLabel: 'Docs — 3 items',
          resultsMeta: { folderName: 'Docs', folderId: null, totalCount: 3 }
        })
      )
    })

    // folderId is null -> no ↗ button
    expect(findNode(container, (n) => getAttr(n, 'title') === 'Open folder')).toBeNull()

    const headerButtons = collectNodes(
      container,
      (n) => tagOf(n) === 'button' && ['Name', 'Size', 'Date Modified'].includes(textOf(n))
    )
    expect(headerButtons).toHaveLength(3)

    // Click Name -> ascending (FolderA, item2.txt, item10.txt)
    await act(async () => {
      ;(getProps(headerButtons[0]!)?.onClick as () => void)()
    })
    let rowIds = collectNodes(container, (n) => getAttr(n, 'data-file-id') !== undefined).map((n) =>
      getAttr(n, 'data-file-id')
    )
    expect(rowIds).toEqual(['3', '2', '1'])

    // Click Name again -> descending
    await act(async () => {
      ;(getProps(headerButtons[0]!)?.onClick as () => void)()
    })
    rowIds = collectNodes(container, (n) => getAttr(n, 'data-file-id') !== undefined).map((n) =>
      getAttr(n, 'data-file-id')
    )
    expect(rowIds).toEqual(['1', '2', '3'])

    // Click Date Modified -> ascending (2026-06-10, 2026-06-11, 2026-06-12)
    await act(async () => {
      ;(getProps(headerButtons[2]!)?.onClick as () => void)()
    })
    rowIds = collectNodes(container, (n) => getAttr(n, 'data-file-id') !== undefined).map((n) =>
      getAttr(n, 'data-file-id')
    )
    expect(rowIds).toEqual(['1', '3', '2'])
  })

  it('displays error banner cleanly when openNotchResult or browseNotchFolder fails', async () => {
    const openNotchResult = vi.fn(async () => ({
      ok: false,
      message: 'Couldn’t find "notes-draft.docx".'
    }))
    const browseNotchFolder = vi.fn(async () => ({
      ok: false,
      message: 'Permission denied for folder.'
    }))
    ;(globalThis.window as unknown as { kestrel: unknown }).kestrel = {
      openNotchResult,
      browseNotchFolder
    }

    await act(async () => {
      root.render(
        createElement(FilesResultsGallery, {
          results: makeSampleItems(),
          resultsLabel: 'Docs — 4 items',
          resultsMeta: { folderName: 'Docs', folderId: 1, totalCount: 4 }
        })
      )
    })

    const rows = collectNodes(container, (n) => getAttr(n, 'data-file-id') !== undefined)
    await act(async () => {
      ;(getProps(rows[2]!)?.onDoubleClick as () => void)()
      await flushMicrotasks()
    })
    expect(textOf(container)).toContain('Couldn’t find "notes-draft.docx".')

    await act(async () => {
      ;(getProps(rows[0]!)?.onDoubleClick as () => void)()
      await flushMicrotasks()
    })
    expect(textOf(container)).toContain('Permission denied for folder.')
    expect(findNode(container, (n) => getAttr(n, 'title') === 'Back')).toBeNull()
  })

  it('preserves navStack, selection, sort, and expanded on progressive thumbnail update, and resets on new root payload', async () => {
    const browseNotchFolder = vi.fn(
      async (): Promise<NotchBrowseFolderResult> => ({
        ok: true,
        resultsLabel: 'Receipts — 1 item',
        resultsMeta: { folderName: 'Receipts', folderId: 2, totalCount: 1 },
        results: [
          {
            id: 50,
            name: 'bill.pdf',
            kind: 'file',
            extension: '.pdf',
            sizeBytes: 900,
            modified: '2026-06-14T10:00:00.000Z',
            thumbnail: null
          }
        ]
      })
    )
    ;(globalThis.window as unknown as { kestrel: unknown }).kestrel = { browseNotchFolder }

    const initial = makeSampleItems()
    const meta: NotchFileResultsMeta = { folderName: 'Voice Desk v2', folderId: 1, totalCount: 4 }

    await act(async () => {
      root.render(
        createElement(FilesResultsGallery, {
          results: initial,
          resultsLabel: 'Voice Desk v2 — 4 items',
          resultsMeta: meta
        })
      )
    })

    // Drill into Receipts
    const rows = collectNodes(container, (n) => getAttr(n, 'data-file-id') !== undefined)
    await act(async () => {
      ;(getProps(rows[0]!)?.onDoubleClick as () => void)()
      await flushMicrotasks()
    })
    expect(findNode(container, (n) => getAttr(n, 'title') === 'Back')).not.toBeNull()

    // Progressive thumbnail enrichment on same root folder/ids -> navStack preserved!
    const enriched = initial.map((item) =>
      item.id === 3 ? { ...item, thumbnail: 'data:image/png;base64,DOCTHUMB' } : item
    )
    await act(async () => {
      root.render(
        createElement(FilesResultsGallery, {
          results: enriched,
          resultsLabel: 'Voice Desk v2 — 4 items',
          resultsMeta: meta
        })
      )
    })
    expect(findNode(container, (n) => getAttr(n, 'title') === 'Back')).not.toBeNull()
    expect(textOf(container)).toContain('Receipts — 1 item')

    // Go back to root -> enriched root thumbnail is visible
    await act(async () => {
      ;(getProps(findNode(container, (n) => getAttr(n, 'title') === 'Back')!)?.onClick as () => void)()
    })
    const docRow = findNode(container, (n) => getAttr(n, 'data-file-id') === '3')!
    expect(getAttr(findNode(docRow, (n) => tagOf(n) === 'img')!, 'src')).toBe('data:image/png;base64,DOCTHUMB')

    // New root payload -> resets navStack and shows new folder
    await act(async () => {
      root.render(
        createElement(FilesResultsGallery, {
          results: [
            {
              id: 200,
              name: 'readme.md',
              kind: 'file',
              extension: '.md',
              sizeBytes: 320,
              modified: '2026-06-15T10:00:00.000Z',
              thumbnail: null
            }
          ],
          resultsLabel: 'Projects — 1 item',
          resultsMeta: { folderName: 'Projects', folderId: 9, totalCount: 1 }
        })
      )
    })
    expect(textOf(container)).toContain('Projects — 1 item')
    expect(textOf(container)).toContain('readme.md')
    expect(findNode(container, (n) => getAttr(n, 'title') === 'Back')).toBeNull()
  })

  it('applies bottom scroll fade maskImage when the list overflows', async () => {
    await act(async () => {
      root.render(
        createElement(FilesResultsGallery, {
          results: makeSampleItems(),
          resultsLabel: 'Docs — 4 items',
          resultsMeta: { folderName: 'Docs', folderId: 1, totalCount: 4 }
        })
      )
    })

    const scrollBox = findNode(container, (n) => hasClass(n, 'voiceos-files-gallery-scroll'))!
    expect((getProps(scrollBox)?.style as Record<string, unknown>).maskImage).toBeUndefined()

    // Simulate overflowing scroll container
    scrollBox._scrollHeight = 420
    scrollBox._clientHeight = 238
    scrollBox._scrollTop = 0
    await act(async () => {
      ;(getProps(scrollBox)?.onScroll as () => void)()
    })

    expect((getProps(scrollBox)?.style as Record<string, unknown>).maskImage).toBe(
      'linear-gradient(to bottom, black calc(100% - 24px), transparent)'
    )
  })
})
