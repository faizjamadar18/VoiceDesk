import { describe, expect, it, vi, beforeEach } from 'vitest'
import { IPC, type NotchStatePayload } from '../shared/types'

const mockElectron = vi.hoisted(() => ({
  screenOn: vi.fn(),
  screenRemoveListener: vi.fn(),
  primaryDisplay: {
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    scaleFactor: 1
  },
  cursorPoint: { x: 0, y: 0 }
}))

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  screen: {
    on: mockElectron.screenOn,
    removeListener: mockElectron.screenRemoveListener,
    getPrimaryDisplay: () => mockElectron.primaryDisplay,
    getCursorScreenPoint: () => mockElectron.cursorPoint
  }
}))

import { NotchWindowPresenter } from './notch-window'

function createFakeBrowserWindow() {
  const send = vi.fn()
  const setIgnoreMouseEvents = vi.fn()
  const setBounds = vi.fn()
  const show = vi.fn()
  const showInactive = vi.fn()
  const hide = vi.fn()
  const focus = vi.fn()
  const blur = vi.fn()
  const setFocusable = vi.fn()
  const setSkipTaskbar = vi.fn()
  const moveTop = vi.fn()
  const setAlwaysOnTop = vi.fn()
  const destroy = vi.fn()

  const win = {
    isDestroyed: () => false,
    isVisible: () => true,
    isFocused: () => false,
    getBounds: () => ({ x: 600, y: 0, width: 720, height: 300 }),
    getContentBounds: () => ({ x: 600, y: 0, width: 720, height: 300 }),
    setBounds,
    setIgnoreMouseEvents,
    show,
    showInactive,
    hide,
    focus,
    blur,
    setFocusable,
    setSkipTaskbar,
    moveTop,
    setAlwaysOnTop,
    destroy,
    on: vi.fn(),
    webContents: {
      isDestroyed: () => false,
      on: vi.fn(),
      send
    }
  }

  return { win: win as unknown as Electron.BrowserWindow, send, setIgnoreMouseEvents }
}

describe('NotchWindowPresenter', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('enables pointer input during hands-free listening and disables it for push-to-talk listening', () => {
    const { win } = createFakeBrowserWindow()
    const presenter = new NotchWindowPresenter(win)
    presenter.handleReady()

    const pttListening: NotchStatePayload = {
      phase: 'listening',
      transcript: null,
      message: null,
      handsFree: false,
      at: 100
    }
    expect(presenter.shouldEnableInput(pttListening)).toBe(false)

    const handsFreeListening: NotchStatePayload = {
      phase: 'listening',
      transcript: null,
      message: null,
      handsFree: true,
      at: 200
    }
    expect(presenter.shouldEnableInput(handsFreeListening)).toBe(true)

    presenter.dispose()
  })

  it('forwards handsFree/skipSound on session lifecycle and sends focusInput, timeLimitWarning, and autoEnded', () => {
    const { win, send } = createFakeBrowserWindow()
    const presenter = new NotchWindowPresenter(win)

    // Queued start with options before ready
    presenter.startSession(42, { handsFree: true, skipSound: true })
    expect(send).not.toHaveBeenCalled()

    presenter.handleReady()
    expect(send).toHaveBeenCalledWith(IPC.notchStart, {
      sessionId: 42,
      handsFree: true,
      skipSound: true
    })

    presenter.stopSession({ handsFree: true })
    expect(send).toHaveBeenCalledWith(IPC.notchStop, { handsFree: true })

    presenter.cancelSession({ skipSound: true })
    expect(send).toHaveBeenCalledWith(IPC.notchCancel, { skipSound: true })

    presenter.focusInput()
    expect(send).toHaveBeenCalledWith(IPC.notchFocusInput)

    presenter.sendTimeLimitWarning(60)
    expect(send).toHaveBeenCalledWith(IPC.notchTimeLimitWarning, { remainingSeconds: 60 })

    presenter.sendAutoEnded()
    expect(send).toHaveBeenCalledWith(IPC.notchAutoEnded)

    presenter.dispose()
  })
})
