import {
  CLOUD_BYOK_SPEECH_MODEL_IDS,
  CLOUD_SPEECH_PROVIDER_CATALOG,
  IPC,
  isCloudByokSpeechModelId,
  isLocalSpeechModelId,
  isSpeechModelId,
  isWhisperLocalSpeechModelId,
  WHISPER_LOCAL_SPEECH_MODEL_IDS,
  type CloudByokSpeechModelId,
  type CloudSpeechModelConfig,
  type CloudSpeechProviderStatusEntry,
  type DisconnectSpeechProviderInput,
  type LocalSpeechDownloadCompletePayload,
  type LocalSpeechDownloadErrorPayload,
  type LocalSpeechDownloadProgressPayload,
  type LocalSpeechModelId,
  type LocalSpeechModelStatus,
  type OpenRouterSttModelOption,
  type ParakeetDownloadCompletePayload,
  type ParakeetDownloadErrorPayload,
  type ParakeetDownloadProgressPayload,
  type SaveCloudSpeechKeyInput,
  type SaveCustomSpeechServerInput,
  type SaveDeepgramSpeechKeyInput,
  type SaveGroqSpeechKeyInput,
  type SpeechActionResult,
  type SpeechModelId,
  type SpeechProviderStatus,
  type WhisperLocalSpeechModelId
} from '../../shared/types'
import {
  NemoStreamingTranscriber,
  normalizeTranscript,
  type AsrResult,
  type LiveTranscriber,
  type LiveTurn,
  type LiveTurnHandlers
} from '../live-asr'
import { NemoServer, resolveNemoPaths } from '../nemo-server'
import { ASR_SAMPLE_RATE, encodePcm16, encodeWav } from '../pcm'
import type { ProviderKeySlot, ProviderKeyStore } from '../provider-key-store'
import type { SettingsStore } from '../settings-store'
import type { SpeechFetchLike } from './cloud-speech-http'
import { testCustomServer, transcribeWithCustomServer } from './custom-server'
import {
  DeepgramSpeechClient,
  deepgramSlotForModelId,
  isDeepgramSpeechModelId,
  verifyDeepgramSpeechApiKey
} from './deepgram-stt'
import {
  GEMINI_SPEECH_SLOT,
  GeminiSpeechClient,
  verifyGeminiSpeechApiKey
} from './gemini-stt'
import {
  GroqSpeechClient,
  buildWhisperPrompt,
  groqSlotForModelId,
  isGroqSpeechModelId,
  verifyGroqSpeechApiKey
} from './groq-stt'
import {
  NEMOTRON_MODEL_ID,
  NemotronDownloader
} from './nemotron-downloader'
import {
  OPENROUTER_SPEECH_SLOT,
  OpenRouterSpeechClient,
  fetchOpenRouterSttModels,
  verifyOpenRouterSpeechApiKey
} from './openrouter-stt'
import {
  OPENAI_SPEECH_SLOT,
  OpenAISpeechClient,
  verifyOpenAISpeechApiKey
} from './openai-stt'
import { ParakeetOnnxRunner, type ParakeetBinaryPaths } from './parakeet-daemon'
import { PARAKEET_MODEL_ID, ParakeetDownloader } from './parakeet-downloader'
import {
  SARVAM_SPEECH_SLOT,
  SarvamSpeechClient,
  verifySarvamSpeechApiKey
} from './sarvam-stt'
import { WhisperRunner, type WhisperBinaryPaths } from './whisper-daemon'
import { WhisperDownloader } from './whisper-downloader'

export interface IpcMainLike {
  handle(channel: string, listener: (event: unknown, ...args: unknown[]) => unknown): void
}

export interface WebContentsWindowLike {
  isDestroyed(): boolean
  webContents: {
    isDestroyed(): boolean
    send(channel: string, ...args: unknown[]): void
  }
}

export interface NemoServerLike {
  readonly baseUrl: string | null
  readonly running: boolean
  start(): Promise<string>
  stop(): Promise<void>
}

interface LocalModelDownloaderLike {
  isDownloaded(): boolean
  isDownloading(): boolean
  getStatus(): LocalSpeechModelStatus
  cancel(): boolean
  deleteModel(): boolean
  download(
    onProgress?: (payload: LocalSpeechDownloadProgressPayload) => void
  ): Promise<unknown>
}

export interface SpeechServiceOptions {
  settingsStore: SettingsStore
  keyStore: ProviderKeyStore
  downloader?: ParakeetDownloader
  nemotronDownloader?: NemotronDownloader
  whisperDownloaders?: Partial<Record<WhisperLocalSpeechModelId, WhisperDownloader>>
  parakeetRunner?: ParakeetOnnxRunner
  whisperRunner?: WhisperRunner
  nemoServer?: NemoServerLike
  createNemoTranscriber?: (baseUrl: string) => LiveTranscriber
  groqClient?: GroqSpeechClient
  deepgramClient?: DeepgramSpeechClient
  sarvamClient?: SarvamSpeechClient
  openaiClient?: OpenAISpeechClient
  geminiClient?: GeminiSpeechClient
  openrouterClient?: OpenRouterSpeechClient
  home?: string
  modelsRoot?: string
  binaryPaths?: ParakeetBinaryPaths
  whisperBinaryPaths?: WhisperBinaryPaths
  fetch?: SpeechFetchLike
  onStatusChange?: (status: SpeechProviderStatus) => void
  onDownloadProgress?: (payload: ParakeetDownloadProgressPayload) => void
  onDownloadComplete?: (payload: ParakeetDownloadCompletePayload) => void
  onDownloadError?: (payload: ParakeetDownloadErrorPayload) => void
  onLocalDownloadProgress?: (payload: LocalSpeechDownloadProgressPayload) => void
  onLocalDownloadComplete?: (payload: LocalSpeechDownloadCompletePayload) => void
  onLocalDownloadError?: (payload: LocalSpeechDownloadErrorPayload) => void
  onNotReadyNotice?: (message: string) => void
  onRequireSpeechSetup?: () => void
}

export type SpeechLiveTranscriber = LiveTranscriber & {
  isReady(): boolean
}

/**
 * Resample mono floating-point audio to 16 kHz PCM rate for speech models.
 * Renderer AudioContexts run at OS sample rate (typically 48 kHz).
 */
