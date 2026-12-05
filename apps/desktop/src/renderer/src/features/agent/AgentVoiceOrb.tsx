import { useEffect, useRef, type JSX, type RefObject } from 'react'
import jarvisReactor from '../../voiceos-notch/assets/jarvisReactor.png'
import lensOverlay from '../../voiceos-notch/assets/lens.png'
import {
  getAgentVoiceCloudImage,
  getAgentVoiceCustomIcon
} from '../../voiceos-notch/voices'
import type { AgentVoiceOption } from './types'

export interface AgentVoiceOrbProps {
  voice: AgentVoiceOption
  size?: number
  analyserRef?: RefObject<AnalyserNode | null>
  speaking?: boolean
  loading?: boolean
}

export function AgentVoiceOrb({
  voice,
  size = 26,
  analyserRef,
  speaking = false,
  loading = false
}: AgentVoiceOrbProps): JSX.Element {
  const breatheRef = useRef<HTMLDivElement>(null)
  const timeDataRef = useRef<Uint8Array<ArrayBuffer> | null>(null)
  const levelRef = useRef(0)
  const speakingRef = useRef(speaking)
  const loadingRef = useRef(loading)
  speakingRef.current = speaking
  loadingRef.current = loading

  const customIcon =
    getAgentVoiceCustomIcon(voice.id) ??
    (voice.isCustomIcon ? jarvisReactor : undefined)

  const k = size / 28
  const insetShadow = `inset ${(-5 * k).toFixed(1)}px ${(-6 * k).toFixed(1)}px ${(11 * k).toFixed(1)}px rgba(0, 0, 0, 0.28), inset ${(4 * k).toFixed(1)}px ${(4 * k).toFixed(1)}px ${(8 * k).toFixed(1)}px rgba(255, 255, 255, 0.42)`

  useEffect(() => {
    const node = breatheRef.current
    if (!speaking && !loading) {
      levelRef.current = 0
      if (node) {
        node.style.transform = 'scale(1)'
      }
      return
    }

    let raf = 0
    const tick = (): void => {
      const now =
        typeof performance !== 'undefined' ? performance.now() : Date.now()
      const analyser = analyserRef?.current ?? null
      let target = 0

      if (analyser && speakingRef.current) {
        const len = analyser.fftSize
        let data = timeDataRef.current
        if (!data || data.length !== len) {
          data = new Uint8Array(new ArrayBuffer(len))
          timeDataRef.current = data
        }
        analyser.getByteTimeDomainData(data)
        let sumSq = 0
        for (let i = 0; i < len; i++) {
          const v = (data[i] - 128) / 128
          sumSq += v * v
        }
        target = Math.min(1, Math.sqrt(sumSq / len) * 2.6)
      } else {
        target = 0.14 + 0.1 * (0.5 + 0.5 * Math.sin(now / 430))
      }

      const alpha = target > levelRef.current ? 0.45 : 0.16
      levelRef.current += (target - levelRef.current) * alpha
      const level = levelRef.current
      const currentNode = breatheRef.current
      if (currentNode) {
        currentNode.style.transform = `scale(${(1 + level * 0.17).toFixed(3)})`
      }
      raf = requestAnimationFrame(tick)
    }

    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [speaking, loading, analyserRef])

  return (
    <div
      ref={breatheRef}
      className="agent-voice-orb"
      style={{
        position: 'relative',
        width: size,
        height: size,
        minWidth: size,
        minHeight: size,
        maxWidth: size,
        maxHeight: size,
        overflow: 'hidden',
        borderRadius: '50%',
        flexShrink: 0,
        boxShadow: customIcon ? undefined : insetShadow,
        transition: 'transform 80ms ease-out',
        willChange: 'transform'
      }}
      aria-hidden="true"
    >
      {customIcon ? (
        <img
          src={customIcon}
          alt=""
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            objectFit: 'cover',
            pointerEvents: 'none'
          }}
        />
      ) : (
        <>
          <div
            className="cloud-viewport"
            data-cloud-tone={voice.cloudTone}
            style={{
              position: 'absolute',
              inset: 0,
              backgroundImage: `url(${getAgentVoiceCloudImage(voice.cloudTone)})`
            }}
          />
          <img
            src={lensOverlay}
            alt=""
            style={{
              position: 'absolute',
              inset: 0,
              width: '100%',
              height: '100%',
              pointerEvents: 'none'
            }}
          />
          <div
            data-glow-color={voice.glowColor}
            style={{
              position: 'absolute',
              inset: 0,
              borderRadius: '50%',
              mixBlendMode: 'screen',
              background: `radial-gradient(circle at 30% 24%, rgba(255,255,255,0.34), transparent 28%), radial-gradient(circle at 74% 76%, ${voice.glowColor}, transparent 55%)`,
              pointerEvents: 'none'
            }}
          />
        </>
      )}
    </div>
  )
}
