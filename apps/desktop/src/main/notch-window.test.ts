import { beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../shared/types'

const electronMocks = vi.hoisted(() => ({
  screenOn: vi.fn(),
  screenRemoveListener: vi.fn(),
  getPrimaryDisplay: vi.fn(() => ({
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    scaleFactor: 1
  })),
  getCursorScreenPoint: vi.fn(() => ({ x: 0, y: 0 }))
}))

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  screen: {
    on: electronMocks.screenOn,
    removeListener: electronMocks.screenRemoveListener,
    getPrimaryDisplay: electronMocks.getPrimaryDisplay,
    getCursorScreenPoint: electronMocks.getCursorScreenPoint
  }
}))

import { NotchWindowPresenter } from './notch-window'

function createFakeBrowserWindow() {
  let visible = false
  let bounds = { x: 360, y: 0, width: 720, height: 300 }
  const sent: Array<{ channel: string; payload: unknown }> = []
  const winListeners = new Map<string, Array<(...args: unknown[]) => void>>()
  const wcListeners = new Map<string, Array<(...args: unknown[]) => void>>()

  const win = {
    isDestroyed: vi.fn(() => false),
    isVisible: vi.fn(() => visible),
    isFocused: vi.fn(() => false),
    show: vi.fn(() => {
      visible = true
    }),
    showInactive: vi.fn(() => {
      visible = true
    }),
    hide: vi.fn(() => {
      visible = false
    }),
    blur: vi.fn(),
    focus: vi.fn(),
    moveTop: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    setIgnoreMouseEvents: vi.fn(),
    setFocusable: vi.fn(),
    setSkipTaskbar: vi.fn(),
    getBounds: vi.fn(() => bounds),
    getContentBounds: vi.fn(() => bounds),
    setBounds: vi.fn((next: typeof bounds) => {
      bounds = next
    }),
    destroy: vi.fn(),
    on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
      const list = winListeners.get(event) ?? []
      list.push(cb)
      winListeners.set(event, list)
    }),
    webContents: {
      isDestroyed: vi.fn(() => false),
      on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        const list = wcListeners.get(event) ?? []
        list.push(cb)
        wcListeners.set(event, list)
      }),
      send: vi.fn((channel: string, payload?: unknown) => {
        sent.push({ channel, payload })
      })
    }
  }

  return { win, sent }
}

describe('NotchWindowPresenter.setRestingEnabled', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('does not re-show, re-raise, or re-emit idle state when restingEnabled is unchanged', () => {
    const { win, sent } = createFakeBrowserWindow()
    const presenter = new NotchWindowPresenter(win as unknown as Electron.BrowserWindow)

    presenter.setRestingEnabled(true)
    presenter.handleReady()

    expect(win.showInactive).toHaveBeenCalledTimes(1)
    expect(win.moveTop).toHaveBeenCalledTimes(1)
    expect(sent.filter((entry) => entry.channel === IPC.notchState)).toHaveLength(1)

    win.showInactive.mockClear()
    win.moveTop.mockClear()
    win.setAlwaysOnTop.mockClear()
    sent.length = 0

    // Calling setRestingEnabled(true) again (e.g., when hideTopNotch or another setting changes)
    // must be a no-op.
    presenter.setRestingEnabled(true)

    expect(win.showInactive).not.toHaveBeenCalled()
    expect(win.moveTop).not.toHaveBeenCalled()
    expect(win.setAlwaysOnTop).not.toHaveBeenCalled()
    expect(sent).toEqual([])

    // Disabling resting hides once; repeating false is also a no-op.
    presenter.setRestingEnabled(false)
    expect(win.hide).toHaveBeenCalledTimes(1)
    win.hide.mockClear()
    sent.length = 0

    presenter.setRestingEnabled(false)
    expect(win.hide).not.toHaveBeenCalled()
    expect(sent).toEqual([])

    presenter.dispose()
  })
})
