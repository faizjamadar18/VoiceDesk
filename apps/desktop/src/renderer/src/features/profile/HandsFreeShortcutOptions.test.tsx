// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HandsFreeShortcutOptions } from './HandsFreeShortcutOptions'

interface MockDomNode {
  childNodes?: MockDomNode[]
  nodeName?: string
  tagName?: string
  textContent?: string
  data?: string
  className?: string
  disabled?: boolean
  checked?: boolean
  style?: Record<string, unknown>
  attributes?: Record<string, string>
  getAttribute?: (name: string) => string | null
  [key: string]: unknown
}

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void } }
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

  ;(globalThis as unknown as { document: unknown }).document = minDocument
  if (typeof globalThis.window === 'undefined') {
    ;(globalThis as unknown as { window: unknown }).window = {
      document: minDocument,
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
      setTimeout(() => cb(Date.now()), 0) as unknown as number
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

function isTag(node: MockDomNode, tag: string): boolean {
  const name = (node.tagName || node.nodeName || '').toLowerCase()
  return name === tag.toLowerCase()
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

function getClassString(node: MockDomNode): string {
  const propClass = typeof node.className === 'string' ? node.className : ''
  const attrClass = getAttr(node, 'class') ?? ''
  const reactClass = getAttr(node, 'className') ?? ''
  return [propClass, attrClass, reactClass].join(' ')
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

async function clickButton(button: MockDomNode): Promise<void> {
  const onClick = getProps(button)?.onClick as
    | ((e: { stopPropagation: () => void; preventDefault: () => void }) => void | Promise<void>)
    | undefined
  if (!onClick) {
    throw new Error(`Button "${getText(button)}" has no onClick handler`)
  }
  await act(async () => {
    await onClick({ stopPropagation: () => {}, preventDefault: () => {} })
  })
}

async function toggleSwitch(switchNode: MockDomNode, nextChecked: boolean): Promise<void> {
  const onChange = getProps(switchNode)?.onChange as
    | ((e: { target: { checked: boolean } }) => void)
    | undefined
  if (!onChange) {
    throw new Error('Switch input has no onChange handler')
  }
  await act(async () => {
    onChange({ target: { checked: nextChecked } })
  })
}

describe('HandsFreeShortcutOptions', () => {
  let container: MockDomNode
  let root: Root | null = null

  const doc = minDocument as unknown as {
    body: MockDomNode & {
      appendChild: (n: MockDomNode) => void
      removeChild: (n: MockDomNode) => void
    }
    createElement: (tag: string) => MockDomNode
  }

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
    while (doc.body.childNodes && doc.body.childNodes.length > 0) {
      doc.body.removeChild(doc.body.childNodes[0])
    }
  })

  it('renders both double-tap and press-once rows for Dictation with 35px keycaps and switch metadata', async () => {
    const onDoubleTapChange = vi.fn()
    const onChangeHandsFree = vi.fn()

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(HandsFreeShortcutOptions, {
          shortcuts: [
            ['control-left', 'shift-left'],
            ['control-left', 'space']
          ],
          handsFreeKeys: ['control-left', 'shift-left', 'space'],
          doubleTapLabel: 'Double tap',
          usesShortcutLabel: 'Uses your Dictation shortcut',
          doubleTapEnabled: true,
          doubleTapToggleLabel: 'Hands-Free Dictation: Double tap',
          onDoubleTapChange,
          pressOnceLabel: 'Press once',
          changeLabel: 'Change',
          pressedKeys: ['control-left'],
          isDarkMode: true,
          onChangeHandsFree
        })
      )
    })

    const outer = container.childNodes?.[0]
    expect(outer).toBeDefined()
    expect(getClassString(outer!)).toContain('w-[320px]')

    const doubleTapRow = findAllNodes(
      container,
      (n) => getAttr(n, 'data-hands-free-option') === 'double-tap'
    )[0]
    expect(doubleTapRow).toBeDefined()
    expect(getText(doubleTapRow)).toContain('Double tap')
    expect(getText(doubleTapRow)).toContain('Uses your Dictation shortcut')

    const shortcutGroups = findAllNodes(doubleTapRow!, (n) => Boolean(getAttr(n, 'data-shortcut-keys')))
    expect(shortcutGroups.map((n) => getAttr(n, 'data-shortcut-keys'))).toEqual([
      'control-left+shift-left',
      'control-left+space'
    ])

    // Every rendered keycap uses 35px x 35px
    const sizedTiles = findAllNodes(
      doubleTapRow!,
      (n) => n.style?.width === '35px' && n.style?.height === '35px'
    )
    expect(sizedTiles).toHaveLength(4)

    // Matching pressedKeys highlights keys when doubleTapEnabled is true
    expect(
      findAllNodes(doubleTapRow!, (n) => getClassString(n).includes('bg-blue-500/30')).length
    ).toBe(2)

    const switchInput = findAllNodes(
      doubleTapRow!,
      (n) => getAttr(n, 'role') === 'switch'
    )[0]
    expect(switchInput).toBeDefined()
    expect(getAttr(switchInput!, 'aria-label')).toBe('Hands-Free Dictation: Double tap')
    expect(getAttr(switchInput!, 'aria-checked')).toBe('true')

    await toggleSwitch(switchInput!, false)
    expect(onDoubleTapChange).toHaveBeenCalledTimes(1)
    expect(onDoubleTapChange).toHaveBeenCalledWith(false)

    const pressOnceRow = findAllNodes(
      container,
      (n) => getAttr(n, 'data-hands-free-option') === 'dedicated-shortcut'
    )[0]
    expect(pressOnceRow).toBeDefined()
    expect(getAttr(pressOnceRow!, 'data-shortcut-keys')).toBe('control-left+shift-left+space')
    expect(getText(pressOnceRow)).toContain('Press once')

    const pressOnceTiles = findAllNodes(
      pressOnceRow!,
      (n) => n.style?.width === '35px' && n.style?.height === '35px'
    )
    expect(pressOnceTiles).toHaveLength(3)

    const changeBtn = findAllNodes(pressOnceRow!, (n) => isTag(n, 'button')).find(
      (b) => getText(b).trim() === 'Change'
    )
    expect(changeBtn).toBeDefined()
    expect(getAttr(changeBtn!, 'type')).toBe('button')

    await clickButton(changeBtn!)
    expect(onChangeHandsFree).toHaveBeenCalledTimes(1)
  })

  it('applies opacity-50 and suppresses isPressed on double-tap keys when doubleTapEnabled is false', async () => {
    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(HandsFreeShortcutOptions, {
          shortcuts: [['control-left', 'shift-left']],
          handsFreeKeys: ['control-left', 'shift-left', 'space'],
          doubleTapLabel: 'Double tap',
          usesShortcutLabel: 'Uses your Dictation shortcut',
          doubleTapEnabled: false,
          doubleTapToggleLabel: 'Hands-Free Dictation: Double tap',
          onDoubleTapChange: () => {},
          pressOnceLabel: 'Press once',
          changeLabel: 'Change',
          pressedKeys: ['control-left'],
          isDarkMode: true,
          onChangeHandsFree: () => {}
        })
      )
    })

    const doubleTapRow = findAllNodes(
      container,
      (n) => getAttr(n, 'data-hands-free-option') === 'double-tap'
    )[0]
    expect(doubleTapRow).toBeDefined()
    expect(findAllNodes(doubleTapRow!, (n) => getClassString(n).includes('opacity-50')).length).toBeGreaterThan(0)
    expect(
      findAllNodes(doubleTapRow!, (n) => getClassString(n).includes('bg-blue-500/30')).length
    ).toBe(0)

    const switchInput = findAllNodes(doubleTapRow!, (n) => getAttr(n, 'role') === 'switch')[0]
    expect(getAttr(switchInput!, 'aria-checked')).toBe('false')

    // Press-once row remains active and still reflects pressedKeys
    const pressOnceRow = findAllNodes(
      container,
      (n) => getAttr(n, 'data-hands-free-option') === 'dedicated-shortcut'
    )[0]
    expect(
      findAllNodes(pressOnceRow!, (n) => getClassString(n).includes('bg-blue-500/30')).length
    ).toBe(1)
  })

  it('omits press-once row for Agent mode and omits double-tap row when shortcuts is empty', async () => {
    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(HandsFreeShortcutOptions, {
          shortcuts: [['option-left', 'control-left']],
          doubleTapLabel: 'Double tap',
          usesShortcutLabel: 'Uses your Agent shortcut',
          doubleTapEnabled: true,
          doubleTapToggleLabel: 'Hands-Free Agent: Double tap',
          onDoubleTapChange: () => {},
          pressOnceLabel: 'Press once',
          changeLabel: 'Change',
          isDarkMode: false
        })
      )
    })

    expect(
      findAllNodes(container, (n) => getAttr(n, 'data-hands-free-option') === 'double-tap')
    ).toHaveLength(1)
    expect(
      findAllNodes(container, (n) => getAttr(n, 'data-hands-free-option') === 'dedicated-shortcut')
    ).toHaveLength(0)

    await act(async () => {
      root!.render(
        createElement(HandsFreeShortcutOptions, {
          shortcuts: [],
          handsFreeKeys: ['control-left', 'shift-left', 'space'],
          doubleTapLabel: 'Double tap',
          usesShortcutLabel: 'Uses your Dictation shortcut',
          doubleTapEnabled: true,
          doubleTapToggleLabel: 'Hands-Free Dictation: Double tap',
          onDoubleTapChange: () => {},
          pressOnceLabel: 'Press once',
          changeLabel: 'Change',
          isDarkMode: false,
          onChangeHandsFree: () => {}
        })
      )
    })

    expect(
      findAllNodes(container, (n) => getAttr(n, 'data-hands-free-option') === 'double-tap')
    ).toHaveLength(0)
    expect(
      findAllNodes(container, (n) => getAttr(n, 'data-hands-free-option') === 'dedicated-shortcut')
    ).toHaveLength(1)
  })
})
