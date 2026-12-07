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

  it('wires Disconnect switch in AppDetailModal when app is connected', async () => {
    const onToggleConnect = vi.fn()
    const gmail = { ...INITIAL_APPS.find((entry) => entry.id === 'gmail')!, connected: true }

    await act(async () => {
      root.render(
        createElement(AppDetailModal, {
          app: gmail,
          onClose: () => {},
          onToggleConnect,
          portal: false
        })
      )
    })

    const connectBtn = findNode(
      container,
      (n) => isTag(n, 'button') && hasClass(n, 'app-detail-connect-btn')
    )
    const disconnectSwitch = findNode(
      container,
      (n) => getAttr(n, 'role') === 'switch' && getAttr(n, 'aria-label') === 'Gmail: Disconnect'
    )

    expect(connectBtn).toBeNull()
    expect(disconnectSwitch).not.toBeNull()
    expect(getAttr(disconnectSwitch!, 'aria-checked')).toBe('true')

    await clickNode(disconnectSwitch!)
    expect(onToggleConnect).toHaveBeenCalledWith('gmail', false)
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

  it('allows opening setup from Connect Composio banner, saves key with success toast, and supports disconnecting key', async () => {
    const noKeyStatus: IntegrationsStatus = { ...MOCK_STATUS, hasKey: false, keySource: null }
    const readyStatus: IntegrationsStatus = { ...MOCK_STATUS, hasKey: true, keySource: 'stored', error: null }
    const setIntegrationsKey = vi.fn().mockResolvedValueOnce(readyStatus)
    const clearIntegrationsKey = vi.fn().mockResolvedValueOnce(noKeyStatus)

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getIntegrationsStatus: vi.fn(async () => noKeyStatus),
      onIntegrationsChanged: vi.fn(() => () => {}),
      setIntegrationsKey,
      clearIntegrationsKey,
      refreshIntegrations: vi.fn(async () => readyStatus)
    }

    const body = await renderAppsWithToast()

    // Even if initial status had an error from a stale stored key, no initial red error box appears on the page
    const bannerBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Connect Composio'
    )!
    expect(bannerBtn).not.toBeNull()

    await clickNode(bannerBtn)
    const modal = findNode(body, (n) => getAttr(n, 'role') === 'dialog')!
    expect(modal).not.toBeNull()

    const keyInput = findNode(modal, (n) => getAttr(n, 'id') === 'composio-key-input')!
    const saveBtn = findNode(
      modal,
      (n) => isTag(n, 'button') && getNodeText(n).startsWith('Save')
    )!

    await act(async () => {
      const props = getProps(keyInput)
      ;(props?.onChange as (e: { target: { value: string } }) => void)({
        target: { value: 'valid_project_key' }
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
      'Composio connected'
    )

    // Header/status now shows Manage button allowing disconnect
    const manageBtn = findNode(
      container,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Manage'
    )!
    expect(manageBtn).not.toBeNull()
    await clickNode(manageBtn)

    const manageModal = findNode(body, (n) => getAttr(n, 'role') === 'dialog')!
    const disconnectBtn = findNode(
      manageModal,
      (n) => isTag(n, 'button') && getNodeText(n) === 'Disconnect'
    )!
    await clickNode(disconnectBtn)
    await act(async () => {
      await Promise.resolve()
    })
    expect(clearIntegrationsKey).toHaveBeenCalledTimes(1)
  })

  it('hides initial red error alert and shows Setup state when initial status carries a stale stored key error', async () => {
    const staleBrokenStatus: IntegrationsStatus = {
      ...MOCK_STATUS,
      hasKey: true,
      keySource: 'stored',
      error:
        'That looks like a Composio consumer key rather than a Project API key. In Composio Dashboard, open Settings → Project Settings → API Keys and copy your Project API key.'
    }
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getIntegrationsStatus: vi.fn(async () => staleBrokenStatus),
      onIntegrationsChanged: vi.fn(() => () => {}),
      refreshIntegrations: vi.fn(async () => staleBrokenStatus)
    }

    await renderAppsWithToast()

    expect(
      findNode(
        container,
        (n) => hasClass(n, 'composio-key-card-error') || hasClass(n, 'ai-error-container')
      )
    ).toBeNull()
    const text = getNodeText(container)
    expect(text).not.toContain('Fix your Composio key')
    expect(text).not.toContain('ak_')
    expect(text).not.toContain('ck_')
    expect(
      findNode(container, (n) => isTag(n, 'button') && getNodeText(n) === 'Connect Composio')
    ).not.toBeNull()
    const slackRow = findRowByAppName(container, 'Slack')
    expect(findNode(slackRow, (n) => isTag(n, 'button') && getNodeText(n) === 'Setup')).not.toBeNull()
  })
})

