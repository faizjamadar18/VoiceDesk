import React, { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  DEFAULT_DICTATION_HOTKEY,
  DEFAULT_MIC_DEVICE_ID,
  DEFAULT_MIC_SELECTED_LABEL,
  type HandsFreeHintPayload,
  type KestrelSettings,
  type MicNoticeReason,
  type NotchInteractiveRegion,
  type PillStatePayload,
  type SpaceHandsFreeHintPayload
} from '../../../shared/types'
import {
  formatMicCaptureError,
  getPillMicNoticeCopy
} from '../../../shared/mic-notice'
import { KeyboardKey } from '../features/profile/KeyTile'
import { openMicrophoneStream } from '../features/profile/microphone'
import { acceleratorToDisplayKeys, sortDisplayKeys } from '../features/profile/shortcut-keys'
import {
  INITIAL_SOUND_GATE,
  playSound,
  preloadSounds,
  reduceSoundGate,
  type SoundGateState
} from '../voiceos-notch/sound'
import { AudioBars } from './AudioBars'
import { AppIcon } from './AppIcon'
import { DictationProgressRing } from './DictationProgressRing'
import { PillContentBlurSwap } from './PillContentBlurSwap'
import { AgcNormalizer } from './audio-waveform'

const IDLE_PILL_WIDTH = 36
const IDLE_PILL_HEIGHT = 8
const HOVERED_PILL_WIDTH = 50
const DICTATION_BAR_WIDTH = 80
const DICTATION_BAR_NO_ICON_WIDTH = 60
const DICTATION_HANDS_FREE_WIDTH = 102
const DICTATION_PILL_HEIGHT = 30
const PILL_ERROR_HEIGHT = 38
const PROCESSING_CIRCLE_SIZE = 30
const HANDS_FREE_CONTROL_SIZE = 18
const BAR_UPDATE_INTERVAL = 64
const MAX_VOLUME_HISTORY = 42

const INLINE_ERROR_MIN_WIDTH = 136
const INLINE_ERROR_MAX_WIDTH = 280
const INLINE_ERROR_HORIZONTAL_PADDING = 44

function getEstimatedInlineErrorTextWidth(message: string): number {
  return Array.from(message).reduce((width, char) => {
    const codePoint = char.codePointAt(0) ?? 0
    const isWideCharacter = codePoint >= 11904
    if (char === ' ') {
      return width + 4
    }
    return width + (isWideCharacter ? 14 : 7.4)
  }, 0)
}

export function getInlineErrorWidth(message: string): number {
  return Math.ceil(
    Math.min(
      INLINE_ERROR_MAX_WIDTH,
      Math.max(
        INLINE_ERROR_MIN_WIDTH,
        getEstimatedInlineErrorTextWidth(message) + INLINE_ERROR_HORIZONTAL_PADDING
      )
    )
  )
}

const HANDS_FREE_HINT_DURATION = 10_000
const SPACE_HANDS_FREE_HINT_DURATION = 6_000
const DICTATION_TIME_LIMIT_WARNING_DURATION = 60_000
const DICTATION_AUTO_ENDED_DURATION = 5_000

const PILL_GLASS_BACKGROUND =
  'linear-gradient(180deg, rgba(22,22,27,0.96) 0%, rgba(12,12,15,0.96) 100%)'

const PILL_TOOLTIP_SURFACE_STYLE: React.CSSProperties = {
  zIndex: 100,
  background: 'linear-gradient(180deg, rgba(20,20,24,0.98) 0%, rgba(16,16,20,0.98) 100%)',
  border: '1px solid rgba(255, 255, 255, 0.09)',
  boxShadow: '0 6px 18px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.03)',
  backdropFilter: 'blur(14px)',
  WebkitBackdropFilter: 'blur(14px)',
  color: 'white',
  padding: '8px 12px',
  fontSize: '13px',
  fontWeight: 500,
  borderRadius: '14px',
  whiteSpace: 'nowrap',
  pointerEvents: 'none'
}

const POPUP_KEY_STYLE: React.CSSProperties = {
  padding: '2px 6px',
  height: '18px',
  minWidth: '22px',
  fontSize: '10px',
  background: 'rgba(255, 255, 255, 0.2)',
  borderColor: 'rgba(255, 255, 255, 0.3)',
  color: 'rgba(255, 255, 255, 0.92)',
  display: 'inline-flex',
  verticalAlign: 'middle',
  marginRight: '3px'
}

function renderInlineKeyCaps(
  keys: readonly string[],
  idPrefix: string,
  options: { joinWithPlus?: boolean; keyStyle?: React.CSSProperties } = {}
): React.JSX.Element {
  const sorted = sortDisplayKeys(keys)
  const { joinWithPlus = false, keyStyle } = options
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
      {sorted.map((key, idx) => (
        <React.Fragment key={`${idPrefix}-${key}-${idx}`}>
          <KeyboardKey
            keyboardKey={key}
            variant="inline"
            isDarkMode={true}
            className="px-1.5 py-0.5 text-[11px]"
            style={keyStyle}
          />
          {joinWithPlus && idx < sorted.length - 1 && (
            <span style={{ fontSize: '10px', color: 'rgba(255, 255, 255, 0.55)' }}>+</span>
          )}
        </React.Fragment>
      ))}
    </span>
  )
}

function measureInteractiveRegion(elements: Array<HTMLElement | null>): NotchInteractiveRegion | null {
  let minLeft = Number.POSITIVE_INFINITY
  let minTop = Number.POSITIVE_INFINITY
  let maxRight = Number.NEGATIVE_INFINITY
  let maxBottom = Number.NEGATIVE_INFINITY

  for (const el of elements) {
    if (!el || typeof el.getBoundingClientRect !== 'function') continue
    const rect = el.getBoundingClientRect()
    if (!Number.isFinite(rect.width) || !Number.isFinite(rect.height)) continue
    if (rect.width <= 0 || rect.height <= 0) continue
    minLeft = Math.min(minLeft, rect.left)
    minTop = Math.min(minTop, rect.top)
    maxRight = Math.max(maxRight, rect.left + rect.width)
    maxBottom = Math.max(maxBottom, rect.top + rect.height)
  }

  if (!Number.isFinite(minLeft) || maxRight <= minLeft || maxBottom <= minTop) {
    return null
  }

  return {
    left: Math.round(minLeft),
    top: Math.round(minTop),
    width: Math.round(maxRight - minLeft),
    height: Math.round(maxBottom - minTop)
  }
}

