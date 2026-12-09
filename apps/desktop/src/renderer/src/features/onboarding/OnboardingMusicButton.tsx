import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, JSX } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import { Volume2Icon, VolumeXIcon } from '../profile/icons'

const EDGE_SILENCE_THRESHOLD = 0.0025
const ONBOARDING_AMBIENT_MASTER_VOLUME = 0.216
const ONBOARDING_AMBIENT_DUCKED_VOLUME = 0.0576
const START_FADE_MS = 2800
const UNMUTE_FADE_MS = 450
const MUTE_FADE_MS = 120
const STOP_FADE_MS = 1250
const DUCK_FADE_MS = 250
const UNDUCK_FADE_MS = 700

function findContentRange(channels: Float32Array[]): { start: number; end: number } {
  const length = channels[0]?.length ?? 0
  let start = 0
  let end = length

  outerStart: for (; start < end; start++) {
    for (const channel of channels) {
      if (Math.abs(channel[start] ?? 0) > EDGE_SILENCE_THRESHOLD) {
        break outerStart
      }
    }
  }

  outerEnd: for (; end > start; end--) {
    for (const channel of channels) {
      if (Math.abs(channel[end - 1] ?? 0) > EDGE_SILENCE_THRESHOLD) {
        break outerEnd
      }
    }
  }

  return start >= end ? { start: 0, end: length } : { start, end }
}

function buildSeamlessLoop(
  channels: Float32Array[],
  sampleRate: number,
  crossfadeSeconds = 2
): { channels: Float32Array[]; loopStartSample: number } {
  const { start, end } = findContentRange(channels)
  const length = end - start
  const crossfade = Math.min(Math.round(crossfadeSeconds * sampleRate), Math.floor(length / 4))
  const trimmed = channels.map((channel) => channel.slice(start, end))
  if (crossfade < 2) return { channels: trimmed, loopStartSample: 0 }

  const blendStart = length - crossfade
  for (const channel of trimmed) {
    for (let i = 0; i < crossfade; i++) {
      const t = (i / (crossfade - 1)) * (Math.PI / 2)
      channel[blendStart + i] =
        (channel[blendStart + i] ?? 0) * Math.cos(t) + (channel[i] ?? 0) * Math.sin(t)
    }
  }

  return { channels: trimmed, loopStartSample: crossfade }
}

async function loadBundledTrackBytes(): Promise<ArrayBuffer> {
  const { default: dataUri } = await import('./onboardingAmbientAudio')
  const payload = dataUri.slice(dataUri.indexOf(',') + 1)
  const binary = atob(payload)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}

class OnboardingAmbientMusic {
  private ctx: AudioContext | null = null
  private gain: GainNode | null = null
  private source: AudioBufferSourceNode | null = null
  private fadeDoneTimer: ReturnType<typeof setTimeout> | null = null
  private resumePlayback: (() => void) | null = null
  private muted = false
  private ducked = false
  private started = false
  private stopped = false

  constructor(private readonly loadTrack: () => Promise<ArrayBuffer> = loadBundledTrackBytes) {}

  start(): void {
    if (this.started || this.stopped) return
    this.started = true
    void this.initialize().catch((error) => {
      console.warn('[OnboardingMusic] Failed to load ambient score:', error)
      this.release()
    })
  }

  setMuted(muted: boolean): void {
    if (this.muted === muted) return
    this.muted = muted
    const ctx = this.ctx
    if (!ctx || this.stopped) return
    if (muted) {
      this.removeResumeListeners()
      this.fadeGainTo(0, MUTE_FADE_MS, () => {
        if (this.muted && !this.stopped) {
          void ctx.suspend().catch(() => {})
        }
      })
      return
    }
    this.playWithFade(UNMUTE_FADE_MS)
  }

  setDucked(ducked: boolean): void {
    if (this.ducked === ducked) return
    this.ducked = ducked
    if (!this.ctx || this.muted || this.stopped) return
    this.fadeGainTo(this.targetVolume(), ducked ? DUCK_FADE_MS : UNDUCK_FADE_MS)
  }

  stop(): void {
    if (this.stopped) return
    this.stopped = true
    this.removeResumeListeners()
    const ctx = this.ctx
    if (!ctx || ctx.state !== 'running') {
      this.release()
      return
    }
    this.fadeGainTo(0, STOP_FADE_MS, () => this.release())
  }