function findActionRow(modalRoot: MockDomNode, actionTitle: string): MockDomNode | null {
  const rows = findAllNodes(modalRoot, (n) => hasClass(n, 'app-action-row'))
  return (
    rows.find((row) => {
      const title = findNode(row, (n) => hasClass(n, 'app-action-title'))
      return getNodeText(title) === actionTitle
    }) ?? null
  )
}

function findActionPill(modalRoot: MockDomNode, actionTitle: string): MockDomNode | null {
  const row = findActionRow(modalRoot, actionTitle)
  if (!row) return null
  return findNode(row, (n) => isTag(n, 'button') && hasClass(n, 'app-action-pill'))
}

describe('APP_ACTIONS_CATALOG & integration action contract', () => {
  it('aligns wired integration catalogs with INTEGRATION_ACTIONS and removes unsupported/orphan entries', () => {
    expect('canvas' in APP_ACTIONS_CATALOG).toBe(false)
    expect('obsidian' in APP_ACTIONS_CATALOG).toBe(false)
    expect(getAppActions('canvas')).toEqual([])
    expect(getAppActions('obsidian')).toEqual([])

    const expectedCounts: Record<keyof typeof INTEGRATION_ACTIONS, number> = {
      slack: 5,
      gmail: 4,
      googlecalendar: 4,
      googlesuper: 4,
      notion: 3
    }

    for (const [appId, expectedCount] of Object.entries(expectedCounts) as Array<
      [keyof typeof INTEGRATION_ACTIONS, number]
    >) {
      const canonical = INTEGRATION_ACTIONS[appId]
      const catalogItems = APP_ACTIONS_CATALOG[appId]
      const resolvedItems = getAppActions(appId)

      expect(catalogItems).toHaveLength(expectedCount)
      expect(resolvedItems).toHaveLength(expectedCount)
      expect(resolvedItems.map((item) => item.id)).toEqual(canonical.map((item) => item.id))

      for (const expectedAction of canonical) {
        const catalogEntry = catalogItems.find((entry) => entry.id === expectedAction.id)
        const resolvedEntry = resolvedItems.find((entry) => entry.id === expectedAction.id)

        expect(catalogEntry).toBeDefined()
        expect(resolvedEntry).toBeDefined()
        expect(Boolean(catalogEntry?.confirmable)).toBe(expectedAction.confirmable)
        expect(Boolean(resolvedEntry?.confirmable)).toBe(expectedAction.confirmable)
        expect(Boolean(catalogEntry?.pinned)).toBe(expectedAction.pinned)
        expect(Boolean(resolvedEntry?.pinned)).toBe(expectedAction.pinned)
        if (expectedAction.confirmable) {
          expect(resolvedEntry?.asksFirst).toBe(true)
        } else {
          expect(resolvedEntry?.asksFirst).toBeUndefined()
        }
      }
    }

    const gmailReply = getAppActions('gmail').find((item) => item.id === 'reply')
    expect(gmailReply).toMatchObject({
      id: 'reply',
      name: 'Draft a reply',
      description: 'Draft a reply to an existing email for you to review and copy.',
      confirmable: false
    })

    const gmailDraft = getAppActions('gmail').find((item) => item.id === 'draft')
    expect(gmailDraft).toMatchObject({
      id: 'draft',
      description: 'Save an email draft without sending it.',
      confirmable: true,
      asksFirst: true
    })

    const calendarDelete = getAppActions('googlecalendar').find((item) => item.id === 'delete')
    expect(calendarDelete).toMatchObject({
      id: 'delete',
      confirmable: true,
      asksFirst: true,
      pinned: true
    })

    const driveDelete = getAppActions('googlesuper').find((item) => item.id === 'drive-delete')
    expect(driveDelete).toMatchObject({
      id: 'drive-delete',
      confirmable: true,
      asksFirst: true,
      pinned: true
    })
  })
})