/** Expand a measured bottom-centered pill region to at least the hovered target footprint during CSS transitions. */
function expandCenteredBottomRegion(
  region: NotchInteractiveRegion,
  minWidth: number,
  minHeight: number
): NotchInteractiveRegion {
  const width = Math.max(region.width, minWidth)
  const height = Math.max(region.height, minHeight)
  const centerX = region.left + region.width / 2
  const bottomY = region.top + region.height
  return {
    left: Math.round(centerX - width / 2),
    top: Math.round(bottomY - height),
    width: Math.round(width),
    height: Math.round(height)
  }
}

/** Filled microphone glyph matching VoiceOS's hovered resting pill icon. */
function FilledMicIcon(): React.JSX.Element {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      className="w-4 h-4"
      width="16"
      height="16"
      strokeWidth="2"
      aria-hidden="true"
    >
      <rect x="8" y="2" width="8" height="12" rx="4" fill="rgba(255, 255, 255, 0.9)" />
      <path
        d="M12 18C15.3137 18 18 15.3137 18 12H20C20 16.0796 17.0318 19.446 13 19.9381V22H11V19.9381C6.96821 19.446 4 16.0796 4 12H6C6 15.3137 8.68629 18 12 18Z"
        fill="rgba(255, 255, 255, 0.9)"
      />
    </svg>
  )
}

interface PillControlButtonProps {
  onClick: () => void
  ariaLabel: string
  size?: number
  idleBackground?: string
  onHoverChange: (active: boolean) => void
  children: (hovered: boolean) => React.ReactNode
}

function PillControlButton({
  onClick,
  ariaLabel,
  size = HANDS_FREE_CONTROL_SIZE,
  idleBackground = 'rgba(255, 255, 255, 0.15)',
  onHoverChange,
  children
}: PillControlButtonProps): React.JSX.Element {
  const [hovered, setHovered] = useState(false)

  const setActive = (next: boolean): void => {
    setHovered(next)
    onHoverChange(next)
  }

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onMouseEnter={() => setActive(true)}
      onMouseLeave={() => setActive(false)}
      onFocus={() => setActive(true)}
      onBlur={() => setActive(false)}
      style={{
        background: hovered ? 'rgba(255, 255, 255, 0.3)' : idleBackground,
        border: 'none',
        borderRadius: '50%',
        cursor: 'pointer',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: `${size}px`,
        height: `${size}px`,
        minWidth: `${size}px`,
        minHeight: `${size}px`,
        padding: 0,
        flexShrink: 0,
        position: 'relative',
        transition: 'background 0.15s ease'
      }}
    >
      {children(hovered)}
    </button>
  )
}

function HandsFreeLockSubmitButton({
  onClick,
  ariaLabel,
  size = HANDS_FREE_CONTROL_SIZE,
  onHoverChange
}: {
  onClick: () => void
  ariaLabel: string
  size?: number
  onHoverChange: (active: boolean) => void
}): React.JSX.Element {
  return (
    <PillControlButton
      onClick={onClick}
      ariaLabel={ariaLabel}
      size={size}
      idleBackground="transparent"
      onHoverChange={onHoverChange}
    >
      {(hovered) => (
        <>
          <span
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              opacity: hovered ? 0 : 1,
              transition: 'opacity 0.15s ease'
            }}
          >
            <svg width="12" height="15" viewBox="0 0 14 18" fill="none">
              <rect x="1" y="7.5" width="12" height="9.5" rx="2" fill="white" />
              <path
                d="M3.5 7.5V5a3.5 3.5 0 0 1 7 0v2.5"
                stroke="white"
                strokeWidth="1.6"
                strokeLinecap="round"
              />
              <circle cx="7" cy="11.6" r="1.5" fill="#1c1c1e" />
              <rect x="6.25" y="11.6" width="1.5" height="3" rx="0.75" fill="#1c1c1e" />
            </svg>
          </span>
          <span
            aria-hidden="true"
            style={{
              position: 'absolute',
              inset: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              opacity: hovered ? 1 : 0,
              transition: 'opacity 0.15s ease'
            }}
          >
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none">
              <path
                d="M12 19V5M12 5L6 11M12 5L18 11"
                stroke="white"
                strokeWidth="3"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
          </span>
        </>
      )}
    </PillControlButton>
  )
}

interface PillPopupProps {
  isVisible: boolean
  timerDuration?: number
  showTimerBar?: boolean
  interactive?: boolean
  borderColor?: string
  closeIconSize?: number
  onClose?: () => void
  children: React.ReactNode
}

function PillPopupButton({
  onClick,
  children
}: {
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const [hovered, setHovered] = useState(false)
  const bg = hovered
    ? 'linear-gradient(180deg, rgba(255,255,255,0.16) 0%, rgba(255,255,255,0.08) 100%)'
    : 'linear-gradient(180deg, rgba(255,255,255,0.10) 0%, rgba(255,255,255,0.04) 100%)'
  const borderClr = hovered ? 'rgba(255, 255, 255, 0.16)' : 'rgba(255, 255, 255, 0.1)'
  const shadow = hovered
    ? '0 2px 4px rgba(0,0,0,0.35), inset 0 1px 0 rgba(255,255,255,0.08)'
    : '0 1px 2px rgba(0,0,0,0.3), inset 0 1px 0 rgba(255,255,255,0.06)'

  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation()
        onClick()
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onMouseUp={(event) => event.stopPropagation()}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        height: '26px',
        padding: '0 10px',
        color: 'rgba(255, 255, 255, 0.9)',
        border: `0.8px solid ${borderClr}`,
        borderRadius: '8px',
        fontSize: '12px',
        fontWeight: 600,
        letterSpacing: '0.01em',
        cursor: 'pointer',
        background: bg,
        boxShadow: shadow,
        transition: 'background 0.2s ease, border-color 0.2s ease, box-shadow 0.2s ease',
        pointerEvents: 'auto',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        lineHeight: 1,
        flexShrink: 0,
        whiteSpace: 'nowrap'
      }}
    >
      {children}
    </button>
  )
}

