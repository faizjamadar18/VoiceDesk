import { describe, expect, it, vi } from 'vitest'
import {
  IPC,
  type SidebarForceOpenPayload,
  type SidebarInteractiveRegion,
  type SpotlightEndedPayload,
  type SpotlightStatePayload
} from '../shared/types'

const electronMocks = vi.hoisted(() => ({
  browserWindowOptions: [] as Array<Record<string, unknown>>,
  createdWindows: [] as Array<Record<string, unknown>>,
  screenOn: vi.fn(),
  screenRemoveListener: vi.fn(),
  getPrimaryDisplay: vi.fn(() => ({
    bounds: { x: 0, y: 0, width: 1440, height: 900 },
    scaleFactor: 1
  })),
  getCursorScreenPoint: vi.fn(() => ({ x: 1600, y: 200 })),
  getDisplayNearestPoint: vi.fn(() => ({
    bounds: { x: 1440, y: 0, width: 1920, height: 1080 },
    scaleFactor: 1
  }))
}))

vi.mock('electron', () => {
  class MockBrowserWindow {
    listeners = new Map<string, Array<(...args: unknown[]) => void>>()
    wcListeners = new Map<string, Array<(...args: unknown[]) => void>>()
    destroyed = false
    bounds = { x: 0, y: 0, width: 1440, height: 900 }
    setAlwaysOnTop = vi.fn()
    setVisibleOnAllWorkspaces = vi.fn()
    setSkipTaskbar = vi.fn()
    setBounds = vi.fn((next: typeof this.bounds) => {
      this.bounds = next
    })
    getBounds = vi.fn(() => this.bounds)
    showInactive = vi.fn()
    moveTop = vi.fn()
    isDestroyed = vi.fn(() => this.destroyed)
    destroy = vi.fn(() => {
      this.destroyed = true
      this.emit('closed')
    })
    loadURL = vi.fn(() => Promise.resolve())
    loadFile = vi.fn(() => Promise.resolve())
    webContents = {
      isDestroyed: vi.fn(() => this.destroyed),
      getZoomLevel: vi.fn(() => 0),
      setZoomLevel: vi.fn(),
      setVisualZoomLevelLimits: vi.fn(() => Promise.resolve()),
      setBackgroundThrottling: vi.fn(),
      invalidate: vi.fn(),
      send: vi.fn(),
      on: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        const list = this.wcListeners.get(event) ?? []
        list.push(cb)
        this.wcListeners.set(event, list)
      }),
      once: vi.fn((event: string, cb: (...args: unknown[]) => void) => {
        const wrapper = (...args: unknown[]) => {
          const list = this.wcListeners.get(event) ?? []
          this.wcListeners.set(
            event,
            list.filter((entry) => entry !== wrapper)
          )
          cb(...args)
        }
        const list = this.wcListeners.get(event) ?? []
        list.push(wrapper)
        this.wcListeners.set(event, list)
      })
    }

    constructor(opts: Record<string, unknown>) {
      electronMocks.browserWindowOptions.push(opts)
      this.bounds = {
        x: Number(opts.x ?? 0),
        y: Number(opts.y ?? 0),
        width: Number(opts.width ?? 1440),
        height: Number(opts.height ?? 900)
      }
      electronMocks.createdWindows.push(this as unknown as Record<string, unknown>)
    }

    on(event: string, cb: (...args: unknown[]) => void) {
      const list = this.listeners.get(event) ?? []
      list.push(cb)
      this.listeners.set(event, list)
    }

    once(event: string, cb: (...args: unknown[]) => void) {
      const wrapper = (...args: unknown[]) => {
        const list = this.listeners.get(event) ?? []
        this.listeners.set(
          event,
          list.filter((entry) => entry !== wrapper)
        )
        cb(...args)
      }
      this.on(event, wrapper)
    }

    emit(event: string, ...args: unknown[]) {
      for (const cb of [...(this.listeners.get(event) ?? [])]) {
        cb(...args)
      }
    }

    emitWebContents(event: string, ...args: unknown[]) {
      for (const cb of [...(this.wcListeners.get(event) ?? [])]) {
        cb(...args)
      }
    }
  }

  return {
    BrowserWindow: MockBrowserWindow,
    screen: {
      on: electronMocks.screenOn,
      removeListener: electronMocks.screenRemoveListener,
      getPrimaryDisplay: electronMocks.getPrimaryDisplay,
      getCursorScreenPoint: electronMocks.getCursorScreenPoint,
      getDisplayNearestPoint: electronMocks.getDisplayNearestPoint
    }
  }
})

