import {
  IPC,
  isSpeechModelId,
  type DisconnectSpeechProviderInput,
  type GroqSpeechModelId,
  type ParakeetDownloadCompletePayload,
  type ParakeetDownloadErrorPayload,
  type ParakeetDownloadProgressPayload,
  type SaveCustomSpeechServerInput,
  type SaveGroqSpeechKeyInput,
  type SpeechActionResult,
  type SpeechModelId,
  type SpeechProviderStatus
} from '../../shared/types'
import { normalizeTranscript, type AsrResult, type LiveTranscriber, type LiveTurn, type LiveTurnHandlers } from '../live-asr'
import { ASR_SAMPLE_RATE, encodePcm16, encodeWav } from '../pcm'
import type { ProviderKeyStore } from '../provider-key-store'
import type { SettingsStore } from '../settings-store'
import { testCustomServer, transcribeWithCustomServer } from './custom-server'
import { GroqSpeechClient, groqSlotForModelId, type SpeechFetchLike } from './groq-stt'
import { ParakeetOnnxRunner, type ParakeetBinaryPaths } from './parakeet-daemon'
import { PARAKEET_MODEL_ID, ParakeetDownloader } from './parakeet-downloader'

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

export interface SpeechServiceOptions {
  settingsStore: SettingsStore
  keyStore: ProviderKeyStore
  downloader?: ParakeetDownloader
  parakeetRunner?: ParakeetOnnxRunner
  groqClient?: GroqSpeechClient
  modelsRoot?: string
  binaryPaths?: ParakeetBinaryPaths
  fetch?: SpeechFetchLike
  onStatusChange?: (status: SpeechProviderStatus) => void
  onDownloadProgress?: (payload: ParakeetDownloadProgressPayload) => void
  onDownloadComplete?: (payload: ParakeetDownloadCompletePayload) => void
  onDownloadError?: (payload: ParakeetDownloadErrorPayload) => void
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

/**
 * Unified Speech Models service matching Vowen's provider/model routing:
 * - Parakeet V2 ONNX (local bundled binaries + downloadable int8 model)
 * - Groq Whisper Large v3 Turbo / Whisper Large v3 (strict BYOK)
 * - Custom OpenAI-compatible STT server (optional model & optional API key)
 */
export class SpeechService {
  private readonly settingsStore: SettingsStore
  private readonly keyStore: ProviderKeyStore
  private readonly downloader: ParakeetDownloader
  private readonly parakeetRunner: ParakeetOnnxRunner
  private readonly groqClient: GroqSpeechClient
  private readonly fetchImpl: SpeechFetchLike
  private readonly onNotReadyNotice?: (message: string) => void
  private readonly onRequireSpeechSetup?: () => void

  private readonly statusListeners = new Set<(status: SpeechProviderStatus) => void>()
  private readonly progressListeners = new Set<(payload: ParakeetDownloadProgressPayload) => void>()
  private readonly completeListeners = new Set<(payload: ParakeetDownloadCompletePayload) => void>()
  private readonly errorListeners = new Set<(payload: ParakeetDownloadErrorPayload) => void>()

  private activeDownloadPromise: Promise<void> | null = null