export function resampleAudioTo16k(samples: Float32Array, sourceRate: number): Float32Array {
  if (
    samples.length === 0 ||
    !Number.isFinite(sourceRate) ||
    sourceRate <= 0 ||
    sourceRate === ASR_SAMPLE_RATE
  ) {
    return samples
  }

  const ratio = sourceRate / ASR_SAMPLE_RATE
  const targetLength = Math.max(1, Math.round(samples.length / ratio))
  const out = new Float32Array(targetLength)

  for (let i = 0; i < targetLength; i += 1) {
    const srcIndex = i * ratio
    const low = Math.floor(srcIndex)
    const high = Math.min(low + 1, samples.length - 1)
    const frac = srcIndex - low
    out[i] = samples[low] * (1 - frac) + samples[high] * frac
  }

  return out
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function mergeChunks(chunks: readonly Float32Array[], totalSamples: number): Float32Array {
  if (chunks.length === 1) return chunks[0]
  const merged = new Float32Array(totalSamples)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.length
  }
  return merged
}

interface CloudSpeechProviderHandler {
  slot: ProviderKeySlot
  providerLabel: string
  verifyKey: (apiKey: string, model?: string) => Promise<{ ok: boolean; error?: string }>
  transcribeWav: (wavBuffer: Uint8Array, signal: AbortSignal) => Promise<string>
}

/**
 * Unified Speech Models service routing across local and cloud providers:
 * - Parakeet V2 ONNX (local bundled binaries + downloadable int8 model)
 * - Nemotron EN (local NeMo-Speech server + downloadable .gguf model)
 * - Local Whisper English models (tiny.en, base.en, small.en, medium.en)
 * - Cloud BYOK providers (Groq, Deepgram, Sarvam AI, OpenAI, Gemini, OpenRouter)
 * - Custom OpenAI-compatible STT server (optional model & optional API key)
 */
export class SpeechService {
  private readonly settingsStore: SettingsStore
  private readonly keyStore: ProviderKeyStore
  private readonly downloader: ParakeetDownloader
  private readonly nemotronDownloader: NemotronDownloader
  private readonly whisperDownloaders: Record<WhisperLocalSpeechModelId, WhisperDownloader>
  private readonly localDownloaders: Record<LocalSpeechModelId, LocalModelDownloaderLike>
  private readonly parakeetRunner: ParakeetOnnxRunner
  private readonly whisperRunner: WhisperRunner
  private readonly nemoServer: NemoServerLike
  private readonly createNemoTranscriber: (baseUrl: string) => LiveTranscriber
  private readonly groqClient: GroqSpeechClient
  private readonly deepgramClient: DeepgramSpeechClient
  private readonly sarvamClient: SarvamSpeechClient
  private readonly openaiClient: OpenAISpeechClient
  private readonly geminiClient: GeminiSpeechClient
  private readonly openrouterClient: OpenRouterSpeechClient
  private readonly cloudHandlers: Record<CloudByokSpeechModelId, CloudSpeechProviderHandler>
  private readonly fetchImpl: SpeechFetchLike
  private readonly onNotReadyNotice?: (message: string) => void
  private readonly onRequireSpeechSetup?: () => void

  private readonly statusListeners = new Set<(status: SpeechProviderStatus) => void>()
  private readonly progressListeners = new Set<(payload: ParakeetDownloadProgressPayload) => void>()
  private readonly completeListeners = new Set<(payload: ParakeetDownloadCompletePayload) => void>()
  private readonly errorListeners = new Set<(payload: ParakeetDownloadErrorPayload) => void>()
  private readonly localProgressListeners = new Set<
    (payload: LocalSpeechDownloadProgressPayload) => void
  >()
  private readonly localCompleteListeners = new Set<
    (payload: LocalSpeechDownloadCompletePayload) => void
  >()
  private readonly localErrorListeners = new Set<
    (payload: LocalSpeechDownloadErrorPayload) => void
  >()

  private readonly activeDownloads = new Map<LocalSpeechModelId, Promise<void>>()

  constructor(options: SpeechServiceOptions) {
    this.settingsStore = options.settingsStore
    this.keyStore = options.keyStore
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.downloader =
      options.downloader ?? new ParakeetDownloader({ modelsRoot: options.modelsRoot })
    this.nemotronDownloader =
      options.nemotronDownloader ??
      new NemotronDownloader({
        home: options.home,
        modelsRoot: options.modelsRoot
      })
    const whisperDownloaders = {} as Record<WhisperLocalSpeechModelId, WhisperDownloader>
    for (const modelId of WHISPER_LOCAL_SPEECH_MODEL_IDS) {
      whisperDownloaders[modelId] =
        options.whisperDownloaders?.[modelId] ??
        new WhisperDownloader({
          modelId,
          modelsRoot: options.modelsRoot
        })
    }
    this.whisperDownloaders = whisperDownloaders
    this.localDownloaders = {
      [PARAKEET_MODEL_ID]: this.downloader,
      [NEMOTRON_MODEL_ID]: this.nemotronDownloader,
      ...this.whisperDownloaders
    }
    this.parakeetRunner =
      options.parakeetRunner ??
      new ParakeetOnnxRunner({
        binaryPaths: options.binaryPaths
      })
    this.whisperRunner =
      options.whisperRunner ??
      new WhisperRunner({
        binaryPaths: options.whisperBinaryPaths
      })
    this.nemoServer =
      options.nemoServer ??
      new NemoServer({
        ...resolveNemoPaths(),
        home: this.nemotronDownloader.getHome(),
        executablePath: this.nemotronDownloader.getExecutablePath(),
        modelPath: this.nemotronDownloader.getModelPath()
      })
    this.createNemoTranscriber =
      options.createNemoTranscriber ??
      ((baseUrl) => new NemoStreamingTranscriber({ baseUrl, language: 'en' }))
    this.groqClient =
      options.groqClient ??
      new GroqSpeechClient({
        keyStore: this.keyStore,
        fetch: this.fetchImpl
      })
    this.deepgramClient =
      options.deepgramClient ??
      new DeepgramSpeechClient({
        keyStore: this.keyStore,
        fetch: this.fetchImpl
      })
    this.sarvamClient =
      options.sarvamClient ??
      new SarvamSpeechClient({
        keyStore: this.keyStore,
        fetch: this.fetchImpl
      })
    this.openaiClient =
      options.openaiClient ??
      new OpenAISpeechClient({
        keyStore: this.keyStore,
        fetch: this.fetchImpl
      })
    this.geminiClient =
      options.geminiClient ??
      new GeminiSpeechClient({
        keyStore: this.keyStore,
        fetch: this.fetchImpl
      })
    this.openrouterClient =
      options.openrouterClient ??
      new OpenRouterSpeechClient({
        keyStore: this.keyStore,
        fetch: this.fetchImpl
      })
    this.cloudHandlers = this.buildCloudHandlers()
    this.onNotReadyNotice = options.onNotReadyNotice
    this.onRequireSpeechSetup = options.onRequireSpeechSetup

    if (options.onStatusChange) this.statusListeners.add(options.onStatusChange)
    if (options.onDownloadProgress) this.progressListeners.add(options.onDownloadProgress)
    if (options.onDownloadComplete) this.completeListeners.add(options.onDownloadComplete)
    if (options.onDownloadError) this.errorListeners.add(options.onDownloadError)
    if (options.onLocalDownloadProgress) {
      this.localProgressListeners.add(options.onLocalDownloadProgress)
    }
    if (options.onLocalDownloadComplete) {
      this.localCompleteListeners.add(options.onLocalDownloadComplete)
    }
    if (options.onLocalDownloadError) {
      this.localErrorListeners.add(options.onLocalDownloadError)
    }
  }

