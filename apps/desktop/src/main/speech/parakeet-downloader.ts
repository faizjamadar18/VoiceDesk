import { createHash } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type WriteStream
} from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGunzip } from 'node:zlib'
import type {
  ParakeetDownloadProgressPayload,
  ParakeetModelStatus
} from '../../shared/types'
import { defaultKestrelHome } from '../nemo-server'

export const PARAKEET_MODEL_ID = 'parakeet-tdt-0.6b-v2' as const
export const PARAKEET_ONNX_FOLDER = 'parakeet-tdt-0.6b-v2-int8'
export const PARAKEET_ONNX_URL =
  'https://assets.vowen.ai/models/v2/parakeet-tdt-0.6b-v2-int8.tar.gz'
export const PARAKEET_ONNX_SIZE = 473_166_028
export const PARAKEET_ONNX_SIZE_MB = Math.round(PARAKEET_ONNX_SIZE / 1024 / 1024)
export const PARAKEET_ONNX_SHA256 =
  'ac9b9429984dd565b25097337a887bb7f0f8ac393573661c651f0e7d31563991'

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308])
const DEFAULT_MAX_REDIRECTS = 8
const DEFAULT_MAX_ATTEMPTS = 5
const DEFAULT_TIMEOUT_MS = 120_000

export interface IncomingHttpMessageLike extends NodeJS.ReadableStream {
  statusCode?: number
  headers: Record<string, string | string[] | undefined>
  complete?: boolean
  resume(): this
  destroy(error?: Error): this
}

export interface OutgoingHttpRequestLike extends NodeJS.EventEmitter {
  setTimeout(msecs: number, callback?: () => void): this
  destroy(error?: Error): this
}

export type HttpGetLike = (
  url: string,
  options: { headers?: Record<string, string> },
  callback: (res: IncomingHttpMessageLike) => void
) => OutgoingHttpRequestLike

export interface ParakeetDownloaderOptions {
  modelsRoot?: string
  url?: string
  expectedSize?: number
  expectedSha256?: string
  maxRedirects?: number
  maxAttempts?: number
  retryDelayMs?: (attempt: number) => number
  requestTimeoutMs?: number
  httpGet?: HttpGetLike
}

interface DownloadReceipt {
  url: string
  etag: string | null
  lastModified: string | null
  total: number | null
}

interface ActiveDownloadState {
  cancelled: boolean
  request: OutgoingHttpRequestLike | null
  response: IncomingHttpMessageLike | null
  writeStream: WriteStream | null
  onCancel: (() => void) | null
}

class RestartFromZeroError extends Error {
  readonly restartFromZero = true

  constructor(message: string) {
    super(message)
    this.name = 'RestartFromZeroError'
  }
}

export function resolveModelsRoot(modelsRoot?: string): string {
  return modelsRoot?.trim() || join(defaultKestrelHome(), 'models')
}

function defaultHttpGet(
  url: string,
  options: { headers?: Record<string, string> },
  callback: (res: IncomingHttpMessageLike) => void
): OutgoingHttpRequestLike {
  const parsed = new URL(url)
  const transport = parsed.protocol === 'http:' ? http : https
  return transport.get(
    url,
    { headers: options.headers },
    callback as unknown as (res: http.IncomingMessage) => void
  )
}

function formatMB(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1)
}

function headerString(
  headers: Record<string, string | string[] | undefined>,
  name: string
): string | null {
  const value = headers[name.toLowerCase()] ?? headers[name]
  if (typeof value === 'string') return value
  if (Array.isArray(value) && typeof value[0] === 'string') return value[0]
  return null
}

function receiptPathFor(partPath: string): string {
  return `${partPath}.receipt`
}

function readReceipt(partPath: string): DownloadReceipt | null {
  try {
    return JSON.parse(readFileSync(receiptPathFor(partPath), 'utf8')) as DownloadReceipt
  } catch {
    return null
  }
}

function writeReceipt(partPath: string, receipt: DownloadReceipt): void {
  writeFileSync(receiptPathFor(partPath), JSON.stringify(receipt), 'utf8')
}

