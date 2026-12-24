import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import {
  DEFAULT_AGENT_VOICE_ID,
  DEFAULT_AGENT_VOICE_SPEED
} from '../../shared/agent-voices'
import { splitSpeechText } from '../../shared/speech'
import { formatMicCaptureError, type MicNoticeReason } from '../../shared/mic-notice'
import {
  DEFAULT_MIC_DEVICE_ID,
  DEFAULT_MIC_SELECTED_LABEL,
  HOTKEY_LABEL,
  hotkeyLabel,
  type HistoryRestorePayload,
  type KestrelSettings,
  type NotchBrowseFolderResult,
  type NotchCard,
  type NotchActivityStep,
  type NotchDecision,
  type NotchDecisionAction,
  type NotchDecisionEdits,
  type NotchFileResult,
  type NotchFileResultsMeta,
  type NotchInteractiveRegion,
  type NotchOpenResult,
  type NotchPhase,
  type NotchStagedDraft,
  type NotchStagedPrompt,
  type SpeechChunkPayload,
  type SpeechStreamDonePayload,
  type SpeechStreamErrorPayload,
  type SpeechSynthesizeOptions
} from '../../shared/types'
import {
  getNotchSpeechPlan,
  resolveNotchAgentVoiceSettings,
  toggleNotchAgentVoice
} from './notch-voice'
import { SpeechPlayer } from './voice/speech-player'
import { WebAudioSink } from './voice/web-audio-sink'
import { GmailComposeCard } from './components/GmailComposeCard'
import { EmailReplyCard } from './components/EmailReplyCard'
import { GoogleCalendarCard } from './components/GoogleCalendarCard'
import { GoogleDriveCard } from './components/GoogleDriveCard'
import { NotionConfirmationCard } from './components/NotionConfirmationCard'
import { SlackConfirmationCard } from './components/SlackConfirmationCard'
import {
  rememberAnsweredPlanId,
  resolveNotchCards,
  retainConfirmation,
  type RetainedConfirmation
} from './card-derivation'
import { AgcNormalizer } from './dictation-pill/audio-waveform'
import { openMicrophoneStream } from './features/profile/microphone'
import { ScheduleCard } from './voiceos-notch/ScheduleCard'
import { MicrophoneFailureNotice } from './voiceos-notch/MicrophoneFailureNotice'
import { StagedDraftCard, StagedPromptCard } from './voiceos-notch/StagedCards'
import {
  FILES_LIST_MAX_HEIGHT_PX,
  FilesResultsGallery,
  isSameRootResultSet,
  mergeResultsThumbnails
} from './voiceos-notch/FilesResultsGallery'
import VoiceOsNotch from './voiceos-notch/VoiceOsNotch'
import { AgentActivityFooter } from './voiceos-notch/AgentActivitySteps'
import {
  VoiceOsAnswer,
  VoiceOsBottomComposer,
  VoiceOsPrompt,
  type ShotPreviewInteractiveRect
} from './voiceos-notch/markdown'
import {
  EXPANDED_SURFACE_CONTENT_BOTTOM_INSET_PX,
  EXPANDED_SURFACE_CONTENT_INSET_PX,
  EXPANDED_SURFACE_CONTENT_TOP_INSET_PX,
  NOTCH_COMPACT_CORNER_RADIUS_PX,
  NOTCH_HOVER_AFFORDANCE_GROW_PX,
  NOTCH_HOVER_AFFORDANCE_WIDEN_PX,
  NOTCH_IDLE_HOVER_EXIT_PADDING_PX,
  NOTCH_IDLE_HOVER_TARGET_PADDING_PX,
  NOTCH_TOP_BAND_HEIGHT_PX,
  agentNotchSurfaceMaxHeight,
  getNotchSilhouetteGeometry,
  isPointOverHoverSurfaceWithHysteresis,
  restingHoverValue,
  shouldEnableNotchHoverAffordance
} from './voiceos-notch/geometry'
import {
  createDismissAnimator,
  deriveNotchPresentation,
  type DismissAnimator
} from './voiceos-notch/notch-ui'
import {
  NotchContextStack,
  SelectionBandBadge,
  buildAgentNotchContextItems,
  getAgentNotchContextPlacement,
  type NotchContextItem
} from './voiceos-notch/selection-chip'
import {
  INITIAL_SOUND_GATE,
  playSound,
  preloadSounds,
  reduceSoundGate,
  type SoundGateState
} from './voiceos-notch/sound'

function formatAudioError(error: unknown): string {
  return formatMicCaptureError(error)
}

const SPEECH_WATCHDOG_MIN_MS = 4_000
const SPEECH_WATCHDOG_MS_PER_WORD = 420
const SPEECH_WATCHDOG_PAD_MS = 5_000
/** How long a gap between chunks is tolerated before ending after audio already received. */
const SPEECH_STREAM_STALL_MS = 15_000
/** Hard cap on waiting for the player to drain, in case onended never fires. */
const SPEECH_STREAM_DRAIN_MS = 60_000

let speechRun = 0
let speechQueue: string[] = []
const liveUtterances = new Set<SpeechSynthesisUtterance>()
let speechWatchdog: ReturnType<typeof setTimeout> | null = null
let preferredVoice: SpeechSynthesisVoice | null = null
let currentAudio: HTMLAudioElement | null = null
let currentAudioUrl: string | null = null

let speechPlayer: SpeechPlayer | null = null
let speechSink: WebAudioSink | null = null
let speechRequestSeq = 0
let activeSpeechStream: {
  requestId: string
  close: (cancelRemote: boolean) => void
  setFallbackText: (nextText: string | null) => void
} | null = null
let lastHandledMainStreamId: string | null = null
let mainStreamFailedBeforeFallbackId: string | null = null

function getSpeechPlayer(): SpeechPlayer {
  if (speechSink === null) speechSink = new WebAudioSink()
  if (speechPlayer === null) speechPlayer = new SpeechPlayer(speechSink)
  return speechPlayer
}

/** Cancel the current player and drop it; a later answer gets a fresh one. */
function resetSpeechPlayer(): void {
  speechPlayer?.cancel()
  speechPlayer = null
}

function createSpeechRequestId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return crypto.randomUUID()
    }
  } catch {
    // Fall through to the counter below.
  }
  speechRequestSeq += 1
  return `speech-${Date.now()}-${speechRequestSeq}`
}

function sendCancelSpeechStream(requestId: string): void {
  try {
    if (window.kestrel?.cancelSpeechStream) window.kestrel.cancelSpeechStream(requestId)
    else window.api?.cancelSpeechStream(requestId)
  } catch {
    // The main process already tore the stream down.
  }
}

function notifySpeech(speaking: boolean): void {
  try {
    window.kestrel?.notifyNotchSpeech(speaking)
  } catch {
    // The notch is being torn down; the main process will time out safely.
  }
}

function clearSpeechWatchdog(): void {
  if (speechWatchdog !== null) clearTimeout(speechWatchdog)
  speechWatchdog = null
}

function cleanupAudio(): void {
  if (currentAudio) {
    try {
      currentAudio.pause()
      currentAudio.currentTime = 0
    } catch {
      // ignore
    }
    currentAudio = null
  }
  if (currentAudioUrl) {
    try {
      URL.revokeObjectURL(currentAudioUrl)
    } catch {
      // ignore
    }
    currentAudioUrl = null
  }
}

function stopSpeech(): void {
  speechRun += 1
  speechQueue = []
  clearSpeechWatchdog()
  const stream = activeSpeechStream
  activeSpeechStream = null
  if (stream !== null) stream.close(true)
  resetSpeechPlayer()
  cleanupAudio()
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel()
    } catch {
      // ignore
    }
  }
  // Keep utterances referenced until cancel() returns; Chromium may still be
  // reading one while the queue is torn down.
  liveUtterances.clear()
  notifySpeech(false)
}

function cancelSpeech(onEnd?: () => void): void {
  stopSpeech()
  onEnd?.()
}

function playKokoroAudio(
  audioBytes: Uint8Array,
  run: number,
  onStart?: () => void,
  onEnd?: () => void
): void {
  try {
    const bytes =
      audioBytes instanceof Uint8Array ? audioBytes : new Uint8Array(audioBytes)
    const blob = new Blob([bytes as unknown as BlobPart], { type: 'audio/wav' })
    const url = URL.createObjectURL(blob)
    currentAudioUrl = url
    const audio = new Audio(url)
    currentAudio = audio

    let started = false
    const safeStart = (): void => {
      if (started || settled || run !== speechRun) return
      started = true
      notifySpeech(true)
      onStart?.()
    }

    let settled = false
    const settle = (): void => {
      if (settled || run !== speechRun) return
      settled = true
      clearSpeechWatchdog()
      cleanupAudio()
      notifySpeech(false)
      onEnd?.()
    }

    audio.onplaying = safeStart
    audio.onended = settle
    audio.onerror = () => {
      console.warn('[notch] Kokoro audio playback error')
      settle()
    }

    const byteLength = bytes.byteLength || bytes.length || 0
    const watchdogMs = Math.max(
      SPEECH_WATCHDOG_MIN_MS,
      (byteLength / 48000) * 1000 + SPEECH_WATCHDOG_PAD_MS
    )
    clearSpeechWatchdog()
    speechWatchdog = setTimeout(() => {
      speechWatchdog = null
      settle()
    }, watchdogMs)

    audio
      .play()
      .then(() => safeStart())
      .catch((err) => {
        console.warn('[notch] Audio play failed:', err)
        settle()
      })
  } catch (err) {
    console.warn('[notch] Failed to initialize audio element for Kokoro:', err)
    if (run === speechRun) {
      notifySpeech(false)
      onEnd?.()
    }
  }
}

function fallbackSpeechSynthesis(
  text: string,
  run: number,
  onStart?: () => void,
  onEnd?: () => void
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    notifySpeech(false)
    onEnd?.()
    return
  }

  const chunks = splitSpeechText(text)
  if (chunks.length === 0) {
    notifySpeech(false)
    onEnd?.()
    return
  }

  speechQueue = chunks
  let started = false

  const finish = (): void => {
    if (run !== speechRun) return
    speechRun += 1
    speechQueue = []
    liveUtterances.clear()
    clearSpeechWatchdog()
    notifySpeech(false)
    onEnd?.()
  }

  const speakNext = (): void => {
    if (run !== speechRun) return
    const chunk = speechQueue.shift()
    if (!chunk) {
      finish()
      return
    }

    const utterance = new SpeechSynthesisUtterance(chunk)
    liveUtterances.add(utterance)
    utterance.rate = 1.05
    utterance.pitch = 1.0

    // Pick one voice and keep it for every chunk so the answer never changes
    // voice halfway through. The list can be empty until voices finish loading.
    if (preferredVoice === null) {
      preferredVoice =
        window.speechSynthesis
          .getVoices()
          .find(
            (v) =>
              v.lang.startsWith('en') &&
              (v.name.includes('Natural') ||
                v.name.includes('Aria') ||
                v.name.includes('Jenny') ||
                v.name.includes('David') ||
                v.name.includes('Zira') ||
                v.name.includes('Mark'))
          ) ?? null
    }
    utterance.voice = preferredVoice
    utterance.lang = preferredVoice?.lang ?? 'en-US'

    let settled = false
    const settle = (): void => {
      if (settled || run !== speechRun) return
      settled = true
      clearSpeechWatchdog()
      liveUtterances.delete(utterance)
      speakNext()
    }

    utterance.onend = settle
    utterance.onerror = settle

    const words = chunk.split(/\s+/).filter(Boolean).length
    const watchdogMs =
      Math.max(SPEECH_WATCHDOG_MIN_MS, words * SPEECH_WATCHDOG_MS_PER_WORD) +
      SPEECH_WATCHDOG_PAD_MS
    clearSpeechWatchdog()
    speechWatchdog = setTimeout(() => {
      speechWatchdog = null
      settle()
    }, watchdogMs)

    if (!started) {
      started = true
      notifySpeech(true)
      onStart?.()
    }

    try {
      window.speechSynthesis.resume()
      window.speechSynthesis.speak(utterance)
    } catch (err) {
      console.warn('[notch] TTS failed', err)
      settle()
    }
  }

  speakNext()
}

