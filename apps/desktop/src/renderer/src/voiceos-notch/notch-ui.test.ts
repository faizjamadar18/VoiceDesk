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

  it('matches VoiceOS deriveAgentNotchActivity: never shows thinking mode once response content is visible even while TTS synthesizes', () => {
    expect(
      deriveNotchPresentation({
        phase: 'result',
        isSynthesizing: true,
        isSpeaking: false,
        hasExpandedContent: true,
        hasVisibleResult: true
      })
    ).toEqual({
      mode: 'responding',
      expanded: true,
      showCancel: true,
      showHandsFreeLock: false
    })

    // While response content has not appeared yet (e.g. spoken-only step progress), thinking stays active
    expect(
      deriveNotchPresentation({
        phase: 'result',
        isSynthesizing: true,
        isSpeaking: false,
        hasExpandedContent: true,
        hasVisibleResult: false
      })
    ).toEqual({
      mode: 'thinking',
      expanded: true,
      showCancel: true,
      showHandsFreeLock: false
    })
  })
})