describe('AppDetailModal action permissions', () => {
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
  })

  it('initializes pills from actionPermissions, hides pills for non-confirmable actions, and calls onToggleActionPermission', async () => {
    const onToggleActionPermission = vi.fn()
    const gmail = INITIAL_APPS.find((entry) => entry.id === 'gmail')!

    await act(async () => {
      root.render(
        createElement(AppDetailModal, {
          app: gmail,
          onClose: () => {},
          actionPermissions: {
            'gmail:send': false,
            'gmail:draft': true
          },
          onToggleActionPermission,
          portal: false
        })
      )
    })

    const sendPill = findActionPill(container, 'Send an email')
    const draftPill = findActionPill(container, 'Draft an email')
    const replyRow = findActionRow(container, 'Draft a reply')
    const replyPill = findActionPill(container, 'Draft a reply')
    const readPill = findActionPill(container, 'Read and search mail')

    expect(sendPill).not.toBeNull()
    expect(getNodeText(sendPill)).toBe("Don't ask")
    expect(getAttr(sendPill!, 'aria-pressed')).toBe('false')
    expect(isDisabled(sendPill!)).toBe(false)

    expect(draftPill).not.toBeNull()
    expect(getNodeText(draftPill)).toBe('Ask permission')
    expect(getAttr(draftPill!, 'aria-pressed')).toBe('true')

    expect(replyRow).not.toBeNull()
    expect(replyPill).toBeNull()
    expect(readPill).toBeNull()

    await clickNode(sendPill!)
    expect(onToggleActionPermission).toHaveBeenCalledWith('gmail', 'send', true)
    expect(getNodeText(findActionPill(container, 'Send an email'))).toBe('Ask permission')
  })

  it('keeps pinned destructive delete actions locked and ignores clicks even with stale false overrides', async () => {
    const onToggleActionPermission = vi.fn()
    const calendar = INITIAL_APPS.find((entry) => entry.id === 'googlecalendar')!
    const drive = INITIAL_APPS.find((entry) => entry.id === 'googlesuper')!

    await act(async () => {
      root.render(
        createElement(AppDetailModal, {
          app: calendar,
          onClose: () => {},
          actionPermissions: { 'googlecalendar:delete': false },
          onToggleActionPermission,
          portal: false
        })
      )
    })

    const calDeletePill = findActionPill(container, 'Delete an event')
    expect(calDeletePill).not.toBeNull()
    expect(isDisabled(calDeletePill!)).toBe(true)
    expect(hasClass(calDeletePill!, 'app-action-pill--locked')).toBe(true)
    expect(getAttr(calDeletePill!, 'title')).toBe(
      'Always asks permission for destructive actions'
    )
    expect(getAttr(calDeletePill!, 'aria-pressed')).toBe('true')
    expect(getNodeText(calDeletePill)).toBe('Ask permission')

    await clickNode(calDeletePill!)
    expect(onToggleActionPermission).not.toHaveBeenCalled()
    expect(getNodeText(findActionPill(container, 'Delete an event'))).toBe('Ask permission')

    await act(async () => {
      root.render(
        createElement(AppDetailModal, {
          app: drive,
          onClose: () => {},
          actionPermissions: { 'googlesuper:drive-delete': false },
          onToggleActionPermission,
          portal: false
        })
      )
    })

    const driveDeletePill = findActionPill(container, 'Delete a file or folder')
    expect(driveDeletePill).not.toBeNull()
    expect(isDisabled(driveDeletePill!)).toBe(true)
    expect(hasClass(driveDeletePill!, 'app-action-pill--locked')).toBe(true)
    expect(getAttr(driveDeletePill!, 'title')).toBe(
      'Always asks permission for destructive actions'
    )
    expect(getAttr(driveDeletePill!, 'aria-pressed')).toBe('true')
    expect(getNodeText(driveDeletePill)).toBe('Ask permission')

    await clickNode(driveDeletePill!)
    expect(onToggleActionPermission).not.toHaveBeenCalled()
  })

  it('still toggles confirmable pills locally in standalone mode without actionPermissions', async () => {
    const slack = INITIAL_APPS.find((entry) => entry.id === 'slack')!

    await act(async () => {
      root.render(
        createElement(AppDetailModal, {
          app: slack,
          onClose: () => {},
          portal: false
        })
      )
    })

    const sendPill = findActionPill(container, 'Send a message')!
    expect(getNodeText(sendPill)).toBe('Ask permission')
    await clickNode(sendPill)
    expect(getNodeText(findActionPill(container, 'Send a message'))).toBe("Don't ask")
  })
})