/**
 * Full-file path: synthesize the whole answer with Kokoro and play it through
 * an HTMLAudioElement. Used when the streaming bridge is unavailable.
 */
function playFullSpeech(
  text: string,
  run: number,
  options?: SpeechSynthesizeOptions,
  onReady?: () => void,
  onStart?: () => void,
  onEnd?: () => void
): void {
  let readyCalled = false
  const safeReady = (): void => {
    if (readyCalled) return
    readyCalled = true
    if (synthSafetyTimer) {
      clearTimeout(synthSafetyTimer)
      synthSafetyTimer = null
    }
    onReady?.()
  }

  let synthSafetyTimer: ReturnType<typeof setTimeout> | null = setTimeout(() => {
    synthSafetyTimer = null
    safeReady()
  }, 6000)

  const synthFn =
    window.api?.synthesizeSpeech ?? window.kestrel?.synthesizeSpeech

  if (typeof synthFn === 'function') {
    synthFn(text, options)
      .then((audioBytes) => {
        if (run !== speechRun) {
          safeReady()
          return
        }
        if (audioBytes && audioBytes.length > 0) {
          playKokoroAudio(
            audioBytes,
            run,
            () => {
              safeReady()
              onStart?.()
            },
            onEnd
          )
        } else {
          safeReady()
          fallbackSpeechSynthesis(text, run, onStart, onEnd)
        }
      })
      .catch((err) => {
        console.warn('[notch] Kokoro synthesis failed, falling back to speech-synthesis:', err)
        if (run !== speechRun) {
          safeReady()
          return
        }
        safeReady()
        fallbackSpeechSynthesis(text, run, onStart, onEnd)
      })
  } else {
    safeReady()
    fallbackSpeechSynthesis(text, run, onStart, onEnd)
  }
}

interface SpeechStreamApi {
  startSpeechStream: (
    requestId: string,
    text: string,
    options?: SpeechSynthesizeOptions
  ) => void
  cancelSpeechStream: (requestId: string) => void
  onSpeechChunk: (callback: (payload: SpeechChunkPayload) => void) => () => void
  onSpeechStreamDone: (callback: (payload: SpeechStreamDonePayload) => void) => () => void
  onSpeechStreamError: (
    callback: (payload: SpeechStreamErrorPayload) => void
  ) => () => void
}

type SpeechStreamListenerApi = Omit<SpeechStreamApi, 'startSpeechStream'>

function getSpeechStreamListenerApi(): SpeechStreamListenerApi | null {
  const bridge = window.kestrel ?? window.api
  if (!bridge) return null
  const {
    cancelSpeechStream,
    onSpeechChunk,
    onSpeechStreamDone,
    onSpeechStreamError
  } = bridge
  if (
    typeof cancelSpeechStream !== 'function' ||
    typeof onSpeechChunk !== 'function' ||
    typeof onSpeechStreamDone !== 'function' ||
    typeof onSpeechStreamError !== 'function'
  ) {
    return null
  }
  return {
    cancelSpeechStream,
    onSpeechChunk,
    onSpeechStreamDone,
    onSpeechStreamError
  }
}

function getSpeechStreamApi(): SpeechStreamApi | null {
  const bridge = window.kestrel ?? window.api
  const listenerApi = getSpeechStreamListenerApi()
  if (!bridge || !listenerApi) return null
  if (typeof bridge.startSpeechStream !== 'function') return null
  return {
    startSpeechStream: bridge.startSpeechStream,
    ...listenerApi
  }
}

interface RunSpeechStreamParams {
  requestId: string
  text: string | null
  run: number
  options?: SpeechSynthesizeOptions
  startRemote: boolean
  onReady?: () => void
  onStart?: () => void
  onEnd?: () => void
}

function runSpeechStream({
  requestId,
  text,
  run,
  options,
  startRemote,
  onReady,
  onStart,
  onEnd
}: RunSpeechStreamParams): void {
  const api = startRemote ? getSpeechStreamApi() : null
  const listenerApi = api ?? getSpeechStreamListenerApi()
  if (startRemote && api === null) {
    playFullSpeech(text ?? '', run, options, onReady, onStart, onEnd)
    return
  }
  if (listenerApi === null) {
    onReady?.()
    return
  }

  let fallbackText = text
  const player = getSpeechPlayer()

  let ready = false
  let started = false
  let settled = false
  let doneSeen = false
  let chunkCount = 0
  let stallTimer: ReturnType<typeof setTimeout> | null = null
  let drainTimer: ReturnType<typeof setTimeout> | null = null
  let offChunk: () => void = () => undefined
  let offDone: () => void = () => undefined
  let offError: () => void = () => undefined

  const safeReady = (): void => {
    if (ready) return
    ready = true
    onReady?.()
  }

  const clearStall = (): void => {
    if (stallTimer !== null) clearTimeout(stallTimer)
    stallTimer = null
  }

  const clearDrain = (): void => {
    if (drainTimer !== null) clearTimeout(drainTimer)
    drainTimer = null
  }

  const unsubscribe = (): void => {
    clearStall()
    clearDrain()
    offChunk()
    offDone()
    offError()
    if (activeSpeechStream?.requestId === requestId) activeSpeechStream = null
  }

  const complete = (): void => {
    if (settled || run !== speechRun) return
    settled = true
    unsubscribe()
    safeReady()
    notifySpeech(false)
    onEnd?.()
  }

  const fallToWebSpeech = (reason: string): void => {
    if (settled) return
    settled = true
    unsubscribe()
    if (run !== speechRun) return
    sendCancelSpeechStream(requestId)
    resetSpeechPlayer()
    if (!fallbackText) {
      mainStreamFailedBeforeFallbackId = requestId
      safeReady()
      notifySpeech(false)
      onEnd?.()
      return
    }
    console.warn('[notch] speech stream failed, falling back to speech-synthesis:', reason)
    safeReady()
    fallbackSpeechSynthesis(fallbackText, run, onStart, onEnd)
  }

  const finishPlayback = (): void => {
    player.finish()
    const drain = (): void => {
      clearDrain()
      complete()
    }
    drainTimer = setTimeout(drain, SPEECH_STREAM_DRAIN_MS)
    void player.finished().then(drain, drain)
  }

  const onStall = (): void => {
    stallTimer = null
    if (settled) return
    console.warn('[notch] speech stream stalled, ending after the audio already received')
    doneSeen = true
    unsubscribe()
    finishPlayback()
  }

  const armStall = (): void => {
    if (stallTimer !== null) clearTimeout(stallTimer)
    stallTimer = setTimeout(onStall, SPEECH_STREAM_STALL_MS)
  }

  offChunk = listenerApi.onSpeechChunk((payload) => {
    if (settled || doneSeen || run !== speechRun || payload.requestId !== requestId) return
    armStall()
    chunkCount += 1
    // VoiceOS flips speaking only once decoded audio is genuinely scheduled for playback.
    player.enqueue(payload.audio, {
      mimeType: payload.mimeType,
      onScheduled: () => {
        if (settled || run !== speechRun) return
        safeReady()
        if (!started) {
          started = true
          notifySpeech(true)
          onStart?.()
        }
      },
      onError: () => {
        if (!started && !settled && run === speechRun) {
          fallToWebSpeech('chunk decode failed')
        }
      }
    })
  })

  offDone = listenerApi.onSpeechStreamDone((payload) => {
    if (settled || doneSeen || run !== speechRun || payload.requestId !== requestId) return
    clearStall()
    doneSeen = true
    if (chunkCount === 0) {
      complete()
      return
    }
    finishPlayback()
  })

  offError = listenerApi.onSpeechStreamError((payload) => {
    if (settled || run !== speechRun || payload.requestId !== requestId) return
    fallToWebSpeech(payload.message || 'speech stream error')
  })

  activeSpeechStream = {
    requestId,
    close: (cancelRemote: boolean): void => {
      unsubscribe()
      if (cancelRemote) sendCancelSpeechStream(requestId)
    },
    setFallbackText: (nextText: string | null): void => {
      if (nextText && nextText.trim()) fallbackText = nextText.trim()
    }
  }

  if (startRemote && api) {
    try {
      api.startSpeechStream(requestId, text ?? '', options)
    } catch (error) {
      fallToWebSpeech(error instanceof Error ? error.message : 'speech stream failed')
    }
  }
}

/**
 * Streaming path: main synthesizes one sentence at a time and sends each WAV
 * chunk here. The player schedules chunks back to back so the first sentence
 * plays while the rest are still being synthesized.
 */
function streamSpeech(
  text: string,
  run: number,
  options?: SpeechSynthesizeOptions,
  onReady?: () => void,
  onStart?: () => void,
  onEnd?: () => void
): void {
  runSpeechStream({
    requestId: createSpeechRequestId(),
    text,
    run,
    options,
    startRemote: true,
    onReady,
    onStart,
    onEnd
  })
}

/**
 * Speak the answer. Streams Kokoro audio sentence by sentence when the bridge
 * supports it, falls back to a full-file synthesis, then to the Web Speech API.
 */
function playSpeech(
  text: string | null | undefined,
  options?: SpeechSynthesizeOptions,
  onReady?: () => void,
  onStart?: () => void,
  onEnd?: () => void
): void {
  if (!text || typeof window === 'undefined') {
    onReady?.()
    return
  }
  const trimmed = text.trim()
  if (!trimmed) {
    onReady?.()
    return
  }

  stopSpeech()
  const run = ++speechRun

  notifySpeech(true)
  streamSpeech(trimmed, run, options, onReady, onStart, onEnd)
}

/** Longest the answer scroll region grows before it scrolls internally. */
export const NOTCH_ANSWER_MAX_HEIGHT_PX = 340
const CONFIRMATION_MAX_HEIGHT_PX = 440

function readScreenAvailHeight(): number {
  return typeof window !== 'undefined' &&
    window.screen &&
    typeof window.screen.availHeight === 'number'
    ? window.screen.availHeight
    : 800
}

