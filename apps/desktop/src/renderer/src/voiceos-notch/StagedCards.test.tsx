// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotchStagedDraft, NotchStagedPrompt } from '../../../shared/types'
import {
  ShotFadePreview,
  ShotPreviewBoundsContext,
  ShotPreviewExtentContext,
  VoiceOsBottomComposer,
  VoiceOsMarkdown,
  VoiceOsPrompt,
  layoutShotPreview,
  moveMarkersToSentenceEnds,
  renderTranscriptWithShotChips,
  splitTranscriptMarkers
} from './markdown'
import {
  NotchCopyButton,
  StagedDraftCard,
  StagedPromptCard,
  StagedPromptShotRail,
  getStagedPromptShotLayout
} from './StagedCards'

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
  checked?: boolean
  style?: Record<string, unknown>
  attributes?: Record<string, string>
  getAttribute?: (name: string) => string | null
  [key: string]: unknown
}

type DocListener = (event: Record<string, unknown>) => void
const docListeners = new Map<string, Set<{ fn: DocListener; capture: boolean }>>()
const winListeners = new Map<string, Set<{ fn: DocListener; capture: boolean }>>()

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void } }
    createElement: (tag: string) => MockDomNode
    createElementNS?: (ns: string, tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
    addEventListener?: (type: string, fn: DocListener, capture?: boolean | AddEventListenerOptions) => void
    removeEventListener?: (type: string, fn: DocListener, capture?: boolean | EventListenerOptions) => void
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

  doc.addEventListener = (type, fn, captureArg) => {
    const capture = typeof captureArg === 'boolean' ? captureArg : Boolean(captureArg?.capture)
    const bucket = docListeners.get(type) ?? new Set()
    bucket.add({ fn, capture })
    docListeners.set(type, bucket)
  }
  doc.removeEventListener = (type, fn, captureArg) => {
    const capture = typeof captureArg === 'boolean' ? captureArg : Boolean(captureArg?.capture)
    const bucket = docListeners.get(type)
    if (!bucket) return
    for (const entry of bucket) {
      if (entry.fn === fn && entry.capture === capture) {
        bucket.delete(entry)
      }
    }
  }

  const patchElProto = (el: MockDomNode): void => {
    const proto = Object.getPrototypeOf(el) as Record<string, unknown>
    if (!proto) return
    if (!proto.getBoundingClientRect) {
      proto.getBoundingClientRect = () => ({
        left: 100,
        top: 40,
        right: 160,
        bottom: 58,
        width: 60,
        height: 18
      })
    }
    proto.focus = vi.fn()
    proto.blur = vi.fn()
    if (!proto.select) proto.select = () => {}
    if (!proto.setSelectionRange) proto.setSelectionRange = () => {}
    if (!Object.getOwnPropertyDescriptor(proto, 'value')) {
      Object.defineProperty(proto, 'value', {
        get() {
          return (this as { _value?: string })._value ?? ''
        },
        set(val: unknown) {
          ;(this as { _value?: string })._value = String(val ?? '')
        },
        configurable: true
      })
    }
    if (!Object.getOwnPropertyDescriptor(proto, 'scrollHeight')) {
      Object.defineProperty(proto, 'scrollHeight', {
        get() {
          return (this as { _scrollHeight?: number })._scrollHeight ?? 150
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
  patchElProto(doc.createElement('textarea'))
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
  if (!win.innerWidth) win.innerWidth = 1024
  if (!win.innerHeight) win.innerHeight = 768
  if (!win.HTMLIFrameElement) win.HTMLIFrameElement = globals.HTMLIFrameElement
  if (!win.SVGElement) win.SVGElement = globals.SVGElement
  if (!win.Element) win.Element = globals.Element
  if (!win.HTMLElement) win.HTMLElement = globals.HTMLElement
  if (!win.Node) win.Node = globals.Node
  win.addEventListener = (type: string, fn: DocListener, captureArg?: boolean | AddEventListenerOptions) => {
    const capture = typeof captureArg === 'boolean' ? captureArg : Boolean(captureArg?.capture)
    const bucket = winListeners.get(type) ?? new Set()
    bucket.add({ fn, capture })
    winListeners.set(type, bucket)
  }
  win.removeEventListener = (type: string, fn: DocListener, captureArg?: boolean | EventListenerOptions) => {
    const capture = typeof captureArg === 'boolean' ? captureArg : Boolean(captureArg?.capture)
    const bucket = winListeners.get(type)
    if (!bucket) return
    for (const entry of bucket) {
      if (entry.fn === fn && entry.capture === capture) {
        bucket.delete(entry)
      }
    }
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
  globals.IS_REACT_ACT_ENVIRONMENT = true
}

setupMockDom()

function dispatchDocumentMouseDown(target: unknown): void {
  const bucket = docListeners.get('mousedown')
  if (!bucket) return
  for (const entry of [...bucket]) {
    entry.fn({ target, preventDefault: () => {}, stopPropagation: () => {} })
  }
}

function dispatchWindowKeyDown(event: Record<string, unknown>): void {
  const bucket = winListeners.get('keydown')
  if (!bucket) return
  for (const entry of [...bucket]) {
    entry.fn(event)
  }
}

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

describe('VoiceOS 0.1.45 transcript shot markers & prompt markdown', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    vi.useFakeTimers()
    docListeners.clear()
    winListeners.clear()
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

  it('splits [img N] and [Screenshot N] markers case-insensitively', () => {
    expect(splitTranscriptMarkers('Check [img 1] and [Screenshot 2] here')).toEqual([
      { type: 'text', text: 'Check ' },
      { type: 'shot', text: '[img 1]', badge: 1 },
      { type: 'text', text: ' and ' },
      { type: 'shot', text: '[Screenshot 2]', badge: 2 },
      { type: 'text', text: ' here' }
    ])
    expect(splitTranscriptMarkers('')).toEqual([{ type: 'text', text: '' }])
  })

  it('moves shot markers monotonically to sentence ends and handles CJK spacing', () => {
    expect(moveMarkersToSentenceEnds('Look at [img 1] this layout. Then fix [Screenshot 2] that!')).toBe(
      'Look at this layout. [img 1] Then fix that! [img 2]'
    )
    expect(moveMarkersToSentenceEnds('Compare [img 1] with [img 2] here.\nNext line')).toBe(
      'Compare with here. [img 1] [img 2]\nNext line'
    )
    expect(moveMarkersToSentenceEnds('看 [img 1] 这个。下一句')).toBe('看这个。 [img 1] 下一句'.replace(/。 \[img 1\] 下一句/, '。 [img 1] 下一句'))
    // Check CJK space collapse between adjacent CJK characters where tag was lifted
    const cjkMoved = moveMarkersToSentenceEnds('看 [img 1] 这个。')
    expect(cjkMoved.startsWith('看这个。')).toBe(true)
    expect(cjkMoved).toContain('[img 1]')
  })

  it('renders TranscriptShotChip and opens ShotFadePreview portal only when thumb is present', async () => {
    const thumb = 'data:image/png;base64,iVBORw0KGgo='
    await act(async () => {
      root.render(
        createElement(
          'div',
          null,
          renderTranscriptWithShotChips('Check [img 1] this screen. Compare [Screenshot 2] that.', {
            1: thumb
          })
        )
      )
    })

    const chips = collectNodes(container, (n) => hasClass(n, 'agent-notch-prompt-image-ref'))
    expect(chips).toHaveLength(2)
    expect(getAttr(chips[0], 'role')).toBe('button')
    expect(getAttr(chips[0], 'aria-label')).toBe('Screenshot 1')
    expect(getAttr(chips[1], 'role')).toBe('img')
    expect(getAttr(chips[1], 'aria-label')).toBe('Screenshot 2')

    // Hovering chip 2 without thumb does NOT open a portal preview
    await act(async () => {
      ;(getProps(chips[1])?.onMouseEnter as (() => void) | undefined)?.()
    })
    const docBody = (globalThis.document as unknown as { body: MockDomNode }).body
    expect(findNode(docBody, (n) => tagOf(n) === 'img')).toBeNull()

    // Hovering chip 1 with thumb opens ShotFadePreview portal in document.body with pointerEvents: 'none'
    await act(async () => {
      ;(getProps(chips[0])?.onMouseEnter as (() => void) | undefined)?.()
    })
    const previewImg = findNode(docBody, (n) => tagOf(n) === 'img')
    expect(previewImg).not.toBeNull()
    expect(getAttr(previewImg!, 'src')).toBe(thumb)
    const portalBox = findNode(docBody, (n) => {
      const style = getProps(n)?.style as Record<string, unknown> | undefined
      return style?.position === 'fixed' && style?.pointerEvents === 'none'
    })
    expect(portalBox).not.toBeNull()
    const portalStyle = getProps(portalBox!)?.style as Record<string, unknown>
    expect(Number(portalStyle.width)).toBeLessThanOrEqual(360)
    expect(Number(portalStyle.height)).toBeLessThanOrEqual(300)

    // Mouse leave hides portal after fade timer
    await act(async () => {
      ;(getProps(chips[0])?.onMouseLeave as (() => void) | undefined)?.()
    })
    await act(async () => {
      vi.advanceTimersByTime(350)
    })
    expect(findNode(docBody, (n) => tagOf(n) === 'img')).toBeNull()
  })

  it('VoiceOsPrompt renders shot chips when markers exist and plain text in .vos-prompt-reveal otherwise', async () => {
    const thumb = 'data:image/png;base64,AAA'
    await act(async () => {
      root.render(
        createElement(VoiceOsPrompt, {
          text: 'Fix [img 1] this bug.',
          gestureShotThumbs: { 1: thumb }
        })
      )
    })

    const chip = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-image-ref'))
    expect(chip).not.toBeNull()
    expect(getAttr(chip!, 'aria-label')).toBe('Screenshot 1')

    // Without shot tags, renders plain text inside .vos-prompt-reveal without <p> margin wrapper
    await act(async () => {
      root.render(
        createElement(VoiceOsPrompt, {
          text: 'Plain prompt text',
          gestureShotThumbs: { 1: thumb }
        })
      )
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-image-ref'))).toBeNull()
    const reveal = findNode(container, (n) => hasClass(n, 'vos-prompt-reveal'))
    expect(reveal).not.toBeNull()
    expect(textOf(reveal!)).toBe('Plain prompt text')
    expect(findNode(container, (n) => tagOf(n) === 'p')).toBeNull()
  })

  it('VoiceOsPrompt clamps >2 line overflow, toggles expansion on click, enters edit from pencil, and clamps inline editor height 54-94px', async () => {
    const onStartEdit = vi.fn()
    const onCancelEdit = vi.fn()
    const onSubmitEdit = vi.fn()

    await act(async () => {
      root.render(
        createElement(VoiceOsPrompt, {
          text: 'Line 1\nLine 2\nLine 3',
          onStartEdit,
          onCancelEdit,
          onSubmitEdit
        })
      )
    })

    const outerCard = findNode(container, (n) => typeof getProps(n)?.onClick === 'function' && hasClass(n, 'agent-notch-card-present'))!
    expect(getAttr(outerCard, 'aria-expanded')).toBe('false')
    const collapsedInner = findNode(container, (n) => hasClass(n, 'agent-notch-transcript-collapsed'))
    expect(collapsedInner).not.toBeNull()
    expect((getProps(collapsedInner!)?.style as Record<string, unknown>).maxHeight).toBe(62)

    // Clicking overflowing card expands it instead of editing
    await act(async () => {
      ;(getProps(outerCard)?.onClick as (() => void) | undefined)?.()
    })
    expect(onStartEdit).not.toHaveBeenCalled()
    expect(getAttr(outerCard, 'aria-expanded')).toBe('true')
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-transcript-collapsed'))).toBeNull()

    // Clicking pencil button enters edit mode
    const pencilBtn = findNode(container, (n) => getAttr(n, 'aria-label') === 'Edit message')!
    const pencilStyle = getProps(pencilBtn)?.style as Record<string, unknown>
    expect(pencilStyle.top).toBe(16)
    expect(pencilStyle.right).toBe(10)
    expect(pencilStyle.background).toBe('rgba(28, 28, 32, 0.92)')
    await act(async () => {
      ;(getProps(pencilBtn)?.onClick as ((e: { stopPropagation: () => void }) => void) | undefined)?.({
        stopPropagation: () => {}
      })
    })
    expect(onStartEdit).toHaveBeenCalledTimes(1)

    // Inline edit mode: outer padding 0, transparent textarea with padding 16px 16px, boxHeightPx 54..94
    await act(async () => {
      root.render(
        createElement(VoiceOsPrompt, {
          text: 'Line 1\nLine 2\nLine 3\nLine 4',
          isEditing: true,
          onStartEdit,
          onCancelEdit,
          onSubmitEdit
        })
      )
    })
    const editOuter = findNode(container, (n) => hasClass(n, 'agent-notch-card-present'))!
    expect((getProps(editOuter)?.style as Record<string, unknown>).padding).toBe(0)
    const editTextarea = findNode(container, (n) => hasClass(n, 'agent-notch-composer-input'))!
    const editTaStyle = getProps(editTextarea)?.style as Record<string, unknown>
    expect(editTaStyle.background).toBe('transparent')
    expect(editTaStyle.padding).toBe('16px 16px')
    expect(Number(editTaStyle.height)).toBeGreaterThanOrEqual(54)
    expect(Number(editTaStyle.height)).toBeLessThanOrEqual(94)

    await act(async () => {
      ;(getProps(editTextarea)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        key: 'Escape',
        preventDefault: () => {},
        stopPropagation: () => {}
      })
    })
    expect(onCancelEdit).toHaveBeenCalledTimes(1)
  })

  it('VoiceOsBottomComposer formats keycaps, hides overlay when draft has text, submits on Enter, and cancels on Escape', async () => {
    const onDraftChange = vi.fn()
    const onSubmit = vi.fn()
    const onCancelFocus = vi.fn()

    await act(async () => {
      root.render(
        createElement(VoiceOsBottomComposer, {
          keys: ['Ctrl', 'Space'],
          draft: '',
          isRestoring: true,
          onDraftChange,
          onSubmit,
          onCancelFocus
        })
      )
    })

    const wrapper = findNode(container, (n) => hasClass(n, 'agent-notch-composer'))!
    expect(hasClass(wrapper, 'is-restoring')).toBe(true)
    const keycaps = collectNodes(container, (n) => hasClass(n, 'agent-notch-keycap'))
    expect(keycaps.map((k) => textOf(k))).toEqual(['control', 'space'])
    expect(textOf(wrapper)).toContain('Type or hold')
    expect(textOf(wrapper)).toContain('to speak')

    // With non-empty draft, overlay disappears and textarea grows up to 3 lines (38/60/82)
    await act(async () => {
      root.render(
        createElement(VoiceOsBottomComposer, {
          keys: ['Ctrl', 'Space'],
          draft: 'line 1\nline 2',
          onDraftChange,
          onSubmit,
          onCancelFocus
        })
      )
    })
    expect(collectNodes(container, (n) => hasClass(n, 'agent-notch-keycap'))).toHaveLength(0)

    const textarea = findNode(container, (n) => hasClass(n, 'agent-notch-composer-input'))!
    await act(async () => {
      ;(getProps(textarea)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        key: 'Enter',
        shiftKey: false,
        preventDefault: () => {}
      })
    })
    expect(onSubmit).toHaveBeenCalledWith('line 1\nline 2')

    await act(async () => {
      ;(getProps(textarea)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        key: 'Escape',
        preventDefault: () => {},
        stopPropagation: () => {},
        currentTarget: textarea
      })
    })
    expect(onCancelFocus).toHaveBeenCalledTimes(1)
  })

  it('VoiceOsMarkdown variant="prompt" avoids conflicting inline styles, renders inline shot refs in p/li/h1-h3, and supports task checkboxes', async () => {
    const md = [
      '# Title [img 1]',
      '',
      'Inspect [Screenshot 2] and `[img 9]` code.',
      '',
      '- [x] Checked item [img 3]',
      '- [ ] Unchecked item'
    ].join('\n')

    await act(async () => {
      root.render(createElement(VoiceOsMarkdown, { text: md, variant: 'prompt' }))
    })

    const h1 = findNode(container, (n) => tagOf(n) === 'h1')
    expect(h1).not.toBeNull()
    expect(getProps(h1!)?.style).toBeUndefined()

    const p = findNode(container, (n) => tagOf(n) === 'p')
    expect(p).not.toBeNull()
    expect(getProps(p!)?.style).toBeUndefined()

    // Inline shot refs inside h1, p, li (but NOT inside backtick code `[img 9]`)
    const refs = collectNodes(container, (n) => hasClass(n, 'agent-notch-prompt-image-ref'))
    expect(refs.map((r) => textOf(r))).toEqual(['1', '2', '3'])
    const code = findNode(container, (n) => tagOf(n) === 'code')
    expect(textOf(code!)).toBe('[img 9]')

    // Task checkboxes
    const checkboxes = collectNodes(
      container,
      (n) => tagOf(n) === 'input' && getAttr(n, 'type') === 'checkbox'
    )
    expect(checkboxes).toHaveLength(2)
    expect(getProps(checkboxes[0])?.checked).toBe(true)
    expect(getProps(checkboxes[1])?.checked).toBe(false)
  })
})

describe('StagedCards: NotchCopyButton, StagedDraftCard, StagedPromptCard', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    vi.useFakeTimers()
    docListeners.clear()
    winListeners.clear()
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

  it('NotchCopyButton shows Copy to Clipboard, Copied, and busyLabel states', async () => {
    const onClick = vi.fn()
    await act(async () => {
      root.render(createElement(NotchCopyButton, { isCopied: false, onClick }))
    })
    const btn = findNode(container, (n) => hasClass(n, 'agent-notch-copy-btn'))!
    expect(hasClass(btn, 'agent-notch-copy-btn-copied')).toBe(false)
    expect(textOf(btn)).toBe('Copy to Clipboard')

    await act(async () => {
      root.render(createElement(NotchCopyButton, { isCopied: true, onClick }))
    })
    expect(hasClass(btn, 'agent-notch-copy-btn-copied')).toBe(true)
    expect(textOf(btn)).toBe('Copied')
    expect(findNode(btn, (n) => hasClass(n, 'agent-notch-copy-check'))).not.toBeNull()

    await act(async () => {
      root.render(
        createElement(NotchCopyButton, { isCopied: false, disabled: true, busyLabel: 'Updating…', onClick })
      )
    })
    expect(hasClass(btn, 'agent-notch-copy-btn-copied')).toBe(true)
    expect(textOf(btn)).toBe('Updating…')
  })

  it('StagedDraftCard auto-copies when editing, handles updating state, edits, focus, Escape, and Enter', async () => {
    const onCopy = vi.fn()
    const onRequestKeyboardFocus = vi.fn()
    const draft: NotchStagedDraft = {
      draftId: 'draft-1',
      text: 'Sounds good, see you at 3.',
      status: 'editing'
    }

    await act(async () => {
      root.render(
        createElement(StagedDraftCard, {
          draft,
          maxHeight: 340,
          onCopy,
          onRequestKeyboardFocus
        })
      )
    })

    expect(onCopy).toHaveBeenCalledTimes(1)
    expect(onCopy).toHaveBeenCalledWith('draft-1', 'Sounds good, see you at 3.')
    expect(textOf(findNode(container, (n) => hasClass(n, 'agent-notch-draft-title'))!)).toBe('Reply drafted')
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-draft-title-rule'))).not.toBeNull()
    expect(textOf(findNode(container, (n) => hasClass(n, 'agent-notch-copy-btn'))!)).toBe('Copied')

    const textarea = findNode(container, (n) => hasClass(n, 'agent-notch-draft-input'))!
    const taStyle = getProps(textarea)?.style as Record<string, unknown>
    expect(taStyle.minHeight).toBe(150)
    expect(taStyle.maxHeight).toBe(288) // 340 - 52

    // Focus / mousedown requests keyboard focus
    await act(async () => {
      ;(getProps(textarea)?.onFocus as (() => void) | undefined)?.()
    })
    expect(onRequestKeyboardFocus).toHaveBeenCalledWith(true)

    // Enter does NOT preventDefault (inserts newline)
    const enterPrevent = vi.fn()
    await act(async () => {
      ;(getProps(textarea)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        key: 'Enter',
        preventDefault: enterPrevent,
        stopPropagation: vi.fn(),
        currentTarget: textarea
      })
    })
    expect(enterPrevent).not.toHaveBeenCalled()

    // Editing text flips Copied -> Copy to Clipboard, then clicking copy copies new text
    await act(async () => {
      ;(getProps(textarea)?.onChange as ((e: { target: { value: string } }) => void) | undefined)?.({
        target: { value: 'Updated reply' }
      })
    })
    expect(textOf(findNode(container, (n) => hasClass(n, 'agent-notch-copy-btn'))!)).toBe('Copy to Clipboard')

    await act(async () => {
      ;(getProps(findNode(container, (n) => hasClass(n, 'agent-notch-copy-btn'))!)?.onClick as () => void)()
    })
    expect(onCopy).toHaveBeenLastCalledWith('draft-1', 'Updated reply')
    expect(textOf(findNode(container, (n) => hasClass(n, 'agent-notch-copy-btn'))!)).toBe('Copied')

    // Escape blurs and releases focus without submitting
    const escStop = vi.fn()
    const blurSpy = vi.fn()
    ;(textarea as unknown as { blur: () => void }).blur = blurSpy
    await act(async () => {
      ;(getProps(textarea)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        key: 'Escape',
        preventDefault: vi.fn(),
        stopPropagation: escStop,
        currentTarget: textarea
      })
    })
    expect(escStop).toHaveBeenCalled()
    expect(blurSpy).toHaveBeenCalled()
    expect(onRequestKeyboardFocus).toHaveBeenLastCalledWith(false)

    // Updating state disables editing and shows Updating… without auto-copying
    onCopy.mockClear()
    await act(async () => {
      root.render(
        createElement(StagedDraftCard, {
          draft: { draftId: 'draft-2', text: 'Working...', status: 'updating' },
          maxHeight: 340,
          onCopy,
          onRequestKeyboardFocus
        })
      )
    })
    expect(onCopy).not.toHaveBeenCalled()
    expect(getProps(findNode(container, (n) => hasClass(n, 'agent-notch-draft-input'))!)?.disabled).toBe(true)
    expect(textOf(findNode(container, (n) => hasClass(n, 'agent-notch-copy-btn'))!)).toBe('Updating…')
  })

  it('getStagedPromptShotLayout and StagedPromptShotRail compute solo/pair/strip layouts and tiles', async () => {
    expect(getStagedPromptShotLayout(1, 200)).toEqual({ kind: 'solo', tileHeight: 112 })
    expect(getStagedPromptShotLayout(2, 200)).toEqual({ kind: 'pair', tileHeight: 98 })
    expect(getStagedPromptShotLayout(4, 200)).toEqual({ kind: 'strip', tileHeight: 86 })
    expect(getStagedPromptShotLayout(1, 50)).toEqual({ kind: 'solo', tileHeight: 64 })
    expect(getStagedPromptShotLayout(1, 90)).toEqual({ kind: 'solo', tileHeight: 90 })

    await act(async () => {
      root.render(
        createElement(StagedPromptShotRail, {
          shots: [
            { badge: 1, thumb: 'data:image/png;base64,1' },
            { badge: 2, thumb: 'data:image/png;base64,2' }
          ],
          availableHeight: 120
        })
      )
    })

    const gallery = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-gallery--pair'))
    expect(gallery).not.toBeNull()
    expect((getProps(gallery!)?.style as Record<string, unknown>)['--agent-notch-prompt-shot-height']).toBe('98px')
    const tiles = collectNodes(container, (n) => hasClass(n, 'agent-notch-prompt-shot'))
    expect(tiles).toHaveLength(2)
    expect(getAttr(tiles[0], 'aria-label')).toBe('Screenshot 1')
    expect(findNode(tiles[0], (n) => hasClass(n, 'agent-notch-prompt-shot-backdrop'))).not.toBeNull()
    expect(findNode(tiles[0], (n) => hasClass(n, 'agent-notch-prompt-shot-image'))).not.toBeNull()
    const badge = findNode(tiles[0], (n) => hasClass(n, 'agent-notch-prompt-shot-badge'))!
    expect(hasClass(badge, 'agent-notch-prompt-image-ref')).toBe(true)
    expect(textOf(badge)).toBe('1')
  })

  it('StagedPromptCard auto-copies, renders markdown preview, toggles edit mode, handles Escape/Enter/outside clicks, and copies edits', async () => {
    const onCopy = vi.fn()
    const onRequestKeyboardFocus = vi.fn()
    const prompt: NotchStagedPrompt = {
      promptId: 'prompt-1',
      text: 'Fix [img 1] alignment',
      shots: [{ badge: 1, thumb: 'data:image/png;base64,AAA' }]
    }

    await act(async () => {
      root.render(
        createElement(StagedPromptCard, {
          prompt,
          maxHeight: 340,
          onCopy,
          onRequestKeyboardFocus
        })
      )
    })

    expect(onCopy).toHaveBeenCalledTimes(1)
    expect(onCopy).toHaveBeenCalledWith('prompt-1', 'Fix [img 1] alignment')
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-markdown'))).not.toBeNull()
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))).toBeNull()

    // Clicking .agent-notch-prompt-content enters edit mode and focuses textarea
    const contentBox = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-content'))!
    await act(async () => {
      ;(getProps(contentBox)?.onClick as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: vi.fn(),
        preventDefault: vi.fn()
      })
    })
    expect(onRequestKeyboardFocus).toHaveBeenCalledWith(true)
    const textarea = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))
    expect(textarea).not.toBeNull()
    expect((textarea as unknown as { focus: ReturnType<typeof vi.fn> }).focus).toHaveBeenCalled()

    // Clicking inside copy button does NOT exit via outside-click listener; clicking copy copies value and exits edit mode
    const copyBtn = findNode(container, (n) => hasClass(n, 'agent-notch-copy-btn'))!
    await act(async () => {
      ;(getProps(textarea!)?.onChange as ((e: { currentTarget: { value: string } }) => void) | undefined)?.({
        currentTarget: { value: 'Fix [img 1] alignment and spacing' }
      })
    })
    await act(async () => {
      dispatchDocumentMouseDown(copyBtn)
    })
    // Still in edit mode before copy button onClick runs
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))).not.toBeNull()

    await act(async () => {
      ;(getProps(copyBtn)?.onClick as () => void)()
    })
    expect(onCopy).toHaveBeenLastCalledWith('prompt-1', 'Fix [img 1] alignment and spacing')
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))).toBeNull()

    // Re-enter edit mode and test Enter + Escape
    await act(async () => {
      ;(getProps(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-content'))!)?.onClick as (e: Record<string, unknown>) => void)({
        stopPropagation: vi.fn(),
        preventDefault: vi.fn()
      })
    })
    const ta2 = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))!
    const enterPrevent = vi.fn()
    await act(async () => {
      ;(getProps(ta2)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        key: 'Enter',
        preventDefault: enterPrevent,
        stopPropagation: vi.fn()
      })
    })
    expect(enterPrevent).not.toHaveBeenCalled()

    const escStop = vi.fn()
    await act(async () => {
      ;(getProps(ta2)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        key: 'Escape',
        preventDefault: vi.fn(),
        stopPropagation: escStop
      })
    })
    expect(escStop).toHaveBeenCalled()
    expect(onRequestKeyboardFocus).toHaveBeenLastCalledWith(false)
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))).toBeNull()

    // Re-enter edit mode and test capture-phase outside click exits edit mode
    await act(async () => {
      ;(getProps(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-content'))!)?.onClick as (e: Record<string, unknown>) => void)({
        stopPropagation: vi.fn(),
        preventDefault: vi.fn()
      })
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))).not.toBeNull()
    await act(async () => {
      dispatchDocumentMouseDown((globalThis.document as unknown as { createElement: (t: string) => MockDomNode }).createElement('div'))
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))).toBeNull()

    // New promptId auto-copies and resets editing
    await act(async () => {
      root.render(
        createElement(StagedPromptCard, {
          prompt: { promptId: 'prompt-2', text: 'Next prompt', shots: [] },
          maxHeight: 340,
          onCopy,
          onRequestKeyboardFocus
        })
      )
    })
    expect(onCopy).toHaveBeenLastCalledWith('prompt-2', 'Next prompt')
  })

  it('supports hover and click-to-pin on TranscriptShotChip without triggering VoiceOsPrompt edit or expand, and keeps thumb=null non-interactive', async () => {
    const thumb = 'data:image/png;base64,PINCHIP'
    const onStartEdit = vi.fn()
    const docBody = (globalThis.document as unknown as { body: MockDomNode }).body

    await act(async () => {
      root.render(
        createElement(VoiceOsPrompt, {
          text: 'Inspect [img 1] and [img 2].',
          gestureShotThumbs: { 1: thumb },
          onStartEdit
        })
      )
    })

    const chips = collectNodes(container, (n) => hasClass(n, 'agent-notch-prompt-image-ref'))
    expect(chips).toHaveLength(2)
    const chipWithThumb = chips[0]
    const chipWithoutThumb = chips[1]

    expect(getAttr(chipWithThumb, 'role')).toBe('button')
    expect(getAttr(chipWithThumb, 'tabIndex')).toBe('0')
    expect(getAttr(chipWithThumb, 'aria-expanded')).toBe('false')
    expect((getProps(chipWithThumb)?.style as Record<string, unknown>).cursor).toBe('pointer')

    expect(getAttr(chipWithoutThumb, 'role')).toBe('img')
    expect(getAttr(chipWithoutThumb, 'tabIndex')).toBeUndefined()
    expect(getAttr(chipWithoutThumb, 'aria-expanded')).toBeUndefined()
    expect((getProps(chipWithoutThumb)?.style as Record<string, unknown>).cursor).toBeUndefined()

    // Click pins preview and stops propagation (does NOT trigger onStartEdit)
    const clickStop = vi.fn()
    const mouseDownStop = vi.fn()
    const mouseDownPrevent = vi.fn()
    await act(async () => {
      ;(getProps(chipWithThumb)?.onMouseDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: mouseDownStop,
        preventDefault: mouseDownPrevent
      })
      ;(getProps(chipWithThumb)?.onClick as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: clickStop
      })
    })
    expect(mouseDownStop).toHaveBeenCalled()
    expect(mouseDownPrevent).toHaveBeenCalled()
    expect(clickStop).toHaveBeenCalled()
    expect(onStartEdit).not.toHaveBeenCalled()
    expect(getAttr(chipWithThumb, 'aria-expanded')).toBe('true')

    const findPreviewBox = () =>
      findNode(docBody, (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.position === 'fixed')
    expect(findPreviewBox()).not.toBeNull()
    expect((getProps(findPreviewBox()!)?.style as Record<string, unknown>).pointerEvents).toBe('auto')

    // Mouse leave keeps pinned preview open
    await act(async () => {
      ;(getProps(chipWithThumb)?.onMouseLeave as (() => void) | undefined)?.()
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(findPreviewBox()).not.toBeNull()

    // Clicking inside the pinned preview card does NOT dismiss it
    await act(async () => {
      dispatchDocumentMouseDown(findPreviewBox())
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(findPreviewBox()).not.toBeNull()

    // Clicking outside chip AND preview dismisses pinned preview
    await act(async () => {
      const outside = (globalThis.document as unknown as { createElement: (t: string) => MockDomNode }).createElement('div')
      dispatchDocumentMouseDown(outside)
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(findPreviewBox()).toBeNull()
    expect(getAttr(chipWithThumb, 'aria-expanded')).toBe('false')

    // Enter and Space toggle pinned preview; Escape closes it and stops propagation
    const enterStop = vi.fn()
    const enterPrevent = vi.fn()
    await act(async () => {
      ;(getProps(chipWithThumb)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        key: 'Enter',
        stopPropagation: enterStop,
        preventDefault: enterPrevent
      })
    })
    expect(enterStop).toHaveBeenCalled()
    expect(enterPrevent).toHaveBeenCalled()
    expect(findPreviewBox()).not.toBeNull()

    const escStop = vi.fn()
    const escPrevent = vi.fn()
    await act(async () => {
      dispatchWindowKeyDown({
        key: 'Escape',
        stopPropagation: escStop,
        preventDefault: escPrevent
      })
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(escStop).toHaveBeenCalled()
    expect(escPrevent).toHaveBeenCalled()
    expect(findPreviewBox()).toBeNull()

    await act(async () => {
      ;(getProps(chipWithThumb)?.onKeyDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        key: ' ',
        stopPropagation: vi.fn(),
        preventDefault: vi.fn()
      })
    })
    expect(findPreviewBox()).not.toBeNull()

    // Re-clicking pinned chip dismisses it
    await act(async () => {
      ;(getProps(chipWithThumb)?.onClick as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: vi.fn()
      })
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(findPreviewBox()).toBeNull()

    // Clicking thumb-less chip does not stop propagation and bubbles to parent VoiceOsPrompt click handler
    const withoutThumbStop = vi.fn()
    await act(async () => {
      const promptOuter = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-pill'))!
      expect(getAttr(promptOuter, 'aria-expanded')).toBe('false')
      ;(getProps(chipWithoutThumb)?.onClick as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: withoutThumbStop
      })
      ;(getProps(promptOuter)?.onClick as (() => void) | undefined)?.()
      expect(withoutThumbStop).not.toHaveBeenCalled()
    })
    expect(getAttr(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-pill'))!, 'aria-expanded')).toBe('true')
  })

  it('uses ShotPreviewBoundsContext and ShotPreviewExtentContext to avoid clipping below in short windows and reports null on hide/unmount/above', async () => {
    const win = globalThis.window as unknown as { innerWidth: number; innerHeight: number }
    const prevHeight = win.innerHeight
    win.innerHeight = 300
    try {
      const ratio = 300 / 360
      const laidOut = layoutShotPreview(
        { centerX: 110, top: 40, bottom: 58 },
        'data:image/png;base64,AAA',
        ratio,
        true,
        { width: 720, height: 300 },
        { left: 150, right: 550 }
      )
      expect(laidOut.below).toBe(true)
      expect(laidOut.left).toBe(158)
      expect(laidOut.width).toBe(360)
      expect(laidOut.height).toBe(300)
      expect(laidOut.top).toBe(65)
      expect(laidOut.growTo).toBe(365)

      const aboveLayout = layoutShotPreview(
        { centerX: 300, top: 400, bottom: 420 },
        'data:image/png;base64,AAA',
        ratio,
        true,
        { width: 720, height: 300 },
        { left: 150, right: 550, bottom: 450 }
      )
      expect(aboveLayout.below).toBe(false)
      expect(aboveLayout.growTo).toBeNull()

      const reportExtent = vi.fn()
      const getBounds = () => ({ left: 150, right: 550 })
      const thumb = 'data:image/png;base64,EXTENT'
      const anchor = { centerX: 110, top: 40, bottom: 58 }

      await act(async () => {
        root.render(
          createElement(
            ShotPreviewBoundsContext.Provider,
            { value: getBounds },
            createElement(
              ShotPreviewExtentContext.Provider,
              { value: reportExtent },
              createElement(ShotFadePreview, { thumb, anchor })
            )
          )
        )
      })
      const docBody = (globalThis.document as unknown as { body: MockDomNode }).body
      const box = findNode(docBody, (n) => (getProps(n)?.style as Record<string, unknown> | undefined)?.position === 'fixed')!
      const style = getProps(box)?.style as Record<string, unknown>
      expect(style.left).toBe(158)
      expect(style.height).toBe(300)
      expect(reportExtent).toHaveBeenLastCalledWith(expect.any(String), 365)

      // Hide reports null
      await act(async () => {
        root.render(
          createElement(
            ShotPreviewBoundsContext.Provider,
            { value: getBounds },
            createElement(
              ShotPreviewExtentContext.Provider,
              { value: reportExtent },
              createElement(ShotFadePreview, { thumb, anchor: null })
            )
          )
        )
      })
      expect(reportExtent).toHaveBeenLastCalledWith(expect.any(String), null)
    } finally {
      win.innerHeight = prevHeight
    }
  })

  it('StagedPromptCard wires hover and click-to-pin preview on inline [img N] chips and ShotTile using prompt.shots without entering edit mode', async () => {
    const thumb = 'data:image/png;base64,STAGEDTHUMB'
    const docBody = (globalThis.document as unknown as { body: MockDomNode }).body
    const prompt: NotchStagedPrompt = {
      promptId: 'prompt-preview-1',
      text: 'Fix [img 1] spacing',
      shots: [{ badge: 1, thumb }]
    }

    await act(async () => {
      root.render(
        createElement(StagedPromptCard, {
          prompt,
          maxHeight: 340,
          onCopy: vi.fn(),
          onRequestKeyboardFocus: vi.fn()
        })
      )
    })

    const inlineChip = findNode(
      findNode(container, (n) => hasClass(n, 'agent-notch-prompt-markdown'))!,
      (n) => hasClass(n, 'agent-notch-prompt-image-ref')
    )!
    expect(getAttr(inlineChip, 'role')).toBe('button')

    // Click inline [img 1] pins preview WITHOUT entering edit mode
    await act(async () => {
      ;(getProps(inlineChip)?.onMouseDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: vi.fn(),
        preventDefault: vi.fn()
      })
      ;(getProps(inlineChip)?.onClick as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: vi.fn()
      })
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))).toBeNull()
    const findPreviewImg = () =>
      findNode(
        docBody,
        (n) => tagOf(n) === 'img' && getAttr(n, 'src') === thumb && !hasClass(n, 'agent-notch-prompt-shot-image') && !hasClass(n, 'agent-notch-prompt-shot-backdrop')
      )
    expect(findPreviewImg()).not.toBeNull()

    // Dismiss inline preview via Escape
    await act(async () => {
      dispatchWindowKeyDown({
        key: 'Escape',
        stopPropagation: vi.fn(),
        preventDefault: vi.fn()
      })
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(findPreviewImg()).toBeNull()

    // ShotTile hover shows preview and click pins preview without entering edit mode
    const shotTile = findNode(container, (n) => hasClass(n, 'agent-notch-prompt-shot'))!
    expect(getAttr(shotTile, 'role')).toBe('button')
    await act(async () => {
      ;(getProps(shotTile)?.onMouseEnter as (() => void) | undefined)?.()
    })
    expect(findPreviewImg()).not.toBeNull()
    await act(async () => {
      ;(getProps(shotTile)?.onMouseLeave as (() => void) | undefined)?.()
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(findPreviewImg()).toBeNull()

    await act(async () => {
      ;(getProps(shotTile)?.onMouseDown as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: vi.fn(),
        preventDefault: vi.fn()
      })
      ;(getProps(shotTile)?.onClick as ((e: Record<string, unknown>) => void) | undefined)?.({
        stopPropagation: vi.fn()
      })
    })
    await act(async () => {
      ;(getProps(shotTile)?.onMouseLeave as (() => void) | undefined)?.()
    })
    await act(async () => {
      vi.advanceTimersByTime(400)
    })
    expect(findNode(container, (n) => hasClass(n, 'agent-notch-prompt-textarea'))).toBeNull()
    expect(findPreviewImg()).not.toBeNull()
  })
})