describe('AppsPage action permission persistence', () => {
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

  async function renderPage(): Promise<MockDomNode> {
    await act(async () => {
      root.render(createElement(ToastProvider, { portal: false, children: createElement(AppsPage) }))
    })
    await act(async () => {
      await Promise.resolve()
      await Promise.resolve()
    })
    return (minDocument as unknown as { body: MockDomNode }).body
  }

  it('loads persisted permissions on mount, persists toggles, keeps state across modal reopen, and syncs live on onSettingsChanged', async () => {
    let settingsChangedListener: ((settings: KestrelSettings) => void) | undefined
    const getIntegrationActionPermissions = vi.fn(async () => ({ 'gmail:send': false }))
    const setIntegrationActionPermission = vi.fn(
      async (_appId, actionId, asksFirst) => ({
        'gmail:send': false,
        [`gmail:${actionId}`]: asksFirst
      })
    )
    const onSettingsChanged = vi.fn((cb: (settings: KestrelSettings) => void) => {
      settingsChangedListener = cb
      return () => {
        settingsChangedListener = undefined
      }
    })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getIntegrationsStatus: vi.fn(async () => MOCK_STATUS),
      onIntegrationsChanged: vi.fn(() => () => {}),
      refreshIntegrations: vi.fn(async () => MOCK_STATUS),
      getIntegrationActionPermissions,
      setIntegrationActionPermission,
      onSettingsChanged
    }

    const body = await renderPage()
    expect(getIntegrationActionPermissions).toHaveBeenCalledTimes(1)

    // Open Gmail modal -> Send an email starts as "Don't ask"
    await clickNode(findRowByAppName(container, 'Gmail'))
    let modal = findNode(body, (n) => getAttr(n, 'role') === 'dialog')!
    expect(modal).not.toBeNull()
    expect(getNodeText(findActionPill(modal, 'Send an email'))).toBe("Don't ask")
    expect(getNodeText(findActionPill(modal, 'Draft an email'))).toBe('Ask permission')

    // Toggle Draft an email -> calls backend and updates to "Don't ask"
    await clickNode(findActionPill(modal, 'Draft an email')!)
    await act(async () => {
      await Promise.resolve()
    })
    expect(setIntegrationActionPermission).toHaveBeenCalledWith('gmail', 'draft', false)
    expect(getNodeText(findActionPill(modal, 'Draft an email'))).toBe("Don't ask")

    // Close and reopen Gmail modal -> persisted "Don't ask" state stays intact
    await clickNode(findNode(modal, (n) => hasClass(n, 'app-detail-close'))!)
    expect(findNode(body, (n) => getAttr(n, 'role') === 'dialog')).toBeNull()

    await clickNode(findRowByAppName(container, 'Gmail'))
    modal = findNode(body, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(findActionPill(modal, 'Send an email'))).toBe("Don't ask")
    expect(getNodeText(findActionPill(modal, 'Draft an email'))).toBe("Don't ask")

    // Live account switch / external settings change updates open modal immediately
    await act(async () => {
      settingsChangedListener?.({
        hotkey: 'Alt+Space',
        asrMode: 'nemo',
        dictation: {} as KestrelSettings['dictation'],
        speech: {} as KestrelSettings['speech'],
        languageModel: {} as KestrelSettings['languageModel'],
        agentMemory: {} as KestrelSettings['agentMemory'],
        integrationActionPermissions: {
          'gmail:send': true,
          'slack:send': false
        }
      })
    })
    expect(getNodeText(findActionPill(modal, 'Send an email'))).toBe('Ask permission')
    expect(getNodeText(findActionPill(modal, 'Draft an email'))).toBe('Ask permission')

    // Close Gmail and open Slack -> Slack reflects updated integrationActionPermissions
    await clickNode(findNode(modal, (n) => hasClass(n, 'app-detail-close'))!)
    await clickNode(findRowByAppName(container, 'Slack'))
    const slackModal = findNode(body, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(findActionPill(slackModal, 'Send a message'))).toBe("Don't ask")
  })

  it('reverts optimistic toggle and shows an error toast if setIntegrationActionPermission fails', async () => {
    const setIntegrationActionPermission = vi.fn(async () => {
      throw new Error('Could not save permission')
    })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getIntegrationsStatus: vi.fn(async () => MOCK_STATUS),
      onIntegrationsChanged: vi.fn(() => () => {}),
      refreshIntegrations: vi.fn(async () => MOCK_STATUS),
      getIntegrationActionPermissions: vi.fn(async () => ({})),
      setIntegrationActionPermission,
      onSettingsChanged: vi.fn(() => () => {})
    }

    const body = await renderPage()
    await clickNode(findRowByAppName(container, 'Gmail'))
    const modal = findNode(body, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(findActionPill(modal, 'Send an email'))).toBe('Ask permission')

    await clickNode(findActionPill(modal, 'Send an email')!)
    await act(async () => {
      await Promise.resolve()
    })

    expect(setIntegrationActionPermission).toHaveBeenCalledWith('gmail', 'send', false)
    expect(getNodeText(findActionPill(modal, 'Send an email'))).toBe('Ask permission')

    const toast = findNode(body, (n) => hasClass(n, 'toast'))
    expect(toast).not.toBeNull()
    expect(hasClass(toast!, 'toast-error')).toBe(true)
    expect(getNodeText(findNode(toast!, (n) => hasClass(n, 'toast-message')))).toBe(
      'Could not save permission'
    )
  })

  it('rolls back existing false override on error and keeps pinned delete locked inside AppsPage modal', async () => {
    const setIntegrationActionPermission = vi.fn(async () => {
      throw new Error('Save failed')
    })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getIntegrationsStatus: vi.fn(async () => MOCK_STATUS),
      onIntegrationsChanged: vi.fn(() => () => {}),
      refreshIntegrations: vi.fn(async () => MOCK_STATUS),
      getIntegrationActionPermissions: vi.fn(async () => ({
        'gmail:send': false,
        'googlecalendar:delete': false
      })),
      setIntegrationActionPermission,
      onSettingsChanged: vi.fn(() => () => {})
    }

    const body = await renderPage()

    await clickNode(findRowByAppName(container, 'Gmail'))
    const gmailModal = findNode(body, (n) => getAttr(n, 'role') === 'dialog')!
    expect(getNodeText(findActionPill(gmailModal, 'Send an email'))).toBe("Don't ask")

    await clickNode(findActionPill(gmailModal, 'Send an email')!)
    await act(async () => {
      await Promise.resolve()
    })

    expect(setIntegrationActionPermission).toHaveBeenCalledWith('gmail', 'send', true)
    expect(getNodeText(findActionPill(gmailModal, 'Send an email'))).toBe("Don't ask")
    await clickNode(findNode(gmailModal, (n) => hasClass(n, 'app-detail-close'))!)

    await clickNode(findRowByAppName(container, 'Google Calendar'))
    const calModal = findNode(body, (n) => getAttr(n, 'role') === 'dialog')!
    const calDeletePill = findActionPill(calModal, 'Delete an event')!
    expect(isDisabled(calDeletePill)).toBe(true)
    expect(getNodeText(calDeletePill)).toBe('Ask permission')
    await clickNode(calDeletePill)
    expect(setIntegrationActionPermission).toHaveBeenCalledTimes(1)
  })
})