function discardPartial(partPath: string): void {
  for (const file of [partPath, receiptPathFor(partPath)]) {
    try {
      if (existsSync(file)) unlinkSync(file)
    } catch {
      // Ignore cleanup errors for partial files.
    }
  }
}

function fileSize(filePath: string): number {
  try {
    return statSync(filePath).size
  } catch {
    return 0
  }
}

function parseContentRange(header: string | null): { start: number; total: number } | null {
  const match = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(String(header ?? '').trim())
  if (!match) return null
  return {
    start: Number(match[1]),
    total: match[3] === '*' ? Number.NaN : Number(match[3])
  }
}

function receiptChanged(saved: DownloadReceipt | null, current: DownloadReceipt): boolean {
  if (!saved) return true
  if (saved.etag && current.etag && saved.etag !== current.etag) return true
  if (saved.lastModified && current.lastModified && saved.lastModified !== current.lastModified) {
    return true
  }
  if (
    typeof saved.total === 'number' &&
    Number.isFinite(saved.total) &&
    typeof current.total === 'number' &&
    Number.isFinite(current.total) &&
    saved.total !== current.total
  ) {
    return true
  }
  return false
}

function deleteDirectoryRecursive(targetDir: string): void {
  if (!existsSync(targetDir)) return
  let stat: ReturnType<typeof lstatSync>
  try {
    stat = lstatSync(targetDir)
  } catch {
    return
  }
  if (!stat.isSymbolicLink() && stat.isDirectory()) {
    for (const child of readdirSync(targetDir)) {
      deleteDirectoryRecursive(join(targetDir, child))
    }
    rmSync(targetDir, { recursive: true, force: true })
  } else {
    unlinkSync(targetDir)
  }
}

function parseOctal(buf: Buffer, start: number, end: number): number {
  const raw = buf.subarray(start, end).toString('ascii').replace(/\0.*$/, '').trim()
  if (!raw) return 0
  return Number.parseInt(raw, 8) || 0
}

function parseTarString(buf: Buffer, start: number, end: number): string {
  const slice = buf.subarray(start, end)
  const zero = slice.indexOf(0)
  return (zero >= 0 ? slice.subarray(0, zero) : slice).toString('utf8')
}

function parsePaxPath(payload: Buffer): string | null {
  let offset = 0
  const text = payload.toString('utf8')
  while (offset < text.length) {
    const space = text.indexOf(' ', offset)
    if (space < 0) break
    const len = Number.parseInt(text.slice(offset, space), 10)
    if (!Number.isFinite(len) || len <= 0) break
    const record = text.slice(space + 1, offset + len)
    offset += len
    const eq = record.indexOf('=')
    if (eq > 0 && record.slice(0, eq) === 'path') {
      return record.slice(eq + 1).replace(/\n$/, '')
    }
  }
  return null
}

function safeResolveTarPath(destRoot: string, entryName: string): string {
  const cleaned = normalize(entryName).replace(/\\/g, '/')
  if (!cleaned || cleaned === '.' || cleaned === './') return resolve(destRoot)
  if (isAbsolute(cleaned) || /^[A-Za-z]:/.test(cleaned)) {
    throw new Error(`Unsafe archive entry path: ${entryName}`)
  }
  const target = resolve(destRoot, cleaned)
  const root = resolve(destRoot)
  const rel = relative(root, target)
  if (rel === '..' || rel.startsWith('..') || isAbsolute(rel)) {
    throw new Error(`Archive entry escapes destination directory: ${entryName}`)
  }
  return target
}

/**
 * Pure-Node streaming `.tar.gz` extractor supporting ustar headers, GNU long
 * names (`L`), and PAX extended `path` records without buffering the archive.
 */