import {
  SpotlightController,
  computeHistorySpotlightCutout,
  type SpotlightWindowLike
} from './spotlight-controller'
import { SpotlightWindow, createSpotlightBrowserWindow } from './spotlight-window'

function createFakeWindow() {
  let alive = true
  let closedCb: (() => void) | null = null
  let fatalCb: ((reason: string) => void) | null = null
  const states: SpotlightStatePayload[] = []
  const win: SpotlightWindowLike = {
    prepare: vi.fn(),
    show: vi.fn(),
    sendState: vi.fn((payload) => {
      states.push(payload)
    }),
    handleRendererReady: vi.fn(),
    syncBounds: vi.fn(),
    destroy: vi.fn(() => {
      alive = false
      closedCb?.()
    }),
    isAlive: vi.fn(() => alive),
    raiseAbove: vi.fn(),
    onClosed: vi.fn((cb) => {
      closedCb = cb
    }),
    onFatalError: vi.fn((cb) => {
      fatalCb = cb
    })
  }
  return {
    win,
    states,
    simulateExternalClose() {
      alive = false
      closedCb?.()
    },
    simulateFatalError(reason: string) {
      fatalCb?.(reason)
    }
  }
}

function setup(options?: {
  viewportHeight?: number
  region?: SidebarInteractiveRegion | null
  platform?: NodeJS.Platform
  createWindowImpl?: () => SpotlightWindowLike
}) {
  let region: SidebarInteractiveRegion | null = options?.region ?? null
  const viewportHeight = options?.viewportHeight ?? 900
  const forceOpenPayloads: SidebarForceOpenPayload[] = []
  const endedPayloads: SpotlightEndedPayload[] = []
  const activeFlags: boolean[] = []
  const events: string[] = []
  const createdWindows: ReturnType<typeof createFakeWindow>[] = []
  const timers: Array<{ id: number; ms: number; fn: () => void; cleared: boolean }> = []
  const intervals: Array<{ id: number; ms: number; fn: () => void; cleared: boolean }> = []
  let nextTimerId = 1
  let nextIntervalId = 1

  const raiseZOrder = vi.fn(() => {
    events.push('raiseZOrder')
  })
  const controller = new SpotlightController({
    createWindow: () => {
      if (options?.createWindowImpl) {
        return options.createWindowImpl()
      }
      const fake = createFakeWindow()
      const origShow = fake.win.show
      fake.win.show = vi.fn(() => {
        events.push('overlay:show')
        origShow()
      })
      createdWindows.push(fake)
      return fake.win
    },
    getViewportHeight: () => viewportHeight,
    getSidebarRegion: () => region,
    sendSidebarForceOpen: (payload) => {
      events.push(`history:forceOpen:${payload.active}`)
      forceOpenPayloads.push(payload)
    },
    sendEnded: (payload) => {
      events.push(`ended:${payload.reason}`)
      endedPayloads.push(payload)
    },
    raiseZOrder,
    setSidebarSpotlightActive: (active) => {
      events.push(`history:active:${active}`)
      activeFlags.push(active)
    },
    platform: options?.platform ?? 'win32',
    setTimer: (fn, ms) => {
      const entry = { id: nextTimerId++, ms, fn, cleared: false }
      timers.push(entry)
      return entry.id as unknown as ReturnType<typeof setTimeout>
    },
    clearTimer: (handle) => {
      const id = handle as unknown as number
      const entry = timers.find((t) => t.id === id)
      if (entry) entry.cleared = true
    },
    setIntervalFn: (fn, ms) => {
      const entry = { id: nextIntervalId++, ms, fn, cleared: false }
      intervals.push(entry)
      return entry.id as unknown as ReturnType<typeof setInterval>
    },
    clearIntervalFn: (handle) => {
      const id = handle as unknown as number
      const entry = intervals.find((t) => t.id === id)
      if (entry) entry.cleared = true
    }
  })

  return {
    controller,
    forceOpenPayloads,
    endedPayloads,
    activeFlags,
    events,
    createdWindows,
    raiseZOrder,
    timers,
    intervals,
    setRegion(next: SidebarInteractiveRegion | null) {
      region = next
    }
  }
}

