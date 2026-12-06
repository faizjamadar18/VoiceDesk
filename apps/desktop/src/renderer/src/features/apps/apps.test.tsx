// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  IntegrationConnectResult,
  IntegrationsStatus,
  KestrelApi,
  KestrelSettings
} from '../../../../shared/types'
import { INTEGRATION_ACTIONS } from '../../../../shared/integration-actions'
import { ToastProvider } from '../../components/Toast'
import { APP_ACTIONS_CATALOG, getAppActions } from './app-actions-catalog'
import { AppDetailModal } from './AppDetailModal'
import { AppsPage } from './AppsPage'
import { INITIAL_APPS } from './dummy-data'
import type { AppItem } from './types'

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
        matches: true,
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

function isDisabled(node: MockDomNode): boolean {
  const props = getProps(node)
  return Boolean(node.disabled) || Boolean(props?.disabled)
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

function isTag(node: MockDomNode, tag: string): boolean {
  const name = (node.nodeName || node.tagName || '').toLowerCase()
  return name === tag.toLowerCase()
}

async function clickNode(node: MockDomNode): Promise<void> {
  const props = getProps(node)
  const onClick = props?.onClick
  if (typeof onClick === 'function') {
    await act(async () => {
      ;(onClick as (e: { stopPropagation: () => void }) => void)({
        stopPropagation: () => {}
      })
    })
  }
}

const WIRED_IDS = ['notion', 'slack', 'gmail', 'googlecalendar', 'googlesuper'] as const
const SOON_IDS = [
  'manus',
  'claude-code',
  'spotify',
  'outlook',
  'linear',
  'jira',
  'codex',
  'twitter'
] as const

const MOCK_STATUS: IntegrationsStatus = {
  hasKey: true,
  keySource: 'stored',
  sessionId: 'sess-1',
  providers: WIRED_IDS.map((id) => ({
    id,
    label: id,
    connected: false,
    toolCount: 0,
    error: null
  })),
  error: null
}

function installKestrelMock(): {
  connectIntegration: ReturnType<typeof vi.fn>
} {
  const connectIntegration = vi.fn(async () => ({
    ok: true,
    url: 'https://composio.dev/connect/test',
    message: 'Approve access in your browser.'
  }))
  const api: Partial<KestrelApi> = {
    getIntegrationsStatus: vi.fn(async () => MOCK_STATUS),
    onIntegrationsChanged: vi.fn(() => () => {}),
    connectIntegration,
    disconnectIntegration: vi.fn(async () => ({ ok: true, message: 'Disconnected' })),
    refreshIntegrations: vi.fn(async () => MOCK_STATUS)
  }
  ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = api
  return { connectIntegration }
}

function findRowByAppName(root: MockDomNode, appName: string): MockDomNode {
  const rows = findAllNodes(root, (n) => hasClass(n, 'app-row-item'))
  const match = rows.find((row) => {
    const title = findNode(row, (n) => hasClass(n, 'app-title'))
    return getNodeText(title) === appName
  })
  if (!match) {
    throw new Error(`Row for "${appName}" not found`)
  }
  return match
}

function findRowWithin(node: MockDomNode, appName: string): MockDomNode | null {
  const rows = findAllNodes(node, (n) => hasClass(n, 'app-row-item'))
  return (
    rows.find((row) => {
      const title = findNode(row, (n) => hasClass(n, 'app-title'))
      return getNodeText(title) === appName
    }) ?? null
  )
}

describe('Apps catalog & SOON state', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    const doc = minDocument as unknown as {
      body: MockDomNode & { appendChild: (n: MockDomNode) => void; removeChild: (n: MockDomNode) => void }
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
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
  })

  async function renderAppsPage(props?: {
    initialApps?: AppItem[]
    onToggleApp?: (id: string, connected: boolean) => void
  }): Promise<void> {
    await act(async () => {
      root.render(createElement(AppsPage, props))
    })
    await act(async () => {
      await Promise.resolve()
    })
  }

  it('marks only the 8 unwired apps with soon: true and keeps the 5 wired apps active in INITIAL_APPS', () => {
    const soonIds = INITIAL_APPS.filter((app) => app.soon).map((app) => app.id)
    const wiredIds = INITIAL_APPS.filter((app) => !app.soon).map((app) => app.id)

    expect(new Set(soonIds)).toEqual(new Set(SOON_IDS))
    expect(new Set(wiredIds)).toEqual(new Set(WIRED_IDS))

    for (const app of INITIAL_APPS.filter((entry) => entry.soon)) {
      expect(app.connected).toBe(false)
    }
    const slack = INITIAL_APPS.find((entry) => entry.id === 'slack')
    expect(slack?.beta).toBeFalsy()
    expect(slack?.soon).toBeFalsy()
  })

  it('renders wired apps with enabled switches and no SOON or BETA pills', async () => {
    installKestrelMock()
    await renderAppsPage()

    for (const id of WIRED_IDS) {
      const app = INITIAL_APPS.find((entry) => entry.id === id)!
      const row = findRowByAppName(container, app.name)
      const soonChip = findNode(row, (n) => hasClass(n, 'app-soon-chip'))
      const betaChip = findNode(row, (n) => hasClass(n, 'app-beta-chip'))
      const sw = findNode(row, (n) => getAttr(n, 'role') === 'switch')

      expect(soonChip).toBeNull()
      expect(betaChip).toBeNull()
      expect(sw).not.toBeNull()
      expect(isDisabled(sw!)).toBe(false)
      expect(getAttr(sw!, 'aria-checked')).toBe('false')
    }
  })

  it('renders unwired apps crisp with a PRIVATE BETA pill (no BETA), switch Off initially and disabled on hover/click', async () => {
    const { connectIntegration } = installKestrelMock()
    const onToggleApp = vi.fn()
    await renderAppsPage({ onToggleApp })

    for (const id of SOON_IDS) {
      const app = INITIAL_APPS.find((entry) => entry.id === id)!
      const row = findRowByAppName(container, app.name)
      const titleGroup = findNode(row, (n) => hasClass(n, 'app-title-group'))
      const soonChip = findNode(titleGroup!, (n) => hasClass(n, 'app-soon-chip'))
      const betaChip = findNode(titleGroup!, (n) => hasClass(n, 'app-beta-chip'))
      const icon = findNode(row, (n) => hasClass(n, 'app-icon-img'))
      const desc = findNode(row, (n) => hasClass(n, 'app-description'))
      const sw = findNode(row, (n) => getAttr(n, 'role') === 'switch')
      const swWrap = findNode(row, (n) => hasClass(n, 'app-row-switch-wrap--soon'))

      expect(icon).not.toBeNull()
      expect(getNodeText(desc)).toBe(app.description)
      expect(soonChip).not.toBeNull()
      expect(getNodeText(soonChip)).toBe('SOON')
      expect(betaChip).toBeNull()

      expect(sw).not.toBeNull()
      expect(getAttr(sw!, 'aria-checked')).toBe('false')
      expect(isDisabled(sw!)).toBe(true)
      expect(hasClass(sw!, 'agent-switch--disabled')).toBe(true)
      const props = getProps(sw!)
      expect((props?.style as Record<string, unknown> | undefined)?.cursor).toBe('not-allowed')
      expect(swWrap).not.toBeNull()

      // Even if a click handler is invoked directly, toggling a SOON app is a no-op
      await clickNode(sw!)
      expect(getAttr(sw!, 'aria-checked')).toBe('false')
    }

    expect(onToggleApp).not.toHaveBeenCalled()
    expect(connectIntegration).not.toHaveBeenCalled()
    expect(findNode(container, (n) => getAttr(n, 'id') === 'connected-heading')).toBeNull()
  })

  it('groups wired apps under Available and unwired apps under Private Beta, keeping toggled-off wired apps in place', async () => {
    installKestrelMock()
    const initialApps = INITIAL_APPS.map((app) =>
      app.id === 'notion' ? { ...app, connected: true } : app
    )
    await renderAppsPage({ initialApps })

    const availableSection = findNode(
      container,
      (n) => getAttr(n, 'aria-labelledby') === 'available-heading'
    )
    const comingSoonSection = findNode(
      container,
      (n) => getAttr(n, 'aria-labelledby') === 'private-beta-heading'
    )
    expect(availableSection).not.toBeNull()
    expect(comingSoonSection).not.toBeNull()
    expect(findNode(container, (n) => getAttr(n, 'id') === 'connected-heading')).toBeNull()

    for (const id of WIRED_IDS) {
      const app = INITIAL_APPS.find((entry) => entry.id === id)!
      expect(findRowWithin(availableSection!, app.name)).not.toBeNull()
      expect(findRowWithin(comingSoonSection!, app.name)).toBeNull()
    }
    for (const id of SOON_IDS) {
      const app = INITIAL_APPS.find((entry) => entry.id === id)!
      expect(findRowWithin(comingSoonSection!, app.name)).not.toBeNull()
      expect(findRowWithin(availableSection!, app.name)).toBeNull()
    }

    // Toggling a wired app off keeps it in Available rather than moving it away.
    const notionRow = findRowByAppName(container, 'Notion')
    await clickNode(findNode(notionRow, (n) => getAttr(n, 'role') === 'switch')!)
    await act(async () => {
      await Promise.resolve()
    })
    expect(findRowWithin(availableSection!, 'Notion')).not.toBeNull()
  })

  it('keeps Private Beta app rows non-interactive so no preview modal opens on click', async () => {
    const { connectIntegration } = installKestrelMock()
    const onToggleApp = vi.fn()
    await renderAppsPage({ onToggleApp })

    const spotifyRow = findRowByAppName(container, 'Spotify')
    expect(hasClass(spotifyRow, 'cursor-default')).toBe(true)
    expect(hasClass(spotifyRow, 'cursor-pointer')).toBe(false)
    expect(getAttr(spotifyRow, 'role')).toBeUndefined()

    await clickNode(spotifyRow)

    const body = (minDocument as unknown as { body: MockDomNode }).body
    expect(findNode(body, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    expect(onToggleApp).not.toHaveBeenCalled()
    expect(connectIntegration).not.toHaveBeenCalled()
  })

  it('shows no BETA tag and an enabled Connect button in AppDetailModal for wired Slack app', async () => {
    const onToggleConnect = vi.fn()
    const slack = INITIAL_APPS.find((entry) => entry.id === 'slack')!

    await act(async () => {
      root.render(
        createElement(AppDetailModal, {
          app: slack,
          onClose: () => {},
          onToggleConnect,
          portal: false
        })
      )
    })

    const soonTag = findNode(container, (n) => hasClass(n, 'app-detail-soon-tag'))
    const betaTag = findNode(container, (n) => hasClass(n, 'app-detail-beta-tag'))
    const connectBtn = findNode(
      container,
      (n) => isTag(n, 'button') && hasClass(n, 'app-detail-connect-btn')
    )

    expect(soonTag).toBeNull()
    expect(betaTag).toBeNull()
    expect(connectBtn).not.toBeNull()
    expect(isDisabled(connectBtn!)).toBe(false)

    await clickNode(connectBtn!)
    expect(onToggleConnect).toHaveBeenCalledWith('slack', true)
  })
})

describe('AppsPage floating toasts', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    vi.useFakeTimers()
    const doc = minDocument as unknown as {
      body: MockDomNode & { appendChild: (n: MockDomNode) => void; removeChild: (n: MockDomNode) => void }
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
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
    vi.useRealTimers()
  })

  async function renderAppsWithToast(): Promise<MockDomNode> {
    await act(async () => {
      root.render(
        createElement(ToastProvider, { portal: false, children: createElement(AppsPage) })
      )
    })
    await act(async () => {
      await Promise.resolve()
    })
    return (minDocument as unknown as { body: MockDomNode }).body
  }

  it('renders no initial red error or ak_/ck_ jargon when unconfigured, shows Setup buttons on wired rows, and connects seamlessly via modal', async () => {
    const noKeyStatus: IntegrationsStatus = { ...MOCK_STATUS, hasKey: false, keySource: null }
    const readyStatus: IntegrationsStatus = { ...MOCK_STATUS, hasKey: true, keySource: 'stored', error: null }
    const connectIntegration = vi.fn(
      async (): Promise<IntegrationConnectResult> => ({
        ok: true,
        url: 'https://composio.dev/connect/slack',
        message: 'Approve access in your browser, then come back here.'
      })
    )
    const setIntegrationsKey = vi
      .fn()
      .mockResolvedValueOnce({
        ...noKeyStatus,
        hasKey: true,
        error:
          'That looks like a Composio consumer key rather than a Project API key. In Composio Dashboard, open Settings → Project Settings → API Keys and copy your Project API key.'
      })
      .mockResolvedValueOnce(readyStatus)

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getIntegrationsStatus: vi.fn(async () => noKeyStatus),
      onIntegrationsChanged: vi.fn(() => () => {}),
      setIntegrationsKey,
      connectIntegration,
      disconnectIntegration: vi.fn(),
      refreshIntegrations: vi.fn(async () => readyStatus)
    }

    const body = await renderAppsWithToast()

    // No initial red error banner and no raw ak_ / ck_ jargon on screen
    expect(
      findNode(container, (n) => hasClass(n, 'composio-key-card-error') || hasClass(n, 'ai-error-container'))
    ).toBeNull()
    const pageText = getNodeText(container)
    expect(pageText).not.toContain('ak_')
    expect(pageText).not.toContain('ck_')
    expect(pageText).not.toContain('Fix your Composio key')

    // Wired rows display Setup buttons instead of active-looking switches while no key is set
    const slackRow = findRowByAppName(container, 'Slack')
    expect(findNode(slackRow, (n) => getAttr(n, 'role') === 'switch')).toBeNull()
    const setupBtn = findNode(
      slackRow,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Setup'
    )
    expect(setupBtn).not.toBeNull()

    // Clicking Setup on Slack opens the Composio setup modal targeted at Slack
    await clickNode(setupBtn!)
    const modal = findNode(body, (n) => getAttr(n, 'role') === 'dialog')
    expect(modal).not.toBeNull()
    expect(getNodeText(modal)).toContain('Slack')
    expect(getNodeText(modal)).not.toContain('ak_')

    const keyInput = findNode(modal!, (n) => getAttr(n, 'id') === 'composio-key-input')!
    const saveBtn = findNode(
      modal!,
      (n) => isTag(n, 'button') && getNodeText(n).startsWith('Save')
    )!

    // Invalid key shows inline error inside modal, without firing a toast
    await act(async () => {
      const props = getProps(keyInput)
      ;(props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'ck_bad' }
      })
    })
    await clickNode(saveBtn)
    await act(async () => {
      await Promise.resolve()
    })

    const inlineError = findNode(
      modal!,
      (n) => hasClass(n, 'ai-error-container') && getAttr(n, 'role') === 'alert'
    )
    expect(inlineError).not.toBeNull()
    expect(getNodeText(inlineError)).toContain('consumer key')
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)

    // Valid key saves, closes modal, unlocks switches, and kicks off Slack connection
    await act(async () => {
      const props = getProps(keyInput)
      ;(props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'valid_project_key' }
      })
    })
    await clickNode(saveBtn)
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })

    expect(findNode(body, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()
    expect(connectIntegration).toHaveBeenCalledWith('slack')
    const updatedSlackRow = findRowByAppName(container, 'Slack')
    expect(findNode(updatedSlackRow, (n) => getAttr(n, 'role') === 'switch')).not.toBeNull()
  })

  it('shows info toast on connect initiated, success toast on disconnect, and error toast on failure', async () => {
    const statusWithConnected: IntegrationsStatus = {
      ...MOCK_STATUS,
      providers: MOCK_STATUS.providers.map((p) =>
        p.id === 'gmail' ? { ...p, connected: true } : p
      )
    }
    const connectIntegration = vi.fn(
      async (): Promise<IntegrationConnectResult> => ({
        ok: true,
        url: 'https://composio.dev/connect/slack',
        message: 'Approve access in your browser, then come back here.'
      })
    )
    const disconnectIntegration = vi.fn(async () => ({
      ok: true,
      message: 'Gmail disconnected. You can connect a different account now.'
    }))
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getIntegrationsStatus: vi.fn(async () => statusWithConnected),
      onIntegrationsChanged: vi.fn(() => () => {}),
      connectIntegration,
      disconnectIntegration,
      refreshIntegrations: vi.fn(async () => statusWithConnected)
    }

    const body = await renderAppsWithToast()

    // Connect Slack -> info toast (4000ms)
    const slackRow = findRowByAppName(container, 'Slack')
    await clickNode(findNode(slackRow, (n) => getAttr(n, 'role') === 'switch')!)
    await act(async () => {
      await Promise.resolve()
    })
    let toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(1)
    expect(hasClass(toasts[0], 'toast-info')).toBe(true)
    expect(getNodeText(findNode(toasts[0], (n) => hasClass(n, 'toast-message')))).toBe(
      'Approve access in your browser, then come back here.'
    )

    // Disconnect Gmail -> success toast (3000ms)
    const gmailRow = findRowByAppName(container, 'Gmail')
    await clickNode(findNode(gmailRow, (n) => getAttr(n, 'role') === 'switch')!)
    await act(async () => {
      await Promise.resolve()
    })
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(2)
    expect(hasClass(toasts[1], 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toasts[1], (n) => hasClass(n, 'toast-message')))).toBe(
      'Gmail disconnected. You can connect a different account now.'
    )

    // Failing connect -> error toast (4000ms)
    connectIntegration.mockResolvedValueOnce({
      ok: false,
      url: null,
      message: 'Composio connection failed'
    })
    const notionRow = findRowByAppName(container, 'Notion')
    await clickNode(findNode(notionRow, (n) => getAttr(n, 'role') === 'switch')!)
    await act(async () => {
      await Promise.resolve()
    })
    toasts = findAllNodes(body, (n) => hasClass(n, 'toast'))
    expect(toasts).toHaveLength(3)
    expect(hasClass(toasts[2], 'toast-error')).toBe(true)
    expect(getNodeText(findNode(toasts[2], (n) => hasClass(n, 'toast-message')))).toBe(
      'Composio connection failed'
    )
  })

  it('shows success toast when Composio API key is saved and keeps invalid-key errors inline', async () => {
    const noKeyStatus: IntegrationsStatus = { ...MOCK_STATUS, hasKey: false, keySource: null }
    const setIntegrationsKey = vi
      .fn()
      .mockResolvedValueOnce({
        ...MOCK_STATUS,
        hasKey: true,
        error: 'Consumer key rejected'
      })
      .mockResolvedValueOnce({
        ...MOCK_STATUS,
        hasKey: true,
        error: null
      })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getIntegrationsStatus: vi.fn(async () => noKeyStatus),
      onIntegrationsChanged: vi.fn(() => () => {}),
      setIntegrationsKey,
      refreshIntegrations: vi.fn(async () => MOCK_STATUS)
    }

    const body = await renderAppsWithToast()

    const keyInput = findNode(container, (n) => getAttr(n, 'id') === 'composio-key-input')!
    const saveBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Save key'
    )!

    // First attempt: invalid key -> inline error stays, no saved toast
    await act(async () => {
      const props = getProps(keyInput)
      ;(props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'ck_bad' }
      })
    })
    await clickNode(saveBtn)
    await act(async () => {
      await Promise.resolve()
    })

    const inlineError = findNode(
      container,
      (n) => hasClass(n, 'composio-key-card-error') && getAttr(n, 'role') === 'alert'
    )
    expect(inlineError).not.toBeNull()
    expect(getNodeText(inlineError)).toBe('Consumer key rejected')
    expect(findAllNodes(body, (n) => hasClass(n, 'toast'))).toHaveLength(0)

    // Second attempt: valid key -> toast shown (2000ms)
    await act(async () => {
      const props = getProps(keyInput)
      ;(props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'ak_valid_123' }
      })
    })
    await clickNode(saveBtn)
    await act(async () => {
      await Promise.resolve()
    })

    const toast = findNode(body, (n) => hasClass(n, 'toast'))
    expect(toast).not.toBeNull()
    expect(hasClass(toast!, 'toast-success')).toBe(true)
    expect(getNodeText(findNode(toast!, (n) => hasClass(n, 'toast-message')))).toBe(
      'Composio API key saved'
    )
  })
})
