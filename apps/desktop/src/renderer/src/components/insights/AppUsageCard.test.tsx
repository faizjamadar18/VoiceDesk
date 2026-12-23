// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import voiceosAppIcon from '../../assets/voiceos-app-icon.png'
import { AppUsageCard } from './AppUsageCard'
import { EMPTY_INSIGHTS_DATA } from './insightsData'
import type { AppUsageItem, InsightsData } from './types'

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
    documentElement: { classList?: { add: () => void; remove: () => void; toggle: () => void } }
    createElement: (tag: string) => MockDomNode
    createElementNS?: (ns: string, tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
    addEventListener?: () => void
    removeEventListener?: () => void
  }

  if (!doc.documentElement.classList) {
    doc.documentElement.classList = {
      add: () => {},
      remove: () => {},
      toggle: () => {}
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
  if (!doc.addEventListener) doc.addEventListener = () => {}
  if (!doc.removeEventListener) doc.removeEventListener = () => {}

  const patchElProto = (el: MockDomNode): void => {
    const proto = Object.getPrototypeOf(el) as Record<string, unknown>
    if (!proto) return
    if (!proto.addEventListener) proto.addEventListener = () => {}
    if (!proto.removeEventListener) proto.removeEventListener = () => {}
  }
  patchElProto(doc.createElement('div'))
  patchElProto(doc.createElement('svg'))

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
  if (!globals.navigator) {
    globals.navigator = { platform: 'Win32', userAgent: 'Windows NT 10.0', language: 'en-US' }
  }
  if (typeof globalThis.document === 'undefined') globals.document = minDocument
  if (typeof globalThis.window === 'undefined') globals.window = {}
  const win = globals.window as Record<string, unknown>
  win.document = globals.document
  win.innerWidth = 1024
  win.innerHeight = 768
  win.HTMLIFrameElement = globals.HTMLIFrameElement
  win.SVGElement = globals.SVGElement
  win.Element = globals.Element
  win.HTMLElement = globals.HTMLElement
  win.Node = globals.Node
  if (!win.addEventListener) win.addEventListener = () => {}
  if (!win.removeEventListener) win.removeEventListener = () => {}
  if (!win.matchMedia) {
    win.matchMedia = () => ({
      matches: true,
      addEventListener: () => {},
      removeEventListener: () => {}
    })
  }
  if (!win.getComputedStyle) {
    win.getComputedStyle = () => ({ getPropertyValue: () => '' })
  }
  if (!globals.getComputedStyle) globals.getComputedStyle = win.getComputedStyle
  if (typeof globalThis.requestAnimationFrame === 'undefined') {
    globals.requestAnimationFrame = (cb: FrameRequestCallback) =>
      setTimeout(() => cb(Date.now()), 0) as unknown as number
    globals.cancelAnimationFrame = (id: number) => clearTimeout(id)
  }
  globals.IS_REACT_ACT_ENVIRONMENT = true
}

setupMockDom()

function getProps(node: MockDomNode): Record<string, unknown> | null {
  const key = Object.keys(node).find((k) => k.startsWith('__reactProps$'))
  return key ? (node[key] as Record<string, unknown>) : null
}

function getTagName(node: MockDomNode): string {
  return String(node.tagName ?? node.nodeName ?? '').toLowerCase()
}

function getClassString(node: MockDomNode): string {
  const props = getProps(node)
  return [
    typeof node.className === 'string' ? node.className : '',
    typeof props?.className === 'string' ? props.className : ''
  ].join(' ')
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

function makeData(apps: AppUsageItem[]): InsightsData {
  return {
    ...EMPTY_INSIGHTS_DATA,
    totalSessions: apps.reduce((sum, app) => sum + app.sessions, 0),
    appsUsed: apps.length,
    topApps: apps
  }
}

describe('AppUsageCard', () => {
  let container: MockDomNode | null = null
  let root: Root | null = null

  beforeEach(() => {
    const doc = minDocument as unknown as {
      body: MockDomNode & {
        appendChild: (n: MockDomNode) => void
        removeChild: (n: MockDomNode) => void
      }
      createElement: (tag: string) => MockDomNode
    }
    container = doc.createElement('div')
    doc.body.appendChild(container)
    root = createRoot(container as unknown as Element)
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    if (container && container.parentNode) {
      const doc = minDocument as unknown as { body: { removeChild: (n: MockDomNode) => void } }
      doc.body.removeChild(container)
    }
    container = null
  })

  it('renders real img icons from appIcons with VoiceOS object-contain sizing', async () => {
    const data = makeData([
      { appName: 'explorer', sessions: 5, words: 200, relative: 1, share: 0.4 },
      { appName: 'msedge', sessions: 4, words: 160, relative: 0.8, share: 0.3 },
      { appName: 'Antigravity', sessions: 2, words: 80, relative: 0.4, share: 0.2 },
      { appName: 'Slack', sessions: 1, words: 40, relative: 0.2, share: 0.1 }
    ])
    const appIcons = {
      explorer: 'data:image/png;base64,EXPLORER',
      msedge: 'data:image/png;base64,EDGE',
      Antigravity: 'data:image/png;base64,ANTIGRAVITY',
      Slack: 'data:image/png;base64,SLACK'
    }

    await act(async () => {
      root!.render(createElement(AppUsageCard, { data, appIcons, isDarkMode: true }))
    })

    const imgs = findAllNodes(container!, (n) => getTagName(n) === 'img')
    expect(imgs).toHaveLength(4)
    expect(imgs.map((img) => getProps(img)?.src)).toEqual([
      'data:image/png;base64,EXPLORER',
      'data:image/png;base64,EDGE',
      'data:image/png;base64,ANTIGRAVITY',
      'data:image/png;base64,SLACK'
    ])
    for (const img of imgs) {
      const cls = getClassString(img)
      expect(cls).toContain('w-5')
      expect(cls).toContain('h-5')
      expect(cls).toContain('rounded-[5px]')
      expect(cls).toContain('flex-shrink-0')
      expect(img.style?.objectFit).toBe('contain')
    }
    expect(findAllNodes(container!, (n) => getTagName(n) === 'svg')).toHaveLength(0)
  })

  it('does not render hardcoded fake SVGs and falls back to theme-aware uppercase monogram', async () => {
    const data = makeData([
      { appName: 'explorer', sessions: 3, words: 90, relative: 1, share: 0.5 },
      { appName: 'Antigravity', sessions: 2, words: 60, relative: 0.67, share: 0.33 },
      { appName: 'msedge', sessions: 1, words: 30, relative: 0.33, share: 0.17 }
    ])

    await act(async () => {
      root!.render(createElement(AppUsageCard, { data, isDarkMode: true }))
    })

    expect(findAllNodes(container!, (n) => getTagName(n) === 'svg')).toHaveLength(0)
    expect(findAllNodes(container!, (n) => getTagName(n) === 'img')).toHaveLength(0)

    const darkMonograms = findAllNodes(container!, (n) => {
      const cls = getClassString(n)
      return getTagName(n) === 'div' && cls.includes('w-5') && cls.includes('bg-white/10')
    })
    expect(darkMonograms.map((n) => getText(n))).toEqual(['E', 'A', 'M'])
    expect(darkMonograms.every((n) => getClassString(n).includes('text-gray-300'))).toBe(true)

    await act(async () => {
      root!.render(createElement(AppUsageCard, { data, isDarkMode: false }))
    })

    const lightMonograms = findAllNodes(container!, (n) => {
      const cls = getClassString(n)
      return getTagName(n) === 'div' && cls.includes('w-5') && cls.includes('bg-black/5')
    })
    expect(lightMonograms.map((n) => getText(n))).toEqual(['E', 'A', 'M'])
    expect(lightMonograms.every((n) => getClassString(n).includes('text-gray-500'))).toBe(true)
  })

  it('uses voiceosAppIcon fallback only for own app names when no captured/installed icon exists', async () => {
    const data = makeData([
      { appName: 'VoiceDesk', sessions: 5, words: 100, relative: 1, share: 0.25 },
      { appName: 'VoiceOS', sessions: 4, words: 80, relative: 0.8, share: 0.2 },
      { appName: 'voice os', sessions: 3, words: 60, relative: 0.6, share: 0.15 },
      { appName: 'Kestrel', sessions: 2, words: 40, relative: 0.4, share: 0.1 },
      { appName: '', sessions: 2, words: 40, relative: 0.4, share: 0.1 },
      { appName: 'MyVoiceOSHelper', sessions: 1, words: 20, relative: 0.2, share: 0.2 }
    ])

    await act(async () => {
      root!.render(
        createElement(AppUsageCard, {
          data,
          appIcons: { VoiceOS: 'data:image/png;base64,CUSTOM_VOICEOS' },
          isDarkMode: true
        })
      )
    })

    const imgs = findAllNodes(container!, (n) => getTagName(n) === 'img')
    expect(imgs.map((img) => getProps(img)?.src)).toEqual([
      voiceosAppIcon,
      'data:image/png;base64,CUSTOM_VOICEOS',
      voiceosAppIcon,
      voiceosAppIcon,
      voiceosAppIcon
    ])
    const monograms = findAllNodes(container!, (n) => {
      const cls = getClassString(n)
      return getTagName(n) === 'div' && cls.includes('w-5') && cls.includes('bg-white/10')
    })
    expect(monograms.map((n) => getText(n))).toEqual(['M'])
  })

  it('matches appIcons by raw appName before displayAppName with trim + case-insensitive prototype-safe lookup', async () => {
    const data = makeData([
      { appName: '  MsEdge  ', sessions: 4, words: 120, relative: 1, share: 0.4 },
      { appName: 'kestrel', sessions: 3, words: 90, relative: 0.75, share: 0.3 },
      { appName: 'toString', sessions: 2, words: 60, relative: 0.5, share: 0.3 }
    ])
    const appIcons = Object.create(null) as Record<string, string>
    appIcons['msedge '] = 'data:image/png;base64,EDGE_TRIM'
    appIcons.KESTREL = 'data:image/png;base64,RAW_KESTREL'

    await act(async () => {
      root!.render(createElement(AppUsageCard, { data, appIcons, isDarkMode: true }))
    })

    const imgs = findAllNodes(container!, (n) => getTagName(n) === 'img')
    expect(imgs.map((img) => getProps(img)?.src)).toEqual([
      'data:image/png;base64,EDGE_TRIM',
      'data:image/png;base64,RAW_KESTREL'
    ])
    const monograms = findAllNodes(container!, (n) => {
      const cls = getClassString(n)
      return getTagName(n) === 'div' && cls.includes('w-5') && cls.includes('bg-white/10')
    })
    expect(monograms.map((n) => getText(n))).toEqual(['T'])
  })

  it('falls back to monogram on img onError and recovers when icon changes to a new valid URL', async () => {
    const data = makeData([
      { appName: 'Slack', sessions: 3, words: 90, relative: 1, share: 1 }
    ])

    await act(async () => {
      root!.render(
        createElement(AppUsageCard, {
          data,
          appIcons: { Slack: 'data:image/png;base64,BROKEN' },
          isDarkMode: true
        })
      )
    })

    let imgs = findAllNodes(container!, (n) => getTagName(n) === 'img')
    expect(imgs).toHaveLength(1)
    expect(getProps(imgs[0])?.src).toBe('data:image/png;base64,BROKEN')

    await act(async () => {
      const onError = getProps(imgs[0])?.onError as (() => void) | undefined
      onError?.()
    })

    expect(findAllNodes(container!, (n) => getTagName(n) === 'img')).toHaveLength(0)
    const monograms = findAllNodes(container!, (n) => {
      const cls = getClassString(n)
      return getTagName(n) === 'div' && cls.includes('w-5') && cls.includes('bg-white/10')
    })
    expect(monograms.map((n) => getText(n))).toEqual(['S'])

    await act(async () => {
      root!.render(
        createElement(AppUsageCard, {
          data,
          appIcons: { Slack: 'data:image/png;base64,RECOVERED' },
          isDarkMode: true
        })
      )
    })

    imgs = findAllNodes(container!, (n) => getTagName(n) === 'img')
    expect(imgs).toHaveLength(1)
    expect(getProps(imgs[0])?.src).toBe('data:image/png;base64,RECOVERED')
  })
})
