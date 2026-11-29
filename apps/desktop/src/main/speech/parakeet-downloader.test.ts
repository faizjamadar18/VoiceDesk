import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { gzipSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import {
  PARAKEET_MODEL_ID,
  PARAKEET_ONNX_FOLDER,
  PARAKEET_ONNX_SHA256,
  PARAKEET_ONNX_SIZE,
  PARAKEET_ONNX_SIZE_MB,
  PARAKEET_ONNX_URL,
  ParakeetDownloader,
  type HttpGetLike,
  type IncomingHttpMessageLike,
  type OutgoingHttpRequestLike
} from './parakeet-downloader'

const tempDirs: string[] = []

function makeTempModelsRoot(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kestrel-parakeet-dl-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

/** Build a valid POSIX ustar `.tar.gz` buffer from `{ path, content }[]`. */
function createTarGz(entries: Array<{ path: string; content: string | Buffer }>): Buffer {
  const blocks: Buffer[] = []

  const writeOctal = (buf: Buffer, offset: number, length: number, value: number): void => {
    const str = value.toString(8).padStart(length - 1, '0')
    buf.write(str, offset, length - 1, 'ascii')
    buf[offset + length - 1] = 0
  }

  for (const entry of entries) {
    const data = typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf8') : entry.content
    const header = Buffer.alloc(512, 0)
    header.write(entry.path, 0, Math.min(100, Buffer.byteLength(entry.path)), 'utf8')
    writeOctal(header, 100, 8, 0o644)
    writeOctal(header, 108, 8, 0)
    writeOctal(header, 116, 8, 0)
    writeOctal(header, 124, 12, data.length)
    writeOctal(header, 136, 12, Math.floor(Date.now() / 1000))
    header.fill(0x20, 148, 156)
    header.write('0', 156, 1, 'ascii')
    header.write('ustar\0', 257, 6, 'ascii')
    header.write('00', 263, 2, 'ascii')

    let checksum = 0
    for (let i = 0; i < 512; i += 1) checksum += header[i]
    writeOctal(header, 148, 7, checksum)
    header[155] = 0x20

    blocks.push(header)
    if (data.length > 0) {
      const padded = Buffer.alloc(Math.ceil(data.length / 512) * 512, 0)
      data.copy(padded, 0)
      blocks.push(padded)
    }
  }

  blocks.push(Buffer.alloc(1024, 0))
  return gzipSync(Buffer.concat(blocks))
}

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

describe('ParakeetDownloader', () => {
  it('exposes Vowen Parakeet V2 ONNX metadata and resolves inside modelsRoot', () => {
    expect(PARAKEET_MODEL_ID).toBe('parakeet-tdt-0.6b-v2')
    expect(PARAKEET_ONNX_FOLDER).toBe('parakeet-tdt-0.6b-v2-int8')
    expect(PARAKEET_ONNX_URL).toBe('https://assets.vowen.ai/models/v2/parakeet-tdt-0.6b-v2-int8.tar.gz')
    expect(PARAKEET_ONNX_SIZE).toBe(473166028)
    expect(PARAKEET_ONNX_SIZE_MB).toBe(451)
    expect(PARAKEET_ONNX_SHA256).toBe(
      'ac9b9429984dd565b25097337a887bb7f0f8ac393573661c651f0e7d31563991'
    )

    const root = makeTempModelsRoot()
    const downloader = new ParakeetDownloader({ modelsRoot: root })
    expect(downloader.getModelsRoot()).toBe(root)
    expect(downloader.getModelDir()).toBe(join(root, 'parakeet-tdt-0.6b-v2-int8'))
    expect(downloader.isDownloaded()).toBe(false)
    expect(downloader.getStatus()).toEqual({
      downloaded: false,
      downloading: false,
      progress: 0,
      downloadedMB: '0.0',
      totalMB: '451.2',
      sizeMB: 451,
      error: null
    })
  })

  it('downloads through redirects, verifies SHA-256, extracts, and unwraps single top-level dir', async () => {
    const root = makeTempModelsRoot()
    const nemotronPath = join(root, 'nemotron-speech-streaming-en-0.6b.q8_0.gguf')
    writeFileSync(nemotronPath, 'keep-nemotron-intact')

    const archive = createTarGz([
      { path: 'parakeet-tdt-0.6b-v2-int8/encoder-model.int8.onnx', content: 'onnx-encoder' },
      { path: 'parakeet-tdt-0.6b-v2-int8/decoder_joint-model.int8.onnx', content: 'onnx-decoder' },
      { path: 'parakeet-tdt-0.6b-v2-int8/vocab.txt', content: 'a\nb\n' }
    ])
    const expectedSha = sha256Hex(archive)

    const { httpGet, requests } = createMockHttpGet({
      onRequest(url, _headers, res, _req, sendHeaders) {
        if (url === 'https://cdn.example/start.tar.gz') {
          res.statusCode = 302
          res.headers = { location: '/mirror/model.tar.gz' }
          sendHeaders()
          res.end()
          return
        }
        res.statusCode = 200
        res.headers = {
          'content-length': String(archive.length),
          etag: '"v2-int8"'
        }
        sendHeaders()
        res.end(archive)
      }
    })

    const downloader = new ParakeetDownloader({
      modelsRoot: root,
      url: 'https://cdn.example/start.tar.gz',
      expectedSize: archive.length,
      expectedSha256: expectedSha,
      httpGet
    })

    const progressEvents: number[] = []
    const modelDir = await downloader.download((p) => progressEvents.push(p.progress))

    expect(requests.map((r) => r.url)).toEqual([
      'https://cdn.example/start.tar.gz',
      'https://cdn.example/mirror/model.tar.gz'
    ])
    expect(modelDir).toBe(join(root, 'parakeet-tdt-0.6b-v2-int8'))
    expect(downloader.isDownloaded()).toBe(true)
    expect(readFileSync(join(modelDir, 'encoder-model.int8.onnx'), 'utf8')).toBe('onnx-encoder')
    expect(readFileSync(join(modelDir, 'vocab.txt'), 'utf8')).toBe('a\nb\n')
    expect(existsSync(join(root, 'parakeet-tdt-0.6b-v2-int8.tar.gz.partial'))).toBe(false)
    expect(existsSync(join(root, 'parakeet-tdt-0.6b-v2-int8.tar.gz.partial.receipt'))).toBe(false)
    expect(existsSync(join(root, 'parakeet-tdt-0.6b-v2-int8.extracting'))).toBe(false)
    expect(progressEvents.at(-1)).toBe(100)
    expect(readFileSync(nemotronPath, 'utf8')).toBe('keep-nemotron-intact')
  })

  it('resumes interrupted download with Range 206 and completes extraction', async () => {
    const root = makeTempModelsRoot()
    const archive = createTarGz([
      { path: 'encoder.onnx', content: Buffer.alloc(4096, 0x41) },
      { path: 'vocab.txt', content: 'hello\n' }
    ])
    const expectedSha = sha256Hex(archive)
    const splitAt = Math.floor(archive.length / 2)
    let attempt = 0

    const { httpGet, requests } = createMockHttpGet({
      onRequest(_url, headers, res, _req, sendHeaders) {
        attempt += 1
        if (attempt === 1) {
          res.statusCode = 200
          res.headers = {
            'content-length': String(archive.length),
            etag: '"etag-1"'
          }
          sendHeaders()
          res.write(archive.subarray(0, splitAt))
          setTimeout(() => {
            res.complete = false
            res.emit('close')
          }, 10)
          return
        }

        expect(headers.Range).toBe(`bytes=${splitAt}-`)
        res.statusCode = 206
        res.headers = {
          'content-length': String(archive.length - splitAt),
          'content-range': `bytes ${splitAt}-${archive.length - 1}/${archive.length}`,
          etag: '"etag-1"'
        }
        sendHeaders()
        res.end(archive.subarray(splitAt))
      }
    })

    const downloader = new ParakeetDownloader({
      modelsRoot: root,
      url: 'https://cdn.example/model.tar.gz',
      expectedSize: archive.length,
      expectedSha256: expectedSha,
      retryDelayMs: () => 0,
      httpGet
    })

    const modelDir = await downloader.download()
    expect(requests).toHaveLength(2)
    expect(downloader.isDownloaded()).toBe(true)
    expect(readFileSync(join(modelDir, 'vocab.txt'), 'utf8')).toBe('hello\n')
  })

  it('rejects SHA-256 mismatch and deletes partial archive without creating model dir', async () => {
    const root = makeTempModelsRoot()
    const archive = createTarGz([{ path: 'encoder.onnx', content: 'bad' }])

    const { httpGet } = createMockHttpGet({
      onRequest(_url, _headers, res, _req, sendHeaders) {
        res.statusCode = 200
        res.headers = { 'content-length': String(archive.length) }
        sendHeaders()
        res.end(archive)
      }
    })

    const downloader = new ParakeetDownloader({
      modelsRoot: root,
      url: 'https://cdn.example/model.tar.gz',
      expectedSize: archive.length,
      expectedSha256: '0'.repeat(64),
      httpGet
    })

    await expect(downloader.download()).rejects.toThrow(/SHA-256 mismatch/i)
    expect(downloader.isDownloaded()).toBe(false)
    expect(existsSync(downloader.getModelDir())).toBe(false)
    expect(existsSync(join(root, 'parakeet-tdt-0.6b-v2-int8.tar.gz.partial'))).toBe(false)
  })

  it('rejects too many redirects (> 8)', async () => {
    const root = makeTempModelsRoot()
    let hop = 0
    const { httpGet } = createMockHttpGet({
      onRequest(_url, _headers, res, _req, sendHeaders) {
        hop += 1
        res.statusCode = 302
        res.headers = { location: `https://cdn.example/hop-${hop}` }
        sendHeaders()
        res.end()
      }
    })

    const downloader = new ParakeetDownloader({
      modelsRoot: root,
      url: 'https://cdn.example/hop-0',
      retryDelayMs: () => 0,
      httpGet
    })

    await expect(downloader.download()).rejects.toThrow(/too many redirects/i)
  })

  it('supports cancellation with "Download cancelled" and cleans up partials', async () => {
    const root = makeTempModelsRoot()
    let activeRes: MockResponse | null = null

    const { httpGet } = createMockHttpGet({
      onRequest(_url, _headers, res, _req, sendHeaders) {
        activeRes = res
        res.statusCode = 200
        res.headers = { 'content-length': '10000' }
        sendHeaders()
        res.write(Buffer.alloc(256, 0x55))
      }
    })

    const downloader = new ParakeetDownloader({
      modelsRoot: root,
      url: 'https://cdn.example/model.tar.gz',
      expectedSize: 10000,
      expectedSha256: '0'.repeat(64),
      httpGet
    })

    const promise = downloader.download()
    await new Promise((r) => setTimeout(r, 15))
    expect(downloader.isDownloading()).toBe(true)
    expect(activeRes).not.toBeNull()

    expect(downloader.cancel()).toBe(true)
    await expect(promise).rejects.toThrow('Download cancelled')
    expect(downloader.isDownloading()).toBe(false)
    expect(existsSync(join(root, 'parakeet-tdt-0.6b-v2-int8.tar.gz.partial'))).toBe(false)
    expect(existsSync(downloader.getModelDir())).toBe(false)
  })

  it('deletes only the Parakeet folder while leaving Nemotron .gguf untouched', () => {
    const root = makeTempModelsRoot()
    const nemotronPath = join(root, 'nemotron-speech-streaming-en-0.6b.q8_0.gguf')
    writeFileSync(nemotronPath, 'nemotron-weights')

    const parakeetDir = join(root, PARAKEET_ONNX_FOLDER)
    mkdirSync(parakeetDir, { recursive: true })
    writeFileSync(join(parakeetDir, 'encoder-model.int8.onnx'), 'weights')

    const downloader = new ParakeetDownloader({ modelsRoot: root })
    expect(downloader.isDownloaded()).toBe(true)
    expect(downloader.deleteModel()).toBe(true)
    expect(downloader.isDownloaded()).toBe(false)
    expect(existsSync(parakeetDir)).toBe(false)
    expect(readFileSync(nemotronPath, 'utf8')).toBe('nemotron-weights')
    expect(downloader.deleteModel()).toBe(false)
  })
})