export async function extractTarGz(archivePath: string, destDir: string): Promise<void> {
  mkdirSync(destDir, { recursive: true })
  const gunzip = createGunzip()
  const input = createReadStream(archivePath)
  input.pipe(gunzip)

  let buffer: Buffer = Buffer.alloc(0)
  let remainingFileBytes = 0
  let paddingBytes = 0
  let activeFileStream: WriteStream | null = null
  let activeMetaKind: 'L' | 'x' | 'g' | null = null
  let activeMetaChunks: Buffer[] = []
  let nextLongName: string | null = null
  let nextPaxPath: string | null = null

  const closeActiveFile = (): Promise<void> => {
    const stream = activeFileStream
    activeFileStream = null
    if (!stream) return Promise.resolve()
    return new Promise((resolveStream, rejectStream) => {
      stream.once('error', rejectStream)
      stream.once('close', () => resolveStream())
      stream.end()
    })
  }

  const consumeChunk = async (chunk: Buffer): Promise<void> => {
    buffer = buffer.length === 0 ? chunk : Buffer.concat([buffer, chunk])

    while (buffer.length > 0) {
      if (remainingFileBytes > 0) {
        const take = Math.min(remainingFileBytes, buffer.length)
        const slice = buffer.subarray(0, take)
        buffer = buffer.subarray(take)
        remainingFileBytes -= take

        if (activeMetaKind !== null) {
          activeMetaChunks.push(Buffer.from(slice))
        } else if (activeFileStream) {
          if (!activeFileStream.write(slice)) {
            await new Promise<void>((resolveDrain, rejectDrain) => {
              const stream = activeFileStream
              if (!stream) {
                resolveDrain()
                return
              }
              stream.once('drain', resolveDrain)
              stream.once('error', rejectDrain)
            })
          }
        }

        if (remainingFileBytes === 0) {
          if (activeMetaKind !== null) {
            const fullMeta = Buffer.concat(activeMetaChunks)
            if (activeMetaKind === 'L') {
              nextLongName = fullMeta.toString('utf8').replace(/\0+$/, '')
            } else if (activeMetaKind === 'x') {
              const paxPath = parsePaxPath(fullMeta)
              if (paxPath) nextPaxPath = paxPath
            }
            activeMetaKind = null
            activeMetaChunks = []
          } else {
            await closeActiveFile()
          }
        }
        continue
      }

      if (paddingBytes > 0) {
        if (buffer.length < paddingBytes) return
        buffer = buffer.subarray(paddingBytes)
        paddingBytes = 0
        continue
      }

      if (buffer.length < 512) return
      const header = buffer.subarray(0, 512)
      buffer = buffer.subarray(512)

      if (header.every((byte) => byte === 0)) {
        continue
      }

      const typeFlag = String.fromCharCode(header[156])
      const rawName = parseTarString(header, 0, 100)
      const prefix = parseTarString(header, 345, 500)
      const size = parseOctal(header, 124, 136)
      paddingBytes = (512 - (size % 512)) % 512

      if (typeFlag === 'L' || typeFlag === 'x' || typeFlag === 'g') {
        activeMetaKind = typeFlag
        activeMetaChunks = []
        remainingFileBytes = size
        if (size === 0) {
          activeMetaKind = null
        }
        continue
      }

      const defaultName = prefix ? `${prefix}/${rawName}` : rawName
      const entryName = nextPaxPath ?? nextLongName ?? defaultName
      nextLongName = null
      nextPaxPath = null

      if (!entryName || entryName === '.' || entryName === './') {
        remainingFileBytes = size
        continue
      }

      const targetPath = safeResolveTarPath(destDir, entryName)
      if (typeFlag === '5' || entryName.endsWith('/')) {
        mkdirSync(targetPath, { recursive: true })
        remainingFileBytes = size
        continue
      }

      if (typeFlag === '0' || typeFlag === '\0') {
        mkdirSync(dirname(targetPath), { recursive: true })
        if (size === 0) {
          writeFileSync(targetPath, Buffer.alloc(0))
          remainingFileBytes = 0
        } else {
          activeFileStream = createWriteStream(targetPath)
          remainingFileBytes = size
        }
        continue
      }

      // Skip non-file metadata entries (symlinks, headers, etc.) cleanly.
      remainingFileBytes = size
    }
  }

  try {
    for await (const chunk of gunzip) {
      await consumeChunk(chunk as Buffer)
    }
    await closeActiveFile()
  } catch (error) {
    input.destroy()
    gunzip.destroy()
    ;(activeFileStream as WriteStream | null)?.destroy()
    throw error
  }
}

