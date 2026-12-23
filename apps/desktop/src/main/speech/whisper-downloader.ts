import { existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type {
  LocalSpeechDownloadProgressPayload,
  LocalSpeechModelStatus,
  WhisperLocalSpeechModelId
} from '../../shared/types'
import {
  assertConfiguredDownloadUrl,
  cancelActiveDownload,
  createActiveDownloadState,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  defaultHttpGet,
  discardPartial,
  downloadFileWithResume,
  formatMB,
  resolveHuggingFaceSpeechUrl,
  resolveSpeechModelSha256,
  resolveModelsRoot,
  verifyFileSha256,
  type ActiveDownloadState,
  type HttpGetLike
} from './http-download'

export interface WhisperModelSpec {
  readonly modelId: WhisperLocalSpeechModelId
  readonly filename: string
  readonly sha256: string
  readonly expectedSize: number
  readonly urlEnvVar: string
  readonly sha256EnvVar: string
  readonly sizeEnvVar: string
  readonly displayName: string
}

export const WHISPER_MODEL_SPECS: Record<WhisperLocalSpeechModelId, WhisperModelSpec> = {
  'tiny.en': {
    modelId: 'tiny.en',
    filename: 'ggml-tiny.en.bin',
    sha256: '921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f',
    expectedSize: 77_704_715,
    urlEnvVar: 'KESTREL_WHISPER_TINY_EN_URL',
    sha256EnvVar: 'KESTREL_WHISPER_TINY_EN_SHA256',
    sizeEnvVar: 'KESTREL_WHISPER_TINY_EN_SIZE',
    displayName: 'Whisper Tiny (English)'
  },
  'base.en': {
    modelId: 'base.en',
    filename: 'ggml-base.en.bin',
    sha256: 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002',
    expectedSize: 147_964_211,
    urlEnvVar: 'KESTREL_WHISPER_BASE_EN_URL',
    sha256EnvVar: 'KESTREL_WHISPER_BASE_EN_SHA256',
    sizeEnvVar: 'KESTREL_WHISPER_BASE_EN_SIZE',
    displayName: 'Whisper Base (English)'
  },
  'small.en': {
    modelId: 'small.en',
    filename: 'ggml-small.en.bin',
    sha256: 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d',
    expectedSize: 487_614_201,
    urlEnvVar: 'KESTREL_WHISPER_SMALL_EN_URL',
    sha256EnvVar: 'KESTREL_WHISPER_SMALL_EN_SHA256',
    sizeEnvVar: 'KESTREL_WHISPER_SMALL_EN_SIZE',
    displayName: 'Whisper Small (English)'
  },
  'medium.en': {
    modelId: 'medium.en',
    filename: 'ggml-medium.en.bin',
    sha256: 'cc37e93478338ec7700281a7ac30a10128929eb8f427dda2e865faa8f6da4356',
    expectedSize: 1_533_774_781,
    urlEnvVar: 'KESTREL_WHISPER_MEDIUM_EN_URL',
    sha256EnvVar: 'KESTREL_WHISPER_MEDIUM_EN_SHA256',
    sizeEnvVar: 'KESTREL_WHISPER_MEDIUM_EN_SIZE',
    displayName: 'Whisper Medium (English)'
  }
}

/** Tolerance ratio matching Vowen's 1% GGML file size validation. */
const SIZE_TOLERANCE_RATIO = 0.01

export interface WhisperDownloadConfig {
  url: string
  expectedSize: number
  expectedSha256: string
  authToken?: string
}

/** Resolve download URL, expected size, optional SHA-256, and HF token for a Whisper model. */
export function resolveWhisperDownloadConfig(
  modelId: WhisperLocalSpeechModelId,
  env: NodeJS.ProcessEnv = process.env
): WhisperDownloadConfig {
  const spec = WHISPER_MODEL_SPECS[modelId]
  const url = resolveHuggingFaceSpeechUrl(spec.filename, env, {
    directEnvVar: spec.urlEnvVar,
    fallbackUrl: ''
  })
  const expectedSha256 = resolveSpeechModelSha256(
    url, spec.filename, spec.sha256, env[spec.sha256EnvVar]
  )
  const rawSize = env[spec.sizeEnvVar]?.trim()
  const parsedSize = rawSize ? Number(rawSize) : Number.NaN
  const expectedSize =
    Number.isFinite(parsedSize) && parsedSize > 0 ? Math.round(parsedSize) : spec.expectedSize
  const authToken = env.KESTREL_HF_TOKEN?.trim() || env.HF_TOKEN?.trim() || undefined

  return {
    url,
    expectedSize,
    expectedSha256,
    authToken
  }
}

export interface WhisperDownloaderOptions {
  modelId: WhisperLocalSpeechModelId
  modelsRoot?: string
  url?: string
  expectedSize?: number
  expectedSha256?: string
  authToken?: string
  env?: NodeJS.ProcessEnv
  maxRedirects?: number
  maxAttempts?: number
  retryDelayMs?: (attempt: number) => number
  requestTimeoutMs?: number
  httpGet?: HttpGetLike
}

/**
 * Downloads, resumes, optionally SHA-256 verifies, and installs a local
 * GGML English Whisper model (`ggml-<id>.bin`) directly inside `modelsRoot`.
 */
export class WhisperDownloader {
  private readonly modelId: WhisperLocalSpeechModelId
  private readonly spec: WhisperModelSpec
  private readonly modelsRoot: string
  private readonly url: string
  private readonly expectedSize: number
  private readonly expectedSha256: string
  private readonly authToken?: string
  private readonly maxRedirects: number
  private readonly maxAttempts: number
  private readonly retryDelayMs: (attempt: number) => number
  private readonly requestTimeoutMs: number
  private readonly httpGet: HttpGetLike

  private activeState: ActiveDownloadState | null = null
  private activePromise: Promise<string> | null = null
  private statusSnapshot: LocalSpeechModelStatus

  constructor(options: WhisperDownloaderOptions) {
    this.modelId = options.modelId
    this.spec = WHISPER_MODEL_SPECS[options.modelId]
    const resolved = resolveWhisperDownloadConfig(options.modelId, options.env)
    this.modelsRoot = resolveModelsRoot(options.modelsRoot)
    this.url = (options.url ?? resolved.url).trim()
    this.expectedSize =
      options.expectedSize && options.expectedSize > 0
        ? Math.round(options.expectedSize)
        : resolved.expectedSize
    this.expectedSha256 = (options.expectedSha256 ?? resolved.expectedSha256)
      .trim()
      .toLowerCase()
    this.authToken = (options.authToken ?? resolved.authToken)?.trim() || undefined
    this.maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
    this.retryDelayMs = options.retryDelayMs ?? ((attempt) => 2_000 * attempt)
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this.httpGet = options.httpGet ?? defaultHttpGet

    this.statusSnapshot = this.buildIdleStatus(null)
  }

  getModelId(): WhisperLocalSpeechModelId {
    return this.modelId
  }

  getModelsRoot(): string {
    return this.modelsRoot
  }

  getDownloadUrl(): string {
    return this.url
  }

  getModelPath(): string {
    return join(this.modelsRoot, this.spec.filename)
  }

  isDownloaded(): boolean {
    const modelPath = this.getModelPath()
    if (!existsSync(modelPath) || this.expectedSize <= 0) return false
    try {
      const size = statSync(modelPath).size
      return Math.abs(size - this.expectedSize) / this.expectedSize < SIZE_TOLERANCE_RATIO
    } catch {
      return false
    }
  }

  isDownloading(): boolean {
    return this.activeState !== null
  }

  getStatus(): LocalSpeechModelStatus {
    if (this.activeState) {
      return { ...this.statusSnapshot, downloaded: false, downloading: true }
    }
    return this.buildIdleStatus(this.statusSnapshot.error)
  }

  cancel(): boolean {
    return cancelActiveDownload(this.activeState)
  }

  deleteModel(): boolean {
    if (this.activeState) {
      this.cancel()
    }
    const modelPath = this.getModelPath()
    discardPartial(`${modelPath}.partial`)

    if (!existsSync(modelPath)) {
      this.statusSnapshot = this.buildIdleStatus(null)
      return false
    }

    try {
      unlinkSync(modelPath)
    } catch {
      return false
    }
    this.statusSnapshot = this.buildIdleStatus(null)
    return true
  }

  async download(
    onProgress?: (payload: LocalSpeechDownloadProgressPayload) => void
  ): Promise<string> {
    if (this.activePromise) return this.activePromise

    const modelPath = this.getModelPath()
    if (this.isDownloaded()) {
      this.statusSnapshot = this.buildIdleStatus(null)
      return modelPath
    }

    mkdirSync(this.modelsRoot, { recursive: true })
    const partPath = `${modelPath}.partial`

    const state = createActiveDownloadState()
    this.activeState = state
    this.statusSnapshot = {
      downloaded: false,
      downloading: true,
      progress: 0,
      downloadedMB: '0.0',
      totalMB: formatMB(this.expectedSize),
      sizeMB: Math.round(this.expectedSize / 1024 / 1024),
      error: null
    }

    const assertNotCancelled = (): void => {
      if (state.cancelled) {
        throw new Error('Download cancelled')
      }
    }

    const run = async (): Promise<string> => {
      let downloadedBinary = false
      try {
        assertConfiguredDownloadUrl(
          this.url,
          `${this.spec.displayName} download URL is not configured. Set KESTREL_HF_SPEECH_REPO (or ${this.spec.urlEnvVar}) in apps/desktop/.env.local.`
        )

        await downloadFileWithResume({
          url: this.url,
          partPath,
          expectedSize: this.expectedSize,
          label: this.spec.displayName,
          authToken: this.authToken,
          maxRedirects: this.maxRedirects,
          maxAttempts: this.maxAttempts,
          retryDelayMs: this.retryDelayMs,
          requestTimeoutMs: this.requestTimeoutMs,
          httpGet: this.httpGet,
          state,
          onProgress: (downloaded, total) => {
            const effectiveTotal =
              Number.isFinite(total) && total > 0 ? total : this.expectedSize
            const progress =
              effectiveTotal > 0
                ? Math.min(100, Math.floor((downloaded / effectiveTotal) * 100))
                : 0
            const downloadedMB = formatMB(downloaded)
            const totalMB = formatMB(effectiveTotal)

            this.statusSnapshot = {
              downloaded: false,
              downloading: true,
              progress,
              downloadedMB,
              totalMB,
              sizeMB: Math.round(this.expectedSize / 1024 / 1024),
              error: null
            }

            onProgress?.({
              modelId: this.modelId,
              downloaded,
              total: effectiveTotal,
              progress,
              downloadedMB,
              totalMB
            })
          }
        })
        downloadedBinary = true
        assertNotCancelled()

        try {
          await verifyFileSha256(partPath, this.expectedSha256, this.spec.displayName)
        } catch (err) {
          discardPartial(partPath)
          throw err
        }

        assertNotCancelled()
        if (existsSync(modelPath)) unlinkSync(modelPath)
        renameSync(partPath, modelPath)
        discardPartial(partPath)

        if (!this.isDownloaded()) {
          if (existsSync(modelPath)) unlinkSync(modelPath)
          throw new Error(
            `${this.spec.displayName} download size did not match expected ${this.expectedSize} bytes.`
          )
        }

        this.statusSnapshot = this.buildIdleStatus(null)
        onProgress?.({
          modelId: this.modelId,
          downloaded: this.expectedSize,
          total: this.expectedSize,
          progress: 100,
          downloadedMB: formatMB(this.expectedSize),
          totalMB: formatMB(this.expectedSize)
        })

        return modelPath
      } catch (error) {
        if (downloadedBinary || state.cancelled) {
          discardPartial(partPath)
        }
        const message = error instanceof Error ? error.message : String(error)
        this.statusSnapshot = this.buildIdleStatus(state.cancelled ? null : message)
        throw error
      } finally {
        state.onCancel = null
        state.request = null
        state.response = null
        state.writeStream = null
        if (this.activeState === state) {
          this.activeState = null
        }
        this.activePromise = null
      }
    }

    this.activePromise = run()
    return this.activePromise
  }

  private buildIdleStatus(error: string | null): LocalSpeechModelStatus {
    const downloaded = this.isDownloaded()
    return {
      downloaded,
      downloading: false,
      progress: downloaded ? 100 : 0,
      downloadedMB: downloaded ? formatMB(this.expectedSize) : '0.0',
      totalMB: formatMB(this.expectedSize),
      sizeMB: Math.round(this.expectedSize / 1024 / 1024),
      error
    }
  }
}
