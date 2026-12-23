import { existsSync, mkdirSync, renameSync, statSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type {
  LocalSpeechDownloadProgressPayload,
  LocalSpeechModelStatus
} from '../../shared/types'
import { defaultKestrelHome, NEMO_MODEL_FILE, resolveNemoPaths } from '../nemo-server'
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
  extractZip,
  finalizeExtractedDirectory,
  formatMB,
  resolveHuggingFaceSpeechUrl,
  resolveSpeechModelSha256,
  verifyFileSha256,
  type ActiveDownloadState,
  type HttpGetLike
} from './http-download'

export const NEMOTRON_MODEL_ID = 'nemotron-streaming-en' as const
export const NEMOTRON_MODEL_FILE = NEMO_MODEL_FILE
export const NEMOTRON_MODEL_URL = ''
export const NEMOTRON_MODEL_SIZE = 699_872_960
export const NEMOTRON_MODEL_SIZE_MB = Math.round(NEMOTRON_MODEL_SIZE / 1024 / 1024)
export const NEMOTRON_MODEL_SHA256 = 'd9a01898d2a611c8764e23a1c2f45e70bbd5a425dc4de93692ac951dd603812d'

export const NEMO_ENGINE_URL =
  'https://github.com/NVIDIA/NeMo-Speech.cpp/releases/download/v0.3.0/nemo-speech-0.3.0-windows-x86_64-cpu.zip'
export const NEMO_ENGINE_SIZE = 8_694_509
const NEMO_ENGINE_EXTRACTED_BYTES = 33_072_106
export const NEMO_ENGINE_SHA256 =
  '4ed9740e361e4653f56c3dce7d1e81883a1c8b831c1bd7d01567fff1130b5b05'

export interface NemotronDownloadConfig {
  modelUrl: string
  modelExpectedSize: number
  modelExpectedSha256: string
  engineUrl: string
  engineExpectedSize: number
  engineExpectedSha256: string
  authToken?: string
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  const trimmed = raw?.trim()
  if (!trimmed) return fallback
  const parsed = Number(trimmed)
  return Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : fallback
}

export function resolveNemotronDownloadConfig(
  env: NodeJS.ProcessEnv = process.env
): NemotronDownloadConfig {
  const modelUrl = resolveHuggingFaceSpeechUrl(NEMOTRON_MODEL_FILE, env, {
    directEnvVar: 'KESTREL_NEMOTRON_MODEL_URL',
    fallbackUrl: NEMOTRON_MODEL_URL
  })
  const modelExpectedSha256 = resolveSpeechModelSha256(
    modelUrl, NEMOTRON_MODEL_FILE, NEMOTRON_MODEL_SHA256, env.KESTREL_NEMOTRON_MODEL_SHA256
  )
  const modelExpectedSize = parsePositiveInt(env.KESTREL_NEMOTRON_MODEL_SIZE, NEMOTRON_MODEL_SIZE)

  const customEngineUrl = env.KESTREL_NEMO_ENGINE_URL?.trim()
  const engineUrl = customEngineUrl || NEMO_ENGINE_URL
  const customEngineSha = env.KESTREL_NEMO_ENGINE_SHA256?.trim()
  // Enforce the pinned NVIDIA SHA-256 for the default release, or custom SHA when provided.
  const engineExpectedSha256 = (
    customEngineSha ?? (customEngineUrl ? '' : NEMO_ENGINE_SHA256)
  ).toLowerCase()
  const engineExpectedSize = parsePositiveInt(env.KESTREL_NEMO_ENGINE_SIZE, NEMO_ENGINE_SIZE)

  const authToken = env.KESTREL_HF_TOKEN?.trim() || env.HF_TOKEN?.trim() || undefined

  return {
    modelUrl,
    modelExpectedSize,
    modelExpectedSha256,
    engineUrl,
    engineExpectedSize,
    engineExpectedSha256,
    authToken
  }
}

export interface NemotronDownloaderOptions {
  home?: string
  modelsRoot?: string
  modelPath?: string
  executablePath?: string
  modelUrl?: string
  modelExpectedSize?: number
  modelExpectedSha256?: string
  engineUrl?: string
  engineExpectedSize?: number
  engineExpectedSha256?: string
  authToken?: string
  env?: NodeJS.ProcessEnv
  maxRedirects?: number
  maxAttempts?: number
  retryDelayMs?: (attempt: number) => number
  requestTimeoutMs?: number
  httpGet?: HttpGetLike
}

export interface NemotronInstallPaths {
  modelPath: string
  executablePath: string
}

