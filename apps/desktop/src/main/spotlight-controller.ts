import type {
  SidebarForceOpenPayload,
  SidebarInteractiveRegion,
  SpotlightCutout,
  SpotlightEndReason,
  SpotlightEndedPayload,
  SpotlightStatePayload
} from '../shared/types'

const COLLAPSED_FALLBACK_HEIGHT = 48
const COLLAPSED_CUTOUT_X = -8
const COLLAPSED_CUTOUT_WIDTH = 64
const COLLAPSED_CUTOUT_PADDING_Y = 18
const COLLAPSED_CUTOUT_RADIUS = 32

const EXPANDED_PANEL_HEIGHT = 580
const EXPANDED_CUTOUT_WIDTH = 258
const EXPANDED_CUTOUT_HEIGHT = 608
const EXPANDED_CUTOUT_RADIUS = 34
const EXPANDED_CUTOUT_OFFSET_Y = 14

const Z_ORDER_REASSERT_DELAYS_MS = [0, 50, 160] as const
const POSITIONER_POLL_MS = 250

export interface SpotlightWindowLike {
  prepare?(): void
  show(): void
  sendState(payload: SpotlightStatePayload): void
  handleRendererReady?(): void
  syncBounds?(): void
  destroy(): void
  isAlive(): boolean
  raiseAbove?(): void
  onClosed?(callback: () => void): void
  onFatalError?(callback: (reason: string) => void): void
}

export interface SpotlightControllerDeps {
  createWindow: () => SpotlightWindowLike
  getViewportHeight: () => number
  getSidebarRegion: () => SidebarInteractiveRegion | null
  sendSidebarForceOpen: (payload: SidebarForceOpenPayload) => void
  sendEnded: (payload: SpotlightEndedPayload) => void
  raiseZOrder?: (layers: { spotlight: SpotlightWindowLike }) => void
  setSidebarSpotlightActive?: (active: boolean) => void
  platform?: NodeJS.Platform
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (handle: ReturnType<typeof setTimeout>) => void
  setIntervalFn?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>
  clearIntervalFn?: (handle: ReturnType<typeof setInterval>) => void
}

export function computeHistorySpotlightCutout(
  region: SidebarInteractiveRegion | null,
  viewportHeight: number,
  historyExpanded: boolean
): SpotlightCutout {
  if (historyExpanded) {
    return {
      x: 0,
      y: Math.round((viewportHeight - EXPANDED_PANEL_HEIGHT) / 2) - EXPANDED_CUTOUT_OFFSET_Y,
      width: EXPANDED_CUTOUT_WIDTH,
      height: EXPANDED_CUTOUT_HEIGHT,
      radius: EXPANDED_CUTOUT_RADIUS
    }
  }

  const collapsedRegion = region !== null && region.height < 500 ? region : null
  const surfaceHeight = collapsedRegion ? collapsedRegion.height : COLLAPSED_FALLBACK_HEIGHT
  const top = collapsedRegion
    ? collapsedRegion.top
    : Math.round((viewportHeight - surfaceHeight) / 2)

  return {
    x: COLLAPSED_CUTOUT_X,
    y: Math.max(0, Math.round(top - COLLAPSED_CUTOUT_PADDING_Y)),
    width: COLLAPSED_CUTOUT_WIDTH,
    height: Math.round(surfaceHeight + COLLAPSED_CUTOUT_PADDING_Y * 2),
    radius: COLLAPSED_CUTOUT_RADIUS
  }
}

export class SpotlightController {
  private readonly deps: SpotlightControllerDeps
  private readonly platform: NodeJS.Platform
  private readonly setTimer: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  private readonly clearTimer: (handle: ReturnType<typeof setTimeout>) => void
  private readonly setIntervalFn: (fn: () => void, ms: number) => ReturnType<typeof setInterval>
  private readonly clearIntervalFn: (handle: ReturnType<typeof setInterval>) => void

  private active = false
  private historyExpanded = false
  private awaitingExpand = false
  private lastRegion: SidebarInteractiveRegion | null = null
  private win: SpotlightWindowLike | null = null
  private zOrderTimers: Array<ReturnType<typeof setTimeout>> = []
  private pollTimer: ReturnType<typeof setInterval> | null = null

  constructor(deps: SpotlightControllerDeps) {
    this.deps = deps
    this.platform = deps.platform ?? process.platform
    this.setTimer = deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
    this.clearTimer = deps.clearTimer ?? ((handle) => clearTimeout(handle))
    this.setIntervalFn = deps.setIntervalFn ?? ((fn, ms) => setInterval(fn, ms))
    this.clearIntervalFn = deps.clearIntervalFn ?? ((handle) => clearInterval(handle))
  }

  isActive(): boolean {
    return this.active
  }

  isHistoryExpanded(): boolean {
    return this.historyExpanded
  }

  prepareHistoryFollowUp(): boolean {
    const win = this.ensureWindow()
    if (!win || !win.isAlive()) return false
    win.prepare?.()
    return true
  }

  handleRendererReady(): void {
    this.win?.handleRendererReady?.()
    if (this.active) {
      this.pushState()
    }
  }

