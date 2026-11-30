import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import type { LocalSpeechDownloadProgressPayload } from '../../shared/types'
import type {
  HttpGetLike,
  IncomingHttpMessageLike,
  OutgoingHttpRequestLike
} from './http-download'
import {
  resolveWhisperDownloadConfig,
  WHISPER_MODEL_SPECS,
  WhisperDownloader
} from './whisper-downloader'

const tempDirs: string[] = []

function makeTempModelsRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kestrel-whisper-dl-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
}

interface MockRequestBehavior {
  onRequest: (
    url: string,
    headers: Record<string, string>,
    resStream: MockResponse,
    req: MockRequest,
    sendHeaders: () => void
  ) => void
}

class MockResponse extends PassThrough implements IncomingHttpMessageLike {
  statusCode = 200
  headers: Record<string, string | string[] | undefined> = {}
  complete = true
}

class MockRequest extends EventEmitter implements OutgoingHttpRequestLike {
  destroyed = false
  setTimeout(_ms: number, _cb?: () => void): this {
    return this
  }
  destroy(error?: Error): this {
    this.destroyed = true
    if (error) queueMicrotask(() => this.emit('error', error))
    return this
  }
}

function createMockHttpGet(behavior: MockRequestBehavior): {
  httpGet: HttpGetLike
  requests: Array<{ url: string; headers: Record<string, string> }>
} {
  const requests: Array<{ url: string; headers: Record<string, string> }> = []
  const httpGet: HttpGetLike = (url, options, callback) => {
    const req = new MockRequest()
    const res = new MockResponse()
    const headers = options.headers ?? {}
    requests.push({ url, headers: { ...headers } })
    let sent = false
    const sendHeaders = (): void => {
      if (sent) return
      sent = true
      callback(res)
    }
    queueMicrotask(() => {
      behavior.onRequest(url, headers, res, req, sendHeaders)
      sendHeaders()
    })
    return req
  }
  return { httpGet, requests }
}

describe('WhisperDownloader metadata & config resolution', () => {
  it('exposes exact Vowen specs for all 4 English Whisper models', () => {
    expect(WHISPER_MODEL_SPECS['tiny.en']).toMatchObject({
      filename: 'ggml-tiny.en.bin',
      expectedSize: 77_704_715,
      urlEnvVar: 'KESTREL_WHISPER_TINY_EN_URL',
      sha256EnvVar: 'KESTREL_WHISPER_TINY_EN_SHA256',
      sizeEnvVar: 'KESTREL_WHISPER_TINY_EN_SIZE'
    })
    expect(WHISPER_MODEL_SPECS['base.en']).toMatchObject({
      filename: 'ggml-base.en.bin',
      expectedSize: 147_964_211,
      urlEnvVar: 'KESTREL_WHISPER_BASE_EN_URL',
      sha256EnvVar: 'KESTREL_WHISPER_BASE_EN_SHA256',
      sizeEnvVar: 'KESTREL_WHISPER_BASE_EN_SIZE'
    })
    expect(WHISPER_MODEL_SPECS['small.en']).toMatchObject({
      filename: 'ggml-small.en.bin',
      expectedSize: 487_614_201,
      urlEnvVar: 'KESTREL_WHISPER_SMALL_EN_URL',
      sha256EnvVar: 'KESTREL_WHISPER_SMALL_EN_SHA256',
      sizeEnvVar: 'KESTREL_WHISPER_SMALL_EN_SIZE'
    })
    expect(WHISPER_MODEL_SPECS['medium.en']).toMatchObject({
      filename: 'ggml-medium.en.bin',
      expectedSize: 1_533_774_781,
      urlEnvVar: 'KESTREL_WHISPER_MEDIUM_EN_URL',
      sha256EnvVar: 'KESTREL_WHISPER_MEDIUM_EN_SHA256',
      sizeEnvVar: 'KESTREL_WHISPER_MEDIUM_EN_SIZE'
    })

    const root = makeTempModelsRoot()
    const downloader = new WhisperDownloader({ modelId: 'small.en', modelsRoot: root, env: {} })
    expect(downloader.getModelPath()).toBe(join(root, 'ggml-small.en.bin'))
    expect(downloader.isDownloaded()).toBe(false)
    expect(downloader.getStatus()).toEqual({
      downloaded: false,
      downloading: false,
      progress: 0,
      downloadedMB: '0.0',
      totalMB: '465.0',
      sizeMB: 465,
      error: null
    })
  })

  it('resolves Hugging Face URLs from KESTREL_HF_SPEECH_REPO and allows per-model overrides', () => {
    const fromRepo = resolveWhisperDownloadConfig('base.en', {
      KESTREL_HF_SPEECH_REPO: 'https://huggingface.co/faizjamadar18/voicedesk-speech-models'
    })
    expect(fromRepo.url).toBe(
      'https://huggingface.co/faizjamadar18/voicedesk-speech-models/resolve/main/ggml-base.en.bin'
    )
    expect(fromRepo.expectedSize).toBe(147_964_211)

    const overridden = resolveWhisperDownloadConfig('medium.en', {
      KESTREL_HF_SPEECH_REPO: 'faizjamadar18/voicedesk-speech-models',
      KESTREL_WHISPER_MEDIUM_EN_URL: 'https://mirror.example.com/ggml-medium.en.bin',
      KESTREL_WHISPER_MEDIUM_EN_SHA256: 'ABCDEF',
      KESTREL_WHISPER_MEDIUM_EN_SIZE: '123456',
      KESTREL_HF_TOKEN: 'hf_tok'
    })
    expect(overridden).toEqual({
      url: 'https://mirror.example.com/ggml-medium.en.bin',
      expectedSha256: 'abcdef',
      expectedSize: 123456,
      authToken: 'hf_tok'
    })
  })

  it('checks isDownloaded with Vowen 1% size tolerance', () => {
    const root = makeTempModelsRoot()
    const downloader = new WhisperDownloader({
      modelId: 'tiny.en',
      modelsRoot: root,
      expectedSize: 1000,
      env: {}
    })

    // Missing -> false
    expect(downloader.isDownloaded()).toBe(false)

    // 995 bytes (0.5% diff < 1%) -> true
    writeFileSync(downloader.getModelPath(), Buffer.alloc(995, 1))
    expect(downloader.isDownloaded()).toBe(true)

    // 985 bytes (1.5% diff > 1%) -> false
    writeFileSync(downloader.getModelPath(), Buffer.alloc(985, 1))
    expect(downloader.isDownloaded()).toBe(false)
  })
})