function ConfirmationCardFrame({
  maxHeight,
  children
}: {
  maxHeight: number
  children: ReactNode
}): JSX.Element {
  return (
    <div
      data-agent-notch-skip-focus="true"
      className="agent-notch-card-present"
      style={{
        width: '100%',
        maxHeight,
        borderRadius: 20,
        overflowY: 'auto',
        overflowX: 'hidden',
        minWidth: 0,
        position: 'relative'
      }}
    >
      {children}
    </div>
  )
}

interface BrowsedViewEntry {
  folderId: number | null
  ids: number[]
  names: string[]
}

function isKnownBrowsedView(
  views: readonly BrowsedViewEntry[],
  nextResults: readonly NotchFileResult[],
  nextMeta: NotchFileResultsMeta | null | undefined
): boolean {
  const folderId = nextMeta?.folderId ?? null
  return views.some(
    (view) =>
      view.folderId === folderId &&
      view.ids.length === nextResults.length &&
      view.ids.every(
        (id, index) =>
          id === nextResults[index]?.id &&
          view.names[index] === nextResults[index]?.name
      )
  )
}

export interface NotchHistoryRestoreState {
  isDismissing: boolean
  isEditingText: boolean
  typedDraft: string
  isSpeaking: boolean
  isSynthesizing: boolean
  results: NotchFileResult[] | null
  resultsLabel: string | null
  resultsMeta: NotchFileResultsMeta | null
  decision: NotchDecision | null
  card: NotchCard | null
  gestureShotThumbs: Record<number, string> | null
  stagedDraft: NotchStagedDraft | null
  stagedPrompt: NotchStagedPrompt | null
  rowError: string | null
  openingId: number | null
  transcript: string
  message: string | null
  phase: NotchPhase
}

export function applyNotchHistoryRestore(
  payload: HistoryRestorePayload
): NotchHistoryRestoreState {
  return {
    isDismissing: false,
    isEditingText: false,
    typedDraft: '',
    isSpeaking: false,
    isSynthesizing: false,
    results: null,
    resultsLabel: null,
    resultsMeta: null,
    decision: null,
    card: null,
    gestureShotThumbs: null,
    stagedDraft: null,
    stagedPrompt: null,
    rowError: null,
    openingId: null,
    transcript: payload.prompt ?? '',
    message: payload.reply ?? '',
    phase: 'result'
  }
}

export function computeNotchRegion(
  surface: { width: number; height: number },
  windowWidth: number,
  shotPreview?: {
    bottomPx: number | null
    interactiveRects?: readonly ShotPreviewInteractiveRect[]
  }
): NotchInteractiveRegion | null {
  if (surface.width <= 0 || surface.height <= 0) return null
  const left = Math.max(0, (windowWidth - surface.width) / 2)
  const region: NotchInteractiveRegion = {
    left,
    top: 0,
    width: surface.width,
    height: surface.height
  }
  const bottomPx = shotPreview?.bottomPx
  if (bottomPx !== null && bottomPx !== undefined && Number.isFinite(bottomPx) && bottomPx > 0) {
    region.windowHeight = Math.ceil(bottomPx)
  }
  if (shotPreview?.interactiveRects && shotPreview.interactiveRects.length > 0) {
    region.extraRects = [...shotPreview.interactiveRects]
  }
  return region
}

/**
 * Renderer side of the notch. All of Kestrel's audio capture, IPC and speech
 * logic lives here unchanged; only the chrome is VoiceOS's. `VoiceOsNotch` owns
 * the silhouette, orb, waveform, band and transitions, and this file maps
 * Kestrel's `NotchPhase` onto the VoiceOS notch modes and drops Kestrel's
 * content into the expanded body.
 */
export function deriveShowBottomHint(params: {
  isEditingText: boolean
  composerIntent?: 'focus' | 'edit' | null
  isDismissing?: boolean
  hasActiveStagedCard?: boolean
  phase: string
  showCards: boolean
  showAnswer: boolean
  results: unknown
  weather: unknown
  emailList: unknown
  scheduleCard?: unknown
  stagedDraft?: unknown
  stagedPrompt?: unknown
  hasPreviewModel: boolean
}): boolean {
  if (params.isDismissing) return false
  const isEditingTopPrompt =
    params.composerIntent !== undefined
      ? params.composerIntent === 'edit'
      : params.isEditingText
  if (isEditingTopPrompt) return false
  if (params.phase === 'idle') {
    return params.composerIntent === 'focus'
  }
  if (params.phase === 'listening' || params.phase === 'processing') {
    return false
  }
  if (params.phase === 'acting') {
    return Boolean(
      params.hasActiveStagedCard ||
        (params.stagedDraft ?? null) !== null ||
        (params.stagedPrompt ?? null) !== null
    )
  }
  if (params.phase === 'result' || params.phase === 'error') {
    return true
  }
  return false
}

/**
 * Whether the notch has anything of its own to show, which is the only thing
 * that may grow it from the compact band to the expanded body. A pinned
 * selection chip is deliberately not an input: it rides along inside a surface
 * that is expanded for a prompt, an answer or a card, and never opens one.
 */
export function deriveHasExpandedContent(params: {
  isEditingText: boolean
  hasTranscript: boolean
  showAnswer: boolean
  showCards: boolean
  hasCardContent: boolean
  stagedDraft?: unknown
  stagedPrompt?: unknown
  showBottomComposer?: boolean
}): boolean {
  return (
    params.isEditingText ||
    Boolean(params.showBottomComposer) ||
    params.hasTranscript ||
    params.showAnswer ||
    (params.showCards &&
      (params.hasCardContent ||
        (params.stagedDraft ?? null) !== null ||
        (params.stagedPrompt ?? null) !== null))
  )
}

