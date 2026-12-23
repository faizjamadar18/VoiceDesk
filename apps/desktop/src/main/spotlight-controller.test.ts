import { describe, expect, it, vi } from 'vitest'
import type {
  SidebarForceOpenPayload,
  SidebarInteractiveRegion,
  SpotlightEndedPayload,
  SpotlightStatePayload
} from '../shared/types'
import {
  SpotlightController,
  computeHistorySpotlightCutout,
  type SpotlightWindowLike
} from './spotlight-controller'

function createFakeWindow() {
  let alive = true
  let closedCb: (() => void) | null = null
  const states: SpotlightStatePayload[] = []
  const win: SpotlightWindowLike = {
    show: vi.fn(),
    sendState: vi.fn((payload) => {
      states.push(payload)
    }),
    destroy: vi.fn(() => {
      alive = false
      closedCb?.()
    }),
    isAlive: vi.fn(() => alive),
    raiseAbove: vi.fn(),
    onClosed: vi.fn((cb) => {
      closedCb = cb
    })
  }
  return {
    win,
    states,
    simulateExternalClose() {
      alive = false
      closedCb?.()
    }
  }
}

function setup(options?: {
  viewportHeight?: number
  region?: SidebarInteractiveRegion | null
  platform?: NodeJS.Platform
}) {
  let region: SidebarInteractiveRegion | null = options?.region ?? null
  const viewportHeight = options?.viewportHeight ?? 900
  const forceOpenPayloads: SidebarForceOpenPayload[] = []
  const endedPayloads: SpotlightEndedPayload[] = []
  const activeFlags: boolean[] = []
  const createdWindows: ReturnType<typeof createFakeWindow>[] = []
  const timers: Array<{ id: number; ms: number; fn: () => void; cleared: boolean }> = []
  let nextTimerId = 1

  const raiseZOrder = vi.fn()
  const controller = new SpotlightController({
    createWindow: () => {
      const fake = createFakeWindow()
      createdWindows.push(fake)
      return fake.win
    },
    getViewportHeight: () => viewportHeight,
    getSidebarRegion: () => region,
    sendSidebarForceOpen: (payload) => {
      forceOpenPayloads.push(payload)
    },
    sendEnded: (payload) => {
      endedPayloads.push(payload)
    },
    raiseZOrder,
    setSidebarSpotlightActive: (active) => {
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
    }
  })

  return {
    controller,
    forceOpenPayloads,
    endedPayloads,
    activeFlags,
    createdWindows,
    raiseZOrder,
    timers,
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
})