describe('WhisperDownloader download, resume, cancel, and delete', () => {
  it('rejects immediately when download URL is missing or placeholder', async () => {
    const root = makeTempModelsRoot()
    const { httpGet, requests } = createMockHttpGet({
      onRequest(_url, _headers, res, _req, sendHeaders) {
        res.statusCode = 200
        sendHeaders()
        res.end()
      }
    })

    const downloader = new WhisperDownloader({
      modelId: 'tiny.en',
      modelsRoot: root,
      env: {},
      httpGet
    })

    await expect(downloader.download()).rejects.toThrow(/KESTREL_WHISPER_TINY_EN_URL/i)
    expect(requests).toHaveLength(0)
  })

  it('downloads, verifies SHA-256, atomically renames .partial, and emits progress', async () => {
    const root = makeTempModelsRoot()
    const modelBytes = Buffer.from('whisper-ggml-binary-payload-bytes')
    const expectedSha = sha256Hex(modelBytes)

    const { httpGet, requests } = createMockHttpGet({
      onRequest(url, _headers, res, _req, sendHeaders) {
        if (url.startsWith('https://huggingface.co/')) {
          res.statusCode = 302
          res.headers = { location: 'https://cdn-lfs.hf.co/signed/ggml-base.en.bin' }
          sendHeaders()
          res.end()
          return
        }
        res.statusCode = 200
        res.headers = { 'content-length': String(modelBytes.length), etag: '"w-1"' }
        sendHeaders()
        res.end(modelBytes)
      }
    })

    const downloader = new WhisperDownloader({
      modelId: 'base.en',
      modelsRoot: root,
      env: {
        KESTREL_HF_SPEECH_REPO: 'faizjamadar18/voicedesk-speech-models',
        KESTREL_WHISPER_BASE_EN_SHA256: expectedSha,
        KESTREL_WHISPER_BASE_EN_SIZE: String(modelBytes.length),
        KESTREL_HF_TOKEN: 'hf_secret'
      },
      httpGet
    })

    const progressEvents: LocalSpeechDownloadProgressPayload[] = []
    const modelPath = await downloader.download((p) => progressEvents.push(p))

    expect(modelPath).toBe(join(root, 'ggml-base.en.bin'))
    expect(readFileSync(modelPath)).toEqual(modelBytes)
    expect(existsSync(`${modelPath}.partial`)).toBe(false)
    expect(existsSync(`${modelPath}.partial.receipt`)).toBe(false)
    expect(downloader.isDownloaded()).toBe(true)
    expect(requests[0].headers.Authorization).toBe('Bearer hf_secret')
    expect(requests[1].headers.Authorization).toBeUndefined()
    expect(progressEvents.at(-1)).toMatchObject({
      modelId: 'base.en',
      progress: 100
    })
  })

  it('resumes from .partial using HTTP Range and discards partial on SHA mismatch', async () => {
    const root = makeTempModelsRoot()
    const payload = Buffer.from('0123456789abcdef0123456789abcdef')
    const split = 12
    let attempt = 0

    const { httpGet, requests } = createMockHttpGet({
      onRequest(_url, headers, res, _req, sendHeaders) {
        attempt += 1
        if (attempt === 1) {
          res.statusCode = 200
          res.headers = { 'content-length': String(payload.length), etag: '"resume-1"' }
          sendHeaders()
          res.write(payload.subarray(0, split))
          setTimeout(() => {
            res.complete = false
            res.emit('close')
          }, 10)
          return
        }
        expect(headers.Range).toBe(`bytes=${split}-`)
        res.statusCode = 206
        res.headers = {
          'content-length': String(payload.length - split),
          'content-range': `bytes ${split}-${payload.length - 1}/${payload.length}`,
          etag: '"resume-1"'
        }
        sendHeaders()
        res.end(payload.subarray(split))
      }
    })

    const downloader = new WhisperDownloader({
      modelId: 'small.en',
      modelsRoot: root,
      url: 'https://cdn.example.com/ggml-small.en.bin',
      expectedSize: payload.length,
      expectedSha256: sha256Hex(payload),
      retryDelayMs: () => 1,
      httpGet
    })

    const path = await downloader.download()
    expect(requests).toHaveLength(2)
    expect(readFileSync(path)).toEqual(payload)

    // Delete and test SHA mismatch cleanup
    expect(downloader.deleteModel()).toBe(true)
    expect(downloader.deleteModel()).toBe(false)

    const badShaDownloader = new WhisperDownloader({
      modelId: 'small.en',
      modelsRoot: root,
      url: 'https://cdn.example.com/ggml-small.en.bin',
      expectedSize: payload.length,
      expectedSha256: '0'.repeat(64),
      retryDelayMs: () => 1,
      httpGet: createMockHttpGet({
        onRequest(_url, _headers, res, _req, sendHeaders) {
          res.statusCode = 200
          res.headers = { 'content-length': String(payload.length) }
          sendHeaders()
          res.end(payload)
        }
      }).httpGet
    })

    await expect(badShaDownloader.download()).rejects.toThrow(/SHA-256 mismatch/i)
    expect(existsSync(badShaDownloader.getModelPath())).toBe(false)
    expect(existsSync(`${badShaDownloader.getModelPath()}.partial`)).toBe(false)
  })

  it('supports cancel() without leaving an error in status', async () => {
    const root = makeTempModelsRoot()
    let activeRes: MockResponse | null = null

    const { httpGet } = createMockHttpGet({
      onRequest(_url, _headers, res, _req, sendHeaders) {
        activeRes = res
        res.statusCode = 200
        res.headers = { 'content-length': '1000' }
        sendHeaders()
        res.write(Buffer.alloc(100, 1))
      }
    })

    const downloader = new WhisperDownloader({
      modelId: 'medium.en',
      modelsRoot: root,
      url: 'https://cdn.example.com/ggml-medium.en.bin',
      expectedSize: 1000,
      maxAttempts: 1,
      httpGet
    })

    const p = downloader.download()
    // Wait until stream is active
    await new Promise((r) => setTimeout(r, 20))
    expect(activeRes).not.toBeNull()
    expect(downloader.cancel()).toBe(true)

    await expect(p).rejects.toThrow('Download cancelled')
    expect(downloader.getStatus().error).toBeNull()
    expect(downloader.getStatus().downloading).toBe(false)
  })
})