  onStatusChange(listener: (status: SpeechProviderStatus) => void): () => void {
    this.statusListeners.add(listener)
    return () => {
      this.statusListeners.delete(listener)
    }
  }

  onDownloadProgress(listener: (payload: ParakeetDownloadProgressPayload) => void): () => void {
    this.progressListeners.add(listener)
    return () => {
      this.progressListeners.delete(listener)
    }
  }

  onDownloadComplete(listener: (payload: ParakeetDownloadCompletePayload) => void): () => void {
    this.completeListeners.add(listener)
    return () => {
      this.completeListeners.delete(listener)
    }
  }

  onDownloadError(listener: (payload: ParakeetDownloadErrorPayload) => void): () => void {
    this.errorListeners.add(listener)
    return () => {
      this.errorListeners.delete(listener)
    }
  }

  onLocalDownloadProgress(
    listener: (payload: LocalSpeechDownloadProgressPayload) => void
  ): () => void {
    this.localProgressListeners.add(listener)
    return () => {
      this.localProgressListeners.delete(listener)
    }
  }

  onLocalDownloadComplete(
    listener: (payload: LocalSpeechDownloadCompletePayload) => void
  ): () => void {
    this.localCompleteListeners.add(listener)
    return () => {
      this.localCompleteListeners.delete(listener)
    }
  }

  onLocalDownloadError(
    listener: (payload: LocalSpeechDownloadErrorPayload) => void
  ): () => void {
    this.localErrorListeners.add(listener)
    return () => {
      this.localErrorListeners.delete(listener)
    }
  }

  getActiveModelId(): SpeechModelId | null {
    return this.settingsStore.load().speech.activeModelId
  }

  isModelReady(modelId: SpeechModelId | null | undefined): boolean {
    if (!modelId || !isSpeechModelId(modelId)) return false
    if (isLocalSpeechModelId(modelId)) {
      return this.localDownloaders[modelId].isDownloaded()
    }
    if (isCloudByokSpeechModelId(modelId)) {
      return this.keyStore.hasKey(this.cloudHandlers[modelId].slot)
    }
    const custom = this.settingsStore.load().speech.customServer
    return custom.configured && custom.baseUrl.trim().length > 0
  }

  isReady(): boolean {
    return this.isModelReady(this.getActiveModelId())
  }

  ensureReadyOrPrompt(): boolean {
    if (this.isReady()) return true
    this.onNotReadyNotice?.('No speech model ready')
    this.onRequireSpeechSetup?.()
    return false
  }

  getStatus(): SpeechProviderStatus {
    const settings = this.settingsStore.load().speech
    const customHasKey = this.keyStore.hasKey('speech:custom-server')
    const cloud = {} as Record<CloudByokSpeechModelId, CloudSpeechProviderStatusEntry>
    for (const modelId of CLOUD_BYOK_SPEECH_MODEL_IDS) {
      const slot = this.cloudHandlers[modelId].slot
      const meta = CLOUD_SPEECH_PROVIDER_CATALOG[modelId]
      const savedModel = settings.cloud?.[modelId]?.model?.trim()
      const resolvedModel = savedModel || meta.defaultModel
      cloud[modelId] = {
        configured: this.keyStore.hasKey(slot),
        maskedKey: this.keyStore.getMaskedKey(slot),
        hasReusableKey: this.keyStore.hasReusableKeyForSlot(slot),
        ...(resolvedModel ? { model: resolvedModel } : {})
      }
    }

    return {
      activeModelId: settings.activeModelId,
      parakeet: this.downloader.getStatus(),
      nemotron: this.nemotronDownloader.getStatus(),
      whisper: {
        'tiny.en': this.whisperDownloaders['tiny.en'].getStatus(),
        'base.en': this.whisperDownloaders['base.en'].getStatus(),
        'small.en': this.whisperDownloaders['small.en'].getStatus(),
        'medium.en': this.whisperDownloaders['medium.en'].getStatus()
      },
      cloud,
      groqTurbo: {
        configured: cloud['whisper-large-v3-turbo-groq'].configured,
        maskedKey: cloud['whisper-large-v3-turbo-groq'].maskedKey
      },
      groqV3: {
        configured: cloud['whisper-large-v3-groq'].configured,
        maskedKey: cloud['whisper-large-v3-groq'].maskedKey
      },
      deepgramNova2: {
        configured: cloud['nova-2-deepgram'].configured,
        maskedKey: cloud['nova-2-deepgram'].maskedKey
      },
      deepgramNova3: {
        configured: cloud['nova-3-deepgram'].configured,
        maskedKey: cloud['nova-3-deepgram'].maskedKey
      },
      customServer: {
        configured: settings.customServer.configured,
        baseUrl: settings.customServer.baseUrl,
        model: settings.customServer.model,
        hasApiKey: customHasKey,
        maskedKey: this.keyStore.getMaskedKey('speech:custom-server')
      },
      hasReusableGroqKey:
        cloud['whisper-large-v3-turbo-groq'].hasReusableKey ||
        cloud['whisper-large-v3-groq'].hasReusableKey,
      hasReusableDeepgramKey: this.keyStore.hasReusableDeepgramKey()
    }
  }

  async fetchOpenRouterSttModels(forceRefresh = false): Promise<OpenRouterSttModelOption[]> {
    return fetchOpenRouterSttModels(this.fetchImpl, { forceRefresh })
  }