  private async initialize(): Promise<void> {
    const AudioContextCtor =
      typeof window !== 'undefined'
        ? (window as Window & { AudioContext?: typeof AudioContext }).AudioContext
        : undefined
    if (!AudioContextCtor) return

    const bytes = await this.loadTrack()
    if (this.stopped) return

    const ctx = new AudioContextCtor()
    this.ctx = ctx
    const decoded = await ctx.decodeAudioData(bytes)
    if (this.stopped || ctx !== this.ctx) {
      void ctx.close().catch(() => {})
      return
    }

    const channels = Array.from({ length: decoded.numberOfChannels }, (_, i) =>
      decoded.getChannelData(i)
    )
    const loop = buildSeamlessLoop(channels, decoded.sampleRate)
    const buffer = ctx.createBuffer(
      loop.channels.length,
      loop.channels[0]?.length ?? 0,
      decoded.sampleRate
    )
    loop.channels.forEach((data, i) => buffer.copyToChannel(data as Float32Array<ArrayBuffer>, i))

    const gain = ctx.createGain()
    gain.gain.value = 0
    gain.connect(ctx.destination)
    this.gain = gain

    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = true
    source.loopStart = loop.loopStartSample / decoded.sampleRate
    source.loopEnd = buffer.duration
    source.connect(gain)
    source.start()
    this.source = source

    if (this.muted) {
      void ctx.suspend().catch(() => {})
      return
    }
    this.playWithFade(START_FADE_MS)
  }

  private playWithFade(durationMs: number): void {
    const ctx = this.ctx
    if (!ctx || this.muted || this.stopped) return
    ctx
      .resume()
      .then(() => {
        if (ctx !== this.ctx || this.muted || this.stopped) return
        this.removeResumeListeners()
        this.fadeGainTo(this.targetVolume(), durationMs)
      })
      .catch(() => this.armPlaybackRetry(durationMs))
    if (ctx.state === 'suspended') {
      this.armPlaybackRetry(durationMs)
    }
  }

  private armPlaybackRetry(durationMs: number): void {
    if (this.resumePlayback || this.muted || this.stopped || typeof window === 'undefined') return
    this.resumePlayback = () => {
      this.removeResumeListeners()
      this.playWithFade(durationMs)
    }
    window.addEventListener('pointerdown', this.resumePlayback, { once: true })
    window.addEventListener('keydown', this.resumePlayback, { once: true })
  }

  private targetVolume(): number {
    return this.ducked ? ONBOARDING_AMBIENT_DUCKED_VOLUME : ONBOARDING_AMBIENT_MASTER_VOLUME
  }

  private removeResumeListeners(): void {
    if (!this.resumePlayback || typeof window === 'undefined') return
    window.removeEventListener('pointerdown', this.resumePlayback)
    window.removeEventListener('keydown', this.resumePlayback)
    this.resumePlayback = null
  }

  private fadeGainTo(targetVolume: number, durationMs: number, onComplete?: () => void): void {
    this.clearFadeDoneTimer()
    const ctx = this.ctx
    const gain = this.gain
    if (!ctx || !gain) return
    const now = ctx.currentTime
    gain.gain.cancelScheduledValues(now)
    gain.gain.setValueAtTime(gain.gain.value, now)
    gain.gain.linearRampToValueAtTime(targetVolume, now + durationMs / 1000)
    if (!onComplete) return
    this.fadeDoneTimer = setTimeout(() => {
      this.fadeDoneTimer = null
      onComplete()
    }, durationMs)
  }

  private clearFadeDoneTimer(): void {
    if (this.fadeDoneTimer === null) return
    clearTimeout(this.fadeDoneTimer)
    this.fadeDoneTimer = null
  }

  private release(): void {
    this.clearFadeDoneTimer()
    const ctx = this.ctx
    const source = this.source
    this.ctx = null
    this.gain = null
    this.source = null
    try {
      source?.stop()
    } catch {
      // ignore stop errors
    }
    if (ctx) {
      void ctx.close().catch(() => {})
    }
  }
}

export function useOnboardingAmbientMusic(): { muted: boolean; toggleMuted: () => void } {
  const musicRef = useRef<OnboardingAmbientMusic | null>(null)
  const mutedRef = useRef(false)
  const [muted, setMuted] = useState(false)

  const applyMuted = useCallback((nextMuted: boolean) => {
    mutedRef.current = nextMuted
    setMuted(nextMuted)
    musicRef.current?.setMuted(nextMuted)
  }, [])

  useEffect(() => {
    const music = new OnboardingAmbientMusic()
    musicRef.current = music
    music.setMuted(mutedRef.current)
    music.start()

    return () => {
      if (musicRef.current === music) {
        musicRef.current = null
      }
      music.stop()
    }
  }, [applyMuted])

  const toggleMuted = useCallback(() => {
    applyMuted(!mutedRef.current)
  }, [applyMuted])

  return { muted, toggleMuted }
}

export interface OnboardingMusicButtonProps {
  muted: boolean
  onToggle: () => void
  label: string
}

export function OnboardingMusicButton({
  muted,
  onToggle,
  label
}: OnboardingMusicButtonProps): JSX.Element {
  const Icon = muted ? VolumeXIcon : Volume2Icon
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          onClick={onToggle}
          aria-label={label}
          aria-pressed={muted}
          className="onboarding-back-button onboarding-navigation-back-button onboarding-music-button fixed bottom-6 right-6 z-[70]"
          style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
        >
          <Icon size={17} aria-hidden="true" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" align="end" sideOffset={8} className="z-[80]">
        {label}
      </TooltipContent>
    </Tooltip>
  )
}
