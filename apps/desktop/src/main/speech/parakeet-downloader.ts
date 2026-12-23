import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import type {
  ParakeetDownloadProgressPayload,
  ParakeetModelStatus
} from '../../shared/types'
import {
  assertConfiguredDownloadUrl,
  cancelActiveDownload,
  createActiveDownloadState,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  defaultHttpGet,
  deleteDirectoryRecursive,
  discardPartial,
  downloadFileWithResume,
  extractTarGz,
  finalizeExtractedDirectory,
  formatMB,
  resolveHuggingFaceSpeechUrl,
  resolveSpeechModelSha256,
  resolveModelsRoot,
  verifyFileSha256,
  type ActiveDownloadState,
  type HttpGetLike,
  type IncomingHttpMessageLike,
  type OutgoingHttpRequestLike
} from './http-download'

export {
  extractTarGz,
  resolveModelsRoot,
  type HttpGetLike,
  type IncomingHttpMessageLike,
  type OutgoingHttpRequestLike
}

export const PARAKEET_MODEL_ID = 'parakeet-tdt-0.6b-v2' as const
export const PARAKEET_ONNX_FOLDER = 'parakeet-tdt-0.6b-v2-int8'
export const PARAKEET_ONNX_ARCHIVE_FILE = 'parakeet-tdt-0.6b-v2-int8.tar.gz'
export const PARAKEET_ONNX_URL = ''
export const PARAKEET_ONNX_SIZE = 473_187_124
const PARAKEET_EXTRACTED_BYTES = 661_331_545
export const PARAKEET_ONNX_SIZE_MB = Math.round(PARAKEET_ONNX_SIZE / 1024 / 1024)
export const PARAKEET_ONNX_SHA256 = 'f0d4d8f0cae72f78010e4f2c71e2b1f0efb934104833db11a13b9bac41dcd1c7'

export interface ParakeetDownloadConfig {
  url: string
  expectedSize: number
  expectedSha256: string
  authToken?: string
}

export function resolveParakeetDownloadConfig(
  env: NodeJS.ProcessEnv = process.env
): ParakeetDownloadConfig {
  const url = resolveHuggingFaceSpeechUrl(PARAKEET_ONNX_ARCHIVE_FILE, env, {
    directEnvVar: 'KESTREL_PARAKEET_MODEL_URL',
    fallbackUrl: PARAKEET_ONNX_URL
  })
  const expectedSha256 = resolveSpeechModelSha256(
    url, PARAKEET_ONNX_ARCHIVE_FILE, PARAKEET_ONNX_SHA256, env.KESTREL_PARAKEET_MODEL_SHA256
  )
  const rawSize = env.KESTREL_PARAKEET_MODEL_SIZE?.trim()
  const parsedSize = rawSize ? Number(rawSize) : Number.NaN
  const expectedSize =
    Number.isFinite(parsedSize) && parsedSize > 0 ? Math.round(parsedSize) : PARAKEET_ONNX_SIZE
  const authToken = env.KESTREL_HF_TOKEN?.trim() || env.HF_TOKEN?.trim() || undefined

  return {
    url,
    expectedSize,
    expectedSha256,
    authToken
  }
}

export interface ParakeetDownloaderOptions {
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
 * Downloads, resumes, SHA-256 verifies, and extracts Kestrel's Parakeet V2 ONNX
 * int8 bundle into `<modelsRoot>/parakeet-tdt-0.6b-v2-int8`.
 */
export class ParakeetDownloader {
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
  private statusSnapshot: ParakeetModelStatus

  constructor(options: ParakeetDownloaderOptions = {}) {
    const resolved = resolveParakeetDownloadConfig(options.env)
    this.modelsRoot = resolveModelsRoot(options.modelsRoot)
    this.url = (options.url ?? resolved.url).trim()
    this.expectedSize = options.expectedSize ?? resolved.expectedSize
    this.expectedSha256 = (options.expectedSha256 ?? resolved.expectedSha256).trim().toLowerCase()
    this.authToken = (options.authToken ?? resolved.authToken)?.trim() || undefined
    this.maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
    this.retryDelayMs = options.retryDelayMs ?? ((attempt) => 2_000 * attempt)
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this.httpGet = options.httpGet ?? defaultHttpGet

    this.statusSnapshot = this.buildIdleStatus(null)
  }

  getModelsRoot(): string {
    return this.modelsRoot
  }

  getDownloadUrl(): string {
    return this.url
  }

  getModelDir(): string {
    return join(this.modelsRoot, PARAKEET_ONNX_FOLDER)
  }