/**
 * Downloads, resumes, SHA-256 verifies, and extracts Vowen's Parakeet V2 ONNX
 * int8 bundle into `<modelsRoot>/parakeet-tdt-0.6b-v2-int8`.
 */
export class ParakeetDownloader {
  private readonly modelsRoot: string
  private readonly url: string
  private readonly expectedSize: number
  private readonly expectedSha256: string
  private readonly maxRedirects: number
  private readonly maxAttempts: number
  private readonly retryDelayMs: (attempt: number) => number
  private readonly requestTimeoutMs: number
  private readonly httpGet: HttpGetLike

  private activeState: ActiveDownloadState | null = null
  private activePromise: Promise<string> | null = null
  private statusSnapshot: ParakeetModelStatus

  constructor(options: ParakeetDownloaderOptions = {}) {
    this.modelsRoot = resolveModelsRoot(options.modelsRoot)
    this.url = options.url ?? PARAKEET_ONNX_URL
    this.expectedSize = options.expectedSize ?? PARAKEET_ONNX_SIZE
    this.expectedSha256 = options.expectedSha256 ?? PARAKEET_ONNX_SHA256
    this.maxRedirects = options.maxRedirects ?? DEFAULT_MAX_REDIRECTS
    this.maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS
    this.retryDelayMs = options.retryDelayMs ?? ((attempt) => 2_000 * attempt)
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS
    this.httpGet = options.httpGet ?? defaultHttpGet

    this.statusSnapshot = this.buildIdleStatus(null)
  }