describe('computeHistorySpotlightCutout', () => {
  it('computes collapsed cutout from sidebar region', () => {
    const cutout = computeHistorySpotlightCutout(
      { left: 0, top: 300, width: 20, height: 48 },
      900,
      false
    )
    expect(cutout).toEqual({
      x: -8,
      y: 282,
      width: 64,
      height: 84,
      radius: 32
    })
  })

  it('falls back to vertically centered 48px cutout when region is null', () => {
    const cutout = computeHistorySpotlightCutout(null, 800, false)
    const expectedTop = Math.round((800 - 48) / 2)
    expect(cutout).toEqual({
      x: -8,
      y: expectedTop - 18,
      width: 64,
      height: 84,
      radius: 32
    })
  })

  it('computes expanded cutout flush left matching 266x624 with pad2=8', () => {
    const cutout = computeHistorySpotlightCutout(
      { left: 0, top: 160, width: 232, height: 580 },
      900,
      true
    )
    expect(cutout).toEqual({
      x: 0,
      y: Math.round((900 - 580) / 2) - 14,
      width: 258,
      height: 608,
      radius: 34
    })
    expect(cutout.x + cutout.width + 8).toBe(266)
    expect(cutout.height + 16).toBe(624)
  })
})

describe('SpotlightController', () => {
  it('starts collapsed history follow-up, forces sidebar open waiting for click, shows window, pushes state, and raises z-order', () => {
    const region = { left: 0, top: 300, width: 20, height: 48 }
    const ctx = setup({ region, viewportHeight: 900, platform: 'win32' })

    expect(ctx.controller.isActive()).toBe(false)
    ctx.controller.startHistoryFollowUp()

    expect(ctx.controller.isActive()).toBe(true)
    expect(ctx.forceOpenPayloads).toEqual([{ active: true, waitForClick: true }])
    expect(ctx.activeFlags).toEqual([true])
    expect(ctx.createdWindows).toHaveLength(1)

    const fakeWin = ctx.createdWindows[0]
    expect(fakeWin.win.show).toHaveBeenCalledTimes(1)
    expect(fakeWin.states).toEqual([
      {
        active: true,
        historyExpanded: false,
        cutout: { x: -8, y: 282, width: 64, height: 84, radius: 32 }
      }
    ])
    expect(ctx.raiseZOrder).toHaveBeenCalledWith({ spotlight: fakeWin.win })
    expect(ctx.timers.map((t) => t.ms)).toEqual([0, 50, 160])
  })

  it('openHistory sends waitForClick: false and expands spotlight state', () => {
    const ctx = setup({ region: { left: 0, top: 300, width: 20, height: 48 }, viewportHeight: 900 })
    ctx.controller.startHistoryFollowUp()
    ctx.raiseZOrder.mockClear()

    ctx.controller.openHistory()

    expect(ctx.forceOpenPayloads).toEqual([
      { active: true, waitForClick: true },
      { active: true, waitForClick: false }
    ])
    const lastState = ctx.createdWindows[0].states.at(-1)
    expect(lastState).toEqual({
      active: true,
      historyExpanded: true,
      cutout: {
        x: 0,
        y: Math.round((900 - 580) / 2) - 14,
        width: 258,
        height: 608,
        radius: 34
      }
    })
    expect(ctx.raiseZOrder).toHaveBeenCalledTimes(1)
  })

  it('setHistoryExpanded(true) while active pushes expanded state and cutout', () => {
    const ctx = setup({ viewportHeight: 820 })
    ctx.controller.startHistoryFollowUp()

    ctx.controller.setHistoryExpanded(true)

    expect(ctx.createdWindows[0].states.at(-1)).toEqual({
      active: true,
      historyExpanded: true,
      cutout: {
        x: 0,
        y: Math.round((820 - 580) / 2) - 14,
        width: 258,
        height: 608,
        radius: 34
      }
    })
  })

  it('updateSidebarRegion while active re-pushes updated cutout geometry', () => {
    const ctx = setup({ region: { left: 0, top: 300, width: 20, height: 48 }, viewportHeight: 900 })
    ctx.controller.startHistoryFollowUp()

    ctx.controller.updateSidebarRegion({ left: 0, top: 410, width: 18, height: 72 })

    expect(ctx.createdWindows[0].states.at(-1)).toEqual({
      active: true,
      historyExpanded: false,
      cutout: {
        x: -8,
        y: 392,
        width: 64,
        height: 108,
        radius: 32
      }
    })
  })

  it('finish closes spotlight, resets sidebar, emits finished once, and clears timers', () => {
    const ctx = setup({ viewportHeight: 900, platform: 'win32' })
    ctx.controller.startHistoryFollowUp()
    const fakeWin = ctx.createdWindows[0]

    ctx.controller.finish()

    expect(ctx.controller.isActive()).toBe(false)
    expect(ctx.forceOpenPayloads.at(-1)).toEqual({ active: false })
    expect(ctx.activeFlags.at(-1)).toBe(false)
    expect(fakeWin.win.destroy).toHaveBeenCalledTimes(1)
    expect(ctx.endedPayloads).toEqual([{ reason: 'finished' }])
    expect(ctx.timers.every((t) => t.cleared)).toBe(true)

    // Calling again is a safe no-op
    ctx.controller.finish()
    ctx.controller.dismiss()
    expect(ctx.endedPayloads).toHaveLength(1)
  })

  it('dismiss closes spotlight, resets sidebar, emits dismissed once, and clears timers', () => {
    const ctx = setup({ viewportHeight: 900, platform: 'win32' })
    ctx.controller.startHistoryFollowUp()
    const fakeWin = ctx.createdWindows[0]

    ctx.controller.dismiss()

    expect(ctx.controller.isActive()).toBe(false)
    expect(ctx.forceOpenPayloads.at(-1)).toEqual({ active: false })
    expect(ctx.activeFlags.at(-1)).toBe(false)
    expect(fakeWin.win.destroy).toHaveBeenCalledTimes(1)
    expect(ctx.endedPayloads).toEqual([{ reason: 'dismissed' }])
    expect(ctx.timers.every((t) => t.cleared)).toBe(true)

    // Calling again is a safe no-op
    ctx.controller.dismiss()
    ctx.controller.finish()
    expect(ctx.endedPayloads).toHaveLength(1)
  })

  it('finish and dismiss when inactive are safe no-ops', () => {
    const ctx = setup()
    ctx.controller.finish()
    ctx.controller.dismiss()
    ctx.controller.openHistory()
    ctx.controller.setHistoryExpanded(true)
    ctx.controller.updateSidebarRegion({ left: 0, top: 200, width: 20, height: 48 })

    expect(ctx.createdWindows).toHaveLength(0)
    expect(ctx.forceOpenPayloads).toHaveLength(0)
    expect(ctx.endedPayloads).toHaveLength(0)
  })

  it('external window close while active dismisses once', () => {
    const ctx = setup()
    ctx.controller.startHistoryFollowUp()

    ctx.createdWindows[0].simulateExternalClose()

    expect(ctx.controller.isActive()).toBe(false)
    expect(ctx.endedPayloads).toEqual([{ reason: 'dismissed' }])
    expect(ctx.forceOpenPayloads.at(-1)).toEqual({ active: false })
  })

  it('prepareHistoryFollowUp prewarms window hidden without marking active or forcing sidebar open', () => {
    const ctx = setup()

    expect(ctx.controller.prepareHistoryFollowUp()).toBe(true)
    expect(ctx.controller.isActive()).toBe(false)
    expect(ctx.createdWindows).toHaveLength(1)
    expect(ctx.createdWindows[0].win.prepare).toHaveBeenCalledTimes(1)
    expect(ctx.createdWindows[0].win.show).not.toHaveBeenCalled()
    expect(ctx.forceOpenPayloads).toHaveLength(0)
    expect(ctx.activeFlags).toHaveLength(0)

    // Subsequent start reuses the prewarmed window and shows history before overlay
    expect(ctx.controller.startHistoryFollowUp()).toBe(true)
    expect(ctx.createdWindows).toHaveLength(1)
    expect(ctx.events.slice(0, 4)).toEqual([
      'history:active:true',
      'history:forceOpen:true',
      'overlay:show',
      'raiseZOrder'
    ])
  })

  it('handleRendererReady delegates to window and re-pushes current state only when active', () => {
    const ctx = setup()
    ctx.controller.prepareHistoryFollowUp()
    ctx.controller.handleRendererReady()

    expect(ctx.createdWindows[0].win.handleRendererReady).toHaveBeenCalledTimes(1)
    expect(ctx.createdWindows[0].states).toHaveLength(0)

    ctx.controller.startHistoryFollowUp()
    ctx.createdWindows[0].states.length = 0
    ctx.controller.handleRendererReady()

    expect(ctx.createdWindows[0].win.handleRendererReady).toHaveBeenCalledTimes(2)
    expect(ctx.createdWindows[0].states).toHaveLength(1)
    expect(ctx.createdWindows[0].states[0].active).toBe(true)
  })

  it('aborts cleanly and emits dismissed when window reports a fatal error while active', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const ctx = setup()
      ctx.controller.startHistoryFollowUp()
      const fakeWin = ctx.createdWindows[0]

      fakeWin.simulateFatalError('render-process-gone')

      expect(ctx.controller.isActive()).toBe(false)
      expect(fakeWin.win.destroy).toHaveBeenCalledTimes(1)
      expect(ctx.forceOpenPayloads.at(-1)).toEqual({ active: false })
      expect(ctx.activeFlags.at(-1)).toBe(false)
      expect(ctx.endedPayloads).toEqual([{ reason: 'dismissed' }])
      expect(ctx.timers.every((t) => t.cleared)).toBe(true)
      expect(ctx.intervals.every((t) => t.cleared)).toBe(true)
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('returns false cleanly if createWindow throws during prepare or start', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const ctx = setup({
        createWindowImpl: () => {
          throw new Error('boom')
        }
      })

      expect(ctx.controller.prepareHistoryFollowUp()).toBe(false)
      expect(ctx.controller.startHistoryFollowUp()).toBe(false)
      expect(ctx.controller.isActive()).toBe(false)
      expect(ctx.forceOpenPayloads).toHaveLength(0)
      expect(ctx.activeFlags).toHaveLength(0)
    } finally {
      errorSpy.mockRestore()
    }
  })

  it('runs a 250ms positioner poll while active and clears it on finish/dismiss/dispose', () => {
    const ctx = setup()
    ctx.controller.startHistoryFollowUp()

    expect(ctx.intervals).toHaveLength(1)
    expect(ctx.intervals[0].ms).toBe(250)
    const fakeWin = ctx.createdWindows[0]
    fakeWin.states.length = 0

    ctx.intervals[0].fn()
    expect(fakeWin.win.syncBounds).toHaveBeenCalledTimes(1)
    expect(fakeWin.states).toHaveLength(1)

    ctx.controller.finish()
    expect(ctx.intervals[0].cleared).toBe(true)

    ctx.controller.startHistoryFollowUp()
    expect(ctx.intervals).toHaveLength(2)
    ctx.controller.dispose()
    expect(ctx.intervals[1].cleared).toBe(true)
  })
})