function isTarGzUrl(url: string): boolean {
  try {
    const pathname = new URL(url).pathname.toLowerCase()
    return pathname.endsWith('.tar.gz') || pathname.endsWith('.tgz')
  } catch {
    return url.toLowerCase().includes('.tar.gz')
  }
}

/**
 * Downloads, resumes, SHA-256 verifies, and installs the local NVIDIA Nemotron
 * Speech 0.6B `.gguf` weights (plus `nemo-speech` CPU runtime if missing).
 */
export class NemotronDownloader {
  private readonly home: string
  private readonly modelsRoot: string
  private readonly modelPath: string
  private readonly executablePath: string
  private readonly engineInstallDir: string
  private readonly modelUrl: string
  private readonly modelExpectedSize: number
  private readonly modelExpectedSha256: string
  private readonly engineUrl: string
  private readonly engineExpectedSize: number
  private readonly engineExpectedSha256: string
  private readonly authToken?: string
  private readonly maxRedirects: number
  private readonly maxAttempts: number
  private readonly retryDelayMs: (attempt: number) => number
  private readonly requestTimeoutMs: number
  private readonly httpGet: HttpGetLike

  private activeState: ActiveDownloadState | null = null
  private activePromise: Promise<NemotronInstallPaths> | null = null
  private statusSnapshot: LocalSpeechModelStatus