function PillPopupCloseButton({
  onClose,
  iconSize = 10
}: {
  onClose: () => void
  iconSize?: number
}): React.JSX.Element {
  const [hovered, setHovered] = useState(false)

  return (
    <button
      type="button"
      aria-label="Close notification"
      onClick={(event) => {
        event.stopPropagation()
        onClose()
      }}
      onMouseDown={(event) => event.stopPropagation()}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '18px',
        height: '18px',
        padding: 0,
        marginLeft: '2px',
        borderRadius: '999px',
        background: hovered ? 'rgba(255, 255, 255, 0.1)' : 'transparent',
        border: 'none',
        cursor: 'pointer',
        color: hovered ? 'rgba(255, 255, 255, 0.8)' : 'rgba(255, 255, 255, 0.42)',
        transition: 'background 0.15s ease, color 0.15s ease',
        flexShrink: 0
      }}
    >
      <svg width={iconSize} height={iconSize} viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M6 6L18 18M6 18L18 6"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
      </svg>
    </button>
  )
}

function PillPopup({
  isVisible,
  timerDuration = 5_000,
  showTimerBar = false,
  interactive = true,
  borderColor = 'rgba(255, 255, 255, 0.09)',
  closeIconSize = 10,
  onClose,
  children
}: PillPopupProps): React.JSX.Element | null {
  if (!isVisible) return null

  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'relative',
        display: 'flex',
        flexDirection: 'column',
        padding: 0,
        marginBottom: '6px',
        background: 'linear-gradient(180deg, rgba(20,20,24,0.98) 0%, rgba(16,16,20,0.98) 100%)',
        border: `0.8px solid ${borderColor}`,
        borderRadius: '10px',
        pointerEvents: interactive ? 'auto' : 'none',
        boxShadow: '0 6px 18px rgba(0, 0, 0, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.03)',
        overflow: 'hidden',
        maxWidth: '90vw'
      }}
    >
      <div
        style={{
          padding: '7px 10px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px'
        }}
      >
        {children}
        {onClose && <PillPopupCloseButton onClose={onClose} iconSize={closeIconSize} />}
      </div>
      {showTimerBar && (
        <div
          style={{
            height: '1px',
            backgroundColor: 'rgba(255, 255, 255, 0.06)',
            width: '100%'
          }}
        >
          <div
            style={{
              height: '100%',
              backgroundColor: 'var(--color-voiceos-blue, #4d9eff)',
              opacity: 0.6,
              animation: `shrinkWidth ${timerDuration}ms linear forwards`
            }}
          />
        </div>
      )}
    </div>
  )
}

export interface DictationPillProps {
  initialState?: PillStatePayload
}

