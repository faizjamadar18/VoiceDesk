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
  statfsSync,
  statSync,
  unlinkSync,
  writeFileSync,
  type WriteStream
} from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import { dirname, isAbsolute, join, normalize, relative, resolve } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { createGunzip, inflateRawSync } from 'node:zlib'
import { defaultKestrelHome } from '../nemo-server'

const REDIRECT_STATUS_CODES = new Set([301, 302, 303, 307, 308])
export const DEFAULT_MAX_REDIRECTS = 8
export const DEFAULT_MAX_ATTEMPTS = 5
export const DEFAULT_REQUEST_TIMEOUT_MS = 120_000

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

export interface DownloadReceipt {
  url: string
  etag: string | null
  lastModified: string | null
  total: number | null
}

export interface ActiveDownloadState {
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

export const DEFAULT_HF_SPEECH_REPO = 'faizjamadar18/voicedesk-speech-models'
export const DEFAULT_HF_SPEECH_REVISION = '69aa95f5f470cf056bacb166b46260a3b1ed2b65'

/**
 * Resolve a Hugging Face Hub `/resolve/<revision>/<filename>` URL from either
 * a per-model override env var or the shared `KESTREL_HF_SPEECH_REPO` setting
 * (`owner/repo` or full `https://huggingface.co/owner/repo` URL).
 */
export function resolveHuggingFaceSpeechUrl(
  filename: string,
  env: NodeJS.ProcessEnv = process.env,
  options: { directEnvVar?: string; fallbackUrl?: string } = {}
): string {
  const direct = options.directEnvVar ? env[options.directEnvVar]?.trim() : ''
  if (direct) return direct

  const rawRepo = env.KESTREL_HF_SPEECH_REPO?.trim() || DEFAULT_HF_SPEECH_REPO
  const cleanedRepo = rawRepo
    .replace(/^https?:\/\/huggingface\.co\//i, '')
    .replace(/\/tree\/.*$/i, '')
    .replace(/^\/+|\/+$/g, '')
  if (cleanedRepo) {
    const revision = env.KESTREL_HF_SPEECH_REVISION?.trim() ||
      (cleanedRepo === DEFAULT_HF_SPEECH_REPO ? DEFAULT_HF_SPEECH_REVISION : 'main')
    const cleanFile = filename.replace(/^\/+/, '')
    return `https://huggingface.co/${cleanedRepo}/resolve/${revision}/${cleanFile}`
  }

  return options.fallbackUrl?.trim() || ''
}

/** Alternate archives can have different bytes. Only pin our own release by default. */
export function resolveSpeechModelSha256(
  url: string,
  filename: string,
  releaseSha256: string,
  override?: string
): string {
  const pinnedUrl = resolveHuggingFaceSpeechUrl(filename, {})
  return (override?.trim() || (url === pinnedUrl ? releaseSha256 : '')).toLowerCase()
}

function checkDownloadSpace(partPath: string, remainingBytes: number, label: string): void {
  if (remainingBytes <= 0) return
  let available: number
  try {
    const { bavail, bsize } = statfsSync(dirname(partPath))
    if (bsize <= 0 || bavail < 0) return
    available = bavail * bsize
  } catch {
    // Some volumes cannot report their capacity. A write can still report ENOSPC.
    return
  }
  if (remainingBytes > available) {
    throw new Error(
      `Not enough disk space to download ${label}. Free at least ${Math.ceil((remainingBytes - available) / (1024 * 1024))} MB and try again.`
    )
  }
}

export function formatMB(bytes: number): string {
  return (bytes / 1024 / 1024).toFixed(1)
}

export function hostOf(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).host.toLowerCase()
  } catch {
    return null
  }
}

export function assertConfiguredDownloadUrl(rawUrl: string, missingMessage: string): void {
  const trimmed = rawUrl.trim()
  if (!trimmed || /<[^>]+>/.test(trimmed)) {
    throw new Error(missingMessage)
  }
  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    throw new Error(`${missingMessage} (invalid URL)`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Model download URL must use http:// or https://.')
  }
}