export default function Notch(): JSX.Element {
  const [phase, setPhase] = useState<NotchPhase>('idle')
  const [transcript, setTranscript] = useState('')
  /** Pinned selections for this turn, shown as chips in the expanded body. */
  const [selectedText, setSelectedText] = useState<string[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [micFailureReason, setMicFailureReason] = useState<MicNoticeReason | null>(null)
  const [micPickerOpen, setMicPickerOpen] = useState(false)
  const micPickerOpenRef = useRef(false)
  micPickerOpenRef.current = micPickerOpen
  /** Live progress tags for the current turn, oldest first. */
  const [activitySteps, setActivitySteps] = useState<NotchActivityStep[] | null>(null)
  const [card, setCard] = useState<NotchCard | null>(null)
  const [gestureShotThumbs, setGestureShotThumbs] = useState<Record<number, string> | null>(null)
  const [stagedDraft, setStagedDraft] = useState<NotchStagedDraft | null>(null)
  const [stagedPrompt, setStagedPrompt] = useState<NotchStagedPrompt | null>(null)
  const [results, setResults] = useState<NotchFileResult[] | null>(null)
  const [resultsLabel, setResultsLabel] = useState<string | null>(null)
  const [resultsMeta, setResultsMeta] = useState<NotchFileResultsMeta | null>(null)
  const [fileCardDismissed, setFileCardDismissed] = useState(false)
  const [resultsTurnKey, setResultsTurnKey] = useState(0)
  const [browsedThumbnails, setBrowsedThumbnails] = useState<Record<number, string>>({})
  const resultsRef = useRef<NotchFileResult[] | null>(null)
  const resultsMetaRef = useRef<NotchFileResultsMeta | null>(null)
  const rootTranscriptRef = useRef('')
  const transcriptRef = useRef('')
  transcriptRef.current = transcript
  const browsedViewsRef = useRef<BrowsedViewEntry[]>([])
  const [decision, setDecision] = useState<NotchDecision | null>(null)
  /**
   * Plan ids the user already answered this turn. An answered decision can
   * never become a card again, even if a late or duplicate state repeats it.
   */
  const [answeredPlanIds, setAnsweredPlanIds] = useState<readonly string[]>([])
  /**
   * The structured card behind a pending decision. The backend drops the card
   * when it marks the decision busy, so the renderer keeps it to keep the card
   * the user clicked on screen while the answer is in flight.
   */
  const [confirmationCard, setConfirmationCard] =
    useState<RetainedConfirmation | null>(null)
  /**
   * The plan the user already clicked on. VoiceOS guards each card with a
   * `respondedRef`; the same ref keeps a second click in the same frame from
   * sending a second RPC before React has re-rendered the card as busy.
   */
  const respondedPlanIdRef = useRef<string | null>(null)
  const [sessionKey, setSessionKey] = useState(0)
  const [isSpeaking, setIsSpeaking] = useState(false)
  const [isSynthesizing, setIsSynthesizing] = useState(false)
  const [isDismissing, setIsDismissing] = useState(false)
  const [handsFree, setHandsFree] = useState(false)
  const [hotkeyKeys, setHotkeyKeys] = useState<string[]>(() => [...HOTKEY_LABEL])
  const [agentVoiceId, setAgentVoiceId] = useState<string>(DEFAULT_AGENT_VOICE_ID)
  const [agentVoiceEnabled, setAgentVoiceEnabled] = useState<boolean>(true)
  const agentVoiceIdRef = useRef<string>(DEFAULT_AGENT_VOICE_ID)
  const agentVoiceSpeedRef = useRef<number>(DEFAULT_AGENT_VOICE_SPEED)
  const agentVoiceEnabledRef = useRef<boolean>(true)
  const toggleSoundsRef = useRef<boolean>(true)
  const micSettingsRef = useRef<Pick<KestrelSettings, 'micDeviceId' | 'micSelected'>>({
    micDeviceId: DEFAULT_MIC_DEVICE_ID,
    micSelected: DEFAULT_MIC_SELECTED_LABEL
  })
  const [remainingSeconds, setRemainingSeconds] = useState<number | null>(null)
  const [surface, setSurface] = useState({ width: 0, height: 0 })
  const [shotPreview, setShotPreview] = useState<{
    bottomPx: number | null
    interactiveRects: ShotPreviewInteractiveRect[]
  }>({ bottomPx: null, interactiveRects: [] })
  const hasPinnedShotPreviewRef = useRef(false)
  hasPinnedShotPreviewRef.current = shotPreview.interactiveRects.length > 0
  // VoiceOS creates its renderer settings store synchronously from the
  // electron-store snapshot (`electron-store-get` sendSync), so the first paint
  // already knows `hideTopNotch`. Read the same snapshot here; otherwise an
  // async `getSettings` reply (or a missed live push) can leave the resting
  // notch painted black after the setting was turned on.
  const [initialSettings] = useState(() => {
    try {
      return window.kestrel?.getSettingsSync?.() ?? null
    } catch {
      return null
    }
  })
  const [onboardingCompleted, setOnboardingCompleted] = useState(
    initialSettings?.onboardingCompleted === true
  )
  const [hideTopNotch, setHideTopNotch] = useState(
    initialSettings?.hideTopNotch === true
  )
  const [micDeviceId, setMicDeviceId] = useState(
    initialSettings?.micDeviceId || DEFAULT_MIC_DEVICE_ID
  )
  const [hovered, setHovered] = useState(false)
  const [availHeight, setAvailHeight] = useState<number>(readScreenAvailHeight)
  const [composerIntent, setComposerIntent] = useState<'focus' | 'edit' | null>(null)
  const [isRestoringComposer, setIsRestoringComposer] = useState(false)
  const [composerFocusSeq, setComposerFocusSeq] = useState(0)
  const [typedDraft, setTypedDraft] = useState('')
  const bottomComposerTextareaRef = useRef<HTMLTextAreaElement | null>(null)
  const isEditingTopPrompt = composerIntent === 'edit'
  const isComposing = composerIntent !== null
  const stagedDraftRef = useRef<NotchStagedDraft | null>(null)
  stagedDraftRef.current = stagedDraft
  const stagedPromptRef = useRef<NotchStagedPrompt | null>(null)
  stagedPromptRef.current = stagedPrompt
  const stagedKeyboardFocusRef = useRef(false)
  const composerIntentRef = useRef<'focus' | 'edit' | null>(null)
  composerIntentRef.current = composerIntent
  const isEditingTopTextRef = useRef(false)
  isEditingTopTextRef.current = isEditingTopPrompt
  const isEditingTextRef = useRef(false)
  isEditingTextRef.current = isComposing || stagedKeyboardFocusRef.current
  const surfaceRef = useRef(surface)
  surfaceRef.current = surface
  const onboardingCompletedRef = useRef(onboardingCompleted)
  onboardingCompletedRef.current = onboardingCompleted
  const hideTopNotchRef = useRef(hideTopNotch)
  hideTopNotchRef.current = hideTopNotch
  const hoveredRef = useRef(hovered)
  hoveredRef.current = hovered
  const isDismissingRef = useRef(isDismissing)
  isDismissingRef.current = isDismissing
  const hasExpandedContentRef = useRef(false)
  const hasOtherExpandedContentRef = useRef(false)
  const stopLocalMediaRef = useRef<((options?: { skipSound?: boolean }) => void) | null>(null)
  const cancelTopEditRef = useRef<(() => void) | null>(null)
  const cancelBottomFocusRef = useRef<(() => void) | null>(null)
  const phaseRef = useRef<NotchPhase>('idle')
  phaseRef.current = phase

  const streamRef = useRef<MediaStream | null>(null)
  const contextRef = useRef<AudioContext | null>(null)
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null)
  const processorRef = useRef<ScriptProcessorNode | null>(null)
  const sinkRef = useRef<GainNode | null>(null)
  const sessionRef = useRef<number | null>(null)
  const dismissAnimatorRef = useRef<DismissAnimator | null>(null)
  /**
   * VoiceOS drives the waveform and voice pulse from a ref so a changing mic
   * level never re-renders the notch (bundle ~201256, ~253784). We keep the
   * same shape: the audio callback writes here, the orb reads it each frame.
   */
  const audioLevelRef = useRef(0)
  const agcRef = useRef<AgcNormalizer>(new AgcNormalizer())
  const soundGateRef = useRef<SoundGateState>(INITIAL_SOUND_GATE)
  const micAudioSentRef = useRef(false)

  // Track playback volume while assistant is speaking speech audio
  useEffect(() => {
    if (!isSpeaking) return
    let rafId = 0
    const tick = (): void => {
      if (speechSink) {
        const vol = speechSink.getVolume()
        if (vol > 0) {
          audioLevelRef.current = vol
        }
      }
      rafId = requestAnimationFrame(tick)
    }
    rafId = requestAnimationFrame(tick)
    return () => {
      cancelAnimationFrame(rafId)
      audioLevelRef.current = 0
    }
  }, [isSpeaking])
  const countdownRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const warningPlayedRef = useRef(false)
  const errorSoundRef = useRef(false)
  const completionSoundRef = useRef(false)

  useEffect(() => {
    const audioConstraints: MediaTrackConstraints = {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true
    }

    const acquire = async (): Promise<MediaStream> => {
      const stream = await openMicrophoneStream(micSettingsRef.current, audioConstraints)
      streamRef.current = stream
      return stream
    }

    const releaseStream = (): void => {
      const stream = streamRef.current
      streamRef.current = null
      for (const track of stream?.getTracks() ?? []) track.stop()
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

    /* ---- Sound gate (bundle 246798-246824): arm on the recording edge, play
       the open chirp on the first real mic frame, the close chirp on stop. ---- */
    const armSoundGate = (skipSound = false): void => {
      soundGateRef.current = reduceSoundGate(soundGateRef.current, {
        type: 'recording-state',
        ownedElsewhere: false,
        isRecording: true,
        skipSound,
        soundEligible: toggleSoundsRef.current
      }).state
    }

    const endSoundGate = (skipSound = false): void => {
      const outcome = reduceSoundGate(soundGateRef.current, {
        type: 'recording-state',
        ownedElsewhere: false,
        isRecording: false,
        skipSound,
        soundEligible: toggleSoundsRef.current
      })
      soundGateRef.current = outcome.state
      if (outcome.play === 'toggleOff') playSound('toggleOff')
    }

    /* ---- Recording time limit: main-process shortcut engine owns the 20-minute
       cap and emits `onNotchTimeLimitWarning` + `onNotchAutoEnded`. We drive the
       final-minute countdown and `alert` chirp from those events. ---- */
    const clearCountdown = (): void => {
      if (countdownRef.current !== null) {
        clearInterval(countdownRef.current)
        countdownRef.current = null
      }
      warningPlayedRef.current = false
      setRemainingSeconds(null)
    }

    const startTimeLimitCountdown = (initialRemainingSeconds: number): void => {
      const clamped = Math.max(0, Math.ceil(initialRemainingSeconds))
      if (clamped <= 0) {
        clearCountdown()
        return
      }
      const alreadyWarned = warningPlayedRef.current
      clearCountdown()
      warningPlayedRef.current = true
      if (!alreadyWarned) {
        playSound('alert')
      }
      const deadline = Date.now() + clamped * 1000
      setRemainingSeconds(clamped)
      countdownRef.current = setInterval(() => {
        const remaining = Math.max(0, Math.ceil((deadline - Date.now()) / 1000))
        if (remaining <= 0) {
          clearCountdown()
          return
        }
        setRemainingSeconds(remaining)
      }, 1000)
    }

    const resetContent = (): void => {
      setTranscript('')
      setMessage(null)
      setMicFailureReason(null)
      setMicPickerOpen(false)
      setActivitySteps(null)
      setCard(null)
      setGestureShotThumbs(null)
      setStagedDraft(null)
      setStagedPrompt(null)
      stagedKeyboardFocusRef.current = false
      resultsRef.current = null
      resultsMetaRef.current = null
      rootTranscriptRef.current = ''
      transcriptRef.current = ''
      browsedViewsRef.current = []
      setResults(null)
      setResultsLabel(null)
      setResultsMeta(null)
      setFileCardDismissed(false)
      setBrowsedThumbnails({})
      setDecision(null)
      setIsSynthesizing(false)
      setAnsweredPlanIds([])
      setConfirmationCard(null)
      respondedPlanIdRef.current = null
    }

    const stopCaptureResources = (options?: { skipSound?: boolean }): void => {
      sessionRef.current = null
      audioLevelRef.current = 0
      agcRef.current.reset()
      clearCountdown()
      endSoundGate(options?.skipSound ?? false)

      if (processorRef.current) {
        processorRef.current.onaudioprocess = null
        processorRef.current.disconnect()
        processorRef.current = null
      }
      sourceRef.current?.disconnect()
      sourceRef.current = null
      sinkRef.current?.disconnect()
      sinkRef.current = null

      releaseStream()
    }

    const stopLocalMedia = (options?: { skipSound?: boolean }): void => {
      cancelSpeech(() => setIsSpeaking(false))
      setIsSynthesizing(false)
      stopCaptureResources(options)
    }
    stopLocalMediaRef.current = stopLocalMedia

    const teardown = (sendEnd: boolean, options?: { skipSound?: boolean }): void => {
      stopLocalMedia(options)

      if (sendEnd) window.kestrel?.sendNotchAudioEnd()
    }

    const startCapture = async (sessionId: number): Promise<void> => {
      try {
        agcRef.current.reset()
        const stream = await acquire()
        if (sessionRef.current !== sessionId) {
          for (const track of stream.getTracks()) track.stop()
          if (streamRef.current === stream) streamRef.current = null
          return
        }

        const context = await getContext()
        if (sessionRef.current !== sessionId) {
          releaseStream()
          return
        }

        const source = context.createMediaStreamSource(stream)
        const processor = context.createScriptProcessor(2048, 1, 1)
        const sink = context.createGain()
        sink.gain.value = 0

        processor.onaudioprocess = (event): void => {
          if (sessionRef.current !== sessionId) return
          const channel = event.inputBuffer.getChannelData(0)

          let sum = 0
          for (let i = 0; i < channel.length; i += 4) {
            sum += channel[i] * channel[i]
          }
          const rms = Math.sqrt(sum / (channel.length / 4))
          const volume = agcRef.current.normalizeVolume(rms)
          audioLevelRef.current = volume

          // First mic frame after the recording edge: play the open chirp.
          if (!micAudioSentRef.current) {
            micAudioSentRef.current = true
            const gate = reduceSoundGate(soundGateRef.current, { type: 'mic-audio' })
            soundGateRef.current = gate.state
            if (gate.play === 'toggleOn') playSound('toggleOn')
          }

          window.kestrel.sendNotchAudio(new Float32Array(channel), context.sampleRate)
        }

        source.connect(processor)
        processor.connect(sink)
        sink.connect(context.destination)

        sourceRef.current = source
        processorRef.current = processor
        sinkRef.current = sink
      } catch (error) {
        releaseStream()
        if (sessionRef.current === sessionId) {
          window.kestrel.sendNotchAudioError(formatAudioError(error))
        }
      }
    }

    void preloadSounds()

    void (async () => {
      try {
        await getContext()
        const probe = await navigator.mediaDevices.getUserMedia({
          video: false,
          audio: audioConstraints
        })
        for (const track of probe.getTracks()) track.stop()
      } catch (error) {
        console.warn('[notch] mic check failed', error)
      }
    })()

    let disposed = false
    const api = window.kestrel
    const dismissAnimator = createDismissAnimator({
      onStart: () => {
        setComposerIntent(null)
        setIsRestoringComposer(false)
        setTypedDraft('')
        window.kestrel?.setNotchFocusable(false)
        stopLocalMedia()
        window.kestrel?.cancelNotchActive()
        setIsDismissing(true)
      },
      onFinish: () => {
        setIsDismissing(false)
        resetContent()
        setSelectedText([])
        setPhase('idle')
        window.kestrel?.dismissNotchResult()
      }
    })
    dismissAnimatorRef.current = dismissAnimator

    const applyHotkey = (hotkey: string | undefined): void => {
      if (!hotkey) return
      const labels = hotkeyLabel(hotkey).filter(Boolean)
      if (labels.length > 0) setHotkeyKeys(labels)
    }

    const applySettings = (
      loaded: Partial<KestrelSettings> | null | undefined
    ): void => {
      if (!loaded || disposed) return
      applyHotkey(loaded.hotkey)
      const voice = resolveNotchAgentVoiceSettings(loaded)
      agentVoiceIdRef.current = voice.voiceId
      agentVoiceSpeedRef.current = voice.speed
      const wasEnabled = agentVoiceEnabledRef.current
      agentVoiceEnabledRef.current = voice.enabled
      setAgentVoiceId(voice.voiceId)
      setAgentVoiceEnabled(voice.enabled)
      if (wasEnabled && !voice.enabled) {
        cancelSpeech(() => setIsSpeaking(false))
        setIsSynthesizing(false)
      }
      if (typeof loaded.toggleSounds === 'boolean') {
        toggleSoundsRef.current = loaded.toggleSounds
      }
      if (typeof loaded.micDeviceId === 'string') {
        setMicDeviceId(loaded.micDeviceId || DEFAULT_MIC_DEVICE_ID)
        micSettingsRef.current = {
          ...micSettingsRef.current,
          micDeviceId: loaded.micDeviceId
        }
      }
      if (typeof loaded.micSelected === 'string') {
        micSettingsRef.current = {
          ...micSettingsRef.current,
          micSelected: loaded.micSelected
        }
      }
      if (typeof loaded.onboardingCompleted === 'boolean') {
        onboardingCompletedRef.current = loaded.onboardingCompleted
        setOnboardingCompleted(loaded.onboardingCompleted)
      }
      if (typeof loaded.hideTopNotch === 'boolean') {
        hideTopNotchRef.current = loaded.hideTopNotch
        setHideTopNotch(loaded.hideTopNotch)
      }
    }

    // Settings broadcasts are newer than the mount-time hydration reply. Track
    // how many live updates were applied while getSettings() is in flight so a
    // late hydration cannot revert a toggle the user just made.
    let liveSettingsRevision = 0
    const offSettings = api?.onSettingsChanged?.((next) => {
      liveSettingsRevision += 1
      applySettings(next)
    })

    const hydrationRevision = liveSettingsRevision
    void api
      ?.getSettings?.()
      ?.then((loaded) => {
        if (liveSettingsRevision !== hydrationRevision) return
        applySettings(loaded)
      })
      .catch(() => undefined)

    const offStart = api.onNotchStart(({ sessionId, handsFree: startHandsFree, skipSound }) => {
      dismissAnimator.cancel()
      setIsDismissing(false)
      setComposerIntent(null)
      setIsRestoringComposer(false)
      setTypedDraft('')
      window.kestrel?.setNotchFocusable(false)
      teardown(false, { skipSound: true })
      sessionRef.current = sessionId
      setSessionKey((key) => key + 1)
      setPhase('listening')
      setHandsFree(Boolean(startHandsFree))
      resetContent()
      setSelectedText([])
      micAudioSentRef.current = false
      errorSoundRef.current = false
      completionSoundRef.current = false
      armSoundGate(Boolean(skipSound))
      void startCapture(sessionId)
    })

    const offStop = api.onNotchStop((payload) => {
      setHandsFree(false)
      teardown(true, { skipSound: Boolean(payload?.skipSound) })
    })

    const offCancel = api.onNotchCancel((payload) => {
      setHandsFree(false)
      lastHandledMainStreamId = null
      mainStreamFailedBeforeFallbackId = null
      teardown(false, { skipSound: Boolean(payload?.skipSound) })
      if (!dismissAnimator.isActive()) {
        resetContent()
      }
    })

    const offState = api.onNotchState((state) => {
      if (
        state.phase === 'result' ||
        state.phase === 'error' ||
        state.phase === 'acting' ||
        state.phase === 'processing'
      ) {
        const sameStagedPrompt =
          Boolean(state.stagedPrompt?.promptId) &&
          state.stagedPrompt?.promptId === stagedPromptRef.current?.promptId
        const sameStagedDraft =
          Boolean(state.stagedDraft?.draftId) &&
          state.stagedDraft?.draftId === stagedDraftRef.current?.draftId
        const keepStagedFocus =
          stagedKeyboardFocusRef.current &&
          state.phase !== 'error' &&
          (sameStagedPrompt || sameStagedDraft)

        dismissAnimator.cancel()
        setIsDismissing(false)
        setComposerIntent(null)
        setIsRestoringComposer(false)
        setTypedDraft('')
        if (!keepStagedFocus) {
          stagedKeyboardFocusRef.current = false
          isEditingTextRef.current = false
          window.kestrel?.setNotchFocusable(false)
        }
      }
      setPhase(state.phase)
      if (state.phase === 'idle') {
        dismissAnimator.cancel()
        setIsDismissing(false)
        setComposerIntent(null)
        setIsRestoringComposer(false)
        setTypedDraft('')
        if (stagedKeyboardFocusRef.current) {
          stagedKeyboardFocusRef.current = false
          isEditingTextRef.current = false
          window.kestrel?.setNotchFocusable(false)
        }
        resetContent()
      } else {
        setGestureShotThumbs(state.gestureShotThumbs ?? null)
        setStagedDraft(state.stagedDraft ?? null)
        setStagedPrompt(state.stagedPrompt ?? null)
      }
      if (state.phase === 'listening') {
        if (state.handsFree !== undefined) {
          setHandsFree(Boolean(state.handsFree))
        }
        if (
          !state.skipSound &&
          !soundGateRef.current.livePlayed &&
          !soundGateRef.current.armed
        ) {
          armSoundGate(false)
        }
        if (typeof state.remainingSeconds === 'number' && state.remainingSeconds > 0) {
          startTimeLimitCountdown(state.remainingSeconds)
        }
      } else {
        setHandsFree(false)
        clearCountdown()
      }
      if (state.transcript !== null) {
        transcriptRef.current = state.transcript
        setTranscript(state.transcript)
      }
      setSelectedText(Array.isArray(state.selectedText) ? state.selectedText : [])
      setMessage(state.message)
      if (state.phase === 'error' && state.micFailureReason) {
        setMicFailureReason(state.micFailureReason)
      } else {
        setMicFailureReason(null)
        setMicPickerOpen(false)
      }
      setActivitySteps(Array.isArray(state.steps) && state.steps.length > 0 ? state.steps : null)
      setDecision(state.decision ?? null)
      if (state.card !== undefined) setCard(state.card ?? null)
      setConfirmationCard((current) =>
        retainConfirmation(current, {
          card: state.card ?? null,
          decision: state.decision ?? null,
          phase: state.phase
        })
      )
      if (state.results !== undefined) {
        const nextResults = state.results ?? null
        const nextLabel = state.resultsLabel ?? null
        const nextMeta = state.resultsMeta ?? null
        const currentTranscript =
          state.transcript !== null ? state.transcript : transcriptRef.current

        if (nextResults === null) {
          resultsRef.current = null
          resultsMetaRef.current = null
          rootTranscriptRef.current = ''
          browsedViewsRef.current = []
          setResults(null)
          setResultsLabel(null)
          setResultsMeta(null)
          setFileCardDismissed(false)
          setBrowsedThumbnails({})
        } else if (
          resultsRef.current !== null &&
          isSameRootResultSet(
            resultsRef.current,
            resultsMetaRef.current,
            nextResults,
            nextMeta
          ) &&
          (state.transcript === null ||
            state.transcript === rootTranscriptRef.current)
        ) {
          const merged = mergeResultsThumbnails(resultsRef.current, nextResults)
          resultsRef.current = merged
          setResults(merged)
        } else if (
          resultsRef.current !== null &&
          (state.transcript === null ||
            state.transcript === rootTranscriptRef.current) &&
          isKnownBrowsedView(browsedViewsRef.current, nextResults, nextMeta)
        ) {
          const updates: Record<number, string> = {}
          for (const item of nextResults) {
            if (item.thumbnail) updates[item.id] = item.thumbnail
          }
          if (Object.keys(updates).length > 0) {
            setBrowsedThumbnails((prev) => ({ ...prev, ...updates }))
          }
        } else {
          resultsRef.current = nextResults
          resultsMetaRef.current = nextMeta
          rootTranscriptRef.current = currentTranscript
          browsedViewsRef.current = []
          setResults(nextResults)
          setResultsLabel(nextLabel)
          setResultsMeta(nextMeta)
          setFileCardDismissed(false)
          setBrowsedThumbnails({})
          setResultsTurnKey((seq) => seq + 1)
        }
      }
      if (state.phase === 'idle' || state.phase === 'listening') {
        lastHandledMainStreamId = null
        mainStreamFailedBeforeFallbackId = null
      }
      const mainStreamId =
        typeof state.speechStreamId === 'string' && state.speechStreamId.trim()
          ? state.speechStreamId.trim()
          : null

      const speechPlan = getNotchSpeechPlan({
        spoken: state.spoken,
        voiceId: agentVoiceIdRef.current,
        speed: agentVoiceSpeedRef.current,
        enabled: agentVoiceEnabledRef.current
      })
      const triggerPlaySpeech = (): void => {
        if (!speechPlan.shouldSpeak) return
        setIsSynthesizing(true)
        playSpeech(
          speechPlan.text,
          speechPlan.options,
          () => setIsSynthesizing(false),
          () => setIsSpeaking(true),
          () => setIsSpeaking(false)
        )
        // A spoken answer already signals completion; suppress the muted cue.
        completionSoundRef.current = true
      }

      if (mainStreamId) {
        if (!agentVoiceEnabledRef.current) {
          sendCancelSpeechStream(mainStreamId)
          if (activeSpeechStream?.requestId === mainStreamId) {
            cancelSpeech(() => setIsSpeaking(false))
          }
          setIsSynthesizing(false)
        } else if (activeSpeechStream?.requestId === mainStreamId) {
          if (speechPlan.shouldSpeak) {
            activeSpeechStream.setFallbackText(speechPlan.text)
            completionSoundRef.current = true
          }
        } else if (lastHandledMainStreamId !== mainStreamId) {
          if (getSpeechStreamListenerApi()) {
            lastHandledMainStreamId = mainStreamId
            mainStreamFailedBeforeFallbackId = null
            setIsSynthesizing(true)
            stopSpeech()
            const run = ++speechRun
            notifySpeech(true)
            runSpeechStream({
              requestId: mainStreamId,
              text: speechPlan.shouldSpeak ? speechPlan.text : null,
              run,
              options: {
                voice: agentVoiceIdRef.current,
                speed: agentVoiceSpeedRef.current
              },
              startRemote: false,
              onReady: () => setIsSynthesizing(false),
              onStart: () => setIsSpeaking(true),
              onEnd: () => {
                setIsSynthesizing(false)
                setIsSpeaking(false)
              }
            })
            completionSoundRef.current = true
          } else {
            lastHandledMainStreamId = mainStreamId
            triggerPlaySpeech()
          }
        } else if (mainStreamFailedBeforeFallbackId === mainStreamId && speechPlan.shouldSpeak) {
          mainStreamFailedBeforeFallbackId = null
          triggerPlaySpeech()
        }
      } else if (speechPlan.shouldSpeak) {
        triggerPlaySpeech()
      } else {
        if ((state.phase === 'result' || state.phase === 'error') && activeSpeechStream !== null) {
          cancelSpeech(() => setIsSpeaking(false))
        }
        setIsSynthesizing(false)
      }
      if (state.phase === 'result' && !completionSoundRef.current) {
        completionSoundRef.current = true
        if (!state.skipSound && !state.stagedDraft && !state.stagedPrompt) {
          // VoiceOS plays `manusComplete` only when the agent voice is silent
          // and no staged draft/prompt card owns the turn (bundle 269040).
          playSound('manusComplete')
        }
      }
      if (state.phase === 'error' && !errorSoundRef.current) {
        errorSoundRef.current = true
        completionSoundRef.current = true
        playSound('error')
      }
    })

    const collapseToRestState = (): void => {
      dismissAnimator.cancel()
      setIsDismissing(false)
      setHandsFree(false)
      setComposerIntent(null)
      setIsRestoringComposer(false)
      setTypedDraft('')
      hoveredRef.current = false
      setHovered(false)
      window.kestrel?.setNotchFocusable(false)
      lastHandledMainStreamId = null
      mainStreamFailedBeforeFallbackId = null
      cancelSpeech(() => setIsSpeaking(false))
      setIsSynthesizing(false)
      clearCountdown()
      endSoundGate()
      resetContent()
      setSelectedText([])
      setPhase('idle')
    }

    const offHide = api.onNotchHide(collapseToRestState)
    const offCollapse = api.onNotchCollapse?.(collapseToRestState)

    const offPointer = api.onNotchPointer?.((pointer) => {
      if (
        !onboardingCompletedRef.current ||
        !shouldEnableNotchHoverAffordance({ hideTopNotch: hideTopNotchRef.current }) ||
        phaseRef.current !== 'idle' ||
        isEditingTextRef.current ||
        hasExpandedContentRef.current ||
        isDismissingRef.current
      ) {
        if (hoveredRef.current) {
          hoveredRef.current = false
          setHovered(false)
        }
        return
      }
      const currentSurface = surfaceRef.current
      if (currentSurface.width <= 0 || currentSurface.height <= 0) return

      const wasHovered = hoveredRef.current
      const restingHeight = restingHoverValue(
        currentSurface.height,
        NOTCH_HOVER_AFFORDANCE_GROW_PX,
        wasHovered,
        wasHovered
      )
      const restingVisualWidth = restingHoverValue(
        currentSurface.width,
        NOTCH_HOVER_AFFORDANCE_WIDEN_PX,
        wasHovered,
        wasHovered
      )
      const restingSilhouetteWidth = Math.max(
        0,
        restingVisualWidth - NOTCH_COMPACT_CORNER_RADIUS_PX * 2
      )
      const restingSilhouette = getNotchSilhouetteGeometry(
        restingSilhouetteWidth,
        restingHeight
      )
      const region = computeNotchRegion(
        { width: restingSilhouette.visualWidth, height: restingHeight },
        window.innerWidth
      )
      if (!region) {
        hoveredRef.current = false
        setHovered(false)
        return
      }
      const nextHovered = isPointOverHoverSurfaceWithHysteresis(
        {
          left: region.left,
          top: region.top,
          right: region.left + region.width,
          bottom: region.top + region.height
        },
        pointer.x,
        pointer.y,
        {
          horizontalInset: restingSilhouette.radiusX,
          bottomPad: NOTCH_IDLE_HOVER_TARGET_PADDING_PX,
          wasHovered,
          exitPadding: NOTCH_IDLE_HOVER_EXIT_PADDING_PX
        }
      )
      if (nextHovered !== wasHovered) {
        hoveredRef.current = nextHovered
        setHovered(nextHovered)
      }
    })

    const offFocusInput = api.onNotchFocusInput?.(() => {
      dismissAnimator.cancel()
      setIsDismissing(false)
      setHandsFree(false)
      stagedKeyboardFocusRef.current = false
      teardown(false, { skipSound: true })
      setPhase('idle')
      setTranscript('')
      setMicFailureReason(null)
      setMicPickerOpen(false)
      setTypedDraft('')
      setIsRestoringComposer(false)
      window.kestrel?.setNotchFocusable(true)
      setComposerIntent('focus')
      setComposerFocusSeq((seq) => seq + 1)
    })

    const offTimeLimitWarning = api.onNotchTimeLimitWarning?.(({ remainingSeconds: nextSeconds }) => {
      if (phaseRef.current !== 'listening' && sessionRef.current === null) return
      startTimeLimitCountdown(nextSeconds)
    })

    const offAutoEnded = api.onNotchAutoEnded?.(() => {
      clearCountdown()
    })

    const offDismiss = api.onNotchDismiss(() => {
      stagedKeyboardFocusRef.current = false
      setComposerIntent(null)
      setIsRestoringComposer(false)
      setTypedDraft('')
      window.kestrel?.setNotchFocusable(false)
      dismissAnimator.start()
    })

    const offRestore = api?.onNotchRestoreHistory?.((payload) => {
      dismissAnimator.cancel()
      stagedKeyboardFocusRef.current = false
      window.kestrel?.setNotchFocusable(false)
      stopLocalMedia()

      const restored = applyNotchHistoryRestore(payload)
      setIsDismissing(restored.isDismissing)
      setComposerIntent(null)
      setIsRestoringComposer(false)
      setTypedDraft(restored.typedDraft)
      setIsSpeaking(restored.isSpeaking)
      setIsSynthesizing(restored.isSynthesizing)

      resultsRef.current = restored.results
      resultsMetaRef.current = restored.resultsMeta
      rootTranscriptRef.current = restored.transcript
      transcriptRef.current = restored.transcript
      browsedViewsRef.current = []
      setResults(restored.results)
      setResultsLabel(restored.resultsLabel)
      setResultsMeta(restored.resultsMeta)
      setFileCardDismissed(false)
      setBrowsedThumbnails({})
      setDecision(restored.decision)
      setCard(restored.card)
      setGestureShotThumbs(restored.gestureShotThumbs)
      setStagedDraft(restored.stagedDraft)
      setStagedPrompt(restored.stagedPrompt)
      setAnsweredPlanIds([])
      setConfirmationCard(null)
      respondedPlanIdRef.current = null

      setTranscript(restored.transcript)
      setMessage(restored.message)
      setMicFailureReason(null)
      setMicPickerOpen(false)
      setActivitySteps(null)
      setPhase(restored.phase)

      completionSoundRef.current = true
      errorSoundRef.current = false
    })

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.repeat) return
      if (hasPinnedShotPreviewRef.current) {
        return
      }
      if (micPickerOpenRef.current) {
        event.preventDefault()
        event.stopPropagation()
        setMicPickerOpen(false)
        return
      }
      if (composerIntentRef.current === 'edit' || isEditingTopTextRef.current) {
        event.preventDefault()
        event.stopPropagation()
        cancelTopEditRef.current?.()
        return
      }
      if (composerIntentRef.current === 'focus') {
        event.preventDefault()
        event.stopPropagation()
        cancelBottomFocusRef.current?.()
        return
      }
      if (stagedKeyboardFocusRef.current) {
        const target = event.target as { tagName?: string; nodeName?: string } | null
        const tag = (target?.tagName ?? target?.nodeName ?? '').toLowerCase()
        if (tag === 'textarea') {
          return
        }
        event.preventDefault()
        event.stopPropagation()
        stagedKeyboardFocusRef.current = false
        isEditingTextRef.current = false
        window.kestrel?.setNotchFocusable?.(false)
        return
      }
      event.preventDefault()
      event.stopPropagation()
      if (stagedPromptRef.current) {
        window.kestrel?.dismissNotchPrompt?.(stagedPromptRef.current.promptId)
      }
      if (stagedDraftRef.current) {
        window.kestrel?.dismissNotchDraft?.(stagedDraftRef.current.draftId)
      }
      dismissAnimator.start()
    }
    window.addEventListener('keydown', handleKeyDown, true)

    api.notifyNotchReady()

    return () => {
      disposed = true
      stopLocalMediaRef.current = null
      window.removeEventListener('keydown', handleKeyDown, true)
      offSettings?.()
      offDismiss()
      dismissAnimator.cancel()
      dismissAnimatorRef.current = null
      offStart()
      offStop()
      offCancel()
      offState()
      offHide()
      offCollapse?.()
      offPointer?.()
      offFocusInput?.()
      offTimeLimitWarning?.()
      offAutoEnded?.()
      offRestore?.()
      teardown(false, { skipSound: true })
      if (countdownRef.current !== null) {
        clearInterval(countdownRef.current)
        countdownRef.current = null
      }
      const context = contextRef.current
      contextRef.current = null
      if (context) void context.close().catch(() => undefined)
    }
  }, [])

  useEffect(() => {
    const updateAvailHeight = (): void => setAvailHeight(readScreenAvailHeight())
    updateAvailHeight()
    window.addEventListener('resize', updateAvailHeight)
    return () => window.removeEventListener('resize', updateAvailHeight)
  }, [])

  const startDismissAnimation = (): void => {
    dismissAnimatorRef.current?.start()
  }

  const handleCancelHandsFree = (): void => {
    setHandsFree(false)
    stopLocalMediaRef.current?.({ skipSound: true })
    dismissAnimatorRef.current?.start()
  }

  const handleToggleVoice = (event?: {
    preventDefault?: () => void
    stopPropagation?: () => void
  }): void => {
    event?.preventDefault?.()
    event?.stopPropagation?.()
    const nextEnabled = toggleNotchAgentVoice({
      currentEnabled: agentVoiceEnabledRef.current,
      stopSpeech: () => {
        cancelSpeech(() => setIsSpeaking(false))
        setIsSynthesizing(false)
      },
      saveSettings: window.kestrel?.saveSettings
    })
    agentVoiceEnabledRef.current = nextEnabled
    setAgentVoiceEnabled(nextEnabled)
  }

  const decide = (action: NotchDecisionAction, edits?: NotchDecisionEdits): void => {
    if (decision === null || decision.busy) return
    if (respondedPlanIdRef.current === decision.planId) return
    respondedPlanIdRef.current = decision.planId
    // Answer optimistically. The id is recorded before the RPC leaves, so a
    // late or duplicate render can never bring this card back, and the card is
    // inert from this frame on. The backend's busy state then confirms it.
    setAnsweredPlanIds((ids) => rememberAnsweredPlanId(ids, decision.planId))
    setDecision({ ...decision, busy: true })
    window.kestrel?.decideNotch(action, edits)
  }

  const clearResultsState = (): void => {
    resultsRef.current = null
    resultsMetaRef.current = null
    rootTranscriptRef.current = ''
    browsedViewsRef.current = []
    setResults(null)
    setResultsLabel(null)
    setResultsMeta(null)
    setFileCardDismissed(false)
    setBrowsedThumbnails({})
  }

  const handleOpenResult = async (id: number): Promise<NotchOpenResult> => {
    try {
      const outcome = await window.kestrel.openNotchResult(id)
      if (outcome.ok) {
        clearResultsState()
      }
      return outcome
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      return { ok: false, message: `Couldn't open that file: ${detail}` }
    }
  }

  const handleBrowseFolder = async (id: number): Promise<NotchBrowseFolderResult> => {
    if (typeof window.kestrel?.browseNotchFolder !== 'function') {
      return { ok: false, message: 'Folder browsing is not available.' }
    }
    try {
      const outcome = await window.kestrel.browseNotchFolder(id)
      if (outcome.ok && outcome.results) {
        browsedViewsRef.current.push({
          folderId: outcome.resultsMeta?.folderId ?? null,
          ids: outcome.results.map((item) => item.id),
          names: outcome.results.map((item) => item.name)
        })
      }
      return outcome
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      return { ok: false, message: `Couldn't open that folder: ${detail}` }
    }
  }

  const handleOpenFolder = async (folderId: number | null): Promise<NotchOpenResult> => {
    if (typeof window.kestrel?.openNotchFolder !== 'function') {
      return { ok: false, message: 'Folder opening is not available.' }
    }
    try {
      const outcome = await window.kestrel.openNotchFolder(folderId)
      if (outcome.ok) {
        clearResultsState()
      }
      return outcome
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      return { ok: false, message: `Couldn't open that folder: ${detail}` }
    }
  }

  const handleStartEdit = (): void => {
    stopLocalMediaRef.current?.()
    window.kestrel?.startNotchTyping()
    window.kestrel?.setNotchFocusable(true)
    setIsRestoringComposer(false)
    setTypedDraft(transcript)
    setComposerIntent('edit')
  }

  const handleStartTypingFromIdle = (): void => {
    stopLocalMediaRef.current?.()
    window.kestrel?.startNotchTyping()
    window.kestrel?.setNotchFocusable(true)
    setIsRestoringComposer(false)
    setTranscript('')
    setTypedDraft('')
    setComposerIntent('focus')
    setComposerFocusSeq((seq) => seq + 1)
  }

  const handleFocusBottomComposer = (): void => {
    window.kestrel?.setNotchFocusable(true)
    setIsRestoringComposer(false)
    setComposerIntent('focus')
  }

  const handleSubmitText = (newText: string): void => {
    stagedKeyboardFocusRef.current = false
    window.kestrel?.setNotchFocusable(false)
    setComposerIntent(null)
    setIsRestoringComposer(false)
    setTypedDraft('')
    setTranscript(newText)
    setPhase('acting')
    setMessage(null)
    setMicFailureReason(null)
    setMicPickerOpen(false)
    setActivitySteps(null)
    setCard(null)
    setGestureShotThumbs(null)
    setStagedDraft(null)
    setStagedPrompt(null)
    clearResultsState()
    transcriptRef.current = newText
    setDecision(null)
    setAnsweredPlanIds([])
    setConfirmationCard(null)
    respondedPlanIdRef.current = null
    window.kestrel?.submitNotchText(newText)
  }

  const handleCopyDraft = (draftId: string, text: string): void => {
    if (typeof window.kestrel?.copyNotchDraft === 'function') {
      window.kestrel.copyNotchDraft(draftId, text)
    } else {
      window.kestrel?.copyToClipboard?.(text)
    }
  }

  const handleCopyPrompt = (promptId: string, text: string): void => {
    if (typeof window.kestrel?.copyNotchPrompt === 'function') {
      window.kestrel.copyNotchPrompt(promptId, text)
    } else {
      window.kestrel?.copyToClipboard?.(text)
    }
  }

  const handleRequestStagedKeyboardFocus = (focused: boolean): void => {
    stagedKeyboardFocusRef.current = focused
    isEditingTextRef.current = composerIntentRef.current !== null || focused
    window.kestrel?.setNotchFocusable?.(focused)
  }

  const handleCancelTopEdit = (): void => {
    window.kestrel?.setNotchFocusable(false)
    setComposerIntent(null)
    setTypedDraft('')
    setIsRestoringComposer(true)
    if (!transcript.trim()) {
      startDismissAnimation()
    }
  }

  const handleCancelBottomFocus = (): void => {
    bottomComposerTextareaRef.current?.blur?.()
    if (!hasOtherExpandedContentRef.current) {
      startDismissAnimation()
      return
    }
    window.kestrel?.setNotchFocusable(false)
    setComposerIntent(null)
    setTypedDraft('')
  }

  cancelTopEditRef.current = handleCancelTopEdit
  cancelBottomFocusRef.current = handleCancelBottomFocus

  const handleRemoveSelectedText = (
    item: NotchContextItem,
    index: number
  ): void => {
    // Chips are built one-for-one from the selections, so the chip's source
    // index identifies the selection the main process must drop. The stack
    // index is the fallback if the two ever disagree.
    const sourceIndex =
      selectedText[item.selectedTextIndex] === item.text
        ? item.selectedTextIndex
        : index
    setSelectedText((current) => current.filter((_, i) => i !== sourceIndex))
    window.kestrel?.removeNotchSelectedText(sourceIndex)
  }

  // The card behind an answered decision survives the busy emit. It is only
  // used for the plan it belongs to, so a later confirmation never inherits it.
  const retainedCard =
    confirmationCard !== null &&
    decision !== null &&
    decision.busy &&
    decision.planId === confirmationCard.planId
      ? confirmationCard.card
      : null

  const {
    source,
    stagedPrompt: resolvedStagedPrompt,
    stagedDraft: resolvedStagedDraft,
    weather,
    emailList,
    scheduleCard,
    emailCompose,
    emailReply,
    calendarEvent,
    driveCard,
    notionCard,
    slackCard,
    decision: pendingDecision,
    text,
    hasPreviewModel,
    showsCard
  } = resolveNotchCards({
    card: card ?? retainedCard,
    decision,
    answeredPlanIds,
    message,
    phase,
    stagedPrompt,
    stagedDraft
  })

  const showCards = phase === 'result' || phase === 'error'
  const hasMicFailureNotice = phase === 'error' && micFailureReason !== null
  const hasActiveStagedCard =
    resolvedStagedPrompt !== null || resolvedStagedDraft !== null
  const hasVisibleFileGallery =
    showCards &&
    !hasActiveStagedCard &&
    results !== null &&
    results.length > 0 &&
    !fileCardDismissed
  // `text` is empty whenever a card owns the body, so the answer bubble and a
  // card can never light together.
  // Keep spoken replies in thinking mode until the player schedules the first buffer.
  const showAnswer =
    showCards && source === 'text' && !hasMicFailureNotice && (phase === 'error' || !isSynthesizing)
  const hasTranscript = transcript.trim().length > 0
  const selectedTextItems = buildAgentNotchContextItems({ selectedText })
  const hasOtherExpandedContent =
    hasTranscript ||
    showAnswer ||
    hasMicFailureNotice ||
    (showCards && (hasVisibleFileGallery || showsCard)) ||
    hasActiveStagedCard
  hasOtherExpandedContentRef.current = hasOtherExpandedContent
  const showBottomComposer = deriveShowBottomHint({
    isEditingText: isEditingTopPrompt,
    composerIntent,
    isDismissing,
    hasActiveStagedCard,
    phase,
    showCards,
    showAnswer,
    results: hasVisibleFileGallery ? results : null,
    weather,
    emailList,
    scheduleCard,
    stagedDraft: resolvedStagedDraft,
    stagedPrompt: resolvedStagedPrompt,
    hasPreviewModel
  })
  // A pinned selection never expands the notch by itself. While the surface is
  // collapsed the band badge carries it (VoiceOS image 1); the chip only shows
  // inside a body that is already open for a prompt, an answer or a card.
  const hasExpandedContent = deriveHasExpandedContent({
    isEditingText: isComposing,
    hasTranscript,
    showAnswer: showAnswer || hasMicFailureNotice,
    showCards: showCards || hasActiveStagedCard,
    hasCardContent: hasVisibleFileGallery || showsCard,
    stagedDraft: resolvedStagedDraft,
    stagedPrompt: resolvedStagedPrompt,
    showBottomComposer
  })
  const contextPlacement = getAgentNotchContextPlacement({
    contextItems: selectedTextItems,
    hasBottomComposer: showBottomComposer
  })

  const hasVisibleResult =
    showAnswer ||
    hasMicFailureNotice ||
    (showCards && (hasVisibleFileGallery || showsCard || pendingDecision !== null))

  const presentation = deriveNotchPresentation({
    phase: isComposing && phase === 'idle' ? 'result' : phase,
    isSynthesizing: isEditingTopPrompt ? false : isSynthesizing,
    isSpeaking: isEditingTopPrompt ? false : isSpeaking,
    hasExpandedContent,
    hasVisibleResult,
    isDismissing,
    handsFree
  })
  hasExpandedContentRef.current = hasExpandedContent

  const notchViewportMaxHeight = agentNotchSurfaceMaxHeight(availHeight)
  const composerLineCountEstimate =
    typedDraft.length === 0
      ? 1
      : Math.min(3, Math.max(1, typedDraft.replace(/\r\n?/g, '\n').split('\n').length))
  const composerReservePx = showBottomComposer ? composerLineCountEstimate * 22 + 16 : 0
  const promptLineCountEstimate = hasTranscript
    ? Math.min(3, Math.max(1, transcript.replace(/\r\n?/g, '\n').split('\n').length))
    : 0
  const promptReservePx = hasTranscript
    ? promptLineCountEstimate > 2
      ? 94
      : promptLineCountEstimate * 22 + 32
    : 0
  const footerReservePx =
    presentation.mode === 'thinking' && activitySteps && activitySteps.length > 0 ? 44 : 0
  const contextReservePx =
    selectedTextItems.length > 0 ? (selectedTextItems.length > 4 ? 92 : 46) : 0
  const answerChromeReservePx =
    EXPANDED_SURFACE_CONTENT_TOP_INSET_PX +
    (showBottomComposer
      ? EXPANDED_SURFACE_CONTENT_BOTTOM_INSET_PX
      : EXPANDED_SURFACE_CONTENT_INSET_PX) +
    promptReservePx +
    footerReservePx +
    contextReservePx +
    composerReservePx +
    32
  const dynamicMaxHeight = Math.max(
    120,
    notchViewportMaxHeight - NOTCH_TOP_BAND_HEIGHT_PX - answerChromeReservePx
  )
  const answerMaxHeight = Math.min(NOTCH_ANSWER_MAX_HEIGHT_PX, dynamicMaxHeight)
  const confirmationMaxHeight = Math.min(CONFIRMATION_MAX_HEIGHT_PX, dynamicMaxHeight)
  const shouldHideRestingSurface = !onboardingCompleted && presentation.mode === 'idle' && !isDismissing
  const hoverEligible =
    onboardingCompleted &&
    shouldEnableNotchHoverAffordance({ hideTopNotch }) &&
    presentation.mode === 'idle' &&
    !presentation.expanded &&
    !isDismissing

  useEffect(() => {
    if (!hoverEligible && hovered) {
      hoveredRef.current = false
      setHovered(false)
    }
  }, [hoverEligible, hovered])

  // Report the rendered surface rectangle so the main process can keep the
  // window click-through everywhere except the notch itself.
  useEffect(() => {
    if (shouldHideRestingSurface) {
      window.kestrel?.setNotchRegion(null)
      return
    }
    const region = computeNotchRegion(
      surface,
      window.innerWidth,
      presentation.expanded ? shotPreview : undefined
    )
    window.kestrel?.setNotchRegion(region)
  }, [shouldHideRestingSurface, presentation.expanded, surface, shotPreview])

  return (
    <VoiceOsNotch
      key={sessionKey}
      mode={presentation.mode}
      expanded={presentation.expanded}
      hovered={hoverEligible && hovered}
      collapsedNotchHidden={shouldHideRestingSurface || hideTopNotch}
      volumeRef={audioLevelRef}
      voiceId={agentVoiceId}
      agentVoiceEnabled={agentVoiceEnabled}
      speaking={isSpeaking}
      showCancel={presentation.showCancel}
      onCancel={startDismissAnimation}
      handsFree={presentation.showHandsFreeLock}
      onCancelHandsFree={handleCancelHandsFree}
      onActivate={onboardingCompleted ? handleStartTypingFromIdle : undefined}
      onToggleVoice={handleToggleVoice}
      remainingSeconds={remainingSeconds}
      bandAccessory={
        phase === 'listening' && selectedTextItems.length > 0 ? (
          <SelectionBandBadge count={selectedTextItems.length} />
        ) : undefined
      }
      onGeometryChange={setSurface}
      onShotPreviewChange={setShotPreview}
      activitySteps={undefined}
      hasBottomComposer={showBottomComposer}
    >
      {hasExpandedContent && contextPlacement === 'before-turn' && (
        <NotchContextStack
          items={selectedTextItems}
          maxHeight={answerMaxHeight}
          onRemove={handleRemoveSelectedText}
        />
      )}

      {hasTranscript && (
        <VoiceOsPrompt
          text={isEditingTopPrompt ? typedDraft : transcript}
          isEditing={isEditingTopPrompt}
          onStartEdit={handleStartEdit}
          onSubmitEdit={handleSubmitText}
          onCancelEdit={handleCancelTopEdit}
          gestureShotThumbs={gestureShotThumbs}
        />
      )}

      {hasVisibleFileGallery && results !== null && (
        <div
          className="agent-notch-card-present"
          style={{ width: '100%', padding: '2px 0 8px', minWidth: 0 }}
          data-agent-notch-skip-focus="true"
        >
          <FilesResultsGallery
            results={results}
            resultsLabel={resultsLabel}
            resultsMeta={resultsMeta}
            turnKey={resultsTurnKey}
            thumbnailUpdates={browsedThumbnails}
            maxListHeight={Math.min(FILES_LIST_MAX_HEIGHT_PX, answerMaxHeight)}
            onDismiss={() => setFileCardDismissed(true)}
            onOpenResult={handleOpenResult}
            onBrowseFolder={handleBrowseFolder}
            onOpenFolder={handleOpenFolder}
            onContextMenu={(id) => window.kestrel?.showNotchResultContextMenu?.(id)}
          />
        </div>
      )}

      {hasMicFailureNotice && micFailureReason && (
        <MicrophoneFailureNotice
          reason={micFailureReason}
          micDeviceId={micDeviceId}
          onSelectMic={(deviceId, title) => {
            setMicDeviceId(deviceId)
            micSettingsRef.current = {
              micDeviceId: deviceId,
              micSelected: title
            }
            void window.kestrel?.saveSettings?.({
              micDeviceId: deviceId,
              micSelected: title,
              preferredMicDeviceId: deviceId,
              preferredMicSelected: title,
              micExplicitlySet: true
            })
          }}
          onOpenSettings={() => {
            setMicPickerOpen(false)
            window.kestrel?.sendMicNoticeAction?.(micFailureReason)
          }}
          microphonePickerOpen={micPickerOpen}
          onMicrophonePickerOpenChange={setMicPickerOpen}
          onRequestKeyboardFocus={() => {
            window.kestrel?.setNotchFocusable?.(true)
          }}
        />
      )}

      {showAnswer && (
        <VoiceOsAnswer
          text={text}
          maxHeight={answerMaxHeight}
          isError={phase === 'error'}
        />
      )}

      {hasActiveStagedCard && resolvedStagedPrompt && (
        <StagedPromptCard
          prompt={resolvedStagedPrompt}
          maxHeight={answerMaxHeight}
          onCopy={handleCopyPrompt}
          onRequestKeyboardFocus={handleRequestStagedKeyboardFocus}
        />
      )}

      {hasActiveStagedCard && !resolvedStagedPrompt && resolvedStagedDraft && (
        <StagedDraftCard
          draft={resolvedStagedDraft}
          maxHeight={answerMaxHeight}
          onCopy={handleCopyDraft}
          onRequestKeyboardFocus={handleRequestStagedKeyboardFocus}
        />
      )}

      {showCards && weather && (
        <div className="kestrel-weather-card" data-agent-notch-skip-focus="true">
          <div className="kestrel-weather-row">
            <div className="kestrel-weather-left">
              <span className="kestrel-weather-loc">{weather.location}</span>
              <div className="kestrel-weather-temps">
                <span className="kestrel-weather-temp">{weather.temperature}</span>
                <span className="kestrel-weather-low">{weather.low}</span>
              </div>
            </div>
            <div className="kestrel-weather-right">
              <svg width="30" height="30" viewBox="0 0 24 24" fill="none">
                <circle cx="12" cy="12" r="5" fill="#f59e0b" />
                <path
                  d="M12 1v3M12 20v3M4.22 4.22l2.12 2.12M17.66 17.66l2.12 2.12M1 12h3M20 12h3M4.22 19.78l2.12-2.12M17.66 6.34l2.12-2.12"
                  stroke="#fbbf24"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </svg>
              <span className="kestrel-weather-cond">{weather.condition}</span>
            </div>
          </div>
        </div>
      )}

      {showCards && emailList && (
        <div
          className="kestrel-email-list"
          data-agent-notch-skip-focus="true"
          style={{ maxHeight: answerMaxHeight, overflowY: 'auto', overflowX: 'hidden' }}
        >
          <div className="kestrel-email-list-title">{emailList.title}</div>
          <ul className="kestrel-email-list-rows">
            {emailList.rows.map((row, index) => (
              <li key={index} className="kestrel-email-row">
                <div className="kestrel-email-row-text">
                  <span className="kestrel-email-row-title">{row.title}</span>
                  <span className="kestrel-email-row-subtitle">{row.subtitle}</span>
                </div>
                <span className="kestrel-email-row-trailing">{row.trailing}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {showCards && scheduleCard && (
        <ScheduleCard card={scheduleCard} maxHeight={answerMaxHeight} />
      )}

      {showCards && emailReply && (
        <ConfirmationCardFrame maxHeight={confirmationMaxHeight}>
          <EmailReplyCard
            card={emailReply}
            onCopy={(text) => window.kestrel?.copyToClipboard(text)}
          />
        </ConfirmationCardFrame>
      )}

      {showCards && emailCompose && (
        <ConfirmationCardFrame maxHeight={confirmationMaxHeight}>
          <GmailComposeCard
            card={emailCompose}
            busy={pendingDecision?.busy}
            onSend={(updated) =>
              decide('confirm', updated as unknown as Record<string, unknown>)
            }
            onDiscard={() => decide('cancel')}
            onCopy={(text) => window.kestrel?.copyToClipboard(text)}
          />
        </ConfirmationCardFrame>
      )}

      {showCards && calendarEvent && (
        <ConfirmationCardFrame maxHeight={confirmationMaxHeight}>
          <GoogleCalendarCard
            card={calendarEvent}
            busy={pendingDecision?.busy}
            onConfirm={(updated) =>
              decide('confirm', updated as unknown as Record<string, unknown>)
            }
            onDiscard={() => decide('cancel')}
          />
        </ConfirmationCardFrame>
      )}

      {showCards && driveCard && (
        <ConfirmationCardFrame maxHeight={confirmationMaxHeight}>
          <GoogleDriveCard
            card={driveCard}
            busy={pendingDecision?.busy}
            onConfirm={(data) => decide('confirm', data)}
            onDiscard={() => decide('cancel')}
          />
        </ConfirmationCardFrame>
      )}

      {showCards && notionCard && (
        <ConfirmationCardFrame maxHeight={confirmationMaxHeight}>
          <NotionConfirmationCard
            card={notionCard}
            busy={pendingDecision?.busy}
            onConfirm={(data) => decide('confirm', data)}
            onDiscard={() => decide('cancel')}
          />
        </ConfirmationCardFrame>
      )}

      {showCards && slackCard && (
        <ConfirmationCardFrame maxHeight={confirmationMaxHeight}>
          <SlackConfirmationCard
            key={
              pendingDecision?.planId ??
              `${slackCard.channelId ?? ''}:${slackCard.target}`
            }
            card={slackCard}
            busy={pendingDecision?.busy}
            onConfirm={(data) => decide('confirm', data)}
            onDiscard={() => decide('cancel')}
          />
        </ConfirmationCardFrame>
      )}

      {showCards && source === 'decision' && pendingDecision !== null && (
        <div className="kestrel-decision" data-agent-notch-skip-focus="true">
          <p className="kestrel-decision-target">
            {pendingDecision.target || 'Action requires approval'}
          </p>
          <div className="kestrel-decision-actions">
            <button
              type="button"
              className="kestrel-decision-btn is-confirm"
              disabled={pendingDecision.busy}
              onClick={() =>
                decide(pendingDecision.kind === 'confirm' ? 'confirm' : 'undo')
              }
            >
              {pendingDecision.kind === 'confirm' ? 'Confirm' : 'Undo'}
            </button>
            <button
              type="button"
              className="kestrel-decision-btn is-cancel"
              disabled={pendingDecision.busy}
              onClick={() => decide('cancel')}
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {presentation.mode === 'thinking' && activitySteps && activitySteps.length > 0 && (
        <AgentActivityFooter steps={activitySteps} />
      )}

      {hasExpandedContent && contextPlacement === 'before-composer' && (
        <NotchContextStack
          items={selectedTextItems}
          maxHeight={answerMaxHeight}
          onRemove={handleRemoveSelectedText}
        />
      )}

      {showBottomComposer && (
        <VoiceOsBottomComposer
          keys={hotkeyKeys}
          draft={typedDraft}
          isRestoring={isRestoringComposer}
          autoFocusTrigger={composerFocusSeq}
          textareaRef={bottomComposerTextareaRef}
          onDraftChange={(value) => {
            setTypedDraft(value)
            if (composerIntent !== 'focus') {
              handleFocusBottomComposer()
            }
          }}
          onSubmit={handleSubmitText}
          onFocusComposer={handleFocusBottomComposer}
          onCancelFocus={handleCancelBottomFocus}
        />
      )}
    </VoiceOsNotch>
  )
}
