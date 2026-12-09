import { describe, expect, it } from 'vitest'
import { deriveNotchPresentation } from './notch-ui'

describe('deriveNotchPresentation', () => {
  it('returns idle and collapsed when phase is idle even if stale expanded content exists', () => {
    expect(
      deriveNotchPresentation({
        phase: 'idle',
        isSynthesizing: false,
        isSpeaking: false,
        hasExpandedContent: true,
        isDismissing: false,
        handsFree: false
      })
    ).toEqual({
      mode: 'idle',
      expanded: false,
      showCancel: false,
      showHandsFreeLock: false
    })
  })
})
