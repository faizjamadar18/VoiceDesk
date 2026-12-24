import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC } from '../../shared/types'

const electronMocks = vi.hoisted(() => ({
  screenOn: vi.fn(),
  screenRemoveListener: vi.fn(),
  getPrimaryDisplay: vi.fn(() => ({
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 0, width: 1440, height: 860 },
    scaleFactor: 1
  })),
  getDisplayNearestPoint: vi.fn(() => ({
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    workArea: { x: 0, y: 0, width: 1440, height: 860 },
    scaleFactor: 1
  })),
  getCursorScreenPoint: vi.fn(() => ({ x: 720, y: 760 }))
}))

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  screen: {
    on: electronMocks.screenOn,
    removeListener: electronMocks.screenRemoveListener,
    getPrimaryDisplay: electronMocks.getPrimaryDisplay,
    getDisplayNearestPoint: electronMocks.getDisplayNearestPoint,
    getCursorScreenPoint: electronMocks.getCursorScreenPoint
  }
}))

import {
  ERROR_AUTO_HIDE_MS,
  ElectronPillWindowPresenter,
  PILL_WIDTH,
  PillWindowController
} from './pill-window'

function createFakeBrowserWindow() {
  let visible = false
  let bounds = { x: 490, y: 608, width: PILL_WIDTH, height: 240 }
  const sent: Array<{ channel: string; payload: unknown }> = []
  const winListeners = new Map<string, Array<(...args: unknown[]) => void>>()
  const wcListeners = new Map<string, Array<(...args: unknown[]) => void>>()

  const win = {
    isDestroyed: vi.fn(() => false),
    isVisible: vi.fn(() => visible),
    showInactive: vi.fn(() => {
      visible = true
    }),
    hide: vi.fn(() => {
      visible = false
    }),
    moveTop: vi.fn(),
    setAlwaysOnTop: vi.fn(),
    setIgnoreMouseEvents: vi.fn(),
    getBounds: vi.fn(() => bounds),
    getContentBounds: vi.fn(() => bounds),
    setBounds: vi.fn((next: typeof bounds) => {
      bounds = next
    }),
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

describe('PillWindowController & ElectronPillWindowPresenter mic notice', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    electronMocks.getCursorScreenPoint.mockReturnValue({ x: 720, y: 760 })
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('widens PILL_WIDTH cleanly so the VoiceDesk mic notice fits on one row', () => {
    expect(PILL_WIDTH).toBeGreaterThanOrEqual(440)
  })

  it('shows mic notice without auto-hide, enables pointer over notice region even in error/idle state, and clears on startRecording or clearMicNotice', () => {
    const { win, sent } = createFakeBrowserWindow()
    const presenter = new ElectronPillWindowPresenter(win as unknown as Electron.BrowserWindow)
    const controller = new PillWindowController(presenter)

    presenter.handleReady()
    sent.length = 0
    win.setIgnoreMouseEvents.mockClear()

    controller.showMicNotice('no-signal')
    expect(win.showInactive).toHaveBeenCalled()
    expect(sent).toContainEqual({
      channel: IPC.pillMicNotice,
      payload: { reason: 'no-signal' }
    })

    // Report popup region inside the window; cursor is at (720, 760), window at (490, 608) => local (230, 152).
    const content = win.getContentBounds()
    const region = {
      left: 100,
      top: 120,
      width: 300,
      height: 60
    }
    electronMocks.getCursorScreenPoint.mockReturnValue({
      x: content.x + 200,
      y: content.y + 150
    })
    controller.setRegion(region)

    // Pointer capture enabled (ignore=false)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

    // Does NOT auto-hide even well past ERROR_AUTO_HIDE_MS
    vi.advanceTimersByTime(ERROR_AUTO_HIDE_MS * 10)
    expect(sent.filter((entry) => entry.channel === IPC.pillMicNotice)).toEqual([
      { channel: IPC.pillMicNotice, payload: { reason: 'no-signal' } }
    ])

    // Re-emits active notice on handleReady (e.g. after renderer reload)
    sent.length = 0
    presenter.handleReady()
    expect(sent).toContainEqual({
      channel: IPC.pillMicNotice,
      payload: { reason: 'no-signal' }
    })

    // Also keeps pointer capture enabled even if state mode is 'error'
    presenter.update({ mode: 'error', error: 'Oops' })
    controller.setRegion(region)
    expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(false)

    // Clearing notice sends null and lets click-through restore when error mode clears
    sent.length = 0
    controller.clearMicNotice()
    expect(sent).toContainEqual({
      channel: IPC.pillMicNotice,
      payload: null
    })
    if (process.platform === 'win32') {
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)
    } else {
      expect(win.setIgnoreMouseEvents).toHaveBeenLastCalledWith(true, { forward: true })
    }

    // Starting a new recording also clears an active notice
    controller.showMicNotice('permission-denied')
    sent.length = 0
    controller.startRecording()
    expect(sent).toContainEqual({
      channel: IPC.pillMicNotice,
      payload: null
    })

    controller.dispose()
  })
})
