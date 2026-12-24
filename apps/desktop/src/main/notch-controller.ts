import { basename, dirname, extname, isAbsolute } from 'node:path'
import {
  normalizeNativeActionToggles,
  type ActionResponse,
  type NativeActionToggles,
  type NotchActivity,
  type NotchActivityStep,
  type NotchBrowseFolderResult,
  type NotchCard,
  type NotchDecision,
  type NotchDecisionAction,
  type NotchFileKind,
  type NotchFileResult,
  type NotchFileResultsMeta,
  type NotchOpenResult,
  type NotchPhase,
  type NotchStagedDraft,
  type NotchStagedPrompt,
  type NotchStatePayload,
  type ScreenAskInput
} from '../shared/types'
import type { ActionClient, ActOptions, ActTurnImage, ActTurnShot } from './action-client'
import { confirmationError, toFriendlyError } from './assistant/friendly-error'
import {
  insertGestureMarkers,
  migrateGestureMarkers
} from './assistant/prompt-insert'
import { transcriptMentionsPrompt } from './assistant/registry'
import type { PasteService } from './dictation/paste'
import {
  shortcutsFor,
  type DictationCoordinator,
  type NotchAudioCaptureProvider
} from './dictation/coordinator'
import type { TranscriptPolisher } from './dictation/llm-polish'
import { polishTranscript } from './dictation/polish'
import { DEFAULT_POLISH_STYLE, type DictationSettings } from '../shared/dictation'
import {
  SILENT_SIGNAL_MIN_SAMPLES,
  classifyMicError,
  getNotchMicFailureTitle,
  type MicNoticeReason
} from '../shared/mic-notice'
import { normalizeTranscript, type LiveTranscriber, type LiveTurn } from './live-asr'
import type { TurnStage } from './assistant/types'
import { categoryLabelFor } from './assistant/tool-menu'

import { isScreenQuestion } from './screen-intent'
import type { ScreenFrame, ScreenService, ScreenTurn } from './screen-service'
import type { MediaDuckController } from './media-duck'

export type NotchScreenService = ScreenService & {
  recordAudioRms?(rms: number, durationMs?: number): void
}

export type AgentMediaDuck = Pick<
  MediaDuckController,
  | 'onRecordingStart'
  | 'onRecordingStop'
  | 'onRecordingCancel'
  | 'onTypedAgentTurnStart'
  | 'onAgentSpeakingChanged'
  | 'onAgentTurnSettled'
>

export interface NotchPresenter {
  show(): void
  hide(): void
  startSession(
    sessionId: number,
    options?: { handsFree?: boolean; skipSound?: boolean }
  ): void
  stopSession(options?: { handsFree?: boolean; skipSound?: boolean }): void
  cancelSession(options?: { handsFree?: boolean; skipSound?: boolean }): void
  update(state: NotchStatePayload): void
  setSpeechActive?(active: boolean): void
  dismissWithAnimation?(): void
  reposition?(targetDisplay?: unknown): void
  setKeyboardFocusable?(focusable: boolean): void
  collapseToIdle?(): void
  setRestingEnabled?(enabled: boolean): void
  focusInput?(): void
  sendTimeLimitWarning?(remainingSeconds: number): void
  sendAutoEnded?(): void
}

/**
 * Main-process only: existence checks, listing, thumbnail extraction, and the
 * actual open/reveal/context-menu calls. The renderer never sees paths; it only
 * sends opaque row/folder ids through the controller.
 */
export interface NotchFileService {
  isRegularFile(path: string): boolean
  isDirectory?: (path: string) => boolean
  open(path: string): Promise<NotchOpenResult>
  reveal(path: string): Promise<NotchOpenResult>
  listFolder?: (path: string) => Promise<{
    path: string
    totalCount: number
    entries: FileCandidate[]
  }>
  getThumbnail?: (path: string, kind: NotchFileKind) => Promise<string | null>
  showContextMenu?: (
    path: string,
    kind: NotchFileKind,
    onOpen: () => Promise<void>
  ) => void
  copyPath?: (path: string) => void
}

/** Extensions that can execute or script something, so we reveal instead. */
export const RISKY_FILE_EXTENSIONS = new Set([
  '.exe',
  '.bat',
  '.cmd',
  '.ps1',
  '.lnk',
  '.msi',
  '.vbs',
  '.js',
  '.jar'
])

export function isRiskyFile(path: string): boolean {
  return RISKY_FILE_EXTENSIONS.has(extname(path).toLowerCase())
}

export interface NotchControllerOptions {
  presenter: NotchPresenter
  getTranscriber: () => LiveTranscriber | null
  actionClient: ActionClient
  paste: PasteService
  fileService: NotchFileService
  screen?: NotchScreenService
  dictationCoordinator?: DictationCoordinator
  dictationCapture?: NotchAudioCaptureProvider
  /** Pre-recording speech readiness guard; returning false aborts recording and surfaces an error. */
  ensureSpeechReady?: () => boolean
  /** Groq cleanup client, absent when no key is configured. */
  polishLlm?: TranscriptPolisher
  /** Read per final transcript so display polish follows the live setting. */
  getDictationSettings?: () => DictationSettings
  getActionToggles?: () => NativeActionToggles
  getTargetEditable?: () => boolean | null
  onClearStagedPrompt?: () => void
  onClearStagedDraft?: () => void
  mediaDuck?: AgentMediaDuck
  /** Start a main-side TTS chunk stream early once spoken reply text is ready. */
  startSpeechStream?: (requestId: string, text: string) => boolean | void
  /** Cancel an in-flight main-side TTS chunk stream on abort or mismatch. */
  cancelSpeechStream?: (requestId: string) => void
  restingEnabled?: boolean
  onActivity?: (activity: NotchActivity) => void

  onTurnComplete?: () => void
  endFallbackMs?: number
  resultVisibleMs?: number
  errorVisibleMs?: number
  fileResultsVisibleMs?: number
  screenResultVisibleMs?: number
  now?: () => number
}

export interface FileCandidate {
  name: string
  path: string
  kind?: NotchFileKind
  extension?: string | null
  sizeBytes: number | null
  modified: string
}

interface StateExtras {
  spoken?: string | null
  micFailureReason?: MicNoticeReason | null
  speechStreamId?: string | null
  card?: NotchCard | null
  results?: NotchFileResult[] | null
  resultsLabel?: string | null
  resultsMeta?: NotchFileResultsMeta | null
  decision?: NotchDecision | null
  steps?: NotchActivityStep[] | null
  handsFree?: boolean
  skipSound?: boolean
  remainingSeconds?: number | null
}

/** A write the user still has to decide on. Kept in the main process only. */
interface PendingDecision {
  busy?: boolean
  kind: 'confirm' | 'undo'
  planId: string
  target: string | null
  message: string
}

interface ActiveSession {
  id: number
  handsFree: boolean
  turn: LiveTurn | null
  sampleRate: number
  totalSamples: number
  hasNonZeroSample: boolean
  stopping: boolean
  finalizing: boolean
  endTimer: NodeJS.Timeout | null
  turnError: Error | null
  screenTurn: Promise<ScreenTurn> | null
  panelReply?: string
  targetEditable?: boolean | null
}

interface ActionTurnContext {
  source: 'voice' | 'typed'
  rawTranscript: string
  displayTranscript: string
  isCurrent: () => boolean
  completeSession: () => void
  fail: (message: string, spoken?: string | null) => Promise<void>
}

const MAX_SESSION_SECONDS = 120
const FILE_RESULTS_SAFETY_MS = 120_000
const DEFAULT_SCREEN_QUESTION = 'What is this?'
const DEFAULT_SCREEN_RESULT_VISIBLE_MS = 8_000
const REPLACE_SELECTION_FAILED = "Couldn't replace your selection."
const SCREEN_ACTION_DISABLED_MESSAGE =
  'Point and ask about your screen is turned off in Agent settings.'
/** A short beat after the voice ends before the notch leaves. */
const SPEECH_END_GRACE_MS = 1_200
/** Safety cap if the renderer never reports the end of speech. */
const SPEECH_SAFETY_MS = 120_000
/** Safety deadline if the renderer does not complete its dismiss animation. */
const ESCAPE_DISMISS_FALLBACK_MS = 260

