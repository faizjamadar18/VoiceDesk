import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import {
  AGENT_VOICE_OPTIONS,
  DEFAULT_AGENT_VOICE_SPEED,
  type AgentVoiceOption
} from '../../../../shared/agent-voices'

const previewClipCache = new Map<string, Uint8Array>()
const inFlightRequests = new Map<string, Promise<Uint8Array>>()

/** Clear cached preview audio clips (intended for tests). */
export function clearAgentVoicePreviewCache(): void {
  previewClipCache.clear()
  inFlightRequests.clear()
}

export function buildAgentVoicePreviewCacheKey(
  voice: AgentVoiceOption,
  voiceSpeed: number
): string {
  return `${voice.id}::${voiceSpeed.toFixed(2)}::${voice.previewText}`
}

function shouldRecreateAudioContext(state: AudioContextState | string): boolean {
  return state === 'closed' || state === 'interrupted'
}

/**
 * Route `<audio>` preview playback through WebAudio `AnalyserNode` only off Windows.
 * Matches VoiceOS (`shouldRouteAgentVoicePreviewThroughWebAudio`), avoiding Windows
 * Chromium `createMediaElementSource` silence/glitches.
 */
export function shouldRouteAgentVoicePreviewThroughWebAudio(
  platform?: string
): boolean {
  return platform !== 'win32'
}

function detectAgentVoicePreviewPlatform(): string | undefined {
  if (typeof window !== 'undefined') {
    const win = window as unknown as {
      electron?: { process?: { platform?: string } }
      kestrel?: { platform?: string }
      navigator?: { platform?: string }
    }
    const explicitPlatform =
      win.electron?.process?.platform ?? win.kestrel?.platform
    if (explicitPlatform) {
      return explicitPlatform
    }
    const winNavPlatform = win.navigator?.platform
    if (typeof winNavPlatform === 'string') {
      return winNavPlatform.startsWith('Win') ? 'win32' : winNavPlatform
    }
    if (window === globalThis && typeof navigator !== 'undefined') {
      const navPlatform = navigator.platform
      if (typeof navPlatform === 'string') {
        return navPlatform.startsWith('Win') ? 'win32' : navPlatform
      }
    }
    return undefined
  }
  if (typeof navigator !== 'undefined' && typeof navigator.platform === 'string') {
    return navigator.platform.startsWith('Win') ? 'win32' : navigator.platform
  }
  return undefined
}

function revokeObjectUrlSafely(url: string | null): void {
  if (!url) return
  try {
    URL.revokeObjectURL(url)
  } catch {
    // ignore URL revoke failures
  }
}

function disposeAudioElement(audio: HTMLAudioElement | null): void {
  if (!audio) return
  try {
    audio.pause()
    audio.src = ''
  } catch {
    // ignore audio cleanup failures
  }
}

async function fetchPreviewClip(
  voice: AgentVoiceOption,
  voiceSpeed: number
): Promise<Uint8Array> {
  const cacheKey = buildAgentVoicePreviewCacheKey(voice, voiceSpeed)
  const cached = previewClipCache.get(cacheKey)
  if (cached) return cached

  const existing = inFlightRequests.get(cacheKey)
  if (existing) return existing

  const request = (async (): Promise<Uint8Array> => {
    const synthFn =
      typeof window !== 'undefined'
        ? (window.kestrel?.synthesizeSpeech ?? window.api?.synthesizeSpeech)
        : undefined
    if (typeof synthFn !== 'function') {
      throw new Error('Speech synthesis bridge is unavailable')
    }
    const raw = await synthFn(voice.previewText, {
      voice: voice.id,
      speed: voiceSpeed
    })
    if (!raw) {
      throw new Error('Voice preview returned empty audio')
    }
    const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw)
    if (bytes.byteLength === 0) {
      throw new Error('Voice preview returned empty audio')
    }
    previewClipCache.set(cacheKey, bytes)
    return bytes
  })()

  inFlightRequests.set(cacheKey, request)
  try {
    return await request
  } finally {
    inFlightRequests.delete(cacheKey)
  }
}

export interface UseAgentVoicePreviewOptions {
  prefetchVoices?: readonly AgentVoiceOption[]
  priorityVoiceId?: string
  onSelectVoice?: (voice: AgentVoiceOption) => void
  resolvePlaybackRate?: (voice: AgentVoiceOption) => number
}

export interface UseAgentVoicePreviewResult {
  playPreview: (voice: AgentVoiceOption) => Promise<void>
  stopPreview: () => void
  setPlaybackRate: (rate: number) => void
  prefetchAll: () => Promise<void>
  playingVoiceId: string | null
  loadingVoiceId: string | null
  analyserRef: RefObject<AnalyserNode | null>
}