  constructor(options: SpeechServiceOptions) {
    this.settingsStore = options.settingsStore
    this.keyStore = options.keyStore
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.downloader =
      options.downloader ?? new ParakeetDownloader({ modelsRoot: options.modelsRoot })
    this.parakeetRunner =
      options.parakeetRunner ??
      new ParakeetOnnxRunner({
        binaryPaths: options.binaryPaths
      })
    this.groqClient =
      options.groqClient ??
      new GroqSpeechClient({
        keyStore: this.keyStore,
        fetch: this.fetchImpl
      })
    this.onNotReadyNotice = options.onNotReadyNotice
    this.onRequireSpeechSetup = options.onRequireSpeechSetup

    if (options.onStatusChange) this.statusListeners.add(options.onStatusChange)
    if (options.onDownloadProgress) this.progressListeners.add(options.onDownloadProgress)
    if (options.onDownloadComplete) this.completeListeners.add(options.onDownloadComplete)
    if (options.onDownloadError) this.errorListeners.add(options.onDownloadError)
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

  getActiveModelId(): SpeechModelId | null {
    return this.settingsStore.load().speech.activeModelId
  }

  isModelReady(modelId: SpeechModelId | null | undefined): boolean {
    if (!modelId || !isSpeechModelId(modelId)) return false
    switch (modelId) {
      case PARAKEET_MODEL_ID:
        return this.downloader.isDownloaded()
      case 'whisper-large-v3-turbo-groq':
      case 'whisper-large-v3-groq':
        return this.keyStore.hasKey(groqSlotForModelId(modelId))
      case 'custom-server': {
        const custom = this.settingsStore.load().speech.customServer
        return custom.configured && custom.baseUrl.trim().length > 0
      }
    }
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
    return {
      activeModelId: settings.activeModelId,
      parakeet: this.downloader.getStatus(),
      groqTurbo: {
        configured: this.keyStore.hasKey(groqSlotForModelId('whisper-large-v3-turbo-groq')),
        maskedKey: this.keyStore.getMaskedKey(groqSlotForModelId('whisper-large-v3-turbo-groq'))
      },
      groqV3: {
        configured: this.keyStore.hasKey(groqSlotForModelId('whisper-large-v3-groq')),
        maskedKey: this.keyStore.getMaskedKey(groqSlotForModelId('whisper-large-v3-groq'))
      },
      customServer: {
        configured: settings.customServer.configured,
        baseUrl: settings.customServer.baseUrl,
        model: settings.customServer.model,
        hasApiKey: customHasKey,
        maskedKey: this.keyStore.getMaskedKey('speech:custom-server')
      },
      hasReusableGroqKey:
        this.keyStore.hasReusableGroqKey('speech:whisper-large-v3-turbo-groq') ||
        this.keyStore.hasReusableGroqKey('speech:whisper-large-v3-groq')
    }
  }

  saveGroqKey(input: SaveGroqSpeechKeyInput & { activate?: boolean }): SpeechActionResult {
    const modelId: GroqSpeechModelId = input.modelId
    let resolvedKey = ''

    if (input.reuseSavedGroqKey) {
      resolvedKey = this.keyStore.findReusableGroqKey(groqSlotForModelId(modelId))?.trim() ?? ''
      if (!resolvedKey) {
        return {
          ok: false,
          status: this.getStatus(),
          error: 'No saved Groq API key found.'
        }
      }
    } else {
      resolvedKey = typeof input.apiKey === 'string' ? input.apiKey.trim() : ''
      if (!resolvedKey) {
        return {
          ok: false,
          status: this.getStatus(),
          error: 'Groq API key is required.'
        }
      }
    }

    this.keyStore.setKey(groqSlotForModelId(modelId), resolvedKey)

    if (input.activate !== false) {
      const current = this.settingsStore.load().speech
      this.settingsStore.save({
        speech: {
          ...current,
          activeModelId: modelId
        }
      })
      void this.stopParakeetDaemonSafely()
    }

    const status = this.emitStatus()
    return { ok: true, status }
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
      await this.stopParakeetDaemonSafely()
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

    if (modelId === PARAKEET_MODEL_ID) {
      await this.startParakeetDaemonSafely()
    } else {
      await this.stopParakeetDaemonSafely()
    }

    const status = this.emitStatus()
    return { ok: true, status }
  }

  async disconnectProvider(input: DisconnectSpeechProviderInput): Promise<SpeechActionResult> {
    const { modelId, fallbackModelId } = input

    if (modelId === 'whisper-large-v3-turbo-groq' || modelId === 'whisper-large-v3-groq') {
      this.keyStore.clearKey(groqSlotForModelId(modelId))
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
      if (nextActive === PARAKEET_MODEL_ID) {
        await this.startParakeetDaemonSafely()
      } else {
        await this.stopParakeetDaemonSafely()
      }
    }

    const status = this.emitStatus()
    return { ok: true, status }
  }

  async startParakeetDownload(
    options: { selectAfterDownload?: boolean } = {}
  ): Promise<SpeechActionResult> {
    if (this.downloader.isDownloaded()) {
      if (options.selectAfterDownload !== false) {
        return this.selectModel(PARAKEET_MODEL_ID)
      }
      const status = this.emitStatus()
      return { ok: true, status }
    }

    if (!this.activeDownloadPromise) {
      const selectAfter = options.selectAfterDownload !== false
      this.activeDownloadPromise = (async () => {
        try {
          await this.downloader.download((progress) => {
            for (const listener of this.progressListeners) {
              listener(progress)
            }
          })

          if (selectAfter) {
            const current = this.settingsStore.load().speech
            this.settingsStore.save({
              speech: {
                ...current,
                activeModelId: PARAKEET_MODEL_ID
              }
            })
            await this.startParakeetDaemonSafely()
          }

          const status = this.emitStatus()
          const completePayload: ParakeetDownloadCompletePayload = {
            modelId: PARAKEET_MODEL_ID,
            status
          }
          for (const listener of this.completeListeners) {
            listener(completePayload)
          }
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          const cancelled = message === 'Download cancelled'
          const status = this.emitStatus()
          const errorPayload: ParakeetDownloadErrorPayload = {
            modelId: PARAKEET_MODEL_ID,
            error: message,
            cancelled,
            status
          }
          for (const listener of this.errorListeners) {
            listener(errorPayload)
          }
        } finally {
          this.activeDownloadPromise = null
        }
      })()
    }

    const status = this.emitStatus()
    return { ok: true, status }
  }

  async waitForDownload(): Promise<void> {
    if (this.activeDownloadPromise) {
      await this.activeDownloadPromise
    }
  }

  cancelParakeetDownload(): SpeechActionResult {
    this.downloader.cancel()
    const status = this.emitStatus()
    return { ok: true, status }
  }

  async deleteParakeetModel(): Promise<SpeechActionResult> {
    await this.stopParakeetDaemonSafely()
    this.downloader.deleteModel()

    const current = this.settingsStore.load().speech
    if (current.activeModelId === PARAKEET_MODEL_ID) {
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

  async warmupActiveModel(): Promise<void> {
    if (this.getActiveModelId() === PARAKEET_MODEL_ID && this.downloader.isDownloaded()) {
      await this.startParakeetDaemonSafely()
    }
  }

  async shutdown(): Promise<void> {
    if (this.downloader.isDownloading()) {
      this.downloader.cancel()
    }
    await this.stopParakeetDaemonSafely()
  }

  createLiveTranscriber(): SpeechLiveTranscriber {
    const service = this
    return {
      isReady: () => service.isReady(),
      startTurn(_handlers?: LiveTurnHandlers): LiveTurn {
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
            const rawText = await service.transcribeWavForModel(
              activeModelId,
              wavBuffer,
              abortController.signal
            )

            if (cancelled) {
              return {
                text: '',
                latencyMs: Date.now() - startedAt,
                provider: activeModelId
              }
            }

            const result: AsrResult = {
              text: normalizeTranscript(rawText),
              latencyMs: Date.now() - startedAt,
              provider: activeModelId
            }
            return result
          }
        }
      },
      dispose(): void {
        // Service owns daemon shutdown.
      }
    }
  }

  private async transcribeWavForModel(
    modelId: SpeechModelId,
    wavBuffer: Uint8Array,
    signal: AbortSignal
  ): Promise<string> {
    switch (modelId) {
      case PARAKEET_MODEL_ID:
        return this.parakeetRunner.transcribeWav(wavBuffer, {
          modelDir: this.downloader.getModelDir()
        })
      case 'whisper-large-v3-turbo-groq':
      case 'whisper-large-v3-groq':
        return this.groqClient.transcribe(wavBuffer, {
          modelId,
          signal
        })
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

  private emitStatus(): SpeechProviderStatus {
    const status = this.getStatus()
    for (const listener of this.statusListeners) {
      listener(status)
    }
    return status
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

  ipcMain.handle(IPC.speechGetStatus, () => service.getStatus())
  ipcMain.handle(IPC.speechSaveGroqKey, (_event, input) =>
    service.saveGroqKey(input as SaveGroqSpeechKeyInput)
  )
  ipcMain.handle(IPC.speechTestAndSaveCustomServer, (_event, input) =>
    service.testAndSaveCustomServer(input as SaveCustomSpeechServerInput)
  )
  ipcMain.handle(IPC.speechSelectModel, (_event, modelId) =>
    service.selectModel(modelId as SpeechModelId)
  )
  ipcMain.handle(IPC.speechDisconnectProvider, (_event, input) =>
    service.disconnectProvider(input as DisconnectSpeechProviderInput)
  )
  ipcMain.handle(IPC.parakeetStartDownload, () => service.startParakeetDownload())
  ipcMain.handle(IPC.parakeetCancelDownload, () => service.cancelParakeetDownload())
  ipcMain.handle(IPC.parakeetDeleteModel, () => service.deleteParakeetModel())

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

  return () => {
    unsubStatus()
    unsubProgress()
    unsubComplete()
    unsubError()
  }
}