  constructor(options: NemotronDownloaderOptions = {}) {
    const env = options.env ?? process.env
    const resolved = resolveNemotronDownloadConfig(env)
    const defaultPaths = resolveNemoPaths(env)

    const explicitRoot = options.modelsRoot?.trim()
    this.home =
      options.home?.trim() || (explicitRoot ? dirname(explicitRoot) : defaultKestrelHome(env))
    this.modelsRoot = explicitRoot || join(this.home, 'models')

    const explicitHomeOrRoot = Boolean(options.home?.trim() || explicitRoot)
    this.modelPath =
      options.modelPath?.trim() ||
      (explicitHomeOrRoot ? join(this.modelsRoot, NEMOTRON_MODEL_FILE) : defaultPaths.modelPath)

    const exeName = process.platform === 'win32' ? 'nemo-speech.exe' : 'nemo-speech'
    this.engineInstallDir = join(this.home, 'bin', 'nemo-speech')
    this.executablePath =
      options.executablePath?.trim() ||
      (explicitHomeOrRoot
        ? join(this.engineInstallDir, 'bin', exeName)
        : defaultPaths.executablePath)

    this.modelUrl = (options.modelUrl ?? resolved.modelUrl).trim()
    this.modelExpectedSize = options.modelExpectedSize ?? resolved.modelExpectedSize
    this.modelExpectedSha256 = (
      options.modelExpectedSha256 ?? resolved.modelExpectedSha256
    )
      .trim()
      .toLowerCase()
    this.engineUrl = (options.engineUrl ?? resolved.engineUrl).trim()
    this.engineExpectedSize = options.engineExpectedSize ?? resolved.engineExpectedSize
    this.engineExpectedSha256 = (
      options.engineExpectedSha256 ?? resolved.engineExpectedSha256
    )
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

  getHome(): string {
    return this.home
  }

  getModelsRoot(): string {
    return this.modelsRoot
  }

  getModelPath(): string {
    return this.modelPath
  }

  getModelUrl(): string {
    return this.modelUrl
  }

  getExecutablePath(): string {
    return this.executablePath
  }

  isModelFilePresent(): boolean {
    if (!existsSync(this.modelPath)) return false
    try {
      return statSync(this.modelPath).size > 0
    } catch {
      return false
    }
  }

  isEnginePresent(): boolean {
    return existsSync(this.executablePath)
  }

  isDownloaded(): boolean {
    return this.isModelFilePresent() && this.isEnginePresent()
  }

  isDownloading(): boolean {
    return this.activeState !== null
  }

  getStatus(): LocalSpeechModelStatus {
    if (this.activeState) {
      return { ...this.statusSnapshot, downloaded: false, downloading: true }
    }
    const downloaded = this.isDownloaded()
    return {
      ...this.statusSnapshot,
      downloaded,
      downloading: false,
      progress: downloaded ? 100 : 0,
      downloadedMB: downloaded ? formatMB(this.modelExpectedSize) : '0.0',
      totalMB: formatMB(this.modelExpectedSize),
      sizeMB: Math.round(this.modelExpectedSize / 1024 / 1024)
    }
  }

  cancel(): boolean {
    return cancelActiveDownload(this.activeState)
  }

  deleteModel(): boolean {
    if (this.activeState) {
      this.cancel()
    }
    discardPartial(`${this.modelPath}.partial`)
    discardPartial(join(this.home, 'bin', 'nemo-speech.zip.partial'))
    deleteDirectoryRecursive(join(this.modelsRoot, `${NEMOTRON_MODEL_FILE}.extracting`))
    deleteDirectoryRecursive(join(this.home, 'bin', 'nemo-speech.extracting'))

    if (!existsSync(this.modelPath)) {
      this.statusSnapshot = this.buildIdleStatus(null)
      return false
    }

    try {
      unlinkSync(this.modelPath)
    } catch {
      return false
    }
    this.statusSnapshot = this.buildIdleStatus(null)
    return true
  }

  async download(
    onProgress?: (payload: LocalSpeechDownloadProgressPayload) => void
  ): Promise<NemotronInstallPaths> {
    if (this.activePromise) return this.activePromise

    if (this.isDownloaded()) {
      this.statusSnapshot = this.buildIdleStatus(null)
      return { modelPath: this.modelPath, executablePath: this.executablePath }
    }

    const needEngine = !this.isEnginePresent()
    const needModel = !this.isModelFilePresent()
    const combinedExpected =
      (needEngine ? this.engineExpectedSize : 0) + (needModel ? this.modelExpectedSize : 0)

    const enginePartPath = join(this.home, 'bin', 'nemo-speech.zip.partial')
    const engineExtractDir = join(this.home, 'bin', 'nemo-speech.extracting')
    const modelPartPath = `${this.modelPath}.partial`
    const modelExtractDir = join(this.modelsRoot, `${NEMOTRON_MODEL_FILE}.extracting`)

    const state = createActiveDownloadState()
    this.activeState = state
    this.statusSnapshot = {
      downloaded: false,
      downloading: true,
      progress: 0,
      downloadedMB: '0.0',
      totalMB: formatMB(combinedExpected || this.modelExpectedSize),
      sizeMB: Math.round(this.modelExpectedSize / 1024 / 1024),
      error: null
    }

    const assertNotCancelled = (): void => {
      if (state.cancelled) {
        throw new Error('Download cancelled')
      }
    }

    const emitScaledProgress = (offsetBytes: number, downloaded: number, phaseTotal: number): void => {
      const effectivePhaseTotal = Number.isFinite(phaseTotal) && phaseTotal > 0 ? phaseTotal : 0
      const effectiveTotal = Math.max(
        combinedExpected,
        offsetBytes + effectivePhaseTotal
      )
      const totalDownloaded = offsetBytes + downloaded
      const progress =
        effectiveTotal > 0 ? Math.min(100, Math.floor((totalDownloaded / effectiveTotal) * 100)) : 0
      const downloadedMB = formatMB(totalDownloaded)
      const totalMB = formatMB(effectiveTotal || this.modelExpectedSize)

      this.statusSnapshot = {
        downloaded: false,
        downloading: true,
        progress,
        downloadedMB,
        totalMB,
        sizeMB: Math.round(this.modelExpectedSize / 1024 / 1024),
        error: null
      }

      onProgress?.({
        modelId: NEMOTRON_MODEL_ID,
        downloaded: totalDownloaded,
        total: effectiveTotal,
        progress,
        downloadedMB,
        totalMB
      })
    }

    const run = async (): Promise<NemotronInstallPaths> => {
      let downloadedEngineArchive = false
      let downloadedModelFile = false
      let completedBytesOffset = 0

      try {
        if (needModel) {
          assertConfiguredDownloadUrl(
            this.modelUrl,
            'Nemotron EN download URL is not configured. Set KESTREL_HF_SPEECH_REPO (or KESTREL_NEMOTRON_MODEL_URL) in apps/desktop/.env.local.'
          )
        }
        if (needEngine) {
          assertConfiguredDownloadUrl(
            this.engineUrl,
            'Nemotron engine URL is not configured. Set KESTREL_NEMO_ENGINE_URL in apps/desktop/.env.local.'
          )
        }

        if (needEngine) {
          mkdirSync(dirname(enginePartPath), { recursive: true })
          await downloadFileWithResume({
            url: this.engineUrl,
            partPath: enginePartPath,
            expectedSize: this.engineExpectedSize,
            extractionBytes:
              this.engineExpectedSha256 === NEMO_ENGINE_SHA256 ? NEMO_ENGINE_EXTRACTED_BYTES : 0,
            label: 'Nemotron speech runtime',
            authToken: this.authToken,
            maxRedirects: this.maxRedirects,
            maxAttempts: this.maxAttempts,
            retryDelayMs: this.retryDelayMs,
            requestTimeoutMs: this.requestTimeoutMs,
            httpGet: this.httpGet,
            state,
            onProgress: (downloaded, total) => {
              emitScaledProgress(0, downloaded, total || this.engineExpectedSize)
            }
          })
          downloadedEngineArchive = true
          assertNotCancelled()

          try {
            await verifyFileSha256(
              enginePartPath,
              this.engineExpectedSha256,
              'Nemotron speech runtime'
            )
          } catch (err) {
            discardPartial(enginePartPath)
            throw err
          }

          assertNotCancelled()
          deleteDirectoryRecursive(engineExtractDir)
          mkdirSync(engineExtractDir, { recursive: true })
          extractZip(enginePartPath, engineExtractDir)
          assertNotCancelled()

          finalizeExtractedDirectory(engineExtractDir, this.engineInstallDir, (entries) =>
            entries.includes('bin')
          )
          discardPartial(enginePartPath)

          if (!this.isEnginePresent()) {
            throw new Error(
              `Extracted Nemotron runtime archive did not contain ${this.executablePath}.`
            )
          }
          completedBytesOffset = this.engineExpectedSize
        }

        if (needModel) {
          mkdirSync(dirname(this.modelPath), { recursive: true })
          await downloadFileWithResume({
            url: this.modelUrl,
            partPath: modelPartPath,
            expectedSize: this.modelExpectedSize,
            label: 'Nemotron EN model',
            authToken: this.authToken,
            maxRedirects: this.maxRedirects,
            maxAttempts: this.maxAttempts,
            retryDelayMs: this.retryDelayMs,
            requestTimeoutMs: this.requestTimeoutMs,
            httpGet: this.httpGet,
            state,
            onProgress: (downloaded, total) => {
              emitScaledProgress(
                completedBytesOffset,
                downloaded,
                total || this.modelExpectedSize
              )
            }
          })
          downloadedModelFile = true
          assertNotCancelled()

          try {
            await verifyFileSha256(
              modelPartPath,
              this.modelExpectedSha256,
              'Nemotron EN model'
            )
          } catch (err) {
            discardPartial(modelPartPath)
            throw err
          }

          assertNotCancelled()
          if (isTarGzUrl(this.modelUrl)) {
            deleteDirectoryRecursive(modelExtractDir)
            mkdirSync(modelExtractDir, { recursive: true })
            await extractTarGz(modelPartPath, modelExtractDir)
            assertNotCancelled()
            const extractedGguf = join(modelExtractDir, NEMOTRON_MODEL_FILE)
            if (!existsSync(extractedGguf)) {
              throw new Error(`Extracted archive did not contain ${NEMOTRON_MODEL_FILE}.`)
            }
            if (existsSync(this.modelPath)) unlinkSync(this.modelPath)
            renameSync(extractedGguf, this.modelPath)
            deleteDirectoryRecursive(modelExtractDir)
            discardPartial(modelPartPath)
          } else {
            if (existsSync(this.modelPath)) unlinkSync(this.modelPath)
            renameSync(modelPartPath, this.modelPath)
            discardPartial(modelPartPath)
          }
        }

        if (!this.isDownloaded()) {
          throw new Error('Nemotron EN installation did not produce the expected model and engine.')
        }

        this.statusSnapshot = this.buildIdleStatus(null)
        const finalTotal = combinedExpected || this.modelExpectedSize
        onProgress?.({
          modelId: NEMOTRON_MODEL_ID,
          downloaded: finalTotal,
          total: finalTotal,
          progress: 100,
          downloadedMB: formatMB(finalTotal),
          totalMB: formatMB(finalTotal)
        })

        return { modelPath: this.modelPath, executablePath: this.executablePath }
      } catch (error) {
        if (downloadedEngineArchive || state.cancelled) {
          discardPartial(enginePartPath)
        }
        if (downloadedModelFile || state.cancelled) {
          discardPartial(modelPartPath)
        }
        deleteDirectoryRecursive(engineExtractDir)
        deleteDirectoryRecursive(modelExtractDir)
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
      downloadedMB: downloaded ? formatMB(this.modelExpectedSize) : '0.0',
      totalMB: formatMB(this.modelExpectedSize),
      sizeMB: Math.round(this.modelExpectedSize / 1024 / 1024),
      error
    }
  }
}
