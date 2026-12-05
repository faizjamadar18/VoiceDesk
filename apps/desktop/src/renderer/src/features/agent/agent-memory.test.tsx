// @ts-expect-error min-document lacks types
import minDocument from 'min-document'
import { act, createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_MEMORY_MAX_CHARS,
  type AgentMemorySettings,
  type KestrelApi,
  type KestrelSettings
} from '../../../../shared/types'
import { DashboardApp } from '../../App'
import { ToastProvider } from '../../components/Toast'
import { ThemeProvider } from '../../context/ThemeContext'
import { AgentPage } from './AgentPage'
import { DEFAULT_AGENT_SETTINGS } from './dummy-data'
import {
  PREFERENCES_FILE_MAX_CHARS,
  PREFERENCES_STRINGS,
  PreferencesFileEditor
} from './PreferencesFileEditor'

interface MockDomNode {
  childNodes?: MockDomNode[]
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
  focus?: () => void
  [key: string]: unknown
}

function setupMockDom(): void {
  const doc = minDocument as unknown as {
    body: MockDomNode
    documentElement: { classList?: { add: () => void; remove: () => void } }
    createElement: (tag: string) => MockDomNode
    createTextNode: (text: string) => MockDomNode
    addEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void
    removeEventListener?: (type: string, listener: EventListenerOrEventListenerObject) => void
  }
  if (!doc.documentElement.classList) {
    doc.documentElement.classList = {
      add: () => {},
      remove: () => {}
    }
  }
  if (!doc.addEventListener) {
    doc.addEventListener = () => {}
  }
  if (!doc.removeEventListener) {
    doc.removeEventListener = () => {}
  }
  const docAny = doc as unknown as { __kestrelAgentMemoryPatched?: boolean }
  if (!docAny.__kestrelAgentMemoryPatched) {
    docAny.__kestrelAgentMemoryPatched = true
    const origCreateElement = doc.createElement
    doc.createElement = function wrappedCreateElement(tag: string): MockDomNode {
      const el = origCreateElement.call(this, tag)
      if (tag.toLowerCase() === 'video') {
        el.play = () => Promise.resolve()
      }
      el.focus = () => {}
      return el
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

function getRawText(node?: MockDomNode | null): string {
  if (!node) return ''
  if (typeof node.data === 'string' && !node.tagName) {
    return node.data
  }
  let text = node.textContent || ''
  if (node.childNodes) {
    for (const child of node.childNodes) {
      const childText = getRawText(child)
      if (!childText) continue
      const isTextChild = typeof child.data === 'string' && !child.tagName
      text += isTextChild ? childText : ` ${childText}`
    }
  }
  return text
}

function getNodeText(node?: MockDomNode | null): string {
  return getRawText(node).replace(/\s+/g, ' ').trim()
}

function getInputValue(node: MockDomNode): string {
  const props = getProps(node)
  if (props && typeof props.value === 'string') return props.value
  return typeof node.value === 'string' ? node.value : ''
}

function isDisabled(node: MockDomNode): boolean {
  const props = getProps(node)
  if (props && typeof props.disabled === 'boolean') return props.disabled
  return Boolean(node.disabled)
}

async function clickNode(node: MockDomNode): Promise<void> {
  const props = getProps(node)
  const onClick = props?.onClick as ((e: { stopPropagation: () => void }) => unknown) | undefined
  if (!onClick) {
    throw new Error('Node has no onClick handler')
  }
  await act(async () => {
    await onClick({ stopPropagation: () => {} })
  })
}

async function focusInput(node: MockDomNode): Promise<void> {
  const props = getProps(node)
  const onFocus = props?.onFocus as ((e: Record<string, unknown>) => void) | undefined
  if (onFocus) {
    await act(async () => {
      onFocus({ target: node })
    })
  }
}

async function changeInput(node: MockDomNode, value: string): Promise<void> {
  const props = getProps(node)
  const onChange = props?.onChange as
    | ((e: { target: { value: string }; currentTarget: { value: string } }) => void)
    | undefined
  if (!onChange) {
    throw new Error('Node has no onChange handler')
  }
  await act(async () => {
    onChange({ target: { value }, currentTarget: { value } })
  })
}

async function blurInput(
  node: MockDomNode,
  relatedTarget: { closest?: (selector: string) => unknown } | null = null
): Promise<void> {
  const props = getProps(node)
  const onBlur = props?.onBlur as
    | ((e: { relatedTarget: unknown; target: MockDomNode }) => void)
    | undefined
  if (!onBlur) {
    throw new Error('Node has no onBlur handler')
  }
  await act(async () => {
    onBlur({ relatedTarget, target: node })
  })
}

async function keyDownInput(node: MockDomNode, key: string): Promise<void> {
  const props = getProps(node)
  const onKeyDown = props?.onKeyDown as
    | ((e: {
        key: string
        preventDefault: () => void
        currentTarget: MockDomNode
      }) => void)
    | undefined
  if (!onKeyDown) {
    throw new Error('Node has no onKeyDown handler')
  }
  await act(async () => {
    onKeyDown({
      key,
      preventDefault: () => {},
      currentTarget: node
    })
  })
}

async function flushMicrotasks(): Promise<void> {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
  })
}

function installLocalStorageMock(): void {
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
}

function makeMemory(overrides: Partial<AgentMemorySettings> = {}): AgentMemorySettings {
  return {
    firstName: '',
    lastName: '',
    preferencesMd: '',
    previousPreferencesMd: null,
    updatedAt: null,
    ...overrides
  }
}

describe('Agent Memory & Profile persistence, live sync, and Dashboard greeting', () => {
  let container: MockDomNode
  let root: Root

  beforeEach(() => {
    installLocalStorageMock()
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
    delete (globalThis.window as unknown as { kestrel?: unknown }).kestrel
    delete (globalThis as unknown as { localStorage?: unknown }).localStorage
    vi.restoreAllMocks()
  })

  it('hydrates First Name, Last Name, Memory markdown, and hasPrevious from getAgentMemory() including empty string previousPreferencesMd', async () => {
    const getAgentMemory = vi.fn(async () =>
      makeMemory({
        firstName: 'Ada',
        lastName: 'Lovelace',
        preferencesMd: '# Goal\n- Build the Analytical Engine',
        previousPreferencesMd: '',
        updatedAt: '2026-12-01T10:00:00.000Z'
      })
    )

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettings: vi.fn(async () => ({}) as KestrelSettings),
      getAgentMemory,
      onSettingsChanged: vi.fn(() => () => {})
    }

    await act(async () => {
      root.render(createElement(AgentPage))
    })
    await flushMicrotasks()

    expect(getAgentMemory).toHaveBeenCalledTimes(1)

    const firstNameInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'aria-label') === 'First name'
    )!
    const lastNameInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'aria-label') === 'Last name'
    )!
    expect(getInputValue(firstNameInput)).toBe('Ada')
    expect(getInputValue(lastNameInput)).toBe('Lovelace')

    // Expand Memory drawer
    const drawerBtn = findNode(container, (n) => hasClass(n, 'agent-memory-drawer-header'))!
    await clickNode(drawerBtn)

    const preview = findNode(container, (n) => hasClass(n, 'agent-preferences-preview'))!
    expect(getNodeText(preview)).toContain('Build the Analytical Engine')

    const undoBtn = findNode(container, (n) => hasClass(n, 'agent-preferences-undo-btn'))!
    expect(isDisabled(undoBtn)).toBe(false)
  })

  it('hydrates empty agentMemory without showing stale hardcoded "Faiz" and falls back to getSettings().agentMemory', async () => {
    expect(DEFAULT_AGENT_SETTINGS.userProfile.firstName).toBe('')

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettings: vi.fn(
        async () =>
          ({
            agentMemory: makeMemory({
              firstName: '',
              lastName: '',
              preferencesMd: '## Preferences\n- Concise replies',
              previousPreferencesMd: null
            })
          }) as KestrelSettings
      ),
      onSettingsChanged: vi.fn(() => () => {})
    }

    await act(async () => {
      root.render(createElement(AgentPage))
    })
    await flushMicrotasks()

    const firstNameInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'aria-label') === 'First name'
    )!
    expect(getInputValue(firstNameInput)).toBe('')

    const drawerBtn = findNode(container, (n) => hasClass(n, 'agent-memory-drawer-header'))!
    await clickNode(drawerBtn)

    const preview = findNode(container, (n) => hasClass(n, 'agent-preferences-preview'))!
    expect(getNodeText(preview)).toContain('Concise replies')

    const undoBtn = findNode(container, (n) => hasClass(n, 'agent-preferences-undo-btn'))!
    expect(isDisabled(undoBtn)).toBe(true)
  })

  it('updates name inputs immediately on onChange without IPC spam and persists trimmed First/Last Name once on onBlur', async () => {
    let persisted = makeMemory()
    const updateAgentProfile = vi.fn(async (input: { firstName: string; lastName: string }) => {
      persisted = makeMemory({
        ...persisted,
        firstName: input.firstName.trim(),
        lastName: input.lastName.trim()
      })
      return persisted
    })
    const onUpdateUserProfile = vi.fn()

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettings: vi.fn(async () => ({ agentMemory: persisted }) as KestrelSettings),
      getAgentMemory: vi.fn(async () => persisted),
      updateAgentProfile,
      onSettingsChanged: vi.fn(() => () => {})
    }

    await act(async () => {
      root.render(createElement(AgentPage, { onUpdateUserProfile }))
    })
    await flushMicrotasks()

    const firstNameInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'aria-label') === 'First name'
    )!
    const lastNameInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'aria-label') === 'Last name'
    )!

    // Typing updates input immediately without calling IPC on every keystroke
    await focusInput(firstNameInput)
    await changeInput(firstNameInput, 'G')
    await changeInput(firstNameInput, 'Gr')
    await changeInput(firstNameInput, '  Grace  ')
    expect(getInputValue(firstNameInput)).toBe('  Grace  ')
    expect(updateAgentProfile).not.toHaveBeenCalled()

    // Blur commits once with trimmed values
    await blurInput(firstNameInput)
    await flushMicrotasks()
    expect(updateAgentProfile).toHaveBeenCalledTimes(1)
    expect(updateAgentProfile).toHaveBeenCalledWith({
      firstName: 'Grace',
      lastName: ''
    })
    expect(getInputValue(firstNameInput)).toBe('Grace')
    expect(onUpdateUserProfile).toHaveBeenCalled()

    // Blurring an unchanged field does not trigger redundant IPC
    await focusInput(lastNameInput)
    await blurInput(lastNameInput)
    expect(updateAgentProfile).toHaveBeenCalledTimes(1)

    // Updating Last Name and blurring persists both First & Last Name
    await focusInput(lastNameInput)
    await changeInput(lastNameInput, 'Hopper')
    expect(updateAgentProfile).toHaveBeenCalledTimes(1)
    await blurInput(lastNameInput)
    await flushMicrotasks()
    expect(updateAgentProfile).toHaveBeenCalledTimes(2)
    expect(updateAgentProfile).toHaveBeenLastCalledWith({
      firstName: 'Grace',
      lastName: 'Hopper'
    })
    expect(getInputValue(lastNameInput)).toBe('Hopper')
  })

  it('persists manual Memory edits via saveAgentMemory, preserves cleared "", and reverts via undoAgentMemory', async () => {
    let state = makeMemory()
    const saveAgentMemory = vi.fn(async (preferencesMd: string) => {
      state = makeMemory({
        ...state,
        previousPreferencesMd: state.preferencesMd,
        preferencesMd,
        updatedAt: '2026-12-05T11:00:00.000Z'
      })
      return state
    })
    const undoAgentMemory = vi.fn(async () => {
      state = makeMemory({
        ...state,
        preferencesMd: state.previousPreferencesMd ?? '',
        previousPreferencesMd: null,
        updatedAt: '2026-12-05T11:01:00.000Z'
      })
      return state
    })

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettings: vi.fn(async () => ({ agentMemory: state }) as KestrelSettings),
      getAgentMemory: vi.fn(async () => state),
      saveAgentMemory,
      undoAgentMemory,
      onSettingsChanged: vi.fn(() => () => {})
    }

    await act(async () => {
      root.render(createElement(AgentPage))
    })
    await flushMicrotasks()

    await clickNode(findNode(container, (n) => hasClass(n, 'agent-memory-drawer-header'))!)

    // Undo starts disabled
    expect(
      isDisabled(findNode(container, (n) => hasClass(n, 'agent-preferences-undo-btn'))!)
    ).toBe(true)

    // Enter edit mode and save new memory
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-edit-btn'))!)
    const textarea1 = findNode(container, (n) => hasClass(n, 'agent-preferences-textarea'))!
    await changeInput(textarea1, '# Preferences\n- Concise replies')
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-save-btn'))!)
    await flushMicrotasks()

    expect(saveAgentMemory).toHaveBeenCalledTimes(1)
    expect(saveAgentMemory).toHaveBeenCalledWith('# Preferences\n- Concise replies')
    expect(
      getNodeText(findNode(container, (n) => hasClass(n, 'agent-preferences-preview'))!)
    ).toContain('Concise replies')

    // Undo is now enabled (previousPreferencesMd is '')
    expect(
      isDisabled(findNode(container, (n) => hasClass(n, 'agent-preferences-undo-btn'))!)
    ).toBe(false)

    // Clear memory to "" and save — must preserve "" cleanly
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-edit-btn'))!)
    const textarea2 = findNode(container, (n) => hasClass(n, 'agent-preferences-textarea'))!
    await changeInput(textarea2, '')
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-save-btn'))!)
    await flushMicrotasks()

    expect(saveAgentMemory).toHaveBeenCalledTimes(2)
    expect(saveAgentMemory).toHaveBeenLastCalledWith('')
    const emptyPreview = findNode(container, (n) => hasClass(n, 'agent-preferences-preview'))!
    expect(getNodeText(emptyPreview)).toContain(PREFERENCES_STRINGS.agentPreferencesEmpty)

    // Undo restores '# Preferences\n- Concise replies' and disables Undo
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-undo-btn'))!)
    await flushMicrotasks()

    expect(undoAgentMemory).toHaveBeenCalledTimes(1)
    expect(
      getNodeText(findNode(container, (n) => hasClass(n, 'agent-preferences-preview'))!)
    ).toContain('Concise replies')
    expect(
      isDisabled(findNode(container, (n) => hasClass(n, 'agent-preferences-undo-btn'))!)
    ).toBe(true)
  })

  it('falls back cleanly to local state & callbacks when saveAgentMemory/undoAgentMemory are undefined and surfaces IPC save errors', async () => {
    const onSavePreferences = vi.fn()
    const onUndoPreferences = vi.fn()

    await act(async () => {
      root.render(
        createElement(AgentPage, {
          initialSettings: {
            preferencesMd: '# Goal\n- Initial',
            previousPreferencesMd: null
          },
          onSavePreferences,
          onUndoPreferences
        })
      )
    })

    await clickNode(findNode(container, (n) => hasClass(n, 'agent-memory-drawer-header'))!)
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-edit-btn'))!)
    const textarea = findNode(container, (n) => hasClass(n, 'agent-preferences-textarea'))!
    await changeInput(textarea, '# Goal\n- Updated locally')
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-save-btn'))!)
    await flushMicrotasks()

    expect(onSavePreferences).toHaveBeenCalledWith('# Goal\n- Updated locally')
    expect(
      getNodeText(findNode(container, (n) => hasClass(n, 'agent-preferences-preview'))!)
    ).toContain('Updated locally')

    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-undo-btn'))!)
    await flushMicrotasks()
    expect(onUndoPreferences).toHaveBeenCalledTimes(1)
    expect(
      getNodeText(findNode(container, (n) => hasClass(n, 'agent-preferences-preview'))!)
    ).toContain('Initial')
    expect(
      isDisabled(findNode(container, (n) => hasClass(n, 'agent-preferences-undo-btn'))!)
    ).toBe(true)

    // Verify IPC rejection surfaces error and preserves draft
    await act(async () => {
      root.unmount()
    })
    root = createRoot(container as unknown as HTMLElement)
    const failingSave = vi.fn(async () => {
      throw new Error('Disk write failed')
    })
    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettings: vi.fn(async () => ({ agentMemory: makeMemory() }) as KestrelSettings),
      getAgentMemory: vi.fn(async () => makeMemory()),
      saveAgentMemory: failingSave,
      onSettingsChanged: vi.fn(() => () => {})
    }

    await act(async () => {
      root.render(createElement(AgentPage))
    })
    await flushMicrotasks()

    await clickNode(findNode(container, (n) => hasClass(n, 'agent-memory-drawer-header'))!)
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-edit-btn'))!)
    await changeInput(
      findNode(container, (n) => hasClass(n, 'agent-preferences-textarea'))!,
      '# Unsaved draft'
    )
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-save-btn'))!)
    await flushMicrotasks()

    expect(failingSave).toHaveBeenCalledWith('# Unsaved draft')
    expect(
      getNodeText(findNode(container, (n) => hasClass(n, 'agent-preferences-error'))!)
    ).toBe(PREFERENCES_STRINGS.agentPreferencesSaveError)
    expect(
      getInputValue(findNode(container, (n) => hasClass(n, 'agent-preferences-textarea'))!)
    ).toBe('# Unsaved draft')
  })

  it('updates Memory live via onSettingsChanged when not editing while protecting active manual edits and focused name edits', async () => {
    let settingsListener: ((next: KestrelSettings) => void) | null = null

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettings: vi.fn(
        async () =>
          ({
            agentMemory: makeMemory({
              firstName: 'Alan',
              lastName: 'Turing',
              preferencesMd: '# Goal\n- Initial goal'
            })
          }) as KestrelSettings
      ),
      getAgentMemory: vi.fn(async () =>
        makeMemory({
          firstName: 'Alan',
          lastName: 'Turing',
          preferencesMd: '# Goal\n- Initial goal'
        })
      ),
      onSettingsChanged: vi.fn((cb) => {
        settingsListener = cb
        return () => {
          settingsListener = null
        }
      })
    }

    await act(async () => {
      root.render(createElement(AgentPage))
    })
    await flushMicrotasks()

    await clickNode(findNode(container, (n) => hasClass(n, 'agent-memory-drawer-header'))!)

    // Not editing -> onSettingsChanged immediately updates memory preview + undo + profile
    await act(async () => {
      settingsListener?.({
        agentMemory: makeMemory({
          firstName: 'Ada',
          lastName: 'Lovelace',
          preferencesMd: '# Goal\n- Live auto-learned goal',
          previousPreferencesMd: '# Goal\n- Initial goal'
        })
      } as KestrelSettings)
    })

    expect(
      getInputValue(
        findNode(container, (n) => isTag(n, 'input') && getAttr(n, 'aria-label') === 'First name')!
      )
    ).toBe('Ada')
    expect(
      getNodeText(findNode(container, (n) => hasClass(n, 'agent-preferences-preview'))!)
    ).toContain('Live auto-learned goal')
    expect(
      isDisabled(findNode(container, (n) => hasClass(n, 'agent-preferences-undo-btn'))!)
    ).toBe(false)

    // Enter edit mode for memory and start typing an active manual draft
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-edit-btn'))!)
    const textarea = findNode(container, (n) => hasClass(n, 'agent-preferences-textarea'))!
    await changeInput(textarea, '# Goal\n- Active manual draft')

    // Also focus First Name and start typing an uncommitted edit
    const firstNameInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'aria-label') === 'First name'
    )!
    await focusInput(firstNameInput)
    await changeInput(firstNameInput, 'Ada-WIP')

    // Background auto-learning emits onSettingsChanged -> MUST NOT clobber active manual memory or focused name draft
    await act(async () => {
      settingsListener?.({
        agentMemory: makeMemory({
          firstName: 'Ada',
          lastName: 'Lovelace',
          preferencesMd: '# Goal\n- Background auto-learned update',
          previousPreferencesMd: '# Goal\n- Live auto-learned goal'
        })
      } as KestrelSettings)
    })

    expect(
      getInputValue(findNode(container, (n) => hasClass(n, 'agent-preferences-textarea'))!)
    ).toBe('# Goal\n- Active manual draft')
    expect(
      getInputValue(
        findNode(container, (n) => isTag(n, 'input') && getAttr(n, 'aria-label') === 'First name')!
      )
    ).toBe('Ada-WIP')

    // Cancelling edit reveals the latest background-synced memory
    await clickNode(findNode(container, (n) => hasClass(n, 'agent-preferences-cancel-btn'))!)
    expect(
      getNodeText(findNode(container, (n) => hasClass(n, 'agent-preferences-preview'))!)
    ).toContain('Background auto-learned update')
  })

  it('aligns PreferencesFileEditor max chars with AGENT_MEMORY_MAX_CHARS and uses VoiceDesk branding', async () => {
    expect(PREFERENCES_FILE_MAX_CHARS).toBe(AGENT_MEMORY_MAX_CHARS)
    expect(PREFERENCES_FILE_MAX_CHARS).toBe(4000)

    for (const value of Object.values(PREFERENCES_STRINGS)) {
      expect(value).not.toContain('VoiceOS')
    }

    await act(async () => {
      root.render(
        createElement(PreferencesFileEditor, {
          preferencesMd: '',
          hasPrevious: false
        })
      )
    })

    const previewText = getNodeText(
      findNode(container, (n) => hasClass(n, 'agent-preferences-preview'))!
    )
    expect(previewText).toContain('VoiceDesk')
    expect(previewText).not.toContain('VoiceOS')
  })

  it('syncs DashboardApp greeting with agentMemory.firstName from getSettings + onSettingsChanged and falls back cleanly', async () => {
    const settingsListeners: Array<(next: KestrelSettings) => void> = []
    const emitSettings = (next: KestrelSettings): void => {
      for (const cb of [...settingsListeners]) {
        cb(next)
      }
    }

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      listHistory: vi.fn(async () => []),
      getAuthState: vi.fn(async () => ({
        status: 'authenticated' as const,
        user: { id: 'u1', email: 'jordan@example.com', name: 'Jordan' },
        tokens: { accessToken: 'test-token' }
      })),
      onAuthStateChanged: vi.fn(() => () => {}),
      getSettings: vi.fn(
        async () =>
          ({
            agentVoiceId: 'gemini-live-zephyr',
            agentMemory: makeMemory({ firstName: 'Ada', lastName: 'Lovelace' })
          }) as KestrelSettings
      ),
      onSettingsChanged: vi.fn((cb) => {
        settingsListeners.push(cb)
        return () => {
          const idx = settingsListeners.indexOf(cb)
          if (idx >= 0) settingsListeners.splice(idx, 1)
        }
      })
    }

    await act(async () => {
      root.render(
        createElement(
          ThemeProvider,
          null,
          createElement(ToastProvider, null, createElement(DashboardApp))
        )
      )
    })
    await flushMicrotasks()

    const findGreetingText = (): string => {
      const greetingContainer = findNode(container, (n) => hasClass(n, 'greeting'))!
      const h1 = findNode(greetingContainer, (n) => isTag(n, 'h1'))!
      return getNodeText(h1)
    }

    expect(findGreetingText()).toMatch(/Good (morning|afternoon|evening), Ada$/)

    // Live update via onSettingsChanged
    await act(async () => {
      emitSettings({
        agentVoiceId: 'gemini-live-zephyr',
        agentMemory: makeMemory({ firstName: 'Grace', lastName: 'Hopper' })
      } as KestrelSettings)
    })
    expect(findGreetingText()).toMatch(/Good (morning|afternoon|evening), Grace$/)

    // Clearing agentMemory.firstName falls back to auth user name ('Jordan')
    await act(async () => {
      emitSettings({
        agentVoiceId: 'gemini-live-zephyr',
        agentMemory: makeMemory({ firstName: '', lastName: '' })
      } as KestrelSettings)
    })
    expect(findGreetingText()).toMatch(/Good (morning|afternoon|evening), Jordan$/)

    // Partial onSettingsChanged without agentMemory preserves fallback / existing firstName
    await act(async () => {
      emitSettings({
        agentVoiceId: 'gemini-live-zephyr',
        agentMemory: makeMemory({ firstName: 'Alan' })
      } as KestrelSettings)
    })
    expect(findGreetingText()).toMatch(/Good (morning|afternoon|evening), Alan$/)
    await act(async () => {
      emitSettings({
        agentVoiceId: 'xai-leo'
      } as KestrelSettings)
    })
    expect(findGreetingText()).toMatch(/Good (morning|afternoon|evening), Alan$/)
  })

  it('commits name edits on Enter without duplicate blur IPC and ignores stale out-of-order updateAgentProfile responses', async () => {
    const resolvers: Array<(value: AgentMemorySettings) => void> = []
    const updateAgentProfile = vi.fn(
      () =>
        new Promise<AgentMemorySettings>((resolve) => {
          resolvers.push(resolve)
        })
    )

    ;(globalThis.window as unknown as { kestrel: Partial<KestrelApi> }).kestrel = {
      getSettings: vi.fn(async () => ({ agentMemory: makeMemory() }) as KestrelSettings),
      getAgentMemory: vi.fn(async () => makeMemory()),
      updateAgentProfile,
      onSettingsChanged: vi.fn(() => () => {})
    }

    await act(async () => {
      root.render(createElement(AgentPage))
    })
    await flushMicrotasks()

    const firstNameInput = findNode(
      container,
      (n) => isTag(n, 'input') && getAttr(n, 'aria-label') === 'First name'
    )!

    await focusInput(firstNameInput)
    await changeInput(firstNameInput, '  First  ')
    await keyDownInput(firstNameInput, 'Enter')
    expect(updateAgentProfile).toHaveBeenCalledTimes(1)
    expect(updateAgentProfile).toHaveBeenLastCalledWith({
      firstName: 'First',
      lastName: ''
    })
    // Subsequent blur without changes must not fire a second IPC
    await blurInput(firstNameInput)
    expect(updateAgentProfile).toHaveBeenCalledTimes(1)

    // Second edit before first IPC resolves
    await focusInput(firstNameInput)
    await changeInput(firstNameInput, 'Second')
    await blurInput(firstNameInput)
    expect(updateAgentProfile).toHaveBeenCalledTimes(2)
    expect(updateAgentProfile).toHaveBeenLastCalledWith({
      firstName: 'Second',
      lastName: ''
    })

    // Resolve the second (newer) call first, then the first (stale) call
    await act(async () => {
      resolvers[1]?.(makeMemory({ firstName: 'Second', lastName: '' }))
      await Promise.resolve()
    })
    await act(async () => {
      resolvers[0]?.(makeMemory({ firstName: 'First', lastName: '' }))
      await Promise.resolve()
    })

    expect(getInputValue(firstNameInput)).toBe('Second')
  })
})
