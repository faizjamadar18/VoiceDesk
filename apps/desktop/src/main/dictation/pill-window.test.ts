import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IPC, type PillStatePayload } from '../../shared/types'

const mockElectron = vi.hoisted(() => ({
  screenOn: vi.fn(),
  screenRemoveListener: vi.fn(),
  primaryDisplay: {
    bounds: { x: 0, y: 0, width: 1920, height: 1080 },
    workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    scaleFactor: 1
  } as unknown as Electron.Display,
  cursorPoint: { x: 0, y: 0 }
}))

vi.mock('electron', () => ({
  BrowserWindow: vi.fn(),
  screen: {
    on: mockElectron.screenOn,
    removeListener: mockElectron.screenRemoveListener,
    getPrimaryDisplay: () => mockElectron.primaryDisplay,
    getDisplayNearestPoint: () => mockElectron.primaryDisplay,
    getCursorScreenPoint: () => mockElectron.cursorPoint
  }
}))

import {
  ElectronPillWindowPresenter,
  PILL_HEIGHT,
  PILL_WIDTH,
  PillWindowController,
  computePillPosition
} from './pill-window'

function createFakeBrowserWindow() {
  let visible = false
  const send = vi.fn()
  const setIgnoreMouseEvents = vi.fn()
  const setBounds = vi.fn()
  const showInactive = vi.fn(() => {
    visible = true
  })
  const hide = vi.fn(() => {
    visible = false
  })
  const moveTop = vi.fn()
  const setAlwaysOnTop = vi.fn()
  const bounds = computePillPosition(mockElectron.primaryDisplay)

  const win = {
    isDestroyed: () => false,
    isVisible: () => visible,
    getBounds: () => ({ ...bounds }),
    getContentBounds: () => ({ ...bounds }),
    setBounds,
    setIgnoreMouseEvents,
    showInactive,
    hide,
    moveTop,
    setAlwaysOnTop,
    on: vi.fn(),
    webContents: {
      isDestroyed: () => false,
      on: vi.fn(),
      send
    }
  }

  return {
    win: win as unknown as Electron.BrowserWindow,
    send,
    setIgnoreMouseEvents,
    moveTop,
    setAlwaysOnTop
  }
}

describe('ElectronPillWindowPresenter & PillWindowController', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.clearAllMocks()
    mockElectron.cursorPoint = { x: 0, y: 0 }
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('enables pointer interaction only when recording in hands-free mode and cursor is inside the pill region', () => {
    const { win, setIgnoreMouseEvents, moveTop } = createFakeBrowserWindow()
    const presenter = new ElectronPillWindowPresenter(win)
    const controller = new PillWindowController(presenter)
    presenter.handleReady()

    // Start in push-to-talk mode -> click-through even if region is reported and cursor is inside
    controller.startRecording({ handsFree: false })
    const bottomRegion = { left: 80, top: PILL_HEIGHT - 52, width: 220, height: 50 }
    mockElectron.cursorPoint = { x: 960, y: 990 }
    controller.setRegion(bottomRegion)
    vi.advanceTimersByTime(160)
    expect(setIgnoreMouseEvents).not.toHaveBeenCalledWith(false)

    // Upgrade to hands-free -> cursor inside region enables mouse events
    controller.setHandsFree(true)
    expect(setIgnoreMouseEvents).toHaveBeenCalledWith(false)
    expect(moveTop).toHaveBeenCalled()

    // Move cursor outside region -> polling restores click-through
    setIgnoreMouseEvents.mockClear()
    mockElectron.cursorPoint = { x: 100, y: 100 }
    vi.advanceTimersByTime(80)
    expect(setIgnoreMouseEvents).toHaveBeenCalledWith(true)

    // Move cursor back inside region -> mouse events enabled again
    setIgnoreMouseEvents.mockClear()
    mockElectron.cursorPoint = { x: 960, y: 990 }
    vi.advanceTimersByTime(80)
    expect(setIgnoreMouseEvents).toHaveBeenCalledWith(false)

    // Leaving recording (transcribing) disables pointer interaction
    setIgnoreMouseEvents.mockClear()
    controller.startTranscribing()
    expect(setIgnoreMouseEvents).toHaveBeenCalledWith(true)

    controller.dispose()
  })

  it('clears interaction on setRegion(null) and forwards hints/time-limit events when ready', () => {
    const { win, send, setIgnoreMouseEvents } = createFakeBrowserWindow()
    const presenter = new ElectronPillWindowPresenter(win)
    const controller = new PillWindowController(presenter)

    // Before ready, hints do not throw or send prematurely
    controller.showHandsFreeHint({
      currentShortcutKeys: ['control', 'shift'],
      handsFreeShortcutKeys: ['control', 'shift', 'space']
    })
    expect(send).not.toHaveBeenCalled()

    presenter.handleReady()
    controller.startRecording({ handsFree: true })
    mockElectron.cursorPoint = { x: 960, y: 990 }
    controller.setRegion({ left: 80, top: PILL_HEIGHT - 52, width: 220, height: 50 })
    expect(setIgnoreMouseEvents).toHaveBeenCalledWith(false)

    controller.setRegion(null)
    expect(setIgnoreMouseEvents).toHaveBeenLastCalledWith(true)

    controller.showHandsFreeHint({
      currentShortcutKeys: ['control', 'shift'],
      handsFreeShortcutKeys: ['control', 'shift', 'space']
    })
    controller.showSpaceHandsFreeHint({ triggerKeys: ['control', 'shift'] })
    controller.showTimeLimitWarning(60)
    controller.showAutoEnded()

    expect(send).toHaveBeenCalledWith(IPC.pillHandsFreeHint, {
      currentShortcutKeys: ['control', 'shift'],
      handsFreeShortcutKeys: ['control', 'shift', 'space']
    })
    expect(send).toHaveBeenCalledWith(IPC.pillSpaceHandsFreeHint, {
      triggerKeys: ['control', 'shift']
    })
    expect(send).toHaveBeenCalledWith(IPC.pillTimeLimitWarning, { remainingSeconds: 60 })
    expect(send).toHaveBeenCalledWith(IPC.pillAutoEnded)

    // Ensure direct presenter update matches PillStatePayload shape
    const state: PillStatePayload = controller.getState()
    expect(state).toMatchObject({ mode: 'recording', handsFree: true })

    controller.dispose()
  })

  it('uses enough PILL_HEIGHT headroom above the bottom-anchored pill for hover tooltips and popups', () => {
    expect(PILL_HEIGHT).toBeGreaterThanOrEqual(200)
    const bounds = computePillPosition(mockElectron.primaryDisplay)
    expect(bounds).toEqual({
      x: 770,
      y: 1040 - PILL_HEIGHT - 12,
      width: PILL_WIDTH,
      height: PILL_HEIGHT
    })
  })
})