  getModelsRoot(): string {
    return this.modelsRoot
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
    const state = this.activeState
    if (!state) return false
    state.cancelled = true
    try {
      state.response?.destroy()
      state.writeStream?.destroy()
      state.request?.destroy()
    } catch {
      // Ignore stream destruction errors during cancellation.
    }
    state.onCancel?.()
    return true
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

    const state: ActiveDownloadState = {
      cancelled: false,
      request: null,
      response: null,
      writeStream: null,
      onCancel: null
    }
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
        await this.downloadWithResume(partPath, state, (downloaded, total) => {
          const effectiveTotal = Number.isFinite(total) && total > 0 ? total : this.expectedSize
          const progress =
            effectiveTotal > 0 ? Math.min(100, Math.floor((downloaded / effectiveTotal) * 100)) : 0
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
        })
        downloadedArchive = true
        assertNotCancelled()

        if (this.expectedSha256) {
          const hash = createHash('sha256')
          await pipeline(createReadStream(partPath), hash)
          const actual = hash.digest('hex')
          if (actual !== this.expectedSha256) {
            discardPartial(partPath)
            throw new Error(
              `SHA-256 mismatch for Parakeet ONNX model.\nExpected: ${this.expectedSha256}\nGot:      ${actual}`
            )
          }
        }

        assertNotCancelled()
        deleteDirectoryRecursive(extractDir)
        mkdirSync(extractDir, { recursive: true })
        await extractTarGz(partPath, extractDir)
        assertNotCancelled()

        const entries = readdirSync(extractDir)
        const dirs = entries.filter((entry) => statSync(join(extractDir, entry)).isDirectory())
        const rootHasOnnx = entries.some((entry) => entry.endsWith('.onnx'))

        deleteDirectoryRecursive(modelDir)
        if (dirs.length === 1 && (entries.length === 1 || !rootHasOnnx)) {
          renameSync(join(extractDir, dirs[0]), modelDir)
          deleteDirectoryRecursive(extractDir)
        } else {
          renameSync(extractDir, modelDir)
        }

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

  private async downloadWithResume(
    partPath: string,
    state: ActiveDownloadState,
    onProgress: (downloaded: number, total: number) => void
  ): Promise<void> {
    let attempt = 0
    for (;;) {
      attempt += 1
      if (state.cancelled) throw new Error('Download cancelled')

      let resumeFrom = 0
      if (existsSync(partPath)) {
        const receipt = readReceipt(partPath)
        if (receipt && receipt.url === this.url) {
          resumeFrom = fileSize(partPath)
        } else {
          discardPartial(partPath)
        }
      }

      const progressTracker = { bytesThisAttempt: 0 }
      try {
        await this.downloadAttempt(
          this.url,
          partPath,
          resumeFrom,
          this.maxRedirects,
          state,
          progressTracker,
          onProgress
        )
        return
      } catch (error) {
        if (state.cancelled) throw new Error('Download cancelled')
        if (attempt >= this.maxAttempts) throw error
        if (error instanceof RestartFromZeroError) continue
        if (progressTracker.bytesThisAttempt === 0) throw error

        const delayMs = Math.max(0, this.retryDelayMs(attempt))
        if (delayMs > 0) {
          await new Promise<void>((resolveDelay) => {
            const timer = setTimeout(resolveDelay, delayMs)
            state.onCancel = () => {
              clearTimeout(timer)
              resolveDelay()
            }
          })
          state.onCancel = null
        }
      }
    }
  }

  private downloadAttempt(
    currentUrl: string,
    partPath: string,
    resumeFrom: number,
    redirectsLeft: number,
    state: ActiveDownloadState,
    progressTracker: { bytesThisAttempt: number },
    onProgress: (downloaded: number, total: number) => void
  ): Promise<void> {
    return new Promise((resolveAttempt, rejectAttempt) => {
      let settled = false
      let writeStream: WriteStream | null = null
      let streamClosedPromise: Promise<void> | null = null

      const finish = (error: Error | null): void => {
        if (settled) return
        settled = true
        state.onCancel = null
        const complete = (): void => {
          if (error) rejectAttempt(error)
          else resolveAttempt()
        }
        if (writeStream && streamClosedPromise) {
          if (error) writeStream.destroy()
          void streamClosedPromise.then(complete)
        } else {
          complete()
        }
      }

      state.onCancel = () => finish(new Error('Download cancelled'))

      const headers: Record<string, string> = {}
      if (resumeFrom > 0) {
        headers.Range = `bytes=${resumeFrom}-`
      }

      let timeoutTimer: ReturnType<typeof setTimeout> | null = null
      const clearRequestTimeout = (): void => {
        if (timeoutTimer) {
          clearTimeout(timeoutTimer)
          timeoutTimer = null
        }
      }

      let req: OutgoingHttpRequestLike
      try {
        req = this.httpGet(currentUrl, { headers }, (res) => {
          clearRequestTimeout()
          state.response = res
          const status = res.statusCode ?? 0

          if (REDIRECT_STATUS_CODES.has(status)) {
            const location = headerString(res.headers, 'location')
            if (location) {
              res.resume()
              if (redirectsLeft <= 0) {
                finish(new Error('Too many redirects'))
                return
              }
              const nextUrl = new URL(location, currentUrl).href
              this.downloadAttempt(
                nextUrl,
                partPath,
                resumeFrom,
                redirectsLeft - 1,
                state,
                progressTracker,
                onProgress
              ).then(
                () => finish(null),
                (err: unknown) => finish(err instanceof Error ? err : new Error(String(err)))
              )
              return
            }
          }

          if (status === 416) {
            res.resume()
            const receipt = readReceipt(partPath)
            const range = parseContentRange(headerString(res.headers, 'content-range'))
            const knownTotal = [receipt?.total, range?.total, this.expectedSize].find(
              (value): value is number =>
                typeof value === 'number' && Number.isFinite(value) && value > 0
            )
            if (knownTotal !== undefined && fileSize(partPath) === knownTotal) {
              finish(null)
            } else {
              discardPartial(partPath)
              finish(new RestartFromZeroError('416 with a partial of unexpected size'))
            }
            return
          }

          if (status !== 200 && status !== 206) {
            res.resume()
            finish(new Error(`HTTP ${status} downloading Parakeet ONNX model`))
            return
          }

          const contentLength = Number.parseInt(
            headerString(res.headers, 'content-length') ?? '',
            10
          )
          let appendMode = false
          let totalBytes = Number.NaN

          if (status === 206) {
            const range = parseContentRange(headerString(res.headers, 'content-range'))
            if (!range || range.start !== resumeFrom) {
              res.resume()
              discardPartial(partPath)
              finish(new RestartFromZeroError('206 Content-Range does not match the partial'))
              return
            }
            totalBytes = Number.isFinite(range.total)
              ? range.total
              : Number.isFinite(contentLength)
                ? resumeFrom + contentLength
                : Number.NaN
            const savedReceipt = readReceipt(partPath)
            const currentReceipt: DownloadReceipt = {
              url: this.url,
              etag: headerString(res.headers, 'etag'),
              lastModified: headerString(res.headers, 'last-modified'),
              total: Number.isFinite(totalBytes) ? totalBytes : null
            }
            if (!savedReceipt || savedReceipt.url !== this.url || receiptChanged(savedReceipt, currentReceipt)) {
              res.resume()
              discardPartial(partPath)
              finish(new RestartFromZeroError('remote file changed since the partial was written'))
              return
            }
            appendMode = true
          } else {
            totalBytes = Number.isFinite(contentLength) ? contentLength : Number.NaN
            try {
              writeReceipt(partPath, {
                url: this.url,
                etag: headerString(res.headers, 'etag'),
                lastModified: headerString(res.headers, 'last-modified'),
                total: Number.isFinite(totalBytes) ? totalBytes : null
              })
            } catch (error) {
              res.resume()
              finish(error instanceof Error ? error : new Error(String(error)))
              return
            }
          }

          writeStream = createWriteStream(partPath, { flags: appendMode ? 'a' : 'w' })
          streamClosedPromise = new Promise<void>((resolveClose) => {
            writeStream?.once('close', () => resolveClose())
          })
          state.writeStream = writeStream

          let downloaded = appendMode ? resumeFrom : 0

          res.on('data', (chunk: Buffer) => {
            if (state.cancelled) {
              res.destroy()
              finish(new Error('Download cancelled'))
              return
            }
            downloaded += chunk.length
            progressTracker.bytesThisAttempt += chunk.length
            onProgress(downloaded, totalBytes)
          })

          res.pipe(writeStream)

          writeStream.on('finish', () => {
            void streamClosedPromise?.then(() => {
              if (settled) return
              const actual = fileSize(partPath)
              if (Number.isFinite(totalBytes) && actual !== totalBytes) {
                finish(new Error(`Download incomplete: ${actual} of ${totalBytes} bytes`))
              } else {
                finish(null)
              }
            })
          })

          writeStream.on('error', (err) => finish(err))
          res.on('error', (err) =>
            finish(state.cancelled ? new Error('Download cancelled') : err)
          )
          res.on('close', () => {
            if (res.complete === false) {
              finish(
                state.cancelled
                  ? new Error('Download cancelled')
                  : new Error('Download connection closed early')
              )
            }
          })
        })
      } catch (error) {
        finish(error instanceof Error ? error : new Error(String(error)))
        return
      }

      state.request = req
      timeoutTimer = setTimeout(() => {
        req.destroy(new Error('Connection timed out (ETIMEDOUT)'))
      }, this.requestTimeoutMs)

      req.setTimeout(this.requestTimeoutMs, () => {
        req.destroy(new Error('Connection timed out (ETIMEDOUT)'))
      })
      req.once('response', clearRequestTimeout)
      req.once('error', clearRequestTimeout)
      req.on('error', (err: Error) => {
        clearRequestTimeout()
        finish(state.cancelled ? new Error('Download cancelled') : err)
      })
    })
  }
}