  async saveCloudKey(input: SaveCloudSpeechKeyInput): Promise<SpeechActionResult> {
    if (!isPlainRecord(input)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'Invalid cloud speech key payload.'
      }
    }
    if (!isCloudByokSpeechModelId(input.modelId)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: `Unsupported cloud speech model: ${String(input.modelId)}`
      }
    }

    const modelId: CloudByokSpeechModelId = input.modelId
    const handler = this.cloudHandlers[modelId]
    const meta = CLOUD_SPEECH_PROVIDER_CATALOG[modelId]
    let resolvedKey = ''

    if (input.reuseSavedKey === true) {
      resolvedKey = this.keyStore.findReusableKeyForSlot(handler.slot)?.trim() ?? ''
      if (!resolvedKey) {
        return {
          ok: false,
          status: this.getStatus(),
          error: `No saved ${handler.providerLabel} API key found.`
        }
      }
    } else {
      const trimmedInputKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
      if (trimmedInputKey) {
        resolvedKey = trimmedInputKey
      } else if (
        meta.allowModelSelection &&
        typeof input.model === 'string' &&
        input.model.trim().length > 0
      ) {
        resolvedKey = this.keyStore.getKey(handler.slot)?.trim() ?? ''
      }
      if (!resolvedKey) {
        return {
          ok: false,
          status: this.getStatus(),
          error: `${handler.providerLabel} API key is required.`
        }
      }
    }

    const normalizedInputModel = typeof input.model === 'string' ? input.model.trim() : ''
    const existingSavedModel = this.settingsStore.load().speech.cloud?.[modelId]?.model?.trim() ?? ''
    const modelToVerify = normalizedInputModel || existingSavedModel || meta.defaultModel

    const verification = await handler.verifyKey(resolvedKey, modelToVerify)
    if (!verification.ok) {
      return {
        ok: false,
        status: this.getStatus(),
        error: verification.error ?? `Failed to verify ${handler.providerLabel} API key.`
      }
    }

    this.keyStore.setKey(handler.slot, resolvedKey)

    const shouldActivate = input.activate !== false
    const hasModelPatch = meta.allowModelSelection && normalizedInputModel.length > 0
    if (shouldActivate || hasModelPatch) {
      const current = this.settingsStore.load().speech
      const nextCloud: Partial<Record<CloudByokSpeechModelId, CloudSpeechModelConfig>> = {
        ...current.cloud,
        ...(hasModelPatch ? { [modelId]: { model: normalizedInputModel } } : {})
      }
      this.settingsStore.save({
        speech: {
          ...current,
          ...(shouldActivate ? { activeModelId: modelId } : {}),
          ...(Object.keys(nextCloud).length > 0 ? { cloud: nextCloud } : {})
        }
      })
      if (shouldActivate) {
        await this.syncLocalEnginesForModel(modelId)
      }
    }

    const status = this.emitStatus()
    return { ok: true, status }
  }

  async saveGroqKey(
    input: SaveGroqSpeechKeyInput & { activate?: boolean }
  ): Promise<SpeechActionResult> {
    if (!isPlainRecord(input)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'Invalid Groq speech key payload.'
      }
    }
    if (!isGroqSpeechModelId(input.modelId)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: `Unsupported Groq speech model: ${String(input.modelId)}`
      }
    }
    return this.saveCloudKey({
      modelId: input.modelId,
      apiKey: input.apiKey,
      reuseSavedKey: input.reuseSavedGroqKey === true,
      activate: input.activate
    })
  }

  async saveDeepgramKey(
    input: SaveDeepgramSpeechKeyInput & { activate?: boolean }
  ): Promise<SpeechActionResult> {
    if (!isPlainRecord(input)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'Invalid Deepgram speech key payload.'
      }
    }
    if (!isDeepgramSpeechModelId(input.modelId)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: `Unsupported Deepgram speech model: ${String(input.modelId)}`
      }
    }
    return this.saveCloudKey({
      modelId: input.modelId,
      apiKey: input.apiKey,
      reuseSavedKey: input.reuseSavedDeepgramKey === true,
      activate: input.activate
    })
  }

  async testAndSaveCustomServer(
    input: SaveCustomSpeechServerInput & { activate?: boolean }
  ): Promise<SpeechActionResult> {
    const baseUrl = typeof input.baseUrl === 'string' ? input.baseUrl.trim().replace(/\/+$/, '') : ''
    const model = typeof input.model === 'string' ? input.model.trim() : ''

    if (!baseUrl) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'Server URL is required.'
      }
    }

    const existingKey = this.keyStore.getKey('speech:custom-server') ?? ''
    const apiKeyToUse = input.apiKey === undefined ? existingKey : input.apiKey.trim()

    const probe = await testCustomServer({ baseUrl, model, apiKey: apiKeyToUse }, this.fetchImpl)
    if (!probe.success) {
      return {
        ok: false,
        status: this.getStatus(),
        error: probe.error ?? 'Failed to connect to custom transcription server.'
      }
    }

    const current = this.settingsStore.load().speech
    const activate = input.activate !== false
    this.settingsStore.save({
      speech: {
        activeModelId: activate ? 'custom-server' : current.activeModelId,
        customServer: {
          baseUrl,
          model,
          configured: true
        }
      }
    })

    if (input.apiKey !== undefined) {
      if (apiKeyToUse) {
        this.keyStore.setKey('speech:custom-server', apiKeyToUse)
      } else {
        this.keyStore.clearKey('speech:custom-server')
      }
    }

    if (activate) {
      await this.syncLocalEnginesForModel('custom-server')
    }

    const status = this.emitStatus()
    return { ok: true, status }
  }

  async selectModel(modelId: SpeechModelId): Promise<SpeechActionResult> {
    if (!isSpeechModelId(modelId) || !this.isModelReady(modelId)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'Selected speech model is not configured or downloaded.'
      }
    }

    const current = this.settingsStore.load().speech
    this.settingsStore.save({
      speech: {
        ...current,
        activeModelId: modelId
      }
    })

    await this.syncLocalEnginesForModel(modelId)

    const status = this.emitStatus()
    return { ok: true, status }
  }

  async disconnectProvider(input: DisconnectSpeechProviderInput): Promise<SpeechActionResult> {
    if (!isPlainRecord(input)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: 'Invalid disconnect speech provider payload.'
      }
    }
    if (!isSpeechModelId(input.modelId)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: `Unsupported speech model: ${String(input.modelId)}`
      }
    }

    const modelId = input.modelId
    const fallbackModelId =
      input.fallbackModelId === null
        ? null
        : isSpeechModelId(input.fallbackModelId)
          ? input.fallbackModelId
          : undefined

    if (isCloudByokSpeechModelId(modelId)) {
      this.keyStore.clearKey(this.cloudHandlers[modelId].slot)
      const current = this.settingsStore.load().speech
      if (current.cloud && modelId in current.cloud) {
        const nextCloud = { ...current.cloud }
        delete nextCloud[modelId]
        this.settingsStore.save({
          speech: {
            activeModelId: current.activeModelId,
            customServer: current.customServer,
            ...(Object.keys(nextCloud).length > 0 ? { cloud: nextCloud } : {})
          }
        })
      }
    } else if (modelId === 'custom-server') {
      this.keyStore.clearKey('speech:custom-server')
      const current = this.settingsStore.load().speech
      this.settingsStore.save({
        speech: {
          ...current,
          customServer: {
            baseUrl: '',
            model: '',
            configured: false
          }
        }
      })
    } else if (modelId === PARAKEET_MODEL_ID) {
      await this.stopParakeetDaemonSafely()
    } else if (modelId === NEMOTRON_MODEL_ID) {
      await this.stopNemoServerSafely()
    } else if (isWhisperLocalSpeechModelId(modelId)) {
      await this.stopWhisperDaemonIfHoldingModel(modelId)
    }

    const current = this.settingsStore.load().speech
    let nextActive = current.activeModelId
    if (current.activeModelId === modelId || fallbackModelId !== undefined) {
      nextActive =
        fallbackModelId && fallbackModelId !== modelId && this.isModelReady(fallbackModelId)
          ? fallbackModelId
          : null
    }

    if (nextActive !== current.activeModelId) {
      this.settingsStore.save({
        speech: {
          ...current,
          activeModelId: nextActive
        }
      })
      await this.syncLocalEnginesForModel(nextActive)
    }

    const status = this.emitStatus()
    return { ok: true, status }
  }

  async startLocalModelDownload(
    modelId: LocalSpeechModelId,
    options: { selectAfterDownload?: boolean } = {}
  ): Promise<SpeechActionResult> {
    if (!isLocalSpeechModelId(modelId)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: `Unsupported local speech model: ${String(modelId)}`
      }
    }

    const downloader = this.getLocalDownloader(modelId)
    if (downloader.isDownloaded()) {
      if (options.selectAfterDownload !== false) {
        return this.selectModel(modelId)
      }
      const status = this.emitStatus()
      return { ok: true, status }
    }

    if (!this.activeDownloads.has(modelId)) {
      const selectAfter = options.selectAfterDownload !== false
      const promise = (async () => {
        try {
          await downloader.download((progress) => {
            this.emitDownloadProgress(progress)
          })

          if (selectAfter) {
            const current = this.settingsStore.load().speech
            this.settingsStore.save({
              speech: {
                ...current,
                activeModelId: modelId
              }
            })
            await this.syncLocalEnginesForModel(modelId)
          }

          const status = this.emitStatus()
          this.emitDownloadComplete({ modelId, status })
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          const cancelled = message === 'Download cancelled'
          const status = this.emitStatus()
          this.emitDownloadError({
            modelId,
            error: message,
            cancelled,
            status
          })
        } finally {
          this.activeDownloads.delete(modelId)
        }
      })()
      this.activeDownloads.set(modelId, promise)
    }

    const status = this.emitStatus()
    return { ok: true, status }
  }

  cancelLocalModelDownload(modelId: LocalSpeechModelId): SpeechActionResult {
    if (!isLocalSpeechModelId(modelId)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: `Unsupported local speech model: ${String(modelId)}`
      }
    }
    this.getLocalDownloader(modelId).cancel()
    const status = this.emitStatus()
    return { ok: true, status }
  }

  async deleteLocalModel(modelId: LocalSpeechModelId): Promise<SpeechActionResult> {
    if (!isLocalSpeechModelId(modelId)) {
      return {
        ok: false,
        status: this.getStatus(),
        error: `Unsupported local speech model: ${String(modelId)}`
      }
    }

    if (modelId === PARAKEET_MODEL_ID) {
      await this.stopParakeetDaemonSafely()
    } else if (modelId === NEMOTRON_MODEL_ID) {
      await this.stopNemoServerSafely()
    } else {
      await this.stopWhisperDaemonIfHoldingModel(modelId)
    }

    this.getLocalDownloader(modelId).deleteModel()

    const current = this.settingsStore.load().speech
    if (current.activeModelId === modelId) {
      this.settingsStore.save({
        speech: {
          ...current,
          activeModelId: null
        }
      })
    }

    const status = this.emitStatus()
    return { ok: true, status }
  }

  async startParakeetDownload(
    options: { selectAfterDownload?: boolean } = {}
  ): Promise<SpeechActionResult> {
    return this.startLocalModelDownload(PARAKEET_MODEL_ID, options)
  }

  async waitForDownload(modelId?: LocalSpeechModelId): Promise<void> {
    if (modelId) {
      const pending = this.activeDownloads.get(modelId)
      if (pending) await pending
      return
    }
    await Promise.all(Array.from(this.activeDownloads.values()))
  }

  cancelParakeetDownload(): SpeechActionResult {
    return this.cancelLocalModelDownload(PARAKEET_MODEL_ID)
  }

  async deleteParakeetModel(): Promise<SpeechActionResult> {
    return this.deleteLocalModel(PARAKEET_MODEL_ID)
  }

  async warmupActiveModel(): Promise<void> {
    const active = this.getActiveModelId()
    if (active === PARAKEET_MODEL_ID && this.downloader.isDownloaded()) {
      await this.startParakeetDaemonSafely()
    } else if (active === NEMOTRON_MODEL_ID && this.nemotronDownloader.isDownloaded()) {
      await this.startNemoServerSafely()
    } else if (
      active &&
      isWhisperLocalSpeechModelId(active) &&
      this.whisperDownloaders[active].isDownloaded()
    ) {
      await this.startWhisperDaemonSafely(active)
    }
  }

  async shutdown(): Promise<void> {
    for (const downloader of Object.values(this.localDownloaders)) {
      if (downloader.isDownloading()) {
        downloader.cancel()
      }
    }
    await Promise.all([
      this.stopParakeetDaemonSafely(),
      this.stopNemoServerSafely(),
      this.stopWhisperDaemonSafely()
    ])
  }

  createLiveTranscriber(): SpeechLiveTranscriber {
    const service = this
    return {
      isReady: () => service.isReady(),
      startTurn(handlers?: LiveTurnHandlers): LiveTurn {
        if (service.getActiveModelId() === NEMOTRON_MODEL_ID) {
          return service.createNemotronTurn(handlers)
        }

        const chunks: Float32Array[] = []
        let totalSamples = 0
        let cancelled = false
        const abortController = new AbortController()

        return {
          push(samples: Float32Array, sampleRate = ASR_SAMPLE_RATE): void {
            if (cancelled || samples.length === 0) return
            const resampled = resampleAudioTo16k(samples, sampleRate)
            chunks.push(new Float32Array(resampled))
            totalSamples += resampled.length
          },
          cancel(): void {
            cancelled = true
            abortController.abort()
          },
          async finish(): Promise<AsrResult> {
            const startedAt = Date.now()
            const activeModelId = service.getActiveModelId()
            if (cancelled) {
              return {
                text: '',
                latencyMs: Date.now() - startedAt,
                provider: activeModelId ?? 'cancelled'
              }
            }
            if (totalSamples === 0) {
              return {
                text: '',
                latencyMs: Date.now() - startedAt,
                provider: activeModelId ?? 'none'
              }
            }
            if (!activeModelId) {
              throw new Error('No speech model ready')
            }

            const merged = mergeChunks(chunks, totalSamples)
            const wavBuffer = encodeWav(encodePcm16(merged), ASR_SAMPLE_RATE, 1)
            let rawText = ''
            try {
              rawText = await service.transcribeWavForModel(
                activeModelId,
                wavBuffer,
                abortController.signal
              )
            } catch (error) {
              if (cancelled) {
                return {
                  text: '',
                  latencyMs: Date.now() - startedAt,
                  provider: activeModelId
                }
              }
              throw error
            }

            if (cancelled) {
              return {
                text: '',
                latencyMs: Date.now() - startedAt,
                provider: activeModelId
              }
            }

            return {
              text: normalizeTranscript(rawText),
              latencyMs: Date.now() - startedAt,
              provider: activeModelId
            }
          }
        }
      },
      dispose(): void {
        // Service owns daemon/server shutdown.
      }
    }
  }

  private createNemotronTurn(handlers?: LiveTurnHandlers): LiveTurn {
    const startedAt = Date.now()
    const buffered: Array<{ samples: Float32Array; sampleRate: number }> = []
    let hasSamples = false
    let cancelled = false
    let innerTurn: LiveTurn | null = null
    let innerTurnPromise: Promise<LiveTurn> | null = null

    const ensureInnerTurn = (): Promise<LiveTurn> => {
      if (innerTurnPromise) return innerTurnPromise
      innerTurnPromise = (async () => {
        const baseUrl =
          this.nemoServer.running && this.nemoServer.baseUrl
            ? this.nemoServer.baseUrl
            : await this.nemoServer.start()
        if (cancelled) {
          throw new Error('The turn was cancelled.')
        }
        const turn = this.createNemoTranscriber(baseUrl).startTurn(handlers)
        innerTurn = turn
        for (const chunk of buffered) {
          if (cancelled) break
          turn.push(chunk.samples, chunk.sampleRate)
        }
        buffered.length = 0
        if (cancelled) {
          turn.cancel()
          throw new Error('The turn was cancelled.')
        }
        return turn
      })()
      void innerTurnPromise.catch(() => undefined)
      return innerTurnPromise
    }

    return {
      push: (samples: Float32Array, sampleRate = ASR_SAMPLE_RATE): void => {
        if (cancelled || samples.length === 0) return
        hasSamples = true
        if (innerTurn) {
          innerTurn.push(samples, sampleRate)
          return
        }
        buffered.push({ samples: new Float32Array(samples), sampleRate })
        if (this.nemoServer.running && this.nemoServer.baseUrl) {
          const turn = this.createNemoTranscriber(this.nemoServer.baseUrl).startTurn(handlers)
          innerTurn = turn
          innerTurnPromise = Promise.resolve(turn)
          for (const chunk of buffered) {
            turn.push(chunk.samples, chunk.sampleRate)
          }
          buffered.length = 0
        } else {
          void ensureInnerTurn()
        }
      },
      cancel: (): void => {
        if (cancelled) return
        cancelled = true
        buffered.length = 0
        innerTurn?.cancel()
      },
      finish: async (): Promise<AsrResult> => {
        if (cancelled || !hasSamples) {
          return {
            text: '',
            latencyMs: Date.now() - startedAt,
            provider: NEMOTRON_MODEL_ID
          }
        }
        const turn = innerTurn ?? (await ensureInnerTurn())
        if (cancelled) {
          turn.cancel()
          return {
            text: '',
            latencyMs: Date.now() - startedAt,
            provider: NEMOTRON_MODEL_ID
          }
        }
        const result = await turn.finish()
        return {
          text: normalizeTranscript(result.text),
          latencyMs: Date.now() - startedAt,
          provider: NEMOTRON_MODEL_ID
        }
      }
    }
  }

  private getSpellingTerms(): string[] {
    return (this.settingsStore.load().dictation?.spellingEntries ?? [])
      .map((entry) => entry.text)
      .filter((term) => term.trim().length > 0)
  }

  private getSavedCloudModel(modelId: CloudByokSpeechModelId): string | undefined {
    return (
      this.settingsStore.load().speech.cloud?.[modelId]?.model?.trim() ||
      CLOUD_SPEECH_PROVIDER_CATALOG[modelId].defaultModel
    )
  }

  private buildCloudHandlers(): Record<CloudByokSpeechModelId, CloudSpeechProviderHandler> {
    const groqHandler = (
      modelId: 'whisper-large-v3-turbo-groq' | 'whisper-large-v3-groq'
    ): CloudSpeechProviderHandler => ({
      slot: groqSlotForModelId(modelId),
      providerLabel: 'Groq',
      verifyKey: (apiKey) => verifyGroqSpeechApiKey(apiKey, this.fetchImpl),
      transcribeWav: (wavBuffer, signal) => {
        const prompt = buildWhisperPrompt(this.settingsStore.load().dictation?.spellingEntries)
        return this.groqClient.transcribe(wavBuffer, {
          modelId,
          language: 'en',
          ...(prompt ? { prompt } : {}),
          signal
        })
      }
    })

    const deepgramHandler = (
      modelId: 'nova-2-deepgram' | 'nova-3-deepgram'
    ): CloudSpeechProviderHandler => ({
      slot: deepgramSlotForModelId(modelId),
      providerLabel: 'Deepgram',
      verifyKey: (apiKey) => verifyDeepgramSpeechApiKey(apiKey, this.fetchImpl),
      transcribeWav: (wavBuffer, signal) => {
        const vocabularyTerms = this.getSpellingTerms()
        return this.deepgramClient.transcribe(wavBuffer, {
          modelId,
          language: 'en',
          ...(vocabularyTerms.length > 0 ? { vocabularyTerms } : {}),
          signal
        })
      }
    })

    return {
      'whisper-large-v3-turbo-groq': groqHandler('whisper-large-v3-turbo-groq'),
      'whisper-large-v3-groq': groqHandler('whisper-large-v3-groq'),
      'nova-2-deepgram': deepgramHandler('nova-2-deepgram'),
      'nova-3-deepgram': deepgramHandler('nova-3-deepgram'),
      'saaras-v3-sarvam': {
        slot: SARVAM_SPEECH_SLOT,
        providerLabel: 'Sarvam AI',
        verifyKey: (apiKey) => verifySarvamSpeechApiKey(apiKey, this.fetchImpl),
        transcribeWav: (wavBuffer, signal) => {
          const vocabularyTerms = this.getSpellingTerms()
          return this.sarvamClient.transcribe(wavBuffer, {
            language: 'en-IN',
            ...(vocabularyTerms.length > 0 ? { vocabularyTerms } : {}),
            signal
          })
        }
      },
      'openai-transcribe': {
        slot: OPENAI_SPEECH_SLOT,
        providerLabel: 'OpenAI',
        verifyKey: (apiKey) => verifyOpenAISpeechApiKey(apiKey, this.fetchImpl),
        transcribeWav: (wavBuffer, signal) => {
          const vocabularyTerms = this.getSpellingTerms()
          return this.openaiClient.transcribe(wavBuffer, {
            language: 'en',
            ...(vocabularyTerms.length > 0 ? { vocabularyTerms } : {}),
            signal
          })
        }
      },
      'gemini-transcribe': {
        slot: GEMINI_SPEECH_SLOT,
        providerLabel: 'Google Gemini',
        verifyKey: (apiKey) => verifyGeminiSpeechApiKey(apiKey, this.fetchImpl),
        transcribeWav: (wavBuffer, signal) => {
          const vocabularyTerms = this.getSpellingTerms()
          return this.geminiClient.transcribe(wavBuffer, {
            language: 'en',
            ...(vocabularyTerms.length > 0 ? { vocabularyTerms } : {}),
            signal
          })
        }
      },
      'openrouter-transcribe': {
        slot: OPENROUTER_SPEECH_SLOT,
        providerLabel: 'OpenRouter',
        verifyKey: (apiKey, model) => verifyOpenRouterSpeechApiKey(apiKey, model, this.fetchImpl),
        transcribeWav: (wavBuffer, signal) => {
          const vocabularyTerms = this.getSpellingTerms()
          return this.openrouterClient.transcribe(wavBuffer, {
            model: this.getSavedCloudModel('openrouter-transcribe'),
            language: 'en',
            ...(vocabularyTerms.length > 0 ? { vocabularyTerms } : {}),
            signal
          })
        }
      }
    }
  }

  private async transcribeWavForModel(
    modelId: SpeechModelId,
    wavBuffer: Uint8Array,
    signal: AbortSignal
  ): Promise<string> {
    if (isWhisperLocalSpeechModelId(modelId)) {
      const prompt = buildWhisperPrompt(this.settingsStore.load().dictation?.spellingEntries)
      return this.whisperRunner.transcribeWav(wavBuffer, {
        modelId,
        modelPath: this.whisperDownloaders[modelId].getModelPath(),
        ...(prompt ? { prompt } : {})
      })
    }
    if (isCloudByokSpeechModelId(modelId)) {
      return this.cloudHandlers[modelId].transcribeWav(wavBuffer, signal)
    }
    switch (modelId) {
      case PARAKEET_MODEL_ID:
        return this.parakeetRunner.transcribeWav(wavBuffer, {
          modelDir: this.downloader.getModelDir()
        })
      case NEMOTRON_MODEL_ID:
        throw new Error('Nemotron EN must transcribe via streaming turn.')
      case 'custom-server': {
        const custom = this.settingsStore.load().speech.customServer
        if (!custom.configured || !custom.baseUrl) {
          throw new Error('Custom transcription server is not configured.')
        }
        return transcribeWithCustomServer(
          wavBuffer,
          {
            baseUrl: custom.baseUrl,
            model: custom.model,
            apiKey: this.keyStore.getKey('speech:custom-server') ?? undefined,
            signal
          },
          this.fetchImpl
        )
      }
    }
  }

  private getLocalDownloader(modelId: LocalSpeechModelId): LocalModelDownloaderLike {
    return this.localDownloaders[modelId]
  }

  private async syncLocalEnginesForModel(modelId: SpeechModelId | null): Promise<void> {
    if (modelId === PARAKEET_MODEL_ID) {
      await Promise.all([this.stopNemoServerSafely(), this.stopWhisperDaemonSafely()])
      await this.startParakeetDaemonSafely()
    } else if (modelId === NEMOTRON_MODEL_ID) {
      await Promise.all([this.stopParakeetDaemonSafely(), this.stopWhisperDaemonSafely()])
      await this.startNemoServerSafely()
    } else if (modelId && isWhisperLocalSpeechModelId(modelId)) {
      await Promise.all([this.stopParakeetDaemonSafely(), this.stopNemoServerSafely()])
      await this.startWhisperDaemonSafely(modelId)
    } else {
      await Promise.all([
        this.stopParakeetDaemonSafely(),
        this.stopNemoServerSafely(),
        this.stopWhisperDaemonSafely()
      ])
    }
  }

  private emitStatus(): SpeechProviderStatus {
    const status = this.getStatus()
    for (const listener of this.statusListeners) {
      listener(status)
    }
    return status
  }

  private emitDownloadProgress(payload: LocalSpeechDownloadProgressPayload): void {
    for (const listener of this.localProgressListeners) {
      listener(payload)
    }
    if (payload.modelId === PARAKEET_MODEL_ID) {
      const legacyPayload = payload as ParakeetDownloadProgressPayload
      for (const listener of this.progressListeners) {
        listener(legacyPayload)
      }
    }
  }

  private emitDownloadComplete(payload: LocalSpeechDownloadCompletePayload): void {
    for (const listener of this.localCompleteListeners) {
      listener(payload)
    }
    if (payload.modelId === PARAKEET_MODEL_ID) {
      const legacyPayload = payload as ParakeetDownloadCompletePayload
      for (const listener of this.completeListeners) {
        listener(legacyPayload)
      }
    }
  }

  private emitDownloadError(payload: LocalSpeechDownloadErrorPayload): void {
    for (const listener of this.localErrorListeners) {
      listener(payload)
    }
    if (payload.modelId === PARAKEET_MODEL_ID) {
      const legacyPayload = payload as ParakeetDownloadErrorPayload
      for (const listener of this.errorListeners) {
        listener(legacyPayload)
      }
    }
  }

  private async startParakeetDaemonSafely(): Promise<void> {
    try {
      await this.parakeetRunner.startDaemon(this.downloader.getModelDir())
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn('[speech] parakeet daemon start skipped:', message)
    }
  }

  private async stopParakeetDaemonSafely(): Promise<void> {
    if (!this.parakeetRunner.daemon.isRunning()) return
    try {
      await this.parakeetRunner.stopDaemon()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn('[speech] parakeet daemon stop failed:', message)
    }
  }

  private async startNemoServerSafely(): Promise<void> {
    try {
      await this.nemoServer.start()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn('[speech] nemotron server start skipped:', message)
    }
  }

  private async stopNemoServerSafely(): Promise<void> {
    if (!this.nemoServer.running) return
    try {
      await this.nemoServer.stop()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn('[speech] nemotron server stop failed:', message)
    }
  }

  private async startWhisperDaemonSafely(modelId: WhisperLocalSpeechModelId): Promise<void> {
    try {
      await this.whisperRunner.startDaemon(this.whisperDownloaders[modelId].getModelPath())
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn(`[speech] whisper (${modelId}) daemon start skipped:`, message)
    }
  }

  private async stopWhisperDaemonSafely(): Promise<void> {
    if (!this.whisperRunner.daemon.isRunning() && !this.whisperRunner.getActiveModelPath()) {
      return
    }
    try {
      await this.whisperRunner.stopDaemon()
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.warn('[speech] whisper daemon stop failed:', message)
    }
  }

  private async stopWhisperDaemonIfHoldingModel(
    modelId: WhisperLocalSpeechModelId
  ): Promise<void> {
    const modelPath = this.whisperDownloaders[modelId].getModelPath()
    const activePath = this.whisperRunner.getActiveModelPath()
    if (activePath === modelPath || (!activePath && this.getActiveModelId() === modelId)) {
      await this.stopWhisperDaemonSafely()
    }
  }
}

