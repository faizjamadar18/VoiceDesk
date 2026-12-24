import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import type { SpotlightStatePayload } from '../../shared/types'

const SCRIM = 'rgba(8, 9, 12, 0.82)'
const PAD2 = 8
const FONT_FAMILY = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
const FADE_MS = 160

export default function SpotlightApp(): JSX.Element {
  const [state, setState] = useState<SpotlightStatePayload | null>(null)
  const [closed, setClosed] = useState(false)
  const [allowMotion, setAllowMotion] = useState(false)
  const [dismissHovered, setDismissHovered] = useState(false)
  const finishingRef = useRef(false)

  const handleDismiss = useCallback(() => {
    if (finishingRef.current) return
    finishingRef.current = true
    setClosed(true)
    window.kestrel?.spotlightDismiss?.()
  }, [])

  const handleFinish = useCallback(() => {
    if (finishingRef.current) return
    finishingRef.current = true
    setClosed(true)
    window.kestrel?.spotlightFinish?.()
  }, [])

  const handleOpenHistory = useCallback(() => {
    window.kestrel?.spotlightOpenHistory?.()
  }, [])

  useEffect(() => {
    const unsubscribe = window.kestrel?.onSpotlightState?.((payload) => {
      setState(payload)
      if (payload.active) {
        finishingRef.current = false
        setClosed(false)
      } else {
        setClosed(true)
      }
    })
    window.kestrel?.spotlightReady?.()
    return unsubscribe
  }, [])

  useEffect(() => {
    if (!state?.active) {
      setAllowMotion(false)
      return undefined
    }

    let raf2: number | null = null
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        setAllowMotion(true)
      })
    })

    return () => {
      cancelAnimationFrame(raf1)
      if (raf2 !== null) cancelAnimationFrame(raf2)
    }
  }, [state?.active])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        handleDismiss()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleDismiss])

  const isClosed = closed || (state !== null && !state.active)
  const hasActiveState = state?.active === true

  const title = hasActiveState && state.historyExpanded
    ? 'Access your saved tasks here'
    : 'Click the left edge of your screen to see history'
  const body = hasActiveState && state.historyExpanded
    ? 'Reopen any saved interaction here whenever you want to continue it or ask a follow-up.'
    : 'All your interactions are saved here!'
  const buttonLabel = hasActiveState && state.historyExpanded ? 'Got it' : 'Open history'

  const cutout = hasActiveState ? state.cutout : null
  const holeTop = cutout ? Math.max(0, cutout.y - PAD2) : 0
  const holeWidth = cutout ? cutout.x + cutout.width + PAD2 : 0
  const holeHeight = cutout ? cutout.height + PAD2 * 2 : 0
  const cardLeft = cutout ? cutout.x + cutout.width + 28 : 0
  const cardTop = cutout ? Math.max(cutout.y + cutout.height / 2 - 120, 24) : 0

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        fontFamily: FONT_FAMILY,
        opacity: isClosed ? 0 : 1,
        pointerEvents: isClosed ? 'none' : undefined,
        transition: allowMotion ? `opacity ${FADE_MS}ms ease` : 'none',
        userSelect: 'none'
      }}
    >
      {hasActiveState && cutout ? (
        <>
          <div
            aria-hidden="true"
            style={{
              position: 'fixed',
              left: 0,
              top: holeTop,
              width: holeWidth,
              height: holeHeight,
              borderRadius: `0 ${cutout.radius}px ${cutout.radius}px 0`,
              background: state.historyExpanded
                ? 'transparent'
                : 'linear-gradient(90deg, rgba(183, 205, 235, 0.10), rgba(120, 150, 190, 0.025) 70%, transparent 100%)',
              border: state.historyExpanded
                ? '1px solid transparent'
                : '1px solid rgba(210, 225, 245, 0.16)',
              boxShadow: state.historyExpanded
                ? `0 0 0 9999px ${SCRIM}`
                : `0 0 0 9999px ${SCRIM}, inset -12px 0 28px rgba(148, 178, 218, 0.10)`,
              pointerEvents: 'none',
              boxSizing: 'border-box',
              transition: allowMotion
                ? 'left 190ms cubic-bezier(0.4,0,0.2,1), top 190ms cubic-bezier(0.4,0,0.2,1), width 190ms cubic-bezier(0.4,0,0.2,1), height 190ms cubic-bezier(0.4,0,0.2,1), border-radius 190ms ease'
                : 'none'
            }}
          />

          <div
            role="dialog"
            aria-label={title}
            style={{
              position: 'fixed',
              left: cardLeft,
              top: cardTop,
              width: 340,
              maxWidth: 'calc(100vw - 48px)',
              padding: '20px 22px',
              borderRadius: 18,
              background: 'rgba(28, 30, 38, 0.94)',
              border: '1px solid rgba(255, 255, 255, 0.10)',
              boxShadow: '0 24px 70px rgba(0, 0, 0, 0.55)',
              color: '#fff',
              boxSizing: 'border-box',
              transition: allowMotion ? 'left 200ms ease, top 200ms ease' : 'none'
            }}
          >
            <div
              style={{
                fontSize: 17,
                fontWeight: 600,
                lineHeight: 1.25,
                marginBottom: 8
              }}
            >
              {title}
            </div>
            <div
              style={{
                fontSize: 13.5,
                lineHeight: 1.5,
                color: 'rgba(235, 238, 245, 0.82)'
              }}
            >
              {body}
            </div>
            <button
              type="button"
              onClick={state.historyExpanded ? handleFinish : handleOpenHistory}
              style={{
                marginTop: 16,
                width: '100%',
                padding: '10px 14px',
                borderRadius: 12,
                border: 'none',
                fontSize: 14,
                fontWeight: 600,
                color: '#0b0c10',
                background: 'linear-gradient(180deg, #ffffff 0%, #e9ecf5 100%)',
                cursor: 'pointer'
              }}
            >
              {buttonLabel}
            </button>
          </div>
        </>
      ) : (
        <div
          aria-hidden="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: SCRIM,
            pointerEvents: 'none'
          }}
        />
      )}

      <button
        type="button"
        aria-label="Skip this walkthrough (Esc)"
        title="Skip this walkthrough (Esc)"
        onClick={handleDismiss}
        onMouseEnter={() => setDismissHovered(true)}
        onMouseLeave={() => setDismissHovered(false)}
        style={{
          position: 'fixed',
          top: 16,
          right: 16,
          zIndex: 20,
          width: 36,
          height: 36,
          borderRadius: '50%',
          background: dismissHovered ? 'rgba(40, 44, 54, 0.94)' : 'rgba(20, 22, 28, 0.82)',
          border: '1px solid rgba(255, 255, 255, 0.16)',
          color: 'rgba(255, 255, 255, 0.92)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          cursor: 'pointer',
          padding: 0,
          fontSize: 18,
          lineHeight: 1
        }}
      >
        ×
      </button>
    </div>
  )
}