describe('SpotlightWindow', () => {
  it('uses cursor display bounds, VoiceOS options, single setAlwaysOnTop on win32, and defers show until ready-to-show', () => {
    electronMocks.browserWindowOptions.length = 0
    electronMocks.createdWindows.length = 0
    electronMocks.getCursorScreenPoint.mockReturnValue({ x: 1600, y: 200 })
    electronMocks.getDisplayNearestPoint.mockReturnValue({
      bounds: { x: 1440, y: 0, width: 1920, height: 1080 },
      scaleFactor: 1
    })

    const rawWin = createSpotlightBrowserWindow() as unknown as {
      setAlwaysOnTop: ReturnType<typeof vi.fn>
      moveTop: ReturnType<typeof vi.fn>
      showInactive: ReturnType<typeof vi.fn>
      webContents: {
        send: ReturnType<typeof vi.fn>
        setBackgroundThrottling: ReturnType<typeof vi.fn>
        invalidate: ReturnType<typeof vi.fn>
      }
      emit: (event: string, ...args: unknown[]) => void
      emitWebContents: (event: string, ...args: unknown[]) => void
    }
    const opts = electronMocks.browserWindowOptions.at(-1)!
    expect(opts).toMatchObject({
      x: 1440,
      y: 0,
      width: 1920,
      height: 1080,
      show: false,
      acceptFirstMouse: true,
      hiddenInMissionControl: true,
      focusable: process.platform === 'win32'
    })
    expect('autoHideMenuBar' in opts).toBe(false)
    expect(rawWin.setAlwaysOnTop).toHaveBeenCalledTimes(1)

    const spotlightWin = new SpotlightWindow(rawWin as unknown as Electron.BrowserWindow)
    const state: SpotlightStatePayload = {
      active: true,
      historyExpanded: false,
      cutout: { x: -8, y: 200, width: 64, height: 84, radius: 32 }
    }

    spotlightWin.sendState(state)
    spotlightWin.show()
    // Deferred until ready-to-show
    expect(rawWin.showInactive).not.toHaveBeenCalled()

    // did-finish-load pushes lastState without clearing it
    rawWin.emitWebContents('did-finish-load')
    expect(rawWin.webContents.send).toHaveBeenCalledWith(IPC.spotlightState, state)

    // handleRendererReady re-pushes lastState
    rawWin.webContents.send.mockClear()
    spotlightWin.handleRendererReady()
    expect(rawWin.webContents.send).toHaveBeenCalledWith(IPC.spotlightState, state)

    // ready-to-show displays window and re-pushes lastState
    rawWin.webContents.send.mockClear()
    rawWin.emit('ready-to-show')
    expect(rawWin.showInactive).toHaveBeenCalledTimes(1)
    expect(rawWin.webContents.send).toHaveBeenCalledWith(IPC.spotlightState, state)
    if (process.platform === 'win32') {
      expect(rawWin.webContents.setBackgroundThrottling).toHaveBeenCalledWith(false)
      expect(rawWin.webContents.invalidate).toHaveBeenCalledTimes(1)
      expect(rawWin.setAlwaysOnTop).toHaveBeenCalledTimes(1)
      expect(rawWin.moveTop).toHaveBeenCalled()
    }

    // Fatal error listener reports main-frame did-fail-load, ignores subframes
    const onFatal = vi.fn()
    spotlightWin.onFatalError(onFatal)
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      rawWin.emitWebContents('did-fail-load', {}, -105, 'ERR', 'file://', false)
      expect(onFatal).not.toHaveBeenCalled()
      rawWin.emitWebContents('did-fail-load', {}, -105, 'ERR', 'file://', true)
      expect(onFatal).toHaveBeenCalledWith('did-fail-load')
    } finally {
      errorSpy.mockRestore()
    }

    spotlightWin.destroy()
  })
})