export function registerSpeechIpc(
  ipcMain: IpcMainLike,
  service: SpeechService,
  getWindows: () => Iterable<WebContentsWindowLike>
): () => void {
  const broadcast = (channel: string, payload: unknown): void => {
    for (const win of getWindows()) {
      if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
        win.webContents.send(channel, payload)
      }
    }
  }

  const invalidPayload = (error: string): Promise<SpeechActionResult> =>
    Promise.resolve({
      ok: false,
      status: service.getStatus(),
      error
    })

  ipcMain.handle(IPC.speechGetStatus, () => service.getStatus())
  ipcMain.handle(IPC.speechSaveCloudKey, (_event, input) => {
    if (!isPlainRecord(input)) {
      return invalidPayload('Invalid cloud speech key payload.')
    }
    if (!isCloudByokSpeechModelId(input.modelId)) {
      return invalidPayload(`Unsupported cloud speech model: ${String(input.modelId)}`)
    }
    return service.saveCloudKey({
      modelId: input.modelId,
      apiKey: typeof input.apiKey === 'string' ? input.apiKey : undefined,
      reuseSavedKey: input.reuseSavedKey === true,
      model: typeof input.model === 'string' ? input.model : undefined,
      activate: input.activate !== false
    })
  })
  ipcMain.handle(IPC.speechFetchOpenRouterModels, (_event, forceRefresh) =>
    service.fetchOpenRouterSttModels(forceRefresh === true)
  )
  ipcMain.handle(IPC.speechSaveGroqKey, (_event, input) => {
    if (!isPlainRecord(input)) {
      return invalidPayload('Invalid Groq speech key payload.')
    }
    if (!isGroqSpeechModelId(input.modelId)) {
      return invalidPayload(`Unsupported Groq speech model: ${String(input.modelId)}`)
    }
    return service.saveGroqKey({
      modelId: input.modelId,
      apiKey: typeof input.apiKey === 'string' ? input.apiKey : undefined,
      reuseSavedGroqKey: input.reuseSavedGroqKey === true,
      activate: input.activate !== false
    })
  })
  ipcMain.handle(IPC.speechSaveDeepgramKey, (_event, input) => {
    if (!isPlainRecord(input)) {
      return invalidPayload('Invalid Deepgram speech key payload.')
    }
    if (!isDeepgramSpeechModelId(input.modelId)) {
      return invalidPayload(`Unsupported Deepgram speech model: ${String(input.modelId)}`)
    }
    return service.saveDeepgramKey({
      modelId: input.modelId,
      apiKey: typeof input.apiKey === 'string' ? input.apiKey : undefined,
      reuseSavedDeepgramKey: input.reuseSavedDeepgramKey === true,
      activate: input.activate !== false
    })
  })
  ipcMain.handle(IPC.speechTestAndSaveCustomServer, (_event, input) => {
    if (!isPlainRecord(input)) {
      return invalidPayload('Invalid custom speech server payload.')
    }
    return service.testAndSaveCustomServer({
      baseUrl: typeof input.baseUrl === 'string' ? input.baseUrl : '',
      model: typeof input.model === 'string' ? input.model : '',
      apiKey: typeof input.apiKey === 'string' ? input.apiKey : undefined,
      activate: input.activate !== false
    })
  })
  ipcMain.handle(IPC.speechSelectModel, (_event, modelId) => {
    if (!isSpeechModelId(modelId)) {
      return invalidPayload(`Unsupported speech model: ${String(modelId)}`)
    }
    return service.selectModel(modelId)
  })
  ipcMain.handle(IPC.speechDisconnectProvider, (_event, input) => {
    if (!isPlainRecord(input)) {
      return invalidPayload('Invalid disconnect speech provider payload.')
    }
    if (!isSpeechModelId(input.modelId)) {
      return invalidPayload(`Unsupported speech model: ${String(input.modelId)}`)
    }
    const fallbackModelId =
      input.fallbackModelId === null
        ? null
        : isSpeechModelId(input.fallbackModelId)
          ? input.fallbackModelId
          : undefined
    return service.disconnectProvider({
      modelId: input.modelId,
      fallbackModelId
    })
  })
  ipcMain.handle(IPC.parakeetStartDownload, () => service.startParakeetDownload())
  ipcMain.handle(IPC.parakeetCancelDownload, () => service.cancelParakeetDownload())
  ipcMain.handle(IPC.parakeetDeleteModel, () => service.deleteParakeetModel())
  ipcMain.handle(IPC.speechLocalStartDownload, (_event, modelId) =>
    service.startLocalModelDownload(modelId as LocalSpeechModelId)
  )
  ipcMain.handle(IPC.speechLocalCancelDownload, (_event, modelId) =>
    service.cancelLocalModelDownload(modelId as LocalSpeechModelId)
  )
  ipcMain.handle(IPC.speechLocalDeleteModel, (_event, modelId) =>
    service.deleteLocalModel(modelId as LocalSpeechModelId)
  )

  const unsubStatus = service.onStatusChange((status) =>
    broadcast(IPC.speechStatusChanged, status)
  )
  const unsubProgress = service.onDownloadProgress((payload) =>
    broadcast(IPC.parakeetDownloadProgress, payload)
  )
  const unsubComplete = service.onDownloadComplete((payload) =>
    broadcast(IPC.parakeetDownloadComplete, payload)
  )
  const unsubError = service.onDownloadError((payload) =>
    broadcast(IPC.parakeetDownloadError, payload)
  )
  const unsubLocalProgress = service.onLocalDownloadProgress((payload) =>
    broadcast(IPC.speechLocalDownloadProgress, payload)
  )
  const unsubLocalComplete = service.onLocalDownloadComplete((payload) =>
    broadcast(IPC.speechLocalDownloadComplete, payload)
  )
  const unsubLocalError = service.onLocalDownloadError((payload) =>
    broadcast(IPC.speechLocalDownloadError, payload)
  )

  return () => {
    unsubStatus()
    unsubProgress()
    unsubComplete()
    unsubError()
    unsubLocalProgress()
    unsubLocalComplete()
    unsubLocalError()
  }
}