export function DictationPill({ initialState }: DictationPillProps): React.JSX.Element {
  const [state, setState] = useState<PillStatePayload>(
    initialState ?? { mode: 'idle', targetApp: null, error: null }
  )
  const [volumeHistory, setVolumeHistory] = useState<number[]>([])
  const volumeHistoryRef = useRef<number[]>([])
  const lastVolumeUpdateRef = useRef<number | null>(null)
  const recordingStartTimeRef = useRef<number>(
    initialState?.mode === 'recording' ? Date.now() : 0
  )
  const [recordingDurationMs, setRecordingDurationMs] = useState<number>(0)
  const prevModeRef = useRef<string>(state.mode)
  const lastSoundModeRef = useRef<PillStatePayload['mode']>(state.mode)
  const soundGateRef = useRef<SoundGateState>(
    state.mode === 'recording'
      ? { armed: true, livePlayed: false }
      : INITIAL_SOUND_GATE
  )
  const micAudioSentRef = useRef<boolean>(false)
  const agcRef = useRef<AgcNormalizer>(new AgcNormalizer())
  const toggleSoundsRef = useRef<boolean>(true)
  const micSettingsRef = useRef<Pick<KestrelSettings, 'micDeviceId' | 'micSelected'>>({
    micDeviceId: DEFAULT_MIC_DEVICE_ID,
    micSelected: DEFAULT_MIC_SELECTED_LABEL
  })

  const [primaryHotkey, setPrimaryHotkey] = useState<string>(DEFAULT_DICTATION_HOTKEY)
  const [showBarAlways, setShowBarAlways] = useState<boolean>(false)
  const [onboardingCompleted, setOnboardingCompleted] = useState<boolean>(true)
  const [isIdleHovered, setIsIdleHovered] = useState<boolean>(false)
  const [isPillTriggered, setIsPillTriggered] = useState<boolean>(false)
  const isPillTriggeredRef = useRef<boolean>(false)
  const [hoveredControl, setHoveredControl] = useState<'cancel' | 'finish' | null>(null)
  const [handsFreeHint, setHandsFreeHint] = useState<HandsFreeHintPayload | null>(null)
  const [spaceHandsFreeHint, setSpaceHandsFreeHint] =
    useState<SpaceHandsFreeHintPayload | null>(null)
  const [timeLimitCountdown, setTimeLimitCountdown] = useState<number | null>(null)
  const [showAutoEnded, setShowAutoEnded] = useState<boolean>(false)
  const [autoEndedRunId, setAutoEndedRunId] = useState<number>(0)
  const [micNoticeReason, setMicNoticeReason] = useState<MicNoticeReason | null>(null)

  const pillBoxRef = useRef<HTMLDivElement | null>(null)
  const popupStackRef = useRef<HTMLDivElement | null>(null)
  const lastReportedRegionRef = useRef<string | null | undefined>(undefined)
  const prevReportedModeRef = useRef<PillStatePayload['mode'] | null>(null)
  const isIdlePillEnabledRef = useRef<boolean>(false)

  const handsFreeHintTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const spaceHintTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const autoEndedTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const timeLimitIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null)

  const streamRef = useRef<MediaStream | null>(null)
  const contextRef = useRef<AudioContext | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const sinkRef = useRef<GainNode | null>(null)
  const sessionRef = useRef<number>(0)

  const clearHandsFreeHint = (): void => {
    if (handsFreeHintTimeoutRef.current !== null) {
      clearTimeout(handsFreeHintTimeoutRef.current)
      handsFreeHintTimeoutRef.current = null
    }
    setHandsFreeHint(null)
  }

  const clearSpaceHint = (): void => {
    if (spaceHintTimeoutRef.current !== null) {
      clearTimeout(spaceHintTimeoutRef.current)
      spaceHintTimeoutRef.current = null
    }
    setSpaceHandsFreeHint(null)
  }

  const clearTimeLimitWarning = (): void => {
    if (timeLimitIntervalRef.current !== null) {
      clearInterval(timeLimitIntervalRef.current)
      timeLimitIntervalRef.current = null
    }
    setTimeLimitCountdown(null)
  }

  const clearAutoEnded = (): void => {
    if (autoEndedTimeoutRef.current !== null) {
      clearTimeout(autoEndedTimeoutRef.current)
      autoEndedTimeoutRef.current = null
    }
    setShowAutoEnded(false)
  }

  const dismissMicNotice = (): void => {
    setMicNoticeReason(null)
    window.kestrel?.dismissPillMicNotice?.()
  }

  const pushVolume = (vol: number): void => {
    const now = Date.now()
    if (
      lastVolumeUpdateRef.current !== null &&
      now - lastVolumeUpdateRef.current < BAR_UPDATE_INTERVAL
    ) {
      return
    }
    const next = [...volumeHistoryRef.current, vol]
    while (next.length > MAX_VOLUME_HISTORY) {
      next.shift()
    }
    volumeHistoryRef.current = next
    setVolumeHistory(next)
    lastVolumeUpdateRef.current = now
  }

  useEffect(() => {
    if (prevModeRef.current === 'recording' && state.mode !== 'recording') {
      if (recordingStartTimeRef.current > 0) {
        const duration = Date.now() - recordingStartTimeRef.current
        setRecordingDurationMs(Math.max(0, duration))
        recordingStartTimeRef.current = 0
      } else {
        setRecordingDurationMs(0)
      }
    }
    prevModeRef.current = state.mode
  }, [state.mode])

  useEffect(() => {
    if (state.mode !== 'recording') {
      if (!isPillTriggered) {
        setHoveredControl(null)
      }
      clearHandsFreeHint()
      clearSpaceHint()
      clearTimeLimitWarning()
    } else if (state.handsFree) {
      clearHandsFreeHint()
    }
  }, [state.mode, state.handsFree, isPillTriggered])

  useEffect(() => {
    void preloadSounds()

    const kestrel = window.kestrel
    if (!kestrel) return

    const applySettings = (settings: Partial<KestrelSettings> | null | undefined): void => {
      if (!settings) return
      const configured = settings.dictationHotkeys?.find((key) => key.trim().length > 0)
      if (configured) {
        setPrimaryHotkey(configured)
      }
      if (typeof settings.showBarAlways === 'boolean') {
        setShowBarAlways(settings.showBarAlways)
      }
      if (typeof settings.onboardingCompleted === 'boolean') {
        setOnboardingCompleted(settings.onboardingCompleted)
      }
      if (typeof settings.toggleSounds === 'boolean') {
        toggleSoundsRef.current = settings.toggleSounds
      }
      if (typeof settings.micDeviceId === 'string') {
        micSettingsRef.current = {
          ...micSettingsRef.current,
          micDeviceId: settings.micDeviceId
        }
      }
      if (typeof settings.micSelected === 'string') {
        micSettingsRef.current = {
          ...micSettingsRef.current,
          micSelected: settings.micSelected
        }
      }
    }

    void kestrel
      .getSettings?.()
      ?.then((loaded) => applySettings(loaded))
      .catch(() => undefined)

    const unsubSettings = kestrel.onSettingsChanged?.((nextSettings) => {
      applySettings(nextSettings)
    })

    const unsubState = kestrel.onPillState?.((nextState) => {
      const wasRecording = lastSoundModeRef.current === 'recording'
      const isRecordingNext = nextState.mode === 'recording'
      lastSoundModeRef.current = nextState.mode

      if (!wasRecording && isRecordingNext) {
        setMicNoticeReason(null)
        recordingStartTimeRef.current = Date.now()
        setRecordingDurationMs(0)
        lastVolumeUpdateRef.current = null
        micAudioSentRef.current = false
        soundGateRef.current = reduceSoundGate(soundGateRef.current, {
          type: 'recording-state',
          ownedElsewhere: false,
          isRecording: true,
          skipSound: Boolean(nextState.skipSound),
          soundEligible: toggleSoundsRef.current
        }).state
      } else if (wasRecording && !isRecordingNext) {
        lastVolumeUpdateRef.current = null
        micAudioSentRef.current = false
        const gate = reduceSoundGate(soundGateRef.current, {
          type: 'recording-state',
          ownedElsewhere: false,
          isRecording: false,
          skipSound: Boolean(nextState.skipSound),
          soundEligible: toggleSoundsRef.current
        })
        soundGateRef.current = gate.state
        if (gate.play === 'toggleOff') {
          playSound('toggleOff')
        }
      }

      if (nextState.mode !== 'recording') {
        isPillTriggeredRef.current = false
        setIsPillTriggered(false)
      }

      if (nextState.mode === 'error' && toggleSoundsRef.current) {
        playSound('error')
      }

      setState(nextState)
    })

    const unsubAudio = kestrel.onPillAudioWave?.((level) => {
      // Ignore duplicate IPC wave events while local microphone capture is active
      if (streamRef.current !== null) return
      pushVolume(level)
    })

    const unsubHandsFreeHint = kestrel.onPillHandsFreeHint?.((payload) => {
      clearHandsFreeHint()
      setHandsFreeHint(payload)
      handsFreeHintTimeoutRef.current = setTimeout(() => {
        handsFreeHintTimeoutRef.current = null
        setHandsFreeHint(null)
      }, HANDS_FREE_HINT_DURATION)
    })

    const unsubSpaceHint = kestrel.onPillSpaceHandsFreeHint?.((payload) => {
      clearSpaceHint()
      setSpaceHandsFreeHint(payload)
      spaceHintTimeoutRef.current = setTimeout(() => {
        spaceHintTimeoutRef.current = null
        setSpaceHandsFreeHint(null)
      }, SPACE_HANDS_FREE_HINT_DURATION)
    })

    const unsubTimeWarning = kestrel.onPillTimeLimitWarning?.(({ remainingSeconds }) => {
      clearTimeLimitWarning()
      playSound('alert')
      const clamped = Math.max(0, Math.ceil(remainingSeconds))
      if (clamped <= 0) return
      const deadline = Date.now() + clamped * 1000
      setTimeLimitCountdown(clamped)
      timeLimitIntervalRef.current = setInterval(() => {
        const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
        if (remaining <= 0) {
          clearTimeLimitWarning()
          return
        }
        setTimeLimitCountdown(remaining)
      }, 1000)
    })

    const unsubAutoEnded = kestrel.onPillAutoEnded?.(() => {
      clearAutoEnded()
      playSound('alert')
      setAutoEndedRunId((id) => id + 1)
      setShowAutoEnded(true)
      autoEndedTimeoutRef.current = setTimeout(() => {
        autoEndedTimeoutRef.current = null
        setShowAutoEnded(false)
      }, DICTATION_AUTO_ENDED_DURATION)
    })

    const unsubMicNotice = kestrel.onPillMicNotice?.((payload) => {
      setMicNoticeReason(payload?.reason ?? null)
    })

    const unsubPointer = kestrel.onPillPointer?.((payload) => {
      if (!isIdlePillEnabledRef.current) {
        setIsIdleHovered(false)
        return
      }
      setIsIdleHovered(Boolean(payload?.inside))
    })

    const clearHoverOnWindowExit = (): void => {
      setIsIdleHovered(false)
    }
    const handleVisibilityChange = (): void => {
      if (typeof document !== 'undefined' && document.hidden) {
        setIsIdleHovered(false)
      }
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('blur', clearHoverOnWindowExit)
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleVisibilityChange)
    }

    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    const handleDeviceChange = (): void => {
      window.kestrel?.notifyAudioDevicesChanged?.()
    }
    mediaDevices?.addEventListener?.('devicechange', handleDeviceChange)

    kestrel.notifyPillReady?.()

    return () => {
      mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange)
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('blur', clearHoverOnWindowExit)
      }
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', handleVisibilityChange)
      }
      unsubSettings?.()
      unsubState?.()
      unsubAudio?.()
      unsubPointer?.()
      unsubHandsFreeHint?.()
      unsubSpaceHint?.()
      unsubTimeWarning?.()
      unsubAutoEnded?.()
      unsubMicNotice?.()
      clearHandsFreeHint()
      clearSpaceHint()
      clearTimeLimitWarning()
      clearAutoEnded()
    }
  }, [])

  // Audio capture pipeline when in recording mode
  useEffect(() => {
    if (state.mode !== 'recording') {
      sessionRef.current += 1
      if (processorRef.current) {
        processorRef.current.onaudioprocess = null
        processorRef.current.disconnect()
        processorRef.current = null
      }
      sourceRef.current?.disconnect()
      sourceRef.current = null
      sinkRef.current?.disconnect()
      sinkRef.current = null

      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) track.stop()
        streamRef.current = null
      }

      volumeHistoryRef.current = []
      lastVolumeUpdateRef.current = null
      setVolumeHistory([])

      window.kestrel?.sendNotchAudioEnd?.()
      return
    }

    if (recordingStartTimeRef.current === 0) {
      recordingStartTimeRef.current = Date.now()
    }
    agcRef.current.reset(recordingStartTimeRef.current)
    volumeHistoryRef.current = []
    lastVolumeUpdateRef.current = null
    setVolumeHistory([])

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return
    }

    const currentSession = ++sessionRef.current

    const acquire = async (): Promise<MediaStream> => {
      const stream = await openMicrophoneStream(micSettingsRef.current, {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      })
      streamRef.current = stream
      return stream
    }

    const getContext = async (): Promise<AudioContext> => {
      let context = contextRef.current
      if (context === null || context.state === 'closed') {
        context = new AudioContext()
        contextRef.current = context
      }
      if (context.state === 'suspended') await context.resume()
      return context
    }

    const startCapture = async (): Promise<void> => {
      try {
        const stream = await acquire()
        if (sessionRef.current !== currentSession) {
          for (const track of stream.getTracks()) track.stop()
          if (streamRef.current === stream) streamRef.current = null
          return
        }

        const context = await getContext()
        if (sessionRef.current !== currentSession) {
          for (const track of stream.getTracks()) track.stop()
          if (streamRef.current === stream) streamRef.current = null
          return
        }

        const source = context.createMediaStreamSource(stream)
        const processor = context.createScriptProcessor(2048, 1, 1)
        const sink = context.createGain()
        sink.gain.value = 0

        processor.onaudioprocess = (event): void => {
          if (sessionRef.current !== currentSession) return
          const channel = event.inputBuffer.getChannelData(0)

          let sum = 0
          for (let i = 0; i < channel.length; i += 4) {
            sum += channel[i] * channel[i]
          }
          const rms = Math.sqrt(sum / (channel.length / 4))
          const volume = agcRef.current.normalizeVolume(rms)
          pushVolume(volume)

          if (!micAudioSentRef.current) {
            micAudioSentRef.current = true
            const gate = reduceSoundGate(soundGateRef.current, { type: 'mic-audio' })
            soundGateRef.current = gate.state
            if (gate.play === 'toggleOn') {
              playSound('toggleOn')
            }
          }

          window.kestrel?.sendNotchAudio?.(new Float32Array(channel), context.sampleRate)
        }

        source.connect(processor)
        processor.connect(sink)
        sink.connect(context.destination)

        sourceRef.current = source
        processorRef.current = processor
        sinkRef.current = sink
      } catch (error) {
        if (streamRef.current) {
          for (const track of streamRef.current.getTracks()) track.stop()
          streamRef.current = null
        }
        if (sessionRef.current === currentSession) {
          window.kestrel?.sendNotchAudioError?.(formatMicCaptureError(error))
        }
      }
    }

    void startCapture()

    return () => {
      sessionRef.current += 1
      if (processorRef.current) {
        processorRef.current.onaudioprocess = null
        processorRef.current.disconnect()
        processorRef.current = null
      }
      sourceRef.current?.disconnect()
      sourceRef.current = null
      sinkRef.current?.disconnect()
      sinkRef.current = null

      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) track.stop()
        streamRef.current = null
      }
    }
  }, [state.mode])

  useEffect(() => {
    return () => {
      if (contextRef.current && contextRef.current.state !== 'closed') {
        void contextRef.current.close().catch(() => undefined)
        contextRef.current = null
      }
    }
  }, [])

  const isIdlePillEnabled =
    state.mode === 'idle' && !isPillTriggered && showBarAlways && onboardingCompleted
  isIdlePillEnabledRef.current = isIdlePillEnabled

  useEffect(() => {
    if (!isIdlePillEnabled) {
      setIsIdleHovered(false)
    }
  }, [isIdlePillEnabled])

  const hasMicNotice = micNoticeReason !== null
  const isPillChromeVisible = state.mode !== 'idle' || isPillTriggered || isIdlePillEnabled
  const isHandsFree = state.mode === 'recording' && Boolean(state.handsFree)
  const isInteractiveRecording = isHandsFree || (isPillTriggered && (state.mode === 'idle' || state.mode === 'recording'))
  const hasAppIcon = Boolean(state.targetApp?.icon)
  const finishHotkeyTokens = acceleratorToDisplayKeys(primaryHotkey)
  const showIdleHintPopup = isIdlePillEnabled && isIdleHovered && finishHotkeyTokens.length > 0
  const showTimeLimitPopup =
    state.mode === 'recording' && timeLimitCountdown !== null && timeLimitCountdown > 0
  const hasVisiblePopup = Boolean(
    hasMicNotice ||
      showIdleHintPopup ||
      (handsFreeHint !== null && !isHandsFree) ||
      spaceHandsFreeHint !== null ||
      showTimeLimitPopup ||
      showAutoEnded
  )
  const micNoticeCopy = micNoticeReason ? getPillMicNoticeCopy(micNoticeReason) : null

  useLayoutEffect(() => {
    const kestrel = window.kestrel
    if (!kestrel?.setPillRegion) return

    if (prevReportedModeRef.current !== state.mode) {
      prevReportedModeRef.current = state.mode
      lastReportedRegionRef.current = undefined
    }

    const syncRegion = (): void => {
      if (!isInteractiveRecording && !isIdlePillEnabled && !hasMicNotice) {
        if (lastReportedRegionRef.current !== null) {
          lastReportedRegionRef.current = null
          kestrel.setPillRegion?.(null)
        }
        return
      }

      const measured = measureInteractiveRegion(
        hasMicNotice
          ? [isPillChromeVisible ? pillBoxRef.current : null, popupStackRef.current]
          : isInteractiveRecording
            ? [pillBoxRef.current, hasVisiblePopup ? popupStackRef.current : null]
            : [pillBoxRef.current]
      )
      const nextRegion = measured
        ? isInteractiveRecording
          ? expandCenteredBottomRegion(
              measured,
              DICTATION_HANDS_FREE_WIDTH,
              DICTATION_PILL_HEIGHT
            )
          : !hasMicNotice && isIdleHovered
            ? expandCenteredBottomRegion(measured, HOVERED_PILL_WIDTH, DICTATION_PILL_HEIGHT)
            : measured
        : null
      const key = nextRegion
        ? `${nextRegion.left},${nextRegion.top},${nextRegion.width},${nextRegion.height}`
        : null
      if (key !== lastReportedRegionRef.current) {
        lastReportedRegionRef.current = key
        kestrel.setPillRegion?.(nextRegion)
      }
    }

    syncRegion()

    if (typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver(() => {
      syncRegion()
    })
    if (pillBoxRef.current) observer.observe(pillBoxRef.current)
    if ((isInteractiveRecording || hasMicNotice) && hasVisiblePopup && popupStackRef.current) {
      observer.observe(popupStackRef.current)
    }

    return () => {
      observer.disconnect()
    }
  }, [
    state.mode,
    isInteractiveRecording,
    isIdlePillEnabled,
    isIdleHovered,
    isPillChromeVisible,
    hasMicNotice,
    hasVisiblePopup,
    hoveredControl
  ])

  useEffect(() => {
    return () => {
      if (lastReportedRegionRef.current !== null && lastReportedRegionRef.current !== undefined) {
        lastReportedRegionRef.current = null
        window.kestrel?.setPillRegion?.(null)
      }
    }
  }, [])

  const isErrorMode = state.mode === 'error'
  let width: number
  let height: number = DICTATION_PILL_HEIGHT

  if (state.mode === 'recording' || (isPillTriggered && state.mode === 'idle')) {
    width = isInteractiveRecording
      ? DICTATION_HANDS_FREE_WIDTH
      : hasAppIcon
        ? DICTATION_BAR_WIDTH
        : DICTATION_BAR_NO_ICON_WIDTH
    height = DICTATION_PILL_HEIGHT
  } else if (state.mode === 'transcribing' || state.mode === 'success') {
    width = PROCESSING_CIRCLE_SIZE
    height = PROCESSING_CIRCLE_SIZE
  } else if (isErrorMode) {
    const errorText = state.error || 'Failed'
    width = getInlineErrorWidth(errorText)
    height = PILL_ERROR_HEIGHT
  } else if (isIdlePillEnabled && isIdleHovered) {
    width = HOVERED_PILL_WIDTH
    height = DICTATION_PILL_HEIGHT
  } else {
    width = IDLE_PILL_WIDTH
    height = IDLE_PILL_HEIGHT
  }

  const wrapperStyle: React.CSSProperties = {
    position: 'relative',
    opacity: isPillChromeVisible ? 1 : 0,
    transform: isPillChromeVisible ? 'scale(1)' : 'scale(0.8)',
    transformOrigin: 'center center',
    visibility: isPillChromeVisible ? 'visible' : 'hidden',
    transition: 'opacity 0.15s ease, transform 0.15s ease, visibility 0.15s ease',
    marginBottom: '0px'
  }

  const pillOuterStyle: React.CSSProperties = {
    position: 'relative',
    overflow: 'hidden',
    width: `${width}px`,
    height: `${height}px`,
    maxHeight: `${height}px`,
    background: PILL_GLASS_BACKGROUND,
    backdropFilter: 'blur(14px)',
    WebkitBackdropFilter: 'blur(14px)',
    border: isErrorMode ? '1px solid rgba(255, 255, 255, 0.18)' : 'none',
    borderRadius: '24px',
    boxSizing: 'border-box',
    pointerEvents: isPillChromeVisible ? 'auto' : 'none',
    cursor: isIdlePillEnabled && isIdleHovered ? 'pointer' : 'default',
    transition:
      'width 0.15s ease, height 0.15s ease, max-height 0.15s ease, background-color 0.15s ease, border-radius 0.15s ease, box-shadow 0.15s ease'
  }

  const handleHandsFreeCancel = (): void => {
    isPillTriggeredRef.current = false
    setIsPillTriggered(false)
    window.kestrel?.cancelPillHandsFree?.()
  }

  const handleHandsFreeStop = (): void => {
    isPillTriggeredRef.current = false
    setIsPillTriggered(false)
    window.kestrel?.stopPillHandsFree?.()
  }

  const handlePillMouseEnter = (): void => {
    if (!isIdlePillEnabled) return
    setIsIdleHovered(true)
  }

  const handlePillMouseLeave = (): void => {
    setIsIdleHovered(false)
  }

  const handlePillClick = (): void => {
    if (!isIdlePillEnabled) return
    isPillTriggeredRef.current = true
    setIsPillTriggered(true)
    recordingStartTimeRef.current = Date.now()
    window.kestrel?.startDictationFromPill?.()
  }

  const renderTooltip = (): React.JSX.Element | null => {
    if (!isInteractiveRecording || hoveredControl === null) return null

    const alignStyle: React.CSSProperties =
      hoveredControl === 'cancel'
        ? {
            position: 'absolute',
            bottom: 'calc(100% + 14px)',
            left: 15,
            transform: 'translateX(-50%)'
          }
        : {
            position: 'absolute',
            bottom: 'calc(100% + 14px)',
            right: 15,
            transform: 'translateX(50%)'
          }

    return (
      <div role="tooltip" style={{ ...PILL_TOOLTIP_SURFACE_STYLE, ...alignStyle }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', lineHeight: 1 }}>
          {hoveredControl === 'cancel' ? (
            <>
              <span>Cancel ·</span>
              {renderInlineKeyCaps(['esc'], 'pill-cancel-tooltip')}
            </>
          ) : finishHotkeyTokens.length > 0 ? (
            <>
              <span>Finish ·</span>
              {renderInlineKeyCaps(finishHotkeyTokens, 'pill-finish-tooltip', { joinWithPlus: true })}
            </>
          ) : (
            <span>Finish</span>
          )}
        </div>
      </div>
    )
  }

  const renderContent = (): React.JSX.Element | null => {
    if (isInteractiveRecording) {
      return (
        <PillContentBlurSwap swapKey="recording" animate={false}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              gap: '4px',
              padding: '0 6px'
            }}
          >
            <PillControlButton
              ariaLabel="Cancel"
              onClick={handleHandsFreeCancel}
              onHoverChange={(active) =>
                setHoveredControl((current) => (active ? 'cancel' : current === 'cancel' ? null : current))
              }
            >
              {() => (
                <svg width="10" height="10" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                  <path
                    d="M6 6L18 18M6 18L18 6"
                    stroke="white"
                    strokeWidth="3"
                    strokeLinecap="round"
                  />
                </svg>
              )}
            </PillControlButton>
            <AudioBars
              volumeHistory={volumeHistory}
              barColor="#ffffff"
              barCount={7}
              direction="right-to-left"
              maxBarHeight={18}
            />
            {isHandsFree ? (
              <HandsFreeLockSubmitButton
                ariaLabel="Finish"
                onClick={handleHandsFreeStop}
                onHoverChange={(active) =>
                  setHoveredControl((current) =>
                    active ? 'finish' : current === 'finish' ? null : current
                  )
                }
              />
            ) : (
              <PillControlButton
                ariaLabel="Finish"
                onClick={handleHandsFreeStop}
                onHoverChange={(active) =>
                  setHoveredControl((current) =>
                    active ? 'finish' : current === 'finish' ? null : current
                  )
                }
              >
                {() => (
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                    <path
                      d="M12 19V5M12 5L6 11M12 5L18 11"
                      stroke="white"
                      strokeWidth="3"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                )}
              </PillControlButton>
            )}
          </div>
        </PillContentBlurSwap>
      )
    }

    if (state.mode === 'recording') {
      return (
        <PillContentBlurSwap swapKey="recording" animate={false}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '4.5px',
              padding: hasAppIcon ? '0 10.5px 0 6px' : '0 10.5px',
              opacity: 0,
              animation: 'pillContentFadeIn 100ms ease-out 100ms forwards'
            }}
          >
            {hasAppIcon && (
              <div
                style={{
                  width: 20,
                  display: 'flex',
                  justifyContent: 'center',
                  flexShrink: 0
                }}
              >
                <AppIcon
                  appIcon={state.targetApp?.icon}
                  appName={state.targetApp?.name}
                  size={20}
                  recordingStartTime={recordingStartTimeRef.current}
                  isFavicon={Boolean(state.targetApp?.name?.includes('.'))}
                />
              </div>
            )}
            <AudioBars
              volumeHistory={volumeHistory}
              barColor="#ffffff"
              barCount={7}
              direction="right-to-left"
              maxBarHeight={18}
              marginLeft={0}
              marginRight={0}
            />
          </div>
        </PillContentBlurSwap>
      )
    }

    if (state.mode === 'transcribing' || state.mode === 'success') {
      return (
        <PillContentBlurSwap swapKey="processing" animate={true}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '0 4px'
            }}
          >
            <DictationProgressRing
              size={16}
              strokeWidth={2.5}
              complete={state.mode === 'success'}
              insertionSucceeded={false}
              recordingDurationMs={recordingDurationMs}
            />
          </div>
        </PillContentBlurSwap>
      )
    }

    if (isErrorMode) {
      return (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            minWidth: 0,
            padding: '0 8px'
          }}
        >
          <span
            style={{
              color: 'white',
              fontSize: '14px',
              fontWeight: 600,
              letterSpacing: '0.01em',
              display: 'block',
              width: '100%',
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              textAlign: 'center'
            }}
          >
            {state.error || 'Failed'}
          </span>
        </div>
      )
    }

    if (state.mode === 'idle' && isIdlePillEnabled && isIdleHovered) {
      return (
        <div
          aria-label="Dictation"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '100%',
            height: '100%',
            padding: '0 6px'
          }}
        >
          <FilledMicIcon />
        </div>
      )
    }

    return null
  }

  return (
    <div
      className="w-full h-full flex flex-col items-center justify-end pointer-events-none select-none"
      style={{ paddingBottom: '6px' }}
    >
      {hasVisiblePopup && (
        <div
          ref={popupStackRef}
          style={{
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            marginBottom: '2px'
          }}
        >
          <PillPopup
            isVisible={micNoticeReason !== null && micNoticeCopy !== null}
            borderColor="rgba(255, 255, 255, 0.18)"
            closeIconSize={12}
            showTimerBar={false}
            interactive={true}
            onClose={dismissMicNotice}
          >
            {micNoticeCopy && (
              <>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                  <span style={{ fontSize: '14px', fontWeight: 500, color: 'white' }}>
                    {micNoticeCopy.title}
                  </span>
                  <span
                    style={{
                      fontSize: '11.5px',
                      fontWeight: 400,
                      lineHeight: 1.3,
                      color: 'rgba(255, 255, 255, 0.55)'
                    }}
                  >
                    {micNoticeCopy.detail}
                  </span>
                </div>
                <PillPopupButton
                  onClick={() => {
                    if (!micNoticeReason) return
                    window.kestrel?.sendMicNoticeAction?.(micNoticeReason)
                    dismissMicNotice()
                  }}
                >
                  {micNoticeCopy.action}
                </PillPopupButton>
              </>
            )}
          </PillPopup>

          <PillPopup isVisible={showIdleHintPopup} interactive={false}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                color: 'white',
                fontSize: '12px',
                fontWeight: 500,
                whiteSpace: 'nowrap',
                lineHeight: 1
              }}
            >
              <span style={{ color: 'rgba(255, 255, 255, 0.85)' }}>Click or hold</span>
              {renderInlineKeyCaps(finishHotkeyTokens, 'dictation-hint-key', {
                joinWithPlus: true
              })}
              <span style={{ color: 'rgba(255, 255, 255, 0.85)' }}>to dictate</span>
            </div>
          </PillPopup>

          <PillPopup
            isVisible={handsFreeHint !== null && !isHandsFree}
            showTimerBar={true}
            timerDuration={HANDS_FREE_HINT_DURATION}
            onClose={clearHandsFreeHint}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span style={{ fontSize: '14px', fontWeight: 600, color: '#ffffff' }}>
                Hands-free dictation
              </span>
              <span
                style={{
                  fontSize: '14px',
                  fontWeight: 400,
                  color: 'rgba(255, 255, 255, 0.8)',
                  lineHeight: '1.6'
                }}
              >
                <span>Press </span>
                {handsFreeHint &&
                  renderInlineKeyCaps(handsFreeHint.handsFreeShortcutKeys, 'hands-free-hint', {
                    keyStyle: POPUP_KEY_STYLE
                  })}
                <span>to record without holding</span>
              </span>
            </div>
          </PillPopup>

          <PillPopup
            isVisible={spaceHandsFreeHint !== null}
            showTimerBar={true}
            timerDuration={SPACE_HANDS_FREE_HINT_DURATION}
            onClose={clearSpaceHint}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <span style={{ fontSize: '14px', fontWeight: 600, color: '#ffffff' }}>
                Space no longer stops hands-free
              </span>
              <span
                style={{
                  fontSize: '14px',
                  fontWeight: 400,
                  color: 'rgba(255, 255, 255, 0.8)',
                  lineHeight: '1.6'
                }}
              >
                <span>Press </span>
                {spaceHandsFreeHint &&
                  renderInlineKeyCaps(spaceHandsFreeHint.triggerKeys, 'space-hint', {
                    keyStyle: POPUP_KEY_STYLE
                  })}
                <span>to stop and paste</span>
              </span>
            </div>
          </PillPopup>

          <PillPopup
            isVisible={showTimeLimitPopup}
            showTimerBar={true}
            timerDuration={DICTATION_TIME_LIMIT_WARNING_DURATION}
            onClose={clearTimeLimitWarning}
          >
            <span
              style={{
                fontSize: '14px',
                fontWeight: 500,
                color: '#ffffff',
                whiteSpace: 'nowrap',
                fontVariantNumeric: 'tabular-nums'
              }}
            >
              {`20 min limit · pasting text in ${timeLimitCountdown ?? 0}s`}
            </span>
          </PillPopup>

          <PillPopup
            key={`auto-ended-${autoEndedRunId}`}
            isVisible={showAutoEnded}
            showTimerBar={true}
            timerDuration={DICTATION_AUTO_ENDED_DURATION}
            onClose={clearAutoEnded}
          >
            <span
              style={{
                fontSize: '14px',
                fontWeight: 500,
                color: '#ffffff',
                whiteSpace: 'nowrap'
              }}
            >
              Dictation auto-pasted (20 min limit)
            </span>
          </PillPopup>
        </div>
      )}

      <div ref={pillBoxRef} style={wrapperStyle}>
        {renderTooltip()}
        <div
          className={`pill-with-border${isErrorMode ? '' : ' pill-gradient-border'}`}
          style={pillOuterStyle}
          onMouseEnter={handlePillMouseEnter}
          onMouseLeave={handlePillMouseLeave}
          onClick={handlePillClick}
          {...({ 'data-pill-hover-zone': '' } as React.HTMLAttributes<HTMLDivElement>)}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              width: '100%',
              height: '100%',
              overflow: 'hidden',
              borderRadius: 'inherit'
            }}
          >
            {renderContent()}
          </div>
        </div>
      </div>
    </div>
  )
}

export default DictationPill
