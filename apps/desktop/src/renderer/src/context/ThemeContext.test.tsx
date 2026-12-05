// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { KestrelApi, KestrelSettings } from '../../../shared/types'
import { DEFAULT_DICTATION_SETTINGS } from '../../../shared/dictation'
import {
  ThemeProvider,
  useDocumentThemeOverride,
  useSystemTheme
} from './ThemeContext'
import { AppearanceSettingsTab } from '../features/profile/AppearanceSettingsTab'
import { ProfileDrawer } from '../features/profile/ProfileDrawer'

interface MockDomNode {
  childNodes?: MockDomNode[]
  nodeName?: string
  tagName?: string
  textContent?: string
  data?: string
  className?: string
  style?: Record<string, string | number>
  attributes?: Record<string, string>
  getAttribute?: (name: string) => string | null
  [key: string]: unknown
}

const docClasses = new Set<string>()

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: {
      classList?: {
        add: (cls: string) => void
        remove: (cls: string) => void
        contains: (cls: string) => boolean
      }
    }
    createElement: (tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
  }

  doc.documentElement.classList = {
    add: (cls: string) => docClasses.add(cls),
    remove: (cls: string) => docClasses.delete(cls),
    contains: (cls: string) => docClasses.has(cls)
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
  ;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
}

setupMockDom()

function getProps(node: MockDomNode): Record<string, unknown> | null {
  const key = Object.keys(node).find((k) => k.startsWith('__reactProps$'))
  return key ? (node[key] as Record<string, unknown>) : null
}

function collectNodes(root: MockDomNode, match: (node: MockDomNode) => boolean): MockDomNode[] {
  const out: MockDomNode[] = []
  const visit = (node: MockDomNode): void => {
    if (match(node)) out.push(node)
    for (const child of node.childNodes ?? []) {
      visit(child)
    }
  }
  visit(root)
  return out
}

function getText(node: MockDomNode): string {
  const own = typeof node.data === 'string' ? node.data : typeof node.textContent === 'string' ? node.textContent : ''
  return `${own}${(node.childNodes ?? []).map(getText).join('')}`
}

function createFakeSettings(appearanceTheme: 'system' | 'light' | 'dark' = 'system'): KestrelSettings {
  return {
    hotkey: 'Control+Alt',
    dictationHotkey: 'Control+Shift',
    asrMode: 'nemo',
    appearanceTheme,
    dictation: DEFAULT_DICTATION_SETTINGS,
    speech: {
      activeModelId: null,
      customServer: { baseUrl: '', model: '', configured: false }
    },
    languageModel: {
      provider: 'groq',
      connected: false,
      model: 'openai/gpt-oss-20b',
      configs: {},
      learnedTextOnlyModels: {}
    },
    agentMemory: {
      firstName: '',
      lastName: '',
      preferencesMd: '',
      previousPreferencesMd: null,
      updatedAt: null
    }
  }
}

describe('ThemeContext & appearance synchronization', () => {
  let container: MockDomNode
  let root: Root | null = null

  beforeEach(() => {
    docClasses.clear()
    container = (document as unknown as { createElement: (t: string) => MockDomNode }).createElement('div')
    ;(document.body as unknown as { appendChild: (n: MockDomNode) => void }).appendChild(container)
    const storage = new Map<string, string>()
    ;(globalThis as unknown as { localStorage: Storage }).localStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
      clear: () => storage.clear(),
      key: (i: number) => Array.from(storage.keys())[i] ?? null,
      get length() {
        return storage.size
      }
    }
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
  })

  it('loads appearanceTheme & system theme from Electron IPC and persists setTheme via saveSettings', async () => {
    let systemThemeListener: ((theme: 'light' | 'dark') => void) | null = null
    const saveSettings = vi.fn(async (patch: Partial<KestrelSettings>) => ({
      state: {} as never,
      settings: createFakeSettings(patch.appearanceTheme ?? 'system')
    }))

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettings: vi.fn(async () => createFakeSettings('system')),
      saveSettings,
      getSystemTheme: vi.fn(async (): Promise<'light' | 'dark'> => 'dark'),
      onSystemThemeChanged: vi.fn((cb) => {
        systemThemeListener = cb
        return () => {
          systemThemeListener = null
        }
      }),
      onSettingsChanged: vi.fn(() => () => {})
    }

    function Probe() {
      const { theme, systemTheme, isDarkMode } = useSystemTheme()
      return createElement('div', {
        'data-probe': `${theme}:${systemTheme}:${isDarkMode}`
      })
    }

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(Probe),
          createElement(AppearanceSettingsTab)
        )
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(docClasses.has('dark')).toBe(true)
    expect(docClasses.has('light')).toBe(false)

    // System switches to light while theme is 'system'
    await act(async () => {
      systemThemeListener?.('light')
    })
    expect(docClasses.has('light')).toBe(true)
    expect(docClasses.has('dark')).toBe(false)

    // User selects Dark in AppearanceSettingsTab
    const buttons = collectNodes(
      container,
      (n) => (n.tagName ?? n.nodeName ?? '').toLowerCase() === 'button'
    )
    const darkButton = buttons.find((b) => getText(b).includes('Dark'))
    expect(darkButton).toBeDefined()

    await act(async () => {
      ;(getProps(darkButton!)?.onClick as (() => void) | undefined)?.()
      await Promise.resolve()
    })

    expect(saveSettings).toHaveBeenCalledWith({ appearanceTheme: 'dark' })
    expect(docClasses.has('dark')).toBe(true)
    expect(docClasses.has('light')).toBe(false)
  })

  it('temporarily overrides document theme with useDocumentThemeOverride and restores on unmount', async () => {
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettings: vi.fn(async () => createFakeSettings('dark')),
      saveSettings: vi.fn(),
      getSystemTheme: vi.fn(async (): Promise<'light' | 'dark'> => 'dark'),
      onSystemThemeChanged: vi.fn(() => () => {}),
      onSettingsChanged: vi.fn(() => () => {})
    }

    function LightOverrideView() {
      useDocumentThemeOverride('light')
      return createElement('div', null, 'forced light')
    }

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(ThemeProvider, {
          defaultTheme: 'dark',
          children: createElement(LightOverrideView)
        })
      )
      await Promise.resolve()
    })

    expect(docClasses.has('light')).toBe(true)
    expect(docClasses.has('dark')).toBe(false)

    await act(async () => {
      root?.render(
        createElement(ThemeProvider, {
          defaultTheme: 'dark',
          children: createElement('div', null, 'dashboard')
        })
      )
      await Promise.resolve()
    })

    expect(docClasses.has('dark')).toBe(true)
    expect(docClasses.has('light')).toBe(false)
  })

  it('renders ProfileDrawer in dark mode when theme is system and native theme is dark', async () => {
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettings: vi.fn(async () => createFakeSettings('system')),
      getSystemTheme: vi.fn(async (): Promise<'light' | 'dark'> => 'dark'),
      onSystemThemeChanged: vi.fn(() => () => {}),
      onSettingsChanged: vi.fn(() => () => {})
    }

    await act(async () => {
      root = createRoot(container as unknown as HTMLElement)
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ProfileDrawer, {
            isOpen: true,
            onClose: () => {},
            onOpenSettings: () => {},
            onOpenHelpCenter: () => {}
          })
        )
      )
      await Promise.resolve()
      await Promise.resolve()
    })

    const menu = collectNodes(container, (n) => getProps(n)?.role === 'menu')[0]
    expect(menu).toBeDefined()
    const style = getProps(menu)?.style as Record<string, string> | undefined
    expect(style?.background).toContain('--dark-dashboard-card-background')
  })
})