  isDownloaded(): boolean {
    const dir = this.getModelDir()
    if (!existsSync(dir)) return false
    try {
      return readdirSync(dir).some((entry) => entry.endsWith('.onnx'))
    } catch {
      return false
    }
  }

  isDownloading(): boolean {
    return this.activeState !== null
  }

  getStatus(): ParakeetModelStatus {
    if (this.activeState) {
      return { ...this.statusSnapshot, downloaded: false, downloading: true }
    }
    const downloaded = this.isDownloaded()
    return {
      ...this.statusSnapshot,
      downloaded,
      downloading: false,
      progress: downloaded ? 100 : 0,
      downloadedMB: downloaded ? formatMB(this.expectedSize) : '0.0',
      totalMB: formatMB(this.expectedSize),
      sizeMB: Math.round(this.expectedSize / 1024 / 1024)
    }
  }

  cancel(): boolean {
    return cancelActiveDownload(this.activeState)
  }

  deleteModel(): boolean {
    if (this.activeState) {
      this.cancel()
    }
    const partPath = join(this.modelsRoot, `${PARAKEET_ONNX_FOLDER}.tar.gz.partial`)
    discardPartial(partPath)

    const extractDir = join(this.modelsRoot, `${PARAKEET_ONNX_FOLDER}.extracting`)
    deleteDirectoryRecursive(extractDir)

    const modelDir = this.getModelDir()
    if (!existsSync(modelDir)) {
      this.statusSnapshot = this.buildIdleStatus(null)
      return false
    }

    deleteDirectoryRecursive(modelDir)
    this.statusSnapshot = this.buildIdleStatus(null)
    return true
  }

  async download(
    onProgress?: (payload: ParakeetDownloadProgressPayload) => void
  ): Promise<string> {
    if (this.activePromise) return this.activePromise

    const modelDir = this.getModelDir()
    if (this.isDownloaded()) {
      this.statusSnapshot = this.buildIdleStatus(null)
      return modelDir
    }

    mkdirSync(this.modelsRoot, { recursive: true })
    const partPath = join(this.modelsRoot, `${PARAKEET_ONNX_FOLDER}.tar.gz.partial`)
    const extractDir = join(this.modelsRoot, `${PARAKEET_ONNX_FOLDER}.extracting`)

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
      let downloadedArchive = false
      try {
        assertConfiguredDownloadUrl(
          this.url,
          'Parakeet V2 download URL is not configured. Set KESTREL_HF_SPEECH_REPO (or KESTREL_PARAKEET_MODEL_URL) in apps/desktop/.env.local.'
        )

        await downloadFileWithResume({
          url: this.url,
          partPath,
          expectedSize: this.expectedSize,
          extractionBytes: this.expectedSha256 === PARAKEET_ONNX_SHA256 ? PARAKEET_EXTRACTED_BYTES : 0,
          label: 'Parakeet ONNX model',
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
              modelId: PARAKEET_MODEL_ID,
              downloaded,
              total: effectiveTotal,
              progress,
              downloadedMB,
              totalMB
            })
          }
        })
        downloadedArchive = true
        assertNotCancelled()

        try {
          await verifyFileSha256(partPath, this.expectedSha256, 'Parakeet ONNX model')
        } catch (err) {
          discardPartial(partPath)
          throw err
        }

        assertNotCancelled()
        deleteDirectoryRecursive(extractDir)
        mkdirSync(extractDir, { recursive: true })
        await extractTarGz(partPath, extractDir)
        assertNotCancelled()

        finalizeExtractedDirectory(extractDir, modelDir, (entries) =>
          entries.some((entry) => entry.endsWith('.onnx'))
        )

        if (!this.isDownloaded()) {
          deleteDirectoryRecursive(modelDir)
          throw new Error('Extracted Parakeet ONNX archive contained no .onnx model files.')
        }

        discardPartial(partPath)
        this.statusSnapshot = this.buildIdleStatus(null)

        onProgress?.({
          modelId: PARAKEET_MODEL_ID,
          downloaded: this.expectedSize,
          total: this.expectedSize,
          progress: 100,
          downloadedMB: formatMB(this.expectedSize),
          totalMB: formatMB(this.expectedSize)
        })

        return modelDir
      } catch (error) {
        if (downloadedArchive || state.cancelled) {
          discardPartial(partPath)
        }
        deleteDirectoryRecursive(extractDir)
        deleteDirectoryRecursive(modelDir)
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

  private buildIdleStatus(error: string | null): ParakeetModelStatus {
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
