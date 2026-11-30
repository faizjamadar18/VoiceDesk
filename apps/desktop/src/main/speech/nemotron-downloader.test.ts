import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { deflateRawSync } from 'node:zlib'
import { afterEach, describe, expect, it } from 'vitest'
import type { HttpGetLike, IncomingHttpMessageLike, OutgoingHttpRequestLike } from './http-download'
import {
  NEMOTRON_MODEL_FILE,
  NEMOTRON_MODEL_ID,
  NEMOTRON_MODEL_SHA256,
  NEMOTRON_MODEL_SIZE,
  NEMOTRON_MODEL_SIZE_MB,
  NEMOTRON_MODEL_URL,
  NEMO_ENGINE_SHA256,
  NEMO_ENGINE_SIZE,
  NEMO_ENGINE_URL,
  NemotronDownloader
} from './nemotron-downloader'

const tempDirs: string[] = []

function makeTempHome(): string {
  const dir = mkdtempSync(join(tmpdir(), 'kestrel-nemotron-dl-'))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

function crc32(data: Buffer): number {
  let crc = 0xffffffff
  for (let i = 0; i < data.length; i += 1) {
    crc ^= data[i]
    for (let j = 0; j < 8; j += 1) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
    }
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Build a valid ZIP archive using Deflate compression for testing `extractZip`. */
function createZip(entries: Array<{ path: string; content: string | Buffer }>): Buffer {
  const localParts: Buffer[] = []
  const centralParts: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.path, 'utf8')
    const raw = typeof entry.content === 'string' ? Buffer.from(entry.content, 'utf8') : entry.content
    const compressed = deflateRawSync(raw)
    const crc = crc32(raw)

    const local = Buffer.alloc(30 + nameBuf.length)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0, 6)
    local.writeUInt16LE(8, 8) // Deflate
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(raw.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    nameBuf.copy(local, 30)

    const central = Buffer.alloc(46 + nameBuf.length)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(raw.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    nameBuf.copy(central, 46)

    localParts.push(local, compressed)
    centralParts.push(central)
    offset += local.length + compressed.length
  }

  const centralDir = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralDir.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)

  return Buffer.concat([...localParts, centralDir, eocd])
}

function sha256Hex(data: Buffer): string {
  return createHash('sha256').update(data).digest('hex')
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

function createMockHttpGet(
  onRequest: (
    url: string,
    headers: Record<string, string>,
    res: MockResponse,
    req: MockRequest,
    sendHeaders: () => void
  ) => void
): {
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
      onRequest(url, headers, res, req, sendHeaders)
      sendHeaders()
    })
    return req
  }
  return { httpGet, requests }
}