  startHistoryFollowUp(): boolean {
    this.clearZOrderTimers()
    this.clearPollTimer()

    const win = this.ensureWindow()
    if (!win || !win.isAlive()) {
      return false
    }

    this.active = true
    this.historyExpanded = false
    this.awaitingExpand = false
    this.lastRegion = this.deps.getSidebarRegion()

    // Show order matches VoiceOS: history first, then overlay, then z-order raise.
    this.deps.setSidebarSpotlightActive?.(true)
    this.deps.sendSidebarForceOpen({ active: true, waitForClick: true })
    win.show()
    if (!this.active) return false
    this.pushState()
    this.scheduleZOrderRaise()
    this.startPositionerPoll()
    return true
  }

  openHistory(): void {
    if (!this.active) return
    this.awaitingExpand = true
    this.historyExpanded = true
    this.deps.sendSidebarForceOpen({ active: true, waitForClick: false })
    this.pushState()
    this.scheduleZOrderRaise()
  }

  setHistoryExpanded(expanded: boolean): void {
    if (!this.active) return
    if (expanded) {
      this.awaitingExpand = false
    } else if (this.awaitingExpand) {
      return
    }
    this.historyExpanded = expanded
    this.pushState()
    if (expanded) {
      this.scheduleZOrderRaise()
    }
  }

  updateSidebarRegion(region: SidebarInteractiveRegion | null): void {
    this.lastRegion = region
    if (!this.active) return
    this.pushState()
  }

  finish(): void {
    this.end('finished')
  }

  dismiss(): void {
    this.end('dismissed')
  }

  dispose(): void {
    this.clearZOrderTimers()
    this.clearPollTimer()
    const wasActive = this.active
    this.active = false
    this.historyExpanded = false
    this.awaitingExpand = false
    if (wasActive) {
      this.deps.setSidebarSpotlightActive?.(false)
    }
    const win = this.win
    this.win = null
    if (win && win.isAlive()) {
      win.destroy()
    }
  }

  private ensureWindow(): SpotlightWindowLike | null {
    if (this.win && this.win.isAlive()) {
      return this.win
    }
    try {
      const nextWin = this.deps.createWindow()
      this.win = nextWin
      nextWin.onClosed?.(() => {
        if (this.win === nextWin && this.active) {
          this.end('dismissed')
        }
      })
      nextWin.onFatalError?.((reason) => {
        console.error(`[Spotlight] fatal error (${reason}); aborting spotlight`)
        if (this.win !== nextWin) return
        if (this.active) {
          this.end('dismissed')
        } else {
          this.win = null
          if (nextWin.isAlive()) {
            nextWin.destroy()
          }
        }
      })
      return nextWin
    } catch (err) {
      console.error('[Spotlight] failed to create spotlight window', err)
      this.win = null
      return null
    }
  }

  private end(reason: SpotlightEndReason): void {
    if (!this.active) return
    this.active = false
    this.historyExpanded = false
    this.awaitingExpand = false
    this.clearZOrderTimers()
    this.clearPollTimer()

    this.deps.sendSidebarForceOpen({ active: false })
    this.deps.setSidebarSpotlightActive?.(false)

    const win = this.win
    this.win = null
    if (win && win.isAlive()) {
      win.destroy()
    }

    this.deps.sendEnded({ reason })
  }

  private pushState(): void {
    if (!this.active || !this.win || !this.win.isAlive()) return
    const cutout = computeHistorySpotlightCutout(
      this.lastRegion,
      this.deps.getViewportHeight(),
      this.historyExpanded
    )
    this.win.sendState({
      active: true,
      historyExpanded: this.historyExpanded,
      cutout
    })
  }

  private raiseNow(): void {
    if (!this.active || !this.win || !this.win.isAlive()) return
    if (this.deps.raiseZOrder) {
      this.deps.raiseZOrder({ spotlight: this.win })
    } else {
      this.win.raiseAbove?.()
    }
  }

  private scheduleZOrderRaise(): void {
    this.clearZOrderTimers()
    this.raiseNow()
    if (this.platform !== 'win32') return
    for (const delayMs of Z_ORDER_REASSERT_DELAYS_MS) {
      const handle = this.setTimer(() => {
        this.zOrderTimers = this.zOrderTimers.filter((entry) => entry !== handle)
        this.raiseNow()
      }, delayMs)
      this.zOrderTimers.push(handle)
    }
  }

  private startPositionerPoll(): void {
    this.clearPollTimer()
    this.pollTimer = this.setIntervalFn(() => {
      if (!this.active || !this.win || !this.win.isAlive()) {
        this.clearPollTimer()
        return
      }
      this.win.syncBounds?.()
      this.pushState()
    }, POSITIONER_POLL_MS)
  }

  private clearZOrderTimers(): void {
    for (const handle of this.zOrderTimers) {
      this.clearTimer(handle)
    }
    this.zOrderTimers = []
  }

  private clearPollTimer(): void {
    if (this.pollTimer !== null) {
      this.clearIntervalFn(this.pollTimer)
      this.pollTimer = null
    }
  }
}