export function defaultHttpGet(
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

export function discardPartial(partPath: string): void {
  for (const file of [partPath, receiptPathFor(partPath)]) {
    try {
      if (existsSync(file)) unlinkSync(file)
    } catch {
      // Ignore cleanup errors for partial files.
    }
  }
}

export function fileSize(filePath: string): number {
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

export function deleteDirectoryRecursive(targetDir: string): void {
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

export function createActiveDownloadState(): ActiveDownloadState {
  return {
    cancelled: false,
    request: null,
    response: null,
    writeStream: null,
    onCancel: null
  }
}

export function cancelActiveDownload(state: ActiveDownloadState | null): boolean {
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

export async function verifyFileSha256(
  filePath: string,
  expectedSha256: string,
  label: string
): Promise<void> {
  if (!expectedSha256) return
  const hash = createHash('sha256')
  await pipeline(createReadStream(filePath), hash)
  const actual = hash.digest('hex')
  if (actual !== expectedSha256.toLowerCase()) {
    throw new Error(
      `SHA-256 mismatch for ${label}.\nExpected: ${expectedSha256.toLowerCase()}\nGot:      ${actual}`
    )
  }
}

export interface DownloadWithResumeParams {
  url: string
  partPath: string
  expectedSize: number
  /** Extra bytes needed while unpacking an archive alongside the finished download. */
  extractionBytes?: number
  label: string
  authToken?: string
  maxRedirects: number
  maxAttempts: number
  retryDelayMs: (attempt: number) => number
  requestTimeoutMs: number
  httpGet: HttpGetLike
  state: ActiveDownloadState
  onProgress: (downloaded: number, total: number) => void
}

/**
 * Resumable HTTP/HTTPS file downloader with Range support, `.receipt`
 * validation, host-scoped Bearer authentication across redirects, and retries.
 */
export async function downloadFileWithResume(params: DownloadWithResumeParams): Promise<void> {
  const {
    url,
    partPath,
    expectedSize,
    label,
    authToken,
    maxRedirects,
    maxAttempts,
    retryDelayMs,
    requestTimeoutMs,
    httpGet,
    state,
    onProgress
  } = params

  const initialHost = hostOf(url)

  const downloadAttempt = (
    currentUrl: string,
    resumeFrom: number,
    redirectsLeft: number,
    progressTracker: { bytesThisAttempt: number }
  ): Promise<void> =>
    new Promise((resolveAttempt, rejectAttempt) => {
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
      const currentHost = hostOf(currentUrl)
      // A model token belongs only to the HTTPS Hub, including after redirects.
      if (
        authToken &&
        initialHost === 'huggingface.co' &&
        currentHost === initialHost &&
        new URL(url).protocol === 'https:' &&
        new URL(currentUrl).protocol === 'https:'
      ) {
        headers.Authorization = `Bearer ${authToken}`
      }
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
        req = httpGet(currentUrl, { headers }, (res) => {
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
              downloadAttempt(nextUrl, resumeFrom, redirectsLeft - 1, progressTracker).then(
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
            const knownTotal = [receipt?.total, range?.total, expectedSize].find(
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
            finish(new Error(`HTTP ${status} downloading ${label}`))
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
              url,
              etag: headerString(res.headers, 'etag'),
              lastModified: headerString(res.headers, 'last-modified'),
              total: Number.isFinite(totalBytes) ? totalBytes : null
            }
            if (!savedReceipt || savedReceipt.url !== url || receiptChanged(savedReceipt, currentReceipt)) {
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
                url,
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
      }, requestTimeoutMs)

      req.setTimeout(requestTimeoutMs, () => {
        req.destroy(new Error('Connection timed out (ETIMEDOUT)'))
      })
      req.once('response', clearRequestTimeout)
      req.once('error', clearRequestTimeout)
      req.on('error', (err: Error) => {
        clearRequestTimeout()
        finish(state.cancelled ? new Error('Download cancelled') : err)
      })
    })

  let attempt = 0
  for (;;) {
    attempt += 1
    if (state.cancelled) throw new Error('Download cancelled')

    let resumeFrom = 0
    if (existsSync(partPath)) {
      const receipt = readReceipt(partPath)
      if (receipt && receipt.url === url) {
        resumeFrom = fileSize(partPath)
      } else {
        discardPartial(partPath)
      }
    }

    const remainingBytes = Math.max(0, expectedSize - resumeFrom)
    checkDownloadSpace(partPath, remainingBytes + (params.extractionBytes ?? 0), label)
    const progressTracker = { bytesThisAttempt: 0 }
    try {
      await downloadAttempt(url, resumeFrom, maxRedirects, progressTracker)
      return
    } catch (error) {
      if (state.cancelled) throw new Error('Download cancelled')
      if ((error as NodeJS.ErrnoException | null)?.code === 'ENOSPC') {
        throw new Error(`Not enough disk space to download ${label}. Free some space and try again.`)
      }
      if (attempt >= maxAttempts) throw error
      if (error instanceof RestartFromZeroError) continue
      if (progressTracker.bytesThisAttempt === 0) throw error

      const delayMs = Math.max(0, retryDelayMs(attempt))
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

export function safeResolveArchivePath(destRoot: string, entryName: string): string {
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
      const onClose = (): void => {
        stream.off('error', onError)
        resolveStream()
      }
      const onError = (err: Error): void => {
        stream.off('close', onClose)
        rejectStream(err)
      }
      stream.once('error', onError)
      stream.once('close', onClose)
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
              const onDrain = (): void => {
                stream.off('error', onError)
                resolveDrain()
              }
              const onError = (err: Error): void => {
                stream.off('drain', onDrain)
                rejectDrain(err)
              }
              stream.once('drain', onDrain)
              stream.once('error', onError)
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

      const targetPath = safeResolveArchivePath(destDir, entryName)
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
 * Pure-Node `.zip` extractor supporting Store (`0`) and Deflate (`8`) entries
 * with ZipSlip path traversal protection.
 */
export function extractZip(archivePath: string, destDir: string): void {
  const buf = readFileSync(archivePath)
  const minEocd = Math.max(0, buf.length - 65557)
  let eocdOffset = -1
  for (let i = buf.length - 22; i >= minEocd; i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i
      break
    }
  }
  if (eocdOffset < 0) {
    throw new Error('Invalid ZIP archive: End of Central Directory not found.')
  }

  const totalEntries = buf.readUInt16LE(eocdOffset + 10)
  let cdOffset = buf.readUInt32LE(eocdOffset + 16)
  mkdirSync(destDir, { recursive: true })

  for (let i = 0; i < totalEntries; i += 1) {
    if (cdOffset + 46 > buf.length || buf.readUInt32LE(cdOffset) !== 0x02014b50) {
      throw new Error('Invalid ZIP archive: corrupt Central Directory header.')
    }

    const method = buf.readUInt16LE(cdOffset + 10)
    const compressedSize = buf.readUInt32LE(cdOffset + 20)
    const nameLen = buf.readUInt16LE(cdOffset + 28)
    const extraLen = buf.readUInt16LE(cdOffset + 30)
    const commentLen = buf.readUInt16LE(cdOffset + 32)
    const localHeaderOffset = buf.readUInt32LE(cdOffset + 42)
    const entryName = buf.subarray(cdOffset + 46, cdOffset + 46 + nameLen).toString('utf8')
    cdOffset += 46 + nameLen + extraLen + commentLen

    if (!entryName || entryName === '.' || entryName === './') continue

    const targetPath = safeResolveArchivePath(destDir, entryName)
    if (entryName.endsWith('/')) {
      mkdirSync(targetPath, { recursive: true })
      continue
    }

    if (localHeaderOffset + 30 > buf.length || buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
      throw new Error(`Invalid ZIP archive: corrupt local file header for ${entryName}.`)
    }
    const localNameLen = buf.readUInt16LE(localHeaderOffset + 26)
    const localExtraLen = buf.readUInt16LE(localHeaderOffset + 28)
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen
    const compressed = buf.subarray(dataStart, dataStart + compressedSize)

    let content: Buffer
    if (method === 0) {
      content = compressed
    } else if (method === 8) {
      content = inflateRawSync(compressed)
    } else {
      throw new Error(`Unsupported ZIP compression method (${method}) for ${entryName}.`)
    }

    mkdirSync(dirname(targetPath), { recursive: true })
    writeFileSync(targetPath, content)
  }
}

/**
 * Move an extracted directory into `targetDir`, unwrapping a single wrapper
 * directory when present (common in `.tar.gz` and GitHub release `.zip`s).
 */
export function finalizeExtractedDirectory(
  extractDir: string,
  targetDir: string,
  keepRootWhen?: (entries: string[]) => boolean
): void {
  const entries = readdirSync(extractDir)
  const dirs = entries.filter((entry) => statSync(join(extractDir, entry)).isDirectory())
  const shouldKeepRoot = keepRootWhen ? keepRootWhen(entries) : false

  deleteDirectoryRecursive(targetDir)
  mkdirSync(dirname(targetDir), { recursive: true })

  if (dirs.length === 1 && (entries.length === 1 || !shouldKeepRoot)) {
    renameSync(join(extractDir, dirs[0]), targetDir)
    deleteDirectoryRecursive(extractDir)
  } else {
    renameSync(extractDir, targetDir)
  }
}