export function useAgentVoicePreview({
  prefetchVoices,
  priorityVoiceId,
  onSelectVoice,
  resolvePlaybackRate
}: UseAgentVoicePreviewOptions = {}): UseAgentVoicePreviewResult {
  const [playingVoiceId, setPlayingVoiceId] = useState<string | null>(null)
  const [loadingVoiceId, setLoadingVoiceId] = useState<string | null>(null)

  const audioRef = useRef<HTMLAudioElement | null>(null)
  const blobUrlRef = useRef<string | null>(null)
  const requestIdRef = useRef(0)
  const prefetchRunIdRef = useRef(0)
  const mountedRef = useRef(true)
  const playbackRateRef = useRef(DEFAULT_AGENT_VOICE_SPEED)
  const resolvePlaybackRateRef = useRef(resolvePlaybackRate)
  resolvePlaybackRateRef.current = resolvePlaybackRate

  const audioCtxRef = useRef<AudioContext | null>(null)
  const analyserRef = useRef<AnalyserNode | null>(null)
  const sourceRef = useRef<MediaElementAudioSourceNode | null>(null)
  const bufferSourceRef = useRef<AudioBufferSourceNode | null>(null)

  const previewPendingRef = useRef(false)
  const activePreviewRequestIdRef = useRef(0)
  const previewResumeWaitersRef = useRef<Array<() => void>>([])

  const releasePreviewGate = useCallback(() => {
    previewPendingRef.current = false
    const waiters = previewResumeWaitersRef.current.splice(0)
    for (const resolve of waiters) {
      resolve()
    }
  }, [])

  const waitUntilPreviewIdle = useCallback((): Promise<void> => {
    if (!previewPendingRef.current) return Promise.resolve()
    return new Promise((resolve) => {
      previewResumeWaitersRef.current.push(resolve)
    })
  }, [])

  const stopPlaybackInternal = useCallback(() => {
    requestIdRef.current += 1
    if (audioRef.current) {
      disposeAudioElement(audioRef.current)
      audioRef.current = null
    }
    if (sourceRef.current) {
      try {
        sourceRef.current.disconnect()
      } catch {
        // ignore WebAudio disconnect failures
      }
      sourceRef.current = null
    }
    if (bufferSourceRef.current) {
      const bufferSource = bufferSourceRef.current
      bufferSourceRef.current = null
      bufferSource.onended = null
      try {
        bufferSource.stop()
      } catch {
        // ignore WebAudio stop failures
      }
      try {
        bufferSource.disconnect()
      } catch {
        // ignore WebAudio disconnect failures
      }
    }
    if (blobUrlRef.current) {
      revokeObjectUrlSafely(blobUrlRef.current)
      blobUrlRef.current = null
    }
    setPlayingVoiceId(null)
    setLoadingVoiceId(null)
  }, [])

  const stopPreview = useCallback(() => {
    prefetchRunIdRef.current += 1
    stopPlaybackInternal()
    releasePreviewGate()
  }, [releasePreviewGate, stopPlaybackInternal])

  const ensureRunningAudioContext = useCallback(
    async (): Promise<AudioContext | null> => {
      if (
        audioCtxRef.current &&
        shouldRecreateAudioContext(audioCtxRef.current.state)
      ) {
        const stale = audioCtxRef.current
        audioCtxRef.current = null
        analyserRef.current = null
        sourceRef.current = null
        void stale.close().catch(() => undefined)
      }
      try {
        let ctx = audioCtxRef.current
        if (!ctx) {
          const AudioCtx =
            typeof window !== 'undefined'
              ? (window.AudioContext ??
                (window as unknown as { webkitAudioContext?: typeof AudioContext })
                  .webkitAudioContext)
              : undefined
          if (!AudioCtx) return null
          ctx = new AudioCtx()
          audioCtxRef.current = ctx
        }
        if (ctx.state === 'suspended') {
          await ctx.resume()
        }
        if (ctx.state !== undefined && ctx.state !== 'running') {
          return null
        }
        return ctx
      } catch (error) {
        console.warn('[useAgentVoicePreview] AudioContext unavailable:', error)
        return null
      }
    },
    []
  )

  const ensureAnalyser = useCallback(async (): Promise<boolean> => {
    const ctx = await ensureRunningAudioContext()
    if (!ctx) return false
    try {
      if (!analyserRef.current) {
        const analyser = ctx.createAnalyser()
        analyser.fftSize = 256
        analyser.smoothingTimeConstant = 0.7
        analyser.connect(ctx.destination)
        analyserRef.current = analyser
      }
      return true
    } catch (error) {
      console.warn('[useAgentVoicePreview] AudioContext unavailable:', error)
      return false
    }
  }, [ensureRunningAudioContext])

  const wireAnalyser = useCallback(
    async (audio: HTMLAudioElement): Promise<boolean> => {
      const ctx = audioCtxRef.current
      const analyser = analyserRef.current
      if (!ctx || !analyser) return false
      try {
        const source = ctx.createMediaElementSource(audio)
        source.connect(analyser)
        sourceRef.current = source
        return true
      } catch (error) {
        console.warn('[useAgentVoicePreview] Failed to wire analyser:', error)
        return false
      }
    },
    []
  )

  const playBytesViaAudioContextFallback = useCallback(
    async (
      bytes: Uint8Array,
      voiceId: string,
      requestId: number
    ): Promise<boolean> => {
      if (!mountedRef.current || requestIdRef.current !== requestId) {
        return false
      }
      setPlayingVoiceId(null)
      setLoadingVoiceId(voiceId)

      const ctx = await ensureRunningAudioContext()
      if (!ctx || !mountedRef.current || requestIdRef.current !== requestId) {
        return false
      }
      if (
        typeof ctx.decodeAudioData !== 'function' ||
        typeof ctx.createBufferSource !== 'function'
      ) {
        return false
      }

      // Copy into a fresh ArrayBuffer so decodeAudioData does not detach cached bytes.
      const bufferCopy = new Uint8Array(bytes).buffer
      const decodedBuffer = await ctx.decodeAudioData(bufferCopy)
      if (!mountedRef.current || requestIdRef.current !== requestId) {
        return false
      }

      const bufferSource = ctx.createBufferSource()
      bufferSource.buffer = decodedBuffer
      bufferSource.connect(ctx.destination)
      bufferSourceRef.current = bufferSource

      bufferSource.onended = () => {
        if (bufferSourceRef.current === bufferSource) {
          bufferSourceRef.current = null
        }
        try {
          bufferSource.disconnect()
        } catch {
          // ignore WebAudio disconnect failures
        }
        if (requestIdRef.current === requestId) {
          setPlayingVoiceId(null)
          setLoadingVoiceId(null)
        }
      }

      bufferSource.start(0)
      setLoadingVoiceId(null)
      setPlayingVoiceId(voiceId)
      return true
    },
    [ensureRunningAudioContext]
  )

  const playPreview = useCallback(
    async (voice: AgentVoiceOption): Promise<void> => {
      onSelectVoice?.(voice)
      stopPlaybackInternal()

      const voiceSpeed =
        resolvePlaybackRateRef.current?.(voice) ?? playbackRateRef.current
      playbackRateRef.current = voiceSpeed

      const requestId = requestIdRef.current
      activePreviewRequestIdRef.current = requestId
      previewPendingRef.current = true
      setLoadingVoiceId(voice.id)

      try {
        const bytes = await fetchPreviewClip(voice, voiceSpeed)
        if (!mountedRef.current || requestIdRef.current !== requestId) return

        const routeThroughWebAudio = shouldRouteAgentVoicePreviewThroughWebAudio(
          detectAgentVoicePreviewPlatform()
        )
        const audioReady = routeThroughWebAudio ? await ensureAnalyser() : false
        if (!mountedRef.current || requestIdRef.current !== requestId) return

        const blobUrl = URL.createObjectURL(
          new Blob([bytes as unknown as BlobPart], { type: 'audio/wav' })
        )
        blobUrlRef.current = blobUrl

        let audio = new Audio(blobUrl)
        audioRef.current = audio

        if (routeThroughWebAudio && audioReady) {
          const wired = await wireAnalyser(audio)
          if (!mountedRef.current || requestIdRef.current !== requestId) {
            if (blobUrlRef.current === blobUrl) {
              revokeObjectUrlSafely(blobUrl)
              blobUrlRef.current = null
            }
            return
          }
          if (!wired) {
            audio = new Audio(blobUrl)
            audioRef.current = audio
          }
        }

        const revokeThisBlobUrl = (): void => {
          if (blobUrlRef.current === blobUrl) {
            revokeObjectUrlSafely(blobUrl)
            blobUrlRef.current = null
          }
        }

        const cleanupFailedAudio = (failedAudio: HTMLAudioElement): void => {
          if (audioRef.current === failedAudio) {
            disposeAudioElement(failedAudio)
            audioRef.current = null
          }
          if (sourceRef.current) {
            try {
              sourceRef.current.disconnect()
            } catch {
              // ignore WebAudio disconnect failures
            }
            sourceRef.current = null
          }
          revokeThisBlobUrl()
        }

        let fallbackAttempted = false
        let playSettled = false
        let errorTriggered = false
        let pendingErrorFallback: Promise<boolean> | null = null

        const runFallbackOrCleanup = async (
          failedAudio: HTMLAudioElement,
          initialError: unknown
        ): Promise<boolean> => {
          if (!mountedRef.current || requestIdRef.current !== requestId) {
            return false
          }
          if (fallbackAttempted) return false
          fallbackAttempted = true
          cleanupFailedAudio(failedAudio)

          try {
            const played = await playBytesViaAudioContextFallback(
              bytes,
              voice.id,
              requestId
            )
            if (played) return true
          } catch (fallbackError) {
            if (!mountedRef.current || requestIdRef.current !== requestId) {
              return false
            }
            console.warn(
              '[useAgentVoicePreview] Failed to play preview:',
              fallbackError
            )
            stopPlaybackInternal()
            return false
          }

          if (!mountedRef.current || requestIdRef.current !== requestId) {
            return false
          }
          console.warn(
            '[useAgentVoicePreview] Failed to play preview:',
            initialError
          )
          stopPlaybackInternal()
          return false
        }

        const triggerAudioFailure = (err: unknown): Promise<boolean> => {
          if (!pendingErrorFallback) {
            pendingErrorFallback = runFallbackOrCleanup(audio, err)
          }
          return pendingErrorFallback
        }

        audio.addEventListener(
          'ended',
          () => {
            if (audioRef.current !== audio) return
            if (requestIdRef.current === requestId) {
              setPlayingVoiceId(null)
              setLoadingVoiceId(null)
            }
            revokeThisBlobUrl()
            audioRef.current = null
          },
          { once: true }
        )

        audio.addEventListener(
          'error',
          () => {
            if (!mountedRef.current || requestIdRef.current !== requestId) return
            if (audioRef.current !== audio) return
            errorTriggered = true
            const fallbackPromise = triggerAudioFailure(
              new Error('Audio element playback error')
            )
            if (playSettled) {
              void fallbackPromise.finally(() => {
                if (activePreviewRequestIdRef.current === requestId) {
                  releasePreviewGate()
                }
              })
            }
          },
          { once: true }
        )

        try {
          await audio.play()
        } catch (playError) {
          playSettled = true
          await triggerAudioFailure(playError)
          return
        }
        playSettled = true

        if (errorTriggered) {
          await triggerAudioFailure(new Error('Audio element playback error'))
          return
        }
        if (!mountedRef.current || requestIdRef.current !== requestId) return

        setLoadingVoiceId(null)
        setPlayingVoiceId(voice.id)
      } catch (error) {
        if (!mountedRef.current || requestIdRef.current !== requestId) return
        console.warn('[useAgentVoicePreview] Failed to play preview:', error)
        stopPlaybackInternal()
      } finally {
        if (activePreviewRequestIdRef.current === requestId) {
          releasePreviewGate()
        }
      }
    },
    [
      ensureAnalyser,
      onSelectVoice,
      playBytesViaAudioContextFallback,
      releasePreviewGate,
      stopPlaybackInternal,
      wireAnalyser
    ]
  )

  const setPlaybackRate = useCallback((rate: number) => {
    playbackRateRef.current = rate
  }, [])

  const prefetchAll = useCallback(async (): Promise<void> => {
    const voices = prefetchVoices ?? AGENT_VOICE_OPTIONS
    const ordered = priorityVoiceId
      ? [...voices].sort((a, b) =>
          a.id === priorityVoiceId ? -1 : b.id === priorityVoiceId ? 1 : 0
        )
      : [...voices]

    const runId = ++prefetchRunIdRef.current
    for (const voice of ordered) {
      if (!mountedRef.current || prefetchRunIdRef.current !== runId) return
      if (previewPendingRef.current) {
        await waitUntilPreviewIdle()
      }
      if (!mountedRef.current || prefetchRunIdRef.current !== runId) return

      const voiceSpeed =
        resolvePlaybackRateRef.current?.(voice) ?? playbackRateRef.current
      await fetchPreviewClip(voice, voiceSpeed).catch(() => undefined)
    }
  }, [prefetchVoices, priorityVoiceId, waitUntilPreviewIdle])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      stopPreview()
      if (audioCtxRef.current) {
        try {
          void audioCtxRef.current.close()
        } catch {
          // ignore
        }
        audioCtxRef.current = null
        analyserRef.current = null
      }
    }
  }, [stopPreview])

  useEffect(() => {
    const mediaDevices =
      typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    if (!mediaDevices?.addEventListener) return

    const handleDeviceChange = (): void => {
      stopPreview()
      const ctx = audioCtxRef.current
      audioCtxRef.current = null
      analyserRef.current = null
      sourceRef.current = null
      if (ctx) {
        void ctx.close().catch(() => undefined)
      }
    }

    mediaDevices.addEventListener('devicechange', handleDeviceChange)
    return () => {
      mediaDevices.removeEventListener('devicechange', handleDeviceChange)
    }
  }, [stopPreview])

  return {
    playPreview,
    stopPreview,
    setPlaybackRate,
    prefetchAll,
    playingVoiceId,
    loadingVoiceId,
    analyserRef
  }
}