function isPointingPromptOrDraftIntent(
  transcript: string,
  toggles: NativeActionToggles
): boolean {
  const trimmed = transcript.trim()
  if (!trimmed) return false
  if (toggles.createPrompt !== false && transcriptMentionsPrompt(trimmed)) {
    return true
  }
  if (
    toggles.insertText !== false &&
    /\b(?:draft(?:\s+a)?\s+reply|reply\s+to\s+(?:this|that|him|her|them)|respond\s+to\s+(?:this|that|him|her|them)|write\s+back)\b/i.test(
      trimmed
    )
  ) {
    return true
  }
  return false
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function normalizeFileCandidate(value: unknown): FileCandidate | null {
  if (typeof value !== 'object' || value === null) return null
  const record = value as Record<string, unknown>
  const { name, path, kind, extension, sizeBytes, modified } = record
  if (typeof name !== 'string' || !name.trim()) return null
  if (typeof path !== 'string' || !isAbsolute(path)) return null

  const trimmedName = name.trim()
  const normalizedKind: NotchFileKind | undefined =
    kind === 'folder' || kind === 'file' ? kind : undefined
  const normalizedExtension =
    normalizedKind === 'folder'
      ? null
      : typeof extension === 'string'
        ? extension || null
        : extension === null
          ? null
          : extname(trimmedName).toLowerCase() || null

  return {
    name: trimmedName,
    path,
    ...(normalizedKind ? { kind: normalizedKind } : {}),
    extension: normalizedExtension,
    sizeBytes:
      normalizedKind === 'folder'
        ? null
        : typeof sizeBytes === 'number' && Number.isFinite(sizeBytes) && sizeBytes >= 0
          ? sizeBytes
          : null,
    modified: typeof modified === 'string' ? modified : ''
  }
}

/** Most activity tags the pill shows at once. Oldest done tags drop first. */
const MAX_ACTIVITY_STEPS = 4
/** Articles dropped so "send an email" reads like the brief's "Send email". */
const TOOL_LABEL_ARTICLES = new Set(['a', 'an', 'the'])

function humanToolLabel(label: string, tool: string): string {
  const source = label.trim() || tool
  const words = source
    .replace(/[_-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .filter(
      (word, index) => index === 0 || !TOOL_LABEL_ARTICLES.has(word.toLowerCase())
    )
  if (words.length === 0) return source
  const [first, ...rest] = words
  const head = first!.charAt(0).toUpperCase() + first!.slice(1).toLowerCase()
  return [head, ...rest.map((word) => word.toLowerCase())].join(' ')
}

/**
 * A routed category reads as "Checking Gmail…", but some category labels are
 * already progress phrases ("Opening app", "Looking it up"), so using them as
 * the whole tag avoids "Checking Opening app…".
 */
function categoryStepLabel(category: string): string {
  const label = categoryLabelFor(category)
  const isPhrase = label.includes(' ') || /\w+ing$/i.test(label)
  return isPhrase ? `${label}…` : `Checking ${label}…`
}

function routeStatusMessage(categories: readonly string[]): string {
  if (categories.length === 0) return 'Thinking…'
  if (categories.length === 1) return categoryStepLabel(categories[0]!)
  return `Checking ${categories.map((category) => categoryLabelFor(category)).join(', ')}…`
}

const THUMBNAIL_CONCURRENCY = 4

function formatCountLabel(shown: number, totalCount: number): string {
  if (totalCount > shown) {
    return `${shown} of ${totalCount} items`
  }
  const noun = totalCount === 1 ? 'item' : 'items'
  return `${totalCount} ${noun}`
}

function formatResultsLabel(
  folderName: string | null,
  shown: number,
  totalCount: number
): string {
  const countLabel = formatCountLabel(shown, totalCount)
  return folderName ? `${folderName} — ${countLabel}` : countLabel
}

/**
 * Orchestrates one push-to-talk turn: notch visibility, the final local
 * transcription, and the backend action. Audio is pushed straight to the local
 * engine and dropped when the turn ends; only the final text reaches the notch.
 */
export class NotchController {
  private readonly options: NotchControllerOptions
  private session: ActiveSession | null = null
  private nextSessionId = 1
  private visible = false
  private hideTimer: NodeJS.Timeout | null = null
  private escapeHideTimer: NodeJS.Timeout | null = null
  private pendingHide: (() => void) | null = null
  private speechActive = false
  private hideWhenSpeechEnds = false
  private speechSafetyTimer: NodeJS.Timeout | null = null
  private readonly resultPaths = new Map<number, { path: string; kind: NotchFileKind }>()
  private readonly folderPaths = new Map<number, string>()
  private nextResultId = 1
  private nextFolderId = 1
  private activeFolderId: number | null = null
  private fileResultsRevision = 0
  private fileResultsShown = false
  private decision: PendingDecision | null = null
  private lastTranscript = ''
  private submissionGeneration = 0
  private acting = false
  private disposed = false
  private restingEnabled = false
  /** Text pinned for this turn, one chip per captured selection. */
  private selectedText: string[] = []
  /** True when a capture landed while the hold was still arming. */
  private selectionFromPress = false
  /** Latest editability probe for the target window prior to/outside a session. */
  private pendingTargetEditable: boolean | null | undefined = undefined
  /** Thumbnails keyed by gesture marker index for the current turn. */
  private gestureShotThumbs: Record<number, string> | null = null
  /** Active staged draft card (preserved when parked via outside-click dismiss). */
  private stagedDraft: NotchStagedDraft | null = null
  /** Active staged prompt card (preserved when parked via outside-click dismiss). */
  private stagedPrompt: NotchStagedPrompt | null = null
  private lastState: NotchStatePayload | null = null
  private showingAnswer = false
  /** Live activity tags for the current turn, oldest first. */
  private turnSteps: NotchActivityStep[] = []
  /** Monotonic per-turn id suffix for tool pills. */
  private nextTurnStepId = 1
  /** Latest status message from turn stages when no tool pill is running. */
  private turnStageMessage: string | null = null
  /** Monotonic id counter for main-initiated speech streams. */
  private nextSpeechStreamSeq = 1
  /** Active early speech stream started from a `speech_ready` turn stage. */
  private activeEarlySpeech: { requestId: string; text: string } | null = null

  constructor(options: NotchControllerOptions) {
    this.options = options
    this.restingEnabled = Boolean(options.restingEnabled)
    if (this.restingEnabled) {
      this.options.presenter.setRestingEnabled?.(true)
    }
  }

  isVisible(): boolean {
    return this.visible
  }

  setRestingEnabled(enabled: boolean): void {
    if (this.disposed) return
    const next = Boolean(enabled)
    if (this.restingEnabled === next) return
    this.restingEnabled = next
    this.options.presenter.setRestingEnabled?.(next)
    if (!this.options.presenter.setRestingEnabled && !this.visible && !this.hasNotchActiveWork()) {
      if (next) {
        this.options.presenter.collapseToIdle?.()
      } else {
        this.options.presenter.hide()
      }
    }
  }

  get active(): boolean {
    return this.session !== null
  }

  get dictation(): DictationCoordinator | undefined {
    return this.options.dictationCoordinator
  }

  get dictationCapture(): NotchAudioCaptureProvider | undefined {
    return this.options.dictationCapture
  }

  async startDictation(options?: { handsFree?: boolean }): Promise<boolean> {
    if (this.disposed) return false
    if (this.session !== null) return false
    if (this.options.ensureSpeechReady && !this.options.ensureSpeechReady()) {
      this.showSpeechNotReadyError()
      return false
    }
    if (options !== undefined) {
      await this.options.dictationCoordinator?.start(options)
    } else {
      await this.options.dictationCoordinator?.start()
    }
    const state = this.options.dictationCoordinator?.getState?.()
    return state !== undefined ? state !== 'idle' : true
  }

  enterDictationHandsFree(): void {
    if (this.disposed) return
    this.options.dictationCoordinator?.enterHandsFree()
  }

  async stopDictation(): Promise<string | null> {
    return (await this.options.dictationCoordinator?.stop()) ?? null
  }

  async cancelDictation(options?: { skipSound?: boolean }): Promise<void> {
    if (options !== undefined) {
      await this.options.dictationCoordinator?.cancel(options)
    } else {
      await this.options.dictationCoordinator?.cancel()
    }
  }


  isActing(): boolean {
    return this.acting
  }

  isBusy(): boolean {
    return this.hasActiveWork() || this.isActing() || this.hideWhenSpeechEnds
  }

  /**
   * Append a live progress stage from the assistant turn and republish the
   * acting state with the resulting tags. A stage that arrives after the turn
   * settled is ignored so a late callback cannot reopen the pill.
   */
  applyTurnStage(stage: TurnStage): void {
    if (this.disposed || !this.acting) return

    this.recordTurnStage(stage)
    const transcript = this.lastState?.transcript ?? (this.lastTranscript || null)
    const newestRunning = [...this.turnSteps].reverse().find((step) => step.state === 'running')
    const message =
      newestRunning?.label ?? this.turnStageMessage ?? this.lastState?.message ?? null
    this.emit('acting', transcript, message, undefined, {
      steps: this.turnSteps.map((step) => ({ ...step })),
      ...(this.activeEarlySpeech ? { speechStreamId: this.activeEarlySpeech.requestId } : {})
    })
  }

  private startMainSpeechStream(text: string): string | null {
    const trimmed = text.trim()
    if (!trimmed || !this.options.startSpeechStream) return null
    const requestId = `main-speech-${this.nextSpeechStreamSeq++}`
    const started = this.options.startSpeechStream(requestId, trimmed)
    if (started === false) return null
    this.activeEarlySpeech = { requestId, text: trimmed }
    return requestId
  }

  private cancelEarlySpeech(): void {
    const active = this.activeEarlySpeech
    this.activeEarlySpeech = null
    if (active) {
      this.options.cancelSpeechStream?.(active.requestId)
    }
  }

  private settleTurnSpeechStreamId(spoken: string | null): string | null {
    const trimmed = typeof spoken === 'string' ? spoken.trim() : ''
    const active = this.activeEarlySpeech
    this.activeEarlySpeech = null

    if (!trimmed) {
      if (active) {
        this.options.cancelSpeechStream?.(active.requestId)
      }
      return null
    }

    if (active && active.text === trimmed) {
      return active.requestId
    }

    if (active) {
      this.options.cancelSpeechStream?.(active.requestId)
    }
    const freshId = this.startMainSpeechStream(trimmed)
    this.activeEarlySpeech = null
    return freshId
  }

  private resetTurnSteps(): void {
    this.turnSteps = []
    this.nextTurnStepId = 1
    this.turnStageMessage = null
  }

  private markRunningStepsDone(): void {
    this.turnSteps = this.turnSteps.map((step) =>
      step.state === 'running' ? { ...step, state: 'done' } : step
    )
  }

  private pushTurnStep(step: NotchActivityStep): void {
    this.turnSteps.push(step)
    while (this.turnSteps.length > MAX_ACTIVITY_STEPS) {
      const oldestDone = this.turnSteps.findIndex((candidate) => candidate.state === 'done')
      // Never drop a running tag; the list may briefly exceed the cap instead.
      if (oldestDone === -1) break
      this.turnSteps.splice(oldestDone, 1)
    }
  }

  private recordTurnStage(stage: TurnStage): void {
    switch (stage.kind) {
      case 'routing':
        this.markRunningStepsDone()
        this.turnStageMessage = 'Thinking…'
        break
      case 'route':
        this.markRunningStepsDone()
        this.turnStageMessage = routeStatusMessage(stage.categories)
        break
      case 'tool': {
        const label = `Running ${humanToolLabel(stage.label, stage.tool)}…`
        const alreadyRunning = this.turnSteps.some(
          (step) =>
            step.state === 'running' &&
            step.toolName === stage.tool &&
            step.label === label
        )
        if (alreadyRunning) {
          this.turnStageMessage = label
          break
        }
        this.markRunningStepsDone()
        this.pushTurnStep({
          id: `${stage.tool}-${this.nextTurnStepId++}`,
          toolName: stage.tool,
          label,
          state: 'running'
        })
        this.turnStageMessage = label
        break
      }
      case 'tool_done': {
        let index = -1
        for (let i = this.turnSteps.length - 1; i >= 0; i -= 1) {
          const step = this.turnSteps[i]!
          if (step.toolName === stage.tool && step.state === 'running') {
            index = i
            break
          }
        }
        if (index === -1) {
          this.markRunningStepsDone()
        } else {
          this.turnSteps[index] = { ...this.turnSteps[index]!, state: 'done' }
        }
        break
      }
      case 'answering':
        this.markRunningStepsDone()
        this.turnStageMessage = 'Writing the reply…'
        break
      case 'speech_ready':
        if (!this.activeEarlySpeech) {
          this.startMainSpeechStream(stage.text)
        }
        break
    }
  }

  get selectedTextSnapshot(): string[] {
    return [...this.selectedText]
  }

  /**
   * Pin text the user highlighted in another app. The clipboard capture lands
   * asynchronously, so this can happen after listening has already started.
   * Trimming is deliberate: collapsing belongs to the chip layer.
   */
  attachSelectedText(text: string): void {
    const trimmed = text.trim()
    if (!trimmed) return

    if (this.session === null && !this.selectionFromPress) {
      // The capture landed while the hotkey was still arming, so it belongs to
      // the turn about to start: drop the previous turn's chip but keep this
      // one when `start()` runs.
      this.selectedText = []
      this.selectionFromPress = true
    }

    if (this.selectedText.includes(trimmed)) return

    this.selectedText.push(trimmed)
    this.republish()
  }

  /** The chip's X button. An out-of-range index is ignored. */
  removeSelectedText(index: number): void {
    if (!Number.isInteger(index) || index < 0 || index >= this.selectedText.length) return

    this.selectedText.splice(index, 1)
    this.republish()
  }

  /** Attach whether the target external control can accept text insertion. */
  attachTargetEditable(editable: boolean | null): void {
    if (this.disposed) return
    if (this.session !== null) {
      this.session.targetEditable = editable
      return
    }
    this.pendingTargetEditable = editable
  }

  hasStagedCard(): boolean {
    return this.stagedDraft !== null || this.stagedPrompt !== null
  }

  dismissStagedDraft(draftId?: string): boolean {
    if (this.stagedDraft === null) return false
    if (draftId !== undefined && this.stagedDraft.draftId !== draftId) return false
    this.stagedDraft = null
    this.options.onClearStagedDraft?.()
    this.syncAfterStagedCardDismiss()
    return true
  }

  dismissStagedPrompt(promptId?: string): boolean {
    if (this.stagedPrompt === null) return false
    if (promptId !== undefined && this.stagedPrompt.promptId !== promptId) return false
    this.stagedPrompt = null
    this.options.onClearStagedPrompt?.()
    this.syncAfterStagedCardDismiss()
    return true
  }

  clearStagedState(): void {
    this.gestureShotThumbs = null
    const hadDraft = this.stagedDraft !== null
    const hadPrompt = this.stagedPrompt !== null
    this.stagedDraft = null
    this.stagedPrompt = null
    if (hadDraft) this.options.onClearStagedDraft?.()
    if (hadPrompt) this.options.onClearStagedPrompt?.()
    if (hadDraft || hadPrompt) {
      this.syncAfterStagedCardDismiss()
    }
  }

  private currentActionToggles(): NativeActionToggles {
    return normalizeNativeActionToggles(this.options.getActionToggles?.())
  }

  private resolveTurnTargetEditable(session?: ActiveSession | null): boolean | null | undefined {
    if (session && session.targetEditable !== undefined) {
      return session.targetEditable
    }
    if (this.pendingTargetEditable !== undefined) {
      return this.pendingTargetEditable
    }
    return this.options.getTargetEditable?.()
  }

  private revertUpdatingStagedDraft(): void {
    if (this.stagedDraft?.status === 'updating') {
      this.stagedDraft = { ...this.stagedDraft, status: 'editing' }
    }
  }

  private syncAfterStagedCardDismiss(): void {
    if (this.disposed || this.session !== null || this.acting) return
    this.republish()
    if (
      this.visible &&
      !this.hasStagedCard() &&
      !this.lastState?.message &&
      !this.lastState?.card &&
      !this.lastState?.results &&
      !this.lastState?.decision
    ) {
      this.hidePresenter()
    }
  }

  private isDictationActive(): boolean {
    const state = this.options.dictationCoordinator?.getState?.()
    if (state !== undefined && state !== 'idle') return true
    return this.dictationCapture?.isCapturing === true
  }

  private hasNotchActiveWork(): boolean {
    return (
      this.session !== null ||
      this.acting ||
      this.decision !== null ||
      this.fileResultsShown ||
      this.speechActive ||
      this.hideWhenSpeechEnds ||
      this.hideTimer !== null
    )
  }

  hasActiveWork(): boolean {
    return this.hasNotchActiveWork() || this.isDictationActive()
  }

  private showSpeechNotReadyError(): void {
    this.clearEscapeHideTimer()
    this.clearHideTimer()
    this.clearFileResults()
    this.showPresenter()
    this.emit('error', null, 'No speech model ready', 'error', {
      spoken: 'No speech model ready'
    })
    this.scheduleHide(this.options.errorVisibleMs ?? 3_500)
    this.options.onTurnComplete?.()
  }

  start(options?: { handsFree?: boolean }): void {
    if (this.disposed) return
    if (this.session !== null) return
    if (this.options.ensureSpeechReady && !this.options.ensureSpeechReady()) {
      this.showSpeechNotReadyError()
      return
    }

    this.clearEscapeHideTimer()
    this.clearHideTimer()
    this.resetSpeechState()
    this.clearFileResults()
    this.decision = null
    this.acting = false
    this.resetTurnSteps()
    this.gestureShotThumbs = null
    if (this.stagedDraft?.status === 'editing') {
      this.stagedDraft = { ...this.stagedDraft, status: 'updating' }
    }
    // A fresh turn never inherits the previous turn's chip, but a selection
    // captured during this press must survive into the listening state.
    if (!this.selectionFromPress) this.selectedText = []
    this.selectionFromPress = false
    const pendingEditable = this.pendingTargetEditable
    this.pendingTargetEditable = undefined
    const handsFree = Boolean(options?.handsFree)
    const session: ActiveSession = {
      id: this.nextSessionId++,
      handsFree,
      turn: null,
      sampleRate: 48_000,
      totalSamples: 0,
      hasNonZeroSample: false,
      stopping: false,
      finalizing: false,
      endTimer: null,
      turnError: null,
      screenTurn: null,
      panelReply: this.visiblePanelReply(),
      ...(pendingEditable !== undefined ? { targetEditable: pendingEditable } : {})
    }
    this.session = session

    this.showPresenter()
    if (options !== undefined) {
      this.options.presenter.startSession(session.id, { handsFree })
    } else {
      this.options.presenter.startSession(session.id)
    }
    this.emit('listening', null, null, undefined, { handsFree })
    this.options.mediaDuck?.onRecordingStart({ mode: 'agent' })
    this.beginScreen()

    const transcriber = this.options.getTranscriber()
    if (transcriber) {
      try {
        // Audio still streams into the ASR for low latency on release, but no
        // live hypothesis is shown: the notch waits for the final transcript.
        session.turn = transcriber.startTurn()
      } catch (error) {
        session.turnError = error instanceof Error ? error : new Error(String(error))
        console.error('[notch] could not start the speech stream', session.turnError)
      }
    }

    console.log(`[notch] start session=${session.id}`)
  }

  enterHandsFree(): void {
    if (this.disposed) return
    const session = this.session
    if (!session || session.stopping || session.finalizing) return
    session.handsFree = true
    this.emit('listening', null, null, undefined, {
      handsFree: true,
      skipSound: true
    })
  }

  notifyTimeLimitWarning(remainingSeconds: number): void {
    if (this.disposed) return
    this.options.presenter.sendTimeLimitWarning?.(remainingSeconds)
    if (this.lastState && this.session) {
      const state: NotchStatePayload = {
        ...this.lastState,
        remainingSeconds,
        at: this.options.now?.() ?? Date.now()
      }
      this.lastState = state
      this.options.presenter.update(state)
      this.options.onActivity?.({ ...state })
    }
  }

  notifyAutoEnded(): void {
    if (this.disposed) return
    this.options.presenter.sendAutoEnded?.()
  }

  pushAudio(samples: Float32Array, sampleRate: number): void {
    if (this.dictationCapture?.isCapturing) {
      if (this.options.dictationCoordinator) {
        this.options.dictationCoordinator.pushAudio(samples, sampleRate)
      } else {
        this.dictationCapture.push(samples, sampleRate)
      }
      return
    }

    const session = this.session
    if (!session || session.finalizing) return

    if (!(samples instanceof Float32Array) || samples.length === 0) return
    if (!Number.isFinite(sampleRate) || sampleRate <= 0) return
    if (session.totalSamples > 0 && session.sampleRate !== sampleRate) return
    session.sampleRate = sampleRate

    const limit = MAX_SESSION_SECONDS * session.sampleRate
    if (session.totalSamples + samples.length > limit) return

    session.totalSamples += samples.length
    if (samples.length > 0 && sampleRate > 0) {
      let sumSquares = 0
      for (let i = 0; i < samples.length; i += 1) {
        const sample = samples[i]!
        if (sample !== 0) session.hasNonZeroSample = true
        sumSquares += sample * sample
      }
      const rms = Math.sqrt(sumSquares / samples.length)
      const durationMs = (samples.length / sampleRate) * 1000
      this.options.screen?.recordAudioRms?.(rms, durationMs)
    }
    try {
      session.turn?.push(samples, session.sampleRate)
    } catch (error) {
      session.turnError = error instanceof Error ? error : new Error(String(error))
    }
  }

  stop(): void {
    const session = this.session
    if (!session || session.stopping || session.finalizing) return

    session.stopping = true
    if (session.handsFree) {
      this.options.presenter.stopSession({ handsFree: true })
    } else {
      this.options.presenter.stopSession()
    }
    this.emit('processing', null, 'Transcribing...', undefined, {
      handsFree: session.handsFree
    })
    this.options.mediaDuck?.onRecordingStop({ mode: 'agent' })
    this.finishScreen(session)
    console.log(`[notch] stop samples=${session.totalSamples} rate=${session.sampleRate}`)

    // The renderer flushes its final buffer and sends an explicit end event.
    // This timer is a fallback in case that event never arrives.
    session.endTimer = setTimeout(() => {
      session.endTimer = null
      void this.finalize(session)
    }, this.options.endFallbackMs ?? 700)
  }

  audioEnded(): void {
    const session = this.session
    if (!session || !session.stopping || session.finalizing) return
    if (session.endTimer) clearTimeout(session.endTimer)
    session.endTimer = null
    void this.finalize(session)
  }

  audioError(message: string): void {
    const reason = classifyMicError(message)
    if (this.isDictationActive()) {
      this.options.mediaDuck?.onRecordingCancel()
      void this.options.dictationCoordinator?.cancel({ skipSound: true })
      const pill = this.options.dictationCoordinator?.getPillController?.()
      if (typeof pill?.showMicNotice === 'function') {
        pill.showMicNotice(reason)
      } else {
        pill?.showError(getNotchMicFailureTitle(reason))
      }
      return
    }
    this.options.mediaDuck?.onRecordingCancel()
    const session = this.session
    if (!session) {
      this.clearEscapeHideTimer()
      this.clearHideTimer()
      this.clearFileResults()
      this.showPresenter()
      this.emit('error', null, getNotchMicFailureTitle(reason), 'error', {
        spoken: '',
        micFailureReason: reason
      })
      this.options.onTurnComplete?.()
      return
    }
    void this.failMicNotice(session, reason, false)
  }

  /**
   * The renderer reports when its speech queue starts and finishes. Hiding is
   * deferred until the whole answer has been spoken, so a long screen answer is
   * never cut off by the visibility timer.
   */
  setSpeechActive(active: boolean): void {
    if (this.disposed) return
    if (active && this.escapeHideTimer !== null) return
    this.speechActive = active
    this.options.presenter.setSpeechActive?.(active)
    this.options.mediaDuck?.onAgentSpeakingChanged(active)

    if (active) {
      this.clearSpeechSafety()
      this.speechSafetyTimer = setTimeout(() => {
        this.speechSafetyTimer = null
        this.speechActive = false
        this.options.presenter.setSpeechActive?.(false)
        this.options.mediaDuck?.onAgentSpeakingChanged(false)
        if (this.hideWhenSpeechEnds) {
          this.hideWhenSpeechEnds = false
          this.hideIfSpeechDone()
        }
      }, SPEECH_SAFETY_MS)
      return
    }

    this.clearSpeechSafety()
    if (!this.hideWhenSpeechEnds) return
    this.hideWhenSpeechEnds = false
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null
      this.hideIfSpeechDone()
    }, SPEECH_END_GRACE_MS)
  }

  /**
   * Cancels any active turn, speech, or pending state without calling
   * `presenter.hide()`, letting the renderer finish its collapse animation first.
   */
  cancelActiveWork(): void {
    this.pendingTargetEditable = undefined
    this.clearStagedState()
    this.clearActiveState({ cancelPresenterSession: false, logLabel: 'cancel-active' })
    this.options.onTurnComplete?.()
  }

  /** Global Escape handler: animates dismissal when visible or active, no-op when idle. */
  requestEscapeDismiss(): void {
    if (this.disposed) return
    if (this.isDictationActive()) {
      void this.cancelDictation({ skipSound: true })
    }
    if (!this.visible && !this.hasNotchActiveWork()) return
    if (this.escapeHideTimer !== null) return

    this.cancelActiveWork()
    if (this.options.presenter.dismissWithAnimation) {
      this.options.presenter.dismissWithAnimation()
      this.escapeHideTimer = setTimeout(() => {
        this.escapeHideTimer = null
        this.hidePresenter()
      }, ESCAPE_DISMISS_FALLBACK_MS)
    } else {
      this.hidePresenter()
    }
  }

  openTextComposerFromTap(): void {
    if (this.disposed) return
    this.clearEscapeHideTimer()
    this.selectionFromPress = false
    this.clearActiveState({
      cancelPresenterSession: true,
      cancelOptions: { skipSound: true },
      logLabel: 'open-composer'
    })
    this.showPresenter()
    this.emit('result', '', null, 'ok', { spoken: null })
    this.options.presenter.setKeyboardFocusable?.(true)
    this.options.presenter.focusInput?.()
  }

  startTyping(): void {
    if (this.disposed) return
    this.clearEscapeHideTimer()
    this.clearHideTimer()
    this.resetSpeechState()
    this.visible = true
    this.acting = false
    this.resetTurnSteps()
    this.selectedText = []
    this.selectionFromPress = false
    this.options.mediaDuck?.onRecordingCancel()
    if (this.session !== null) {
      const session = this.session
      this.session = null
      this.clearSessionTimers(session)
      session.turn?.cancel()
      this.cancelScreen()
      this.options.presenter.stopSession()
      this.options.onTurnComplete?.()
      console.log(`[notch] startTyping session=${session.id}`)
    }
  }

  async submitText(text: string): Promise<void> {
    if (this.disposed) return

    const trimmed = text.trim()
    if (!trimmed) return

    const panelReply = this.visiblePanelReply()
    this.submissionGeneration += 1
    const generation = this.submissionGeneration
    const targetEditable = this.resolveTurnTargetEditable(null)
    this.pendingTargetEditable = undefined

    this.clearEscapeHideTimer()
    this.clearHideTimer()
    this.resetSpeechState()
    this.clearFileResults()
    this.decision = null
    this.gestureShotThumbs = null
    if (this.stagedDraft?.status === 'editing') {
      this.stagedDraft = { ...this.stagedDraft, status: 'updating' }
    }

    if (this.session !== null) {
      const session = this.session
      this.session = null
      this.clearSessionTimers(session)
      session.turn?.cancel()
      this.cancelScreen()
      this.options.presenter.stopSession()
      this.options.mediaDuck?.onRecordingCancel()
      this.options.onTurnComplete?.()
    }

    this.options.mediaDuck?.onTypedAgentTurnStart()
    this.showPresenter()
    this.lastTranscript = trimmed
    this.acting = true
    this.resetTurnSteps()
    this.cancelEarlySpeech()
    this.emit('acting', trimmed, 'Working on it…')

    const ctx: ActionTurnContext = {
      source: 'typed',
      rawTranscript: trimmed,
      displayTranscript: trimmed,
      isCurrent: () => !this.disposed && generation === this.submissionGeneration,
      completeSession: () => {
        this.lastTranscript = trimmed
      },
      fail: async (message: string, spoken: string | null = null) => {
        if (this.disposed || generation !== this.submissionGeneration) return
        this.clearFileResults()
        this.decision = null
        this.cancelScreen()
        this.revertUpdatingStagedDraft()
        const spokenOut = spoken || message
        this.resetTurnSteps()
        const speechStreamId = this.settleTurnSpeechStreamId(spokenOut)
        this.emit('error', trimmed, message, 'error', {
          spoken: spokenOut,
          ...(speechStreamId ? { speechStreamId } : {})
        })
        console.log(`[notch] error phase=error chars=${message.length}`)
        this.scheduleHide(this.options.errorVisibleMs ?? 3_500)
        this.options.onTurnComplete?.()
        this.options.mediaDuck?.onAgentTurnSettled()
      }
    }

    try {
      const actOptions: ActOptions = {
        ...(panelReply && !this.selectedText.length ? { panelReply } : {}),
        selectedText: this.selectedText[0] ?? null,
        ...(targetEditable !== undefined ? { targetEditable } : {})
      }
      const response: ActionResponse = await this.options.actionClient.act(trimmed, actOptions)
      if (!ctx.isCurrent()) return
      await this.handleActionResponse(ctx, response)
    } catch (error) {
      if (!ctx.isCurrent()) return
      await ctx.fail(toFriendlyError(errorMessage(error)))
    } finally {
      if (generation === this.submissionGeneration) {
        this.acting = false
      }
    }
  }

  restoreHistory(prompt: string, reply: string): void {
    if (this.disposed) return
    this.clearEscapeHideTimer()
    this.pendingTargetEditable = undefined
    this.clearStagedState()
    this.clearActiveState({ cancelPresenterSession: false, logLabel: 'restoreHistory' })
    // Replaying old history must not keep a chip from an earlier turn.
    this.selectedText = []
    this.selectionFromPress = false
    this.showPresenter()
    this.lastTranscript = prompt
    this.emit('result', prompt, reply, 'ok', { spoken: null })
    this.showingAnswer = true
  }

  cancel(options?: { skipSound?: boolean; preserveSelectedText?: boolean }): void {
    if (!options?.preserveSelectedText) {
      this.selectedText = []
      this.selectionFromPress = false
      this.pendingTargetEditable = undefined
    }
    this.clearStagedState()
    this.clearActiveState({
      cancelPresenterSession: true,
      ...(options?.skipSound !== undefined
        ? { cancelOptions: { skipSound: options.skipSound } }
        : {}),
      logLabel: 'cancel'
    })
    this.hidePresenter()
    this.options.onTurnComplete?.()
  }

  dispose(): void {
    this.disposed = true
    this.pendingTargetEditable = undefined
    this.clearStagedState()
    this.clearActiveState({ cancelPresenterSession: false })
    this.hidePresenter({ forceHide: true })
  }

  /**
   * Open a row from the current set. The id is resolved through the main-only
   * allowlist, re-checked against the filesystem, and never trusted as a path.
   */
  async openResult(id: number): Promise<NotchOpenResult> {
    const entry = this.fileResultsShown ? this.resultPaths.get(id) : undefined
    if (!entry) return { ok: false, message: 'That file is no longer available.' }

    const name = basename(entry.path)
    try {
      const exists =
        entry.kind === 'folder'
          ? this.options.fileService.isDirectory?.(entry.path) === true
          : this.options.fileService.isRegularFile(entry.path)
      if (!exists) {
        return {
          ok: false,
          message: `Couldn't find "${name}". It may have moved or been deleted.`
        }
      }

      const result =
        entry.kind === 'file' && isRiskyFile(entry.path)
          ? await this.options.fileService.reveal(entry.path)
          : await this.options.fileService.open(entry.path)

      if (!result.ok) {
        return { ok: false, message: result.message?.trim() || `Couldn't open "${name}".` }
      }

      this.dismissResults()
      return { ok: true }
    } catch (error) {
      return { ok: false, message: `Couldn't open "${name}": ${errorMessage(error)}` }
    }
  }

  /**
   * Drill into a folder row from the active result view without exposing raw
   * paths to the renderer. Keeps `folderPaths` and prior `resultPaths` intact
   * for the active session so renderer back navigation + Open Folder still resolve.
   */
  async browseFolder(id: number): Promise<NotchBrowseFolderResult> {
    const entry = this.fileResultsShown ? this.resultPaths.get(id) : undefined
    if (!entry || entry.kind !== 'folder') {
      return { ok: false, message: 'That folder is no longer available.' }
    }
    if (typeof this.options.fileService.listFolder !== 'function') {
      return { ok: false, message: 'Folder browsing is not available.' }
    }

    const folderName = basename(entry.path) || entry.path
    if (this.options.fileService.isDirectory && !this.options.fileService.isDirectory(entry.path)) {
      return {
        ok: false,
        message: `Couldn't find "${folderName}". It may have moved or been deleted.`
      }
    }

    const preAwaitRevision = this.fileResultsRevision
    let listed: { path: string; totalCount: number; entries: FileCandidate[] }
    try {
      listed = await this.options.fileService.listFolder(entry.path)
    } catch (error) {
      return { ok: false, message: `Couldn't open "${folderName}": ${errorMessage(error)}` }
    }

    if (
      this.disposed ||
      !this.fileResultsShown ||
      this.fileResultsRevision !== preAwaitRevision
    ) {
      return { ok: false, message: 'Folder view is no longer active.' }
    }

    this.fileResultsRevision += 1
    const revision = this.fileResultsRevision
    const built = this.registerAndBuildFileResults(listed.entries, {
      folder: listed.path,
      totalCount: listed.totalCount
    })
    this.activeFolderId = built.meta.folderId

    if (this.lastState) {
      this.lastState = {
        ...this.lastState,
        results: built.results,
        resultsLabel: built.label,
        resultsMeta: built.meta,
        spoken: null,
        skipSound: true,
        at: this.options.now?.() ?? Date.now()
      }
    }

    this.scheduleHide(
      this.options.fileResultsVisibleMs ?? FILE_RESULTS_SAFETY_MS,
      () => this.clearFileResults()
    )

    if (built.entries.length > 0) {
      void this.enrichFileResultThumbnails(revision, built.results, built.entries)
    }

    return {
      ok: true,
      results: built.results,
      resultsLabel: built.label,
      resultsMeta: built.meta
    }
  }

  /**
   * Open the active or historical folder in OS Explorer/Finder by opaque
   * `folderId`, validating against `folderPaths` while results are shown.
   */
  async openFolder(folderId?: number | null): Promise<NotchOpenResult> {
    const resolvedId = folderId === undefined ? this.activeFolderId : folderId
    const folderPath =
      this.fileResultsShown && typeof resolvedId === 'number'
        ? this.folderPaths.get(resolvedId)
        : undefined
    if (!folderPath) {
      return { ok: false, message: 'That folder is no longer available.' }
    }

    const name = basename(folderPath) || folderPath
    try {
      if (this.options.fileService.isDirectory && !this.options.fileService.isDirectory(folderPath)) {
        return {
          ok: false,
          message: `Couldn't find "${name}". It may have moved or been deleted.`
        }
      }
      const result = await this.options.fileService.open(folderPath)
      if (!result.ok) {
        return { ok: false, message: result.message?.trim() || `Couldn't open "${name}".` }
      }
      this.dismissResults()
      return { ok: true }
    } catch (error) {
      return { ok: false, message: `Couldn't open "${name}": ${errorMessage(error)}` }
    }
  }

  /** Open the native right-click menu for a row id in the current allowlist. */
  showContextMenu(id: number): void {
    const entry = this.fileResultsShown ? this.resultPaths.get(id) : undefined
    if (!entry) return
    this.options.fileService.showContextMenu?.(entry.path, entry.kind, async () => {
      await this.openResult(id)
    })
  }

  /** The X button: drop the allowlist and leave the screen immediately. */
  dismissResults(): void {
    this.clearEscapeHideTimer()
    this.resetTurnSteps()
    this.gestureShotThumbs = null
    if (this.hasStagedCard()) {
      this.hidePresenter()
      return
    }
    if (this.hasActiveWork()) {
      this.cancelActiveWork()
    }
    this.hidePresenter()
  }

  /**
   * Apply the user's choice on a write card. Only the plan id crosses back to
   * the backend; the card's path is display-only. A bad choice for the card is
   * ignored rather than guessed.
   */
  async decide(
    action: NotchDecisionAction,
    edits?: Record<string, unknown>
  ): Promise<void> {
    const decision = this.decision
    if (!decision || decision.busy) return
    if (decision.kind === 'confirm' && action === 'undo') return
    if (decision.kind === 'undo' && action !== 'undo') return

    decision.busy = true
    this.clearHideTimer()
    this.emit('result', this.lastTranscript || null, decision.message, 'pending', {
      decision: this.decisionPayload(decision, true)
    })

    try {
      const response =
        action === 'undo'
          ? await this.options.actionClient.undo(decision.planId)
          : await this.options.actionClient.confirm(
              decision.planId,
              action === 'confirm',
              action === 'confirm' ? edits : undefined
            )

      if (this.decision !== decision) return
      this.decision = null
      if (response.status === 'error') {
        const spokenOut = response.spokenResponse || response.message
        const speechStreamId = this.settleTurnSpeechStreamId(spokenOut)
        this.emit('error', this.lastTranscript || null, response.message, 'error', {
          spoken: spokenOut,
          ...(speechStreamId ? { speechStreamId } : {})
        })
        this.scheduleHide(this.options.errorVisibleMs ?? 3_500)
        return
      }
      // Explicit null keeps staged content silent. Older replies omit speech.
      const spokenOut =
        response.spokenResponse === null ? null : response.spokenResponse || response.message
      const speechStreamId = this.settleTurnSpeechStreamId(spokenOut)
      this.emit('result', this.lastTranscript || null, response.message, response.status, {
        spoken: spokenOut,
        ...(speechStreamId ? { speechStreamId } : {})
      })
      this.scheduleHide(this.options.resultVisibleMs ?? 2_000)
    } catch (error) {
      if (this.decision !== decision) return
      this.decision = null
      const errorMsg = action === 'undo'
        ? toFriendlyError(errorMessage(error))
        : confirmationError(action === 'confirm', errorMessage(error))
      const speechStreamId = this.settleTurnSpeechStreamId(errorMsg)
      this.emit('error', this.lastTranscript || null, errorMsg, 'error', {
        spoken: errorMsg,
        ...(speechStreamId ? { speechStreamId } : {})
      })
      this.scheduleHide(this.options.errorVisibleMs ?? 3_500)
    }
    console.log(`[notch] decide action=${action} plan=${decision.planId}`)
  }

  private decisionPayload(decision: PendingDecision, busy: boolean): NotchDecision {
    return {
      kind: decision.kind,
      planId: decision.planId,
      target: decision.target,
      busy
    }
  }

  private pendingDecision(response: {
    status: string
    planId?: string | null
    target?: string | null
    canUndo?: boolean | null
    requiresConfirmation?: boolean | null
    message: string
  }): PendingDecision | null {
    const planId = response.planId
    if (typeof planId !== 'string' || !planId) return null
    const target = typeof response.target === 'string' && response.target ? response.target : null

    if (response.status === 'pending' && response.requiresConfirmation) {
      return { kind: 'confirm', planId, target, message: response.message }
    }
    if (response.status === 'ok' && response.canUndo) {
      return { kind: 'undo', planId, target, message: response.message }
    }
    return null
  }

  /**
   * Polish the final transcript for the notch display only. The agent receives
   * raw phrasing with deterministic spellings and shortcuts applied (no LLM
   * rewrite). A missing or failing LLM client degrades to the rule pass, which
   * itself falls back to the raw text rather than blocking the turn.
   */
  private async polishForDisplay(raw: string): Promise<string> {
    if (!raw.trim()) return raw

    const settings = this.options.getDictationSettings?.()
    const style = settings?.polishStyle ?? DEFAULT_POLISH_STYLE
    const dictionary = settings?.spellingEntries
    const shortcuts = settings ? shortcutsFor(settings.replacementEntries) : undefined
    let draft = raw

    if (style !== 'none' && this.options.polishLlm) {
      try {
        const candidate = await this.options.polishLlm.polish({
          text: raw,
          contextType: 'other',
          style,
          ...(dictionary ? { dictionary } : {}),
          ...(settings ? { replacements: settings.replacementEntries } : {})
        })
        if (candidate && candidate.trim()) draft = candidate
      } catch {
        // Keep the raw text; the rule layer below still runs.
      }
    }

    const polished = polishTranscript(draft, {
      style,
      ...(dictionary ? { dictionary } : {}),
      ...(shortcuts ? { shortcuts } : {})
    })
    return polished.trim() ? polished : raw
  }

  private async finalize(session: ActiveSession): Promise<void> {
    if (this.session !== session || session.finalizing) return
    session.finalizing = true
    session.stopping = true
    if (session.endTimer) clearTimeout(session.endTimer)
    session.endTimer = null

    const turn = session.turn
    const silentAudio =
      session.totalSamples === 0 ||
      (!session.hasNonZeroSample && session.totalSamples >= SILENT_SIGNAL_MIN_SAMPLES)
    let transcription: Promise<string> | null = null
    if (turn && !silentAudio && !session.turnError) {
      // Kick off local transcription before waiting for the screen turn so the
      // ASR finish and the screenshot/composite pass overlap instead of adding
      // their latencies. The catch keeps an abandoned session from surfacing an
      // unhandled rejection; awaiting the promise below still observes it.
      transcription = Promise.resolve()
        .then(() => turn.finish())
        .then((result) => normalizeTranscript(result.text))
      void transcription.catch(() => undefined)
    }

    // The overlay finish already started on release, so capture/compositing
    // overlaps the local transcription finish instead of adding a serial delay.
    const screenTurn = await this.awaitScreenTurn(session)
    if (this.session !== session) return

    const marked = screenTurn?.marked === true

    if (!marked) {
      if (session.turnError) {
        await this.fail(session, `Transcription failed: ${errorMessage(session.turnError)}`)
        return
      }
      if (!turn) {
        await this.fail(session, 'Speech recognition is not ready yet.')
        return
      }
      if (silentAudio) {
        await this.failMicNotice(session, 'no-signal')
        return
      }
    }

    // A marked turn with no usable transcript still closes the ASR socket.
    if (!transcription) turn?.cancel()

    let transcript = ''
    if (transcription) {
      try {
        transcript = await transcription
        if (this.session !== session) return
      } catch (error) {
        if (!marked) {
          await this.fail(session, `Transcription failed: ${errorMessage(error)}`)
          return
        }
        // A drawn circle is a complete request even when the mic or ASR failed.
        console.log('[notch] continuing with the screen after a transcription failure')
      }
    }

    if (this.session !== session) return
    if (!transcript.trim() && !marked) {
      if (session.handsFree) {
        this.cancel({ skipSound: true })
        return
      }
      await this.failMicNotice(session, 'no-signal')
      return
    }

    console.log(`[notch] final chars=${transcript.length}`)
    const toggles = this.currentActionToggles()
    const rawGestureShots = screenTurn?.gestureShots ?? []

    // Apply deterministic spellings and shortcut expansions without LLM
    // rewriting so the agent stays on raw phrasing.
    const settings = this.options.getDictationSettings?.()
    const dictionary = settings?.spellingEntries
    const shortcuts = settings ? shortcutsFor(settings.replacementEntries) : undefined
    const normalized = polishTranscript(transcript, {
      style: 'none',
      ...(dictionary ? { dictionary } : {}),
      ...(shortcuts ? { shortcuts } : {})
    })
    const normalizedTranscript = normalized.trim() ? normalized : transcript

    // Display polish for the notch only. The action client receives normalizedTranscript.
    let displayTranscript = await this.polishForDisplay(transcript)
    if (this.session !== session) return

    let actionTranscript = normalizedTranscript
    let turnShots: ActTurnShot[] | undefined
    let images: ActTurnImage[] | undefined

    if (rawGestureShots.length > 0) {
      const speech = screenTurn?.speech ?? {
        startedAtMs: 0,
        endedAtMs: 0,
        totalVoicedMs: 0
      }
      actionTranscript = insertGestureMarkers(normalizedTranscript, rawGestureShots, speech)
      displayTranscript =
        displayTranscript === normalizedTranscript
          ? actionTranscript
          : migrateGestureMarkers(actionTranscript, displayTranscript)
      const thumbs: Record<number, string> = {}
      for (const shot of rawGestureShots) {
        thumbs[shot.badge] = shot.thumbDataUrl
      }
      this.gestureShotThumbs = Object.keys(thumbs).length > 0 ? thumbs : null
      turnShots = rawGestureShots.map((shot) => ({
        badge: shot.badge,
        appName: shot.appName,
        windowTitle: shot.windowTitle,
        dataBase64: Buffer.from(shot.data).toString('base64'),
        thumbDataUrl: shot.thumbDataUrl,
        voicedMsAtCapture: shot.voicedMsAtCapture,
        capturedAtMs: shot.capturedAtMs
      }))
    }

    if (toggles.insertText && (marked || rawGestureShots.length > 0)) {
      const collectedImages: ActTurnImage[] = [
        ...(marked && screenTurn?.frame
          ? [{ imageBase64: screenTurn.frame.imageBase64, mimeType: screenTurn.frame.mimeType }]
          : []),
        ...rawGestureShots.map((shot) => ({
          imageBase64: Buffer.from(shot.data).toString('base64'),
          mimeType: 'image/jpeg',
          label: `gesture-screenshot-${shot.badge}.jpg`
        }))
      ]
      if (collectedImages.length > 0) {
        images = collectedImages
      }
    }

    const voiceCtx: ActionTurnContext = {
      source: 'voice',
      rawTranscript: normalizedTranscript,
      displayTranscript,
      isCurrent: () => !this.disposed && this.session === session,
      completeSession: () => {
        this.session = null
        this.lastTranscript = displayTranscript
      },
      fail: async (message: string, spoken: string | null = null) => {
        await this.fail(session, message, displayTranscript || null, spoken)
      }
    }

    if (marked) {
      if (
        rawGestureShots.length === 0 &&
        (!this.selectedText.length || !normalizedTranscript.trim()) &&
        !isPointingPromptOrDraftIntent(normalizedTranscript, toggles)
      ) {
        if (!toggles.insertText) {
          await this.fail(session, SCREEN_ACTION_DISABLED_MESSAGE, displayTranscript || null)
          return
        }
        await this.finishMarkedScreen(voiceCtx, screenTurn)
        return
      }
    } else if (
      toggles.insertText &&
      this.options.screen &&
      rawGestureShots.length === 0 &&
      !this.selectedText.length &&
      !session.panelReply &&
      isScreenQuestion(normalizedTranscript)
    ) {
      await this.captureAndAskScreen(voiceCtx)
      return
    }

    this.acting = true
    this.resetTurnSteps()
    this.cancelEarlySpeech()
    this.emit('acting', displayTranscript, 'Working on it…')
    const targetEditable = this.resolveTurnTargetEditable(session)

    try {
      const actOptions: ActOptions = {
        ...(session.panelReply && !this.selectedText.length && !marked && !rawGestureShots.length
          ? { panelReply: session.panelReply }
          : {}),
        selectedText: this.selectedText[0] ?? null,
        ...(targetEditable !== undefined ? { targetEditable } : {}),
        ...(turnShots && turnShots.length > 0 ? { turnShots } : {}),
        ...(images && images.length > 0 ? { images } : {})
      }
      const response: ActionResponse = await this.options.actionClient.act(
        actionTranscript,
        actOptions
      )
      if (!voiceCtx.isCurrent()) return
      await this.handleActionResponse(voiceCtx, response, screenTurn)
    } catch (error) {
      if (!voiceCtx.isCurrent()) return
      await this.fail(session, toFriendlyError(errorMessage(error)), displayTranscript)
    } finally {
      if (voiceCtx.isCurrent() || this.session === null) {
        this.acting = false
      }
    }
  }

  private clearStagedCardsBeforeResult(options?: {
    keepDraft?: boolean
    keepPrompt?: boolean
  }): void {
    if (!options?.keepDraft && this.stagedDraft !== null) {
      this.stagedDraft = null
      this.options.onClearStagedDraft?.()
    }
    if (!options?.keepPrompt && this.stagedPrompt !== null) {
      this.stagedPrompt = null
      this.options.onClearStagedPrompt?.()
    }
  }

  private async handleActionResponse(
    ctx: ActionTurnContext,
    response: ActionResponse,
    screenTurn?: ScreenTurn | null
  ): Promise<void> {
    // The turn settled its progress tags; the result state never shows them.
    this.resetTurnSteps()
    console.log(
      ctx.source === 'typed'
        ? `[notch] action (submitted text) status=${response.status} action=${response.action} dryRun=${response.dryRun ?? false}`
        : `[notch] action status=${response.status} action=${response.action} dryRun=${response.dryRun ?? false}`
    )

    if (response.text && response.action === 'type') {
      await this.options.paste.paste(response.text)
      if (!ctx.isCurrent()) return
    }

    if (response.status === 'error') {
      await ctx.fail(response.message, response.spokenResponse || null)
      return
    }

    if (response.text && response.action === 'edit_text') {
      try {
        await this.options.paste.paste(response.text)
        if (!ctx.isCurrent()) return
      } catch {
        if (!ctx.isCurrent()) return
        await ctx.fail(REPLACE_SELECTION_FAILED)
        return
      }
    }

    if (response.action === 'look_at_screen') {
      if (!this.currentActionToggles().insertText) {
        await ctx.fail(SCREEN_ACTION_DISABLED_MESSAGE)
        return
      }
      if (screenTurn?.marked) {
        await this.finishMarkedScreen(ctx, screenTurn)
      } else {
        await this.captureAndAskScreen(ctx)
      }
      return
    }

    if (response.action === 'create_prompt' && response.promptId && typeof response.prompt === 'string') {
      this.clearStagedCardsBeforeResult({ keepPrompt: true })
      this.stagedPrompt = {
        promptId: response.promptId,
        text: response.prompt,
        shots: Array.isArray(response.shots)
          ? response.shots.map((shot) => ({ ...shot }))
          : []
      }
      ctx.completeSession()
      this.decision = null
      this.cancelEarlySpeech()
      this.emit('result', ctx.displayTranscript, null, response.status, {
        spoken: null,
        skipSound: true
      })
      console.log('[notch] result phase=result stagedPrompt=true')
      this.options.onTurnComplete?.()
      this.options.mediaDuck?.onAgentTurnSettled()
      return
    }

    if (response.action === 'draft_reply' && response.draftId && typeof response.text === 'string') {
      this.clearStagedCardsBeforeResult({ keepDraft: true })
      this.stagedDraft = {
        draftId: response.draftId,
        text: response.text,
        status: 'editing'
      }
      ctx.completeSession()
      this.decision = null
      this.cancelEarlySpeech()
      this.emit('result', ctx.displayTranscript, null, response.status, {
        spoken: null,
        skipSound: true
      })
      console.log('[notch] result phase=result stagedDraft=true')
      this.options.onTurnComplete?.()
      this.options.mediaDuck?.onAgentTurnSettled()
      return
    }

    const fileResults = Array.isArray(response.results)
      ? this.buildFileResults(response.results, {
          folder: response.folder ?? null,
          totalCount: response.totalCount ?? null
        })
      : null
    const decision = this.pendingDecision(response)

    this.clearStagedCardsBeforeResult()

    // A pasted edit is spoken, not printed: the rewritten selection is the
    // answer, and VoiceOS shows only the chip and the hint beneath it.
    const pastedEdit = response.action === 'edit_text' && Boolean(response.text)
    ctx.completeSession()
    this.decision = decision
    const spoken =
      response.spokenResponse === null ? null : response.spokenResponse || response.message
    const speechStreamId = this.settleTurnSpeechStreamId(spoken)
    this.emit('result', ctx.displayTranscript, pastedEdit ? null : response.message, response.status, {
      spoken,
      ...(speechStreamId ? { speechStreamId } : {}),
      card: response.card ?? null,
      results: fileResults?.results ?? null,
      resultsLabel: fileResults?.label ?? null,
      resultsMeta: fileResults?.meta ?? null,
      decision: decision ? this.decisionPayload(decision, false) : null
    })
    if (fileResults && fileResults.entries.length > 0) {
      void this.enrichFileResultThumbnails(
        fileResults.revision,
        fileResults.results,
        fileResults.entries
      )
    }
    this.showingAnswer = response.action === 'answer'
    console.log(
      `[notch] result phase=result status=${response.status} results=${fileResults?.results.length ?? 0} decision=${decision?.kind ?? 'none'}`
    )
    this.options.onTurnComplete?.()
    this.options.mediaDuck?.onAgentTurnSettled()

    if (decision) {
      // A write card waits for the user to choose, dismiss, or start a new turn.
      return
    }

    if (fileResults) {
      // File results stay until a click, dismiss, new turn, cancel, or the
      // long safety timeout. Two seconds is far too short to choose a row.
      this.scheduleHide(this.options.fileResultsVisibleMs ?? FILE_RESULTS_SAFETY_MS, () =>
        this.clearFileResults()
      )
    } else if (response.card) {
      // A rich card stays long enough to read. An email list is row-based
      // like file results, so it gets the same long safety timeout instead of
      // the short one used by self-contained cards such as the weather card.
      const kind = typeof response.card['kind'] === 'string' ? response.card['kind'] : ''
      this.scheduleHide(
        kind === 'email_list'
          ? this.options.fileResultsVisibleMs ?? FILE_RESULTS_SAFETY_MS
          : this.options.resultVisibleMs ?? 6_000
      )
    } else {
      this.scheduleHide(this.options.resultVisibleMs ?? 2_000)
    }
  }

  private visiblePanelReply(): string | undefined {
    if (!this.visible || !this.showingAnswer) return undefined
    if (this.lastState?.phase !== 'result' || this.lastState.status !== 'ok') return undefined
    return this.lastState.message?.trim().slice(0, 4000) || undefined
  }

  private async withScreenTimeout<T>(
    work: Promise<T>,
    session?: ActiveSession,
    timeoutMs = 3_000
  ): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('Screen capture timed out'))
        if (session && this.session === session) this.cancelScreen()
      }, timeoutMs)
    })
    try {
      return await Promise.race([work, timeout])
    } finally {
      clearTimeout(timer)
    }
  }

  private async awaitScreenTurn(session: ActiveSession): Promise<ScreenTurn | null> {
    if (!session.screenTurn) return null
    try {
      const timeoutMs = this.options.screen?.hasDrawing?.() ? 8_000 : 3_000
      return await this.withScreenTimeout(session.screenTurn, session, timeoutMs)
    } catch (error) {
      return { marked: false, frame: null, error: errorMessage(error) }
    }
  }

  private async finishMarkedScreen(
    ctx: ActionTurnContext,
    screenTurn: ScreenTurn | null
  ): Promise<void> {
    if (screenTurn?.gestureShots?.length && !this.gestureShotThumbs) {
      const thumbs: Record<number, string> = {}
      for (const shot of screenTurn.gestureShots) {
        thumbs[shot.badge] = shot.thumbDataUrl
      }
      if (Object.keys(thumbs).length > 0) {
        this.gestureShotThumbs = thumbs
      }
    }
    const frame = screenTurn?.frame
    if (!frame) {
      const detail = screenTurn?.error
        ? `Couldn't read your screen: ${screenTurn.error}`
        : "Couldn't read your screen. Try again."
      await ctx.fail(detail)
      return
    }

    const question = ctx.rawTranscript.trim() || DEFAULT_SCREEN_QUESTION
    await this.askScreen(ctx, {
      question,
      imageBase64: frame.imageBase64,
      marked: true
    })
  }

  private async captureAndAskScreen(ctx: ActionTurnContext): Promise<void> {
    const screen = this.options.screen
    if (!screen) {
      await ctx.fail('Screen reading is not available.')
      return
    }

    let frame: ScreenFrame
    try {
      frame = await this.withScreenTimeout(screen.capture())
    } catch (error) {
      await ctx.fail(`Couldn't read your screen: ${errorMessage(error)}`)
      return
    }
    if (!ctx.isCurrent()) return

    const question = ctx.rawTranscript.trim() || DEFAULT_SCREEN_QUESTION
    await this.askScreen(ctx, {
      question,
      imageBase64: frame.imageBase64,
      marked: false
    })
  }

  private async askScreen(ctx: ActionTurnContext, input: ScreenAskInput): Promise<void> {
    if (!ctx.isCurrent()) return
    const promptForDisplay = ctx.displayTranscript.trim() || DEFAULT_SCREEN_QUESTION
    this.acting = true
    this.resetTurnSteps()
    this.cancelEarlySpeech()
    this.emit('acting', promptForDisplay, 'Reading your screen…')

    try {
      const response = await this.options.actionClient.askScreen(input)
      if (!ctx.isCurrent()) return

      const answer = typeof response.answer === 'string' ? response.answer.trim() : ''
      if (!answer) {
        await ctx.fail('The screen answer came back empty. Try again.')
        return
      }

      this.clearStagedCardsBeforeResult()
      ctx.completeSession()
      this.lastTranscript = promptForDisplay
      this.decision = null
      const spoken = response.spokenResponse === undefined ? answer : response.spokenResponse
      const speechStreamId = this.settleTurnSpeechStreamId(spoken)
      this.emit('result', promptForDisplay, answer, 'ok', {
        spoken,
        ...(speechStreamId ? { speechStreamId } : {})
      })
      this.showingAnswer = true
      console.log(`[notch] result phase=result screen=true chars=${answer.length}`)
      this.options.onTurnComplete?.()
      this.options.mediaDuck?.onAgentTurnSettled()
      this.scheduleHide(
        this.options.screenResultVisibleMs ?? DEFAULT_SCREEN_RESULT_VISIBLE_MS
      )
    } catch (error) {
      if (!ctx.isCurrent()) return
      await ctx.fail(errorMessage(error))
    } finally {
      if (ctx.isCurrent() || this.session === null) {
        this.acting = false
      }
    }
  }

  private beginScreen(): void {
    try {
      this.options.screen?.begin()
    } catch (error) {
      console.error('[notch] could not start the screen overlay', error)
    }
  }

  private finishScreen(session: ActiveSession): void {
    const screen = this.options.screen
    if (!screen) return
    try {
      // The controller may abandon this session (Escape, mic error) before
      // finalize awaits the turn, so always attach a resolver here.
      session.screenTurn = screen.finish().catch((error: unknown) => ({
        marked: false,
        frame: null,
        error: errorMessage(error)
      }))
    } catch (error) {
      session.screenTurn = Promise.resolve({
        marked: false,
        frame: null,
        error: errorMessage(error)
      })
    }
  }

  private cancelScreen(): void {
    try {
      this.options.screen?.cancel()
    } catch (error) {
      console.error('[notch] could not cancel the screen overlay', error)
    }
  }

  private buildFileResults(
    raw: unknown[],
    options?: { folder?: string | null; totalCount?: number | null }
  ): {
    revision: number
    results: NotchFileResult[]
    label: string
    meta: NotchFileResultsMeta
    entries: Array<{ id: number; path: string; kind: NotchFileKind }>
  } {
    this.clearFileResults()
    this.fileResultsShown = true
    this.fileResultsRevision += 1
    const revision = this.fileResultsRevision
    const built = this.registerAndBuildFileResults(raw, options)
    this.activeFolderId = built.meta.folderId
    return { revision, ...built }
  }

  private registerFolderPath(folderPath: string): number {
    for (const [existingId, existingPath] of this.folderPaths.entries()) {
      if (existingPath === folderPath) {
        return existingId
      }
    }
    const id = this.nextFolderId++
    this.folderPaths.set(id, folderPath)
    return id
  }

  private registerAndBuildFileResults(
    raw: unknown[],
    options?: { folder?: string | null; totalCount?: number | null }
  ): {
    results: NotchFileResult[]
    label: string
    meta: NotchFileResultsMeta
    entries: Array<{ id: number; path: string; kind: NotchFileKind }>
  } {
    const valid: Array<{ candidate: FileCandidate; kind: NotchFileKind }> = []
    for (const item of raw) {
      const candidate = normalizeFileCandidate(item)
      if (!candidate) continue

      const isRegFile = this.options.fileService.isRegularFile(candidate.path)
      const isDir = this.options.fileService.isDirectory?.(candidate.path) === true

      if (candidate.kind === 'folder') {
        if (!isDir) continue
        valid.push({ candidate, kind: 'folder' })
      } else if (candidate.kind === 'file') {
        if (!isRegFile) continue
        valid.push({ candidate, kind: 'file' })
      } else if (isRegFile) {
        valid.push({ candidate, kind: 'file' })
      } else if (isDir) {
        valid.push({ candidate, kind: 'folder' })
      }
    }

    const entries: Array<{ id: number; path: string; kind: NotchFileKind }> = []
    const results = valid.map(({ candidate, kind }): NotchFileResult => {
      const id = this.nextResultId++
      this.resultPaths.set(id, { path: candidate.path, kind })
      entries.push({ id, path: candidate.path, kind })
      const extension =
        kind === 'folder'
          ? null
          : candidate.extension !== undefined
            ? candidate.extension
            : extname(candidate.name).toLowerCase() || null
      return {
        id,
        name: candidate.name,
        kind,
        extension,
        sizeBytes: kind === 'folder' ? null : candidate.sizeBytes,
        modified: candidate.modified,
        thumbnail: null
      }
    })

    const explicitFolder =
      typeof options?.folder === 'string' && isAbsolute(options.folder)
        ? options.folder
        : null
    let folderPath: string | null = explicitFolder
    let folderName: string | null = explicitFolder
      ? basename(explicitFolder) || explicitFolder
      : null

    if (!folderPath && valid.length > 0) {
      const parents = new Set(valid.map(({ candidate }) => dirname(candidate.path)))
      if (parents.size === 1) {
        const onlyParent = [...parents][0]!
        const derivedName = basename(onlyParent)
        if (derivedName) {
          folderPath = onlyParent
          folderName = derivedName
        }
      }
    }

    const folderId = folderPath ? this.registerFolderPath(folderPath) : null
    const shown = results.length
    const totalCount =
      typeof options?.totalCount === 'number' &&
      Number.isFinite(options.totalCount) &&
      options.totalCount >= shown
        ? Math.trunc(options.totalCount)
        : shown
    const label = formatResultsLabel(folderName, shown, totalCount)
    const meta: NotchFileResultsMeta = { folderName, folderId, totalCount }
    return { results, label, meta, entries }
  }

  private async enrichFileResultThumbnails(
    revision: number,
    results: NotchFileResult[],
    entries: Array<{ id: number; path: string; kind: NotchFileKind }>
  ): Promise<void> {
    if (typeof this.options.fileService.getThumbnail !== 'function' || entries.length === 0) {
      return
    }

    const thumbs = new Map<number, string | null>()
    let nextIndex = 0
    const workerCount = Math.min(THUMBNAIL_CONCURRENCY, entries.length)

    await Promise.all(
      Array.from({ length: workerCount }, async () => {
        while (nextIndex < entries.length) {
          if (this.disposed || !this.fileResultsShown || this.fileResultsRevision !== revision) {
            return
          }
          const current = entries[nextIndex++]!
          let thumb: string | null = null
          try {
            thumb = (await this.options.fileService.getThumbnail?.(current.path, current.kind)) ?? null
          } catch {
            thumb = null
          }
          if (this.disposed || !this.fileResultsShown || this.fileResultsRevision !== revision) {
            return
          }
          thumbs.set(current.id, thumb)
        }
      })
    )

    if (this.disposed || !this.fileResultsShown || this.fileResultsRevision !== revision) {
      return
    }

    let anyUpdated = false
    const enrichedResults = results.map((row) => {
      const thumb = thumbs.get(row.id) ?? null
      if (thumb !== null && thumb !== row.thumbnail) {
        anyUpdated = true
      }
      return thumb !== null ? { ...row, thumbnail: thumb } : row
    })
    if (!anyUpdated || !this.lastState) return

    const last = this.lastState
    const nextState: NotchStatePayload = {
      ...last,
      results: enrichedResults,
      spoken: null,
      skipSound: true,
      at: this.options.now?.() ?? Date.now()
    }
    this.lastState = nextState
    this.options.presenter.update(nextState)
    this.options.onActivity?.({ ...nextState })
  }

  private clearFileResults(): void {
    this.fileResultsRevision += 1
    this.resultPaths.clear()
    this.folderPaths.clear()
    this.nextResultId = 1
    this.nextFolderId = 1
    this.activeFolderId = null
    this.fileResultsShown = false
  }

  private async fail(
    session: ActiveSession,
    message: string,
    transcript: string | null = null,
    spoken: string | null = null,
    settleMediaDuck = true
  ): Promise<void> {
    if (this.session !== session) return
    this.session = null
    this.acting = false
    this.resetTurnSteps()
    session.turn?.cancel()
    this.clearSessionTimers(session)
    this.clearFileResults()
    this.decision = null
    this.cancelScreen()
    this.revertUpdatingStagedDraft()
    // Errors are spoken too, so a failure is never silent. The caller may pass
    // a friendlier spoken line; otherwise the message itself is read aloud.
    const spokenOut = spoken || message
    const speechStreamId = this.settleTurnSpeechStreamId(spokenOut)
    this.emit('error', transcript, message, 'error', {
      spoken: spokenOut,
      ...(speechStreamId ? { speechStreamId } : {})
    })
    console.log(`[notch] error phase=error chars=${message.length}`)
    this.scheduleHide(this.options.errorVisibleMs ?? 3_500)
    this.options.onTurnComplete?.()
    if (settleMediaDuck) {
      this.options.mediaDuck?.onAgentTurnSettled()
    }
  }

  private async failMicNotice(
    session: ActiveSession,
    reason: MicNoticeReason,
    settleMediaDuck = true
  ): Promise<void> {
    if (this.session !== session) return
    this.session = null
    this.acting = false
    this.resetTurnSteps()
    session.turn?.cancel()
    this.clearSessionTimers(session)
    this.clearHideTimer()
    this.clearFileResults()
    this.decision = null
    this.cancelScreen()
    this.revertUpdatingStagedDraft()
    this.cancelEarlySpeech()
    const title = getNotchMicFailureTitle(reason)
    this.emit('error', null, title, 'error', {
      spoken: '',
      micFailureReason: reason
    })
    console.log(`[notch] mic-notice reason=${reason}`)
    this.options.onTurnComplete?.()
    if (settleMediaDuck) {
      this.options.mediaDuck?.onAgentTurnSettled()
    }
  }

  private emit(
    phase: NotchPhase,
    transcript: string | null,
    message: string | null,
    status?: string | null,
    extras?: StateExtras
  ): void {
    const state: NotchStatePayload = {
      phase,
      status: status ?? null,
      transcript,
      message,
      spoken: extras?.spoken === undefined ? null : extras.spoken,
      ...(extras?.micFailureReason !== undefined
        ? { micFailureReason: extras.micFailureReason }
        : {}),
      ...(extras?.speechStreamId !== undefined ? { speechStreamId: extras.speechStreamId } : {}),
      card: extras?.card ?? null,
      results: extras?.results ?? null,
      resultsLabel: extras?.resultsLabel ?? null,
      resultsMeta: extras?.resultsMeta ?? null,
      decision: extras?.decision ?? null,
      ...(extras?.steps !== undefined ? { steps: extras.steps } : {}),
      selectedText: this.selectedText.length > 0 ? [...this.selectedText] : null,
      gestureShotThumbs: this.gestureShotThumbs ? { ...this.gestureShotThumbs } : null,
      stagedDraft: this.stagedDraft ? { ...this.stagedDraft } : null,
      stagedPrompt: this.stagedPrompt
        ? {
            ...this.stagedPrompt,
            shots: this.stagedPrompt.shots.map((shot) => ({ ...shot }))
          }
        : null,
      ...(extras?.handsFree !== undefined ? { handsFree: extras.handsFree } : {}),
      ...(extras?.skipSound !== undefined ? { skipSound: extras.skipSound } : {}),
      ...(extras?.remainingSeconds !== undefined
        ? { remainingSeconds: extras.remainingSeconds }
        : {}),
      at: this.options.now?.() ?? Date.now()
    }
    this.showingAnswer = false
    this.lastState = state
    this.options.presenter.update(state)
    this.options.onActivity?.({ ...state })
  }

  /**
   * Re-send the current state with a new chip list so the pinned selection
   * appears or vanishes without waiting for the next phase. Nothing but
   * `selectedText` and the timestamp changes.
   */
  private republish(): void {
    const last = this.lastState
    if (!last) return

    const state: NotchStatePayload = {
      ...last,
      selectedText: this.selectedText.length > 0 ? [...this.selectedText] : null,
      gestureShotThumbs: this.gestureShotThumbs ? { ...this.gestureShotThumbs } : null,
      stagedDraft: this.stagedDraft ? { ...this.stagedDraft } : null,
      stagedPrompt: this.stagedPrompt
        ? {
            ...this.stagedPrompt,
            shots: this.stagedPrompt.shots.map((shot) => ({ ...shot }))
          }
        : null,
      at: this.options.now?.() ?? Date.now()
    }
    this.lastState = state
    this.options.presenter.update(state)
    this.options.onActivity?.(state)
  }

  private showPresenter(): void {
    this.visible = true
    this.options.presenter.show()
  }

  private hidePresenter(options?: { forceHide?: boolean }): void {
    this.clearEscapeHideTimer()
    this.selectionFromPress = false
    this.visible = false
    this.options.presenter.setKeyboardFocusable?.(false)
    if (this.restingEnabled && !options?.forceHide) {
      if (this.options.presenter.collapseToIdle) {
        this.options.presenter.collapseToIdle()
      } else {
        this.options.presenter.hide()
      }
      return
    }
    this.options.presenter.hide()
  }

  private clearActiveState(options: {
    cancelPresenterSession: boolean
    cancelOptions?: { handsFree?: boolean; skipSound?: boolean }
    logLabel?: string
  }): void {
    this.submissionGeneration += 1
    this.acting = false
    this.gestureShotThumbs = null
    this.resetTurnSteps()
    this.cancelEarlySpeech()
    const session = this.session
    this.session = null
    this.clearHideTimer()
    this.resetSpeechState()
    this.clearFileResults()
    this.decision = null
    this.cancelScreen()
    this.options.mediaDuck?.onRecordingCancel()
    if (session) {
      this.clearSessionTimers(session)
      session.turn?.cancel()
      if (options.cancelPresenterSession) {
        if (options.cancelOptions) {
          this.options.presenter.cancelSession({
            ...(session.handsFree ? { handsFree: true } : {}),
            ...options.cancelOptions
          })
        } else if (session.handsFree) {
          this.options.presenter.cancelSession({ handsFree: true })
        } else {
          this.options.presenter.cancelSession()
        }
      }
      if (options.logLabel) {
        console.log(`[notch] ${options.logLabel} session=${session.id}`)
      }
    }
  }

  private scheduleHide(delayMs: number, onHide?: () => void): void {
    this.clearHideTimer()
    this.pendingHide = onHide ?? null
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null
      this.hideIfSpeechDone()
    }, delayMs)
  }

  private hideIfSpeechDone(): void {
    if (this.speechActive) {
      this.hideWhenSpeechEnds = true
      return
    }
    const onHide = this.pendingHide
    this.pendingHide = null
    onHide?.()
    this.hidePresenter()
  }

  private clearHideTimer(): void {
    if (this.hideTimer) clearTimeout(this.hideTimer)
    this.hideTimer = null
    this.hideWhenSpeechEnds = false
    this.pendingHide = null
  }

  private clearEscapeHideTimer(): void {
    if (this.escapeHideTimer !== null) clearTimeout(this.escapeHideTimer)
    this.escapeHideTimer = null
  }

  private resetSpeechState(): void {
    if (this.speechActive) {
      this.options.presenter.setSpeechActive?.(false)
    }
    this.speechActive = false
    this.hideWhenSpeechEnds = false
    this.clearSpeechSafety()
  }

  private clearSpeechSafety(): void {
    if (this.speechSafetyTimer) clearTimeout(this.speechSafetyTimer)
    this.speechSafetyTimer = null
  }

  private clearSessionTimers(session: ActiveSession): void {
    if (session.endTimer) clearTimeout(session.endTimer)
    session.endTimer = null
  }
}
