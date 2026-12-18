import { describe, expect, it } from 'vitest'
import { computePortalMenuPlacement, getPortalMenuBounds } from './portalMenu'

describe('VoiceOS portal menu placement', () => {
  it('computes bounds inside [data-popover-boundary] with top/bottom insets and 8px padding', () => {
    const bounds = getPortalMenuBounds(
      { left: 0, top: 0, right: 1440, bottom: 900 },
      { left: 430, top: 0, right: 1010, bottom: 315 },
      { top: 34, bottom: 24 }
    )

    expect(bounds).toEqual({
      left: 438,
      top: 42,
      right: 1002,
      bottom: 283
    })
  })

  it('flips upward cleanly when anchor sits near the bottom of the notch (like time/duration pickers)', () => {
    const bounds = getPortalMenuBounds(
      { left: 0, top: 0, right: 1440, bottom: 900 },
      { left: 430, top: 0, right: 1010, bottom: 315 },
      { top: 34, bottom: 24 }
    )

    // Scenario matching the bug screenshot: "9:00 PM" / "1 hour" row near bottom of card
    const placement = computePortalMenuPlacement({
      anchor: { left: 560, top: 230, right: 655, bottom: 258 },
      bounds,
      width: 104,
      height: 160,
      maxHeight: 160,
      side: 'bottom',
      align: 'start',
      gap: 4
    })

    // spaceBelow = 283 - 258 - 4 = 21px; spaceAbove = 230 - 4 - 42 = 184px -> opens upward without clipping!
    expect(placement.top).toBe(230 - 4 - 160)
    expect(placement.maxHeight).toBe(160)
    expect(placement.left).toBe(560)
    expect(placement.width).toBe(104)
  })
})
