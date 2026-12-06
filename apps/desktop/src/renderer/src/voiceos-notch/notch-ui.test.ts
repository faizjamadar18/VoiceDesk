import { describe, expect, it } from 'vitest'
import { deriveNotchPresentation } from './notch-ui'

describe('deriveNotchPresentation', () => {
  it('shows the hands-free lock control only while actively listening in hands-free mode', () => {
    expect(
      deriveNotchPresentation({
        phase: 'listening',
        isSynthesizing: false,
        isSpeaking: false,
        hasExpandedContent: false,
        handsFree: true
      })
    ).toEqual({
      mode: 'listening',
      expanded: false,
      showCancel: false,
      showHandsFreeLock: true
    })

    expect(
      deriveNotchPresentation({
        phase: 'listening',
        isSynthesizing: false,
        isSpeaking: false,
        hasExpandedContent: false,
        handsFree: false
      })
    ).toMatchObject({
      mode: 'listening',
      showHandsFreeLock: false
    })

    expect(
      deriveNotchPresentation({
        phase: 'listening',
        isSynthesizing: false,
        isSpeaking: false,
        hasExpandedContent: false
      })
    ).toMatchObject({
      mode: 'listening',
      showHandsFreeLock: false
    })
  })

  it('hides the hands-free lock control when dismissing or outside the listening phase', () => {
    expect(
      deriveNotchPresentation({
        phase: 'listening',
        isSynthesizing: false,
        isSpeaking: false,
        hasExpandedContent: false,
        handsFree: true,
        isDismissing: true
      })
    ).toEqual({
      mode: 'idle',
      expanded: false,
      showCancel: false,
      showHandsFreeLock: false
    })

    expect(
      deriveNotchPresentation({
        phase: 'processing',
        isSynthesizing: false,
        isSpeaking: false,
        hasExpandedContent: false,
        handsFree: true
      })
    ).toMatchObject({
      mode: 'thinking',
      showCancel: true,
      showHandsFreeLock: false
    })

    expect(
      deriveNotchPresentation({
        phase: 'result',
        isSynthesizing: false,
        isSpeaking: true,
        hasExpandedContent: true,
        handsFree: true
      })
    ).toMatchObject({
      mode: 'responding',
      showCancel: true,
      showHandsFreeLock: false
    })
  })
})