describe('NemotronDownloader', () => {
  it('exposes Nemotron EN metadata and detects when model + engine are already on disk', () => {
    expect(NEMOTRON_MODEL_ID).toBe('nemotron-streaming-en')
    expect(NEMOTRON_MODEL_FILE).toBe('nemotron-speech-streaming-en-0.6b.q8_0.gguf')
    expect(NEMOTRON_MODEL_URL).toBe('')
    expect(NEMOTRON_MODEL_SIZE).toBe(699_872_960)
    expect(NEMOTRON_MODEL_SIZE_MB).toBe(667)
    expect(NEMOTRON_MODEL_SHA256).toBe('')
    expect(NEMO_ENGINE_URL).toContain('nemo-speech-0.3.0-windows-x86_64-cpu.zip')
    expect(NEMO_ENGINE_SIZE).toBe(8_694_509)
    expect(NEMO_ENGINE_SHA256).toBe(
      '4ed9740e361e4653f56c3dce7d1e81883a1c8b831c1bd7d01567fff1130b5b05'
    )

    const home = makeTempHome()
    const downloader = new NemotronDownloader({ home, env: {} })
    expect(downloader.isDownloaded()).toBe(false)
    expect(downloader.getStatus()).toEqual({
      downloaded: false,
      downloading: false,
      progress: 0,
      downloadedMB: '0.0',
      totalMB: '667.5',
      sizeMB: 667,
      error: null
    })

    // Simulate pre-existing local model & engine (already installed on user's machine)
    mkdirSync(join(home, 'models'), { recursive: true })
    writeFileSync(downloader.getModelPath(), 'existing-gguf')
    expect(downloader.isDownloaded()).toBe(false) // Engine still missing

    mkdirSync(join(home, 'bin', 'nemo-speech', 'bin'), { recursive: true })
    writeFileSync(downloader.getExecutablePath(), 'exe-binary')
    expect(downloader.isDownloaded()).toBe(true)
    expect(downloader.getStatus().downloaded).toBe(true)
  })

  it('builds Hugging Face resolve URL from shared KESTREL_HF_SPEECH_REPO', () => {
    const home = makeTempHome()
    const fromSlug = new NemotronDownloader({
      home,
      env: { KESTREL_HF_SPEECH_REPO: 'faiz/kestrel-speech-models' }
    })
    expect(fromSlug.getModelUrl()).toBe(
      'https://huggingface.co/faiz/kestrel-speech-models/resolve/main/nemotron-speech-streaming-en-0.6b.q8_0.gguf'
    )

    const fromFullUrl = new NemotronDownloader({
      home,
      env: { KESTREL_HF_SPEECH_REPO: 'https://huggingface.co/faiz/kestrel-speech-models/' }
    })
    expect(fromFullUrl.getModelUrl()).toBe(
      'https://huggingface.co/faiz/kestrel-speech-models/resolve/main/nemotron-speech-streaming-en-0.6b.q8_0.gguf'
    )
  })

  it('rejects immediately with setup guidance when Nemotron model URL is unconfigured', async () => {
    const home = makeTempHome()
    const { httpGet, requests } = createMockHttpGet((_url, _headers, res, _req, sendHeaders) => {
      res.statusCode = 200
      sendHeaders()
      res.end()
    })

    const downloader = new NemotronDownloader({
      home,
      env: {},
      httpGet
    })

    await expect(downloader.download()).rejects.toThrow(/KESTREL_NEMOTRON_MODEL_URL/i)
    expect(requests).toHaveLength(0)
  })

  it('downloads and extracts nemo-speech zip and single-file .gguf from Hugging Face with host-scoped auth', async () => {
    const home = makeTempHome()
    const engineZip = createZip([
      {
        path: 'nemo-speech-0.3.0-windows-x86_64-cpu/bin/nemo-speech.exe',
        content: 'nemo-exe-bytes'
      },
      {
        path: 'nemo-speech-0.3.0-windows-x86_64-cpu/bin/ggml.dll',
        content: 'ggml-dll'
      }
    ])
    const ggufBytes = Buffer.from('GGUF-nemotron-weights-payload')
    const engineSha = sha256Hex(engineZip)
    const modelSha = sha256Hex(ggufBytes)

    const { httpGet, requests } = createMockHttpGet((url, _headers, res, _req, sendHeaders) => {
      if (url === 'https://github.com/NVIDIA/NeMo-Speech.cpp/releases/download/v0.3.0/nemo-speech-0.3.0-windows-x86_64-cpu.zip') {
        res.statusCode = 302
        res.headers = { location: 'https://objects.githubusercontent.com/release/nemo-speech.zip' }
        sendHeaders()
        res.end()
        return
      }
      if (url === 'https://objects.githubusercontent.com/release/nemo-speech.zip') {
        res.statusCode = 200
        res.headers = { 'content-length': String(engineZip.length) }
        sendHeaders()
        res.end(engineZip)
        return
      }
      if (url.startsWith('https://huggingface.co/')) {
        res.statusCode = 302
        res.headers = { location: 'https://cas-bridge.xethub.hf.co/signed/nemotron.gguf?sig=1' }
        sendHeaders()
        res.end()
        return
      }
      res.statusCode = 200
      res.headers = { 'content-length': String(ggufBytes.length), etag: '"nemo-1"' }
      sendHeaders()
      res.end(ggufBytes)
    })

    const downloader = new NemotronDownloader({
      home,
      env: {
        KESTREL_NEMOTRON_MODEL_URL:
          'https://huggingface.co/acme/kestrel-models/resolve/main/nemotron-speech-streaming-en-0.6b.q8_0.gguf',
        KESTREL_NEMOTRON_MODEL_SHA256: modelSha,
        KESTREL_NEMOTRON_MODEL_SIZE: String(ggufBytes.length),
        KESTREL_NEMO_ENGINE_SHA256: engineSha,
        KESTREL_NEMO_ENGINE_SIZE: String(engineZip.length),
        KESTREL_HF_TOKEN: 'hf_private_token'
      },
      httpGet
    })

    const progressValues: number[] = []
    const result = await downloader.download((p) => progressValues.push(p.progress))

    expect(result.modelPath).toBe(join(home, 'models', NEMOTRON_MODEL_FILE))
    expect(result.executablePath).toBe(
      join(
        home,
        'bin',
        'nemo-speech',
        'bin',
        process.platform === 'win32' ? 'nemo-speech.exe' : 'nemo-speech'
      )
    )
    expect(downloader.isDownloaded()).toBe(true)
    expect(readFileSync(result.modelPath, 'utf8')).toBe('GGUF-nemotron-weights-payload')
    expect(readFileSync(join(home, 'bin', 'nemo-speech', 'bin', 'nemo-speech.exe'), 'utf8')).toBe(
      'nemo-exe-bytes'
    )
    expect(readFileSync(join(home, 'bin', 'nemo-speech', 'bin', 'ggml.dll'), 'utf8')).toBe(
      'ggml-dll'
    )
    expect(progressValues.at(-1)).toBe(100)

    const hfReq = requests.find((r) => r.url.startsWith('https://huggingface.co/'))
    const cdnReq = requests.find((r) => r.url.startsWith('https://cas-bridge.xethub.hf.co/'))
    expect(hfReq?.headers.Authorization).toBe('Bearer hf_private_token')
    expect(cdnReq?.headers.Authorization).toBeUndefined()
  })

  it('skips downloading engine zip when nemo-speech executable already exists and leaves Parakeet untouched on delete', async () => {
    const home = makeTempHome()
    const parakeetDir = join(home, 'models', 'parakeet-tdt-0.6b-v2-int8')
    mkdirSync(parakeetDir, { recursive: true })
    writeFileSync(join(parakeetDir, 'encoder-model.int8.onnx'), 'keep-parakeet')

    mkdirSync(join(home, 'bin', 'nemo-speech', 'bin'), { recursive: true })
    const exeName = process.platform === 'win32' ? 'nemo-speech.exe' : 'nemo-speech'
    writeFileSync(join(home, 'bin', 'nemo-speech', 'bin', exeName), 'preinstalled-exe')

    const ggufBytes = Buffer.from('gguf-only-download')
    const { httpGet, requests } = createMockHttpGet((_url, _headers, res, _req, sendHeaders) => {
      res.statusCode = 200
      res.headers = { 'content-length': String(ggufBytes.length) }
      sendHeaders()
      res.end(ggufBytes)
    })

    const downloader = new NemotronDownloader({
      home,
      modelUrl: 'https://huggingface.co/acme/kestrel-models/resolve/main/nemotron.gguf',
      modelExpectedSize: ggufBytes.length,
      httpGet
    })

    await downloader.download()
    expect(requests).toHaveLength(1)
    expect(downloader.isDownloaded()).toBe(true)

    expect(downloader.deleteModel()).toBe(true)
    expect(downloader.isDownloaded()).toBe(false)
    expect(existsSync(downloader.getModelPath())).toBe(false)
    expect(existsSync(downloader.getExecutablePath())).toBe(true)
    expect(readFileSync(join(parakeetDir, 'encoder-model.int8.onnx'), 'utf8')).toBe('keep-parakeet')
    expect(downloader.deleteModel()).toBe(false)
  })

  it('supports cancellation with "Download cancelled" and cleans up partials', async () => {
    const home = makeTempHome()
    mkdirSync(join(home, 'bin', 'nemo-speech', 'bin'), { recursive: true })
    const exeName = process.platform === 'win32' ? 'nemo-speech.exe' : 'nemo-speech'
    writeFileSync(join(home, 'bin', 'nemo-speech', 'bin', exeName), 'preinstalled-exe')

    const { httpGet } = createMockHttpGet((_url, _headers, res, _req, sendHeaders) => {
      res.statusCode = 200
      res.headers = { 'content-length': '10000' }
      sendHeaders()
      res.write(Buffer.alloc(256, 0x44))
    })

    const downloader = new NemotronDownloader({
      home,
      modelUrl: 'https://huggingface.co/acme/kestrel-models/resolve/main/nemotron.gguf',
      modelExpectedSize: 10000,
      httpGet
    })

    const promise = downloader.download()
    await new Promise((r) => setTimeout(r, 15))
    expect(downloader.isDownloading()).toBe(true)
    expect(downloader.cancel()).toBe(true)
    await expect(promise).rejects.toThrow('Download cancelled')
    expect(downloader.isDownloading()).toBe(false)
    expect(existsSync(`${downloader.getModelPath()}.partial`)).toBe(false)
    expect(existsSync(downloader.getModelPath())).toBe(false)
  })
})
