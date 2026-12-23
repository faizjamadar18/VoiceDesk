import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, get, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { NemotronDownloader } from './nemotron-downloader'
import { WhisperDownloader } from './whisper-downloader'

it('does not send a Hugging Face token to the GitHub engine download', async () => {
  const home = mkdtempSync(join(tmpdir(), 'voicedesk-transfer-'))
  try {
    const requests: { url: string; headers: Headers }[] = []
    const downloader = new NemotronDownloader({
      home,
      modelUrl: 'https://huggingface.co/test/fake',
      env: { HF_TOKEN: 'private-test' },
      maxAttempts: 1,
      httpGet: (url, options) => {
        requests.push({ url: String(url), headers: new Headers(options.headers) })
        throw new Error('test stop')
      }
    })
    await expect(downloader.download()).rejects.toThrow()
    expect(requests).toHaveLength(1)
    expect(new URL(requests[0].url).hostname).toBe('github.com')
    expect(requests[0].headers.has('authorization')).toBe(false)
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
})

async function withModelServer(
  serve: RequestListener,
  test: (url: string, modelsRoot: string) => Promise<void>
): Promise<void> {
  const server = createServer(serve)
  const modelsRoot = mkdtempSync(join(tmpdir(), 'voicedesk-whisper-'))
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('No local HTTP server')
    await test('http://127.0.0.1:' + address.port + '/model.bin', modelsRoot)
  } finally {
    server.close()
    server.closeAllConnections()
    rmSync(modelsRoot, { recursive: true, force: true })
  }
}

it('rejects a same-size corrupt file against the pinned Whisper digest', async () => {
  const corrupt = Buffer.from('wrong content')
  await withModelServer((_req, res) => res.end(corrupt), async (url, modelsRoot) => {
    const downloader = new WhisperDownloader({
      modelId: 'tiny.en',
      modelsRoot,
      expectedSize: corrupt.length,
      env: {},
      maxAttempts: 1,
      httpGet: (_remote, options, callback) => get(url, options, callback)
    })
    await expect(downloader.download()).rejects.toThrow(/sha-?256|checksum|digest/i)
    expect(downloader.isDownloaded()).toBe(false)
  })
})

it('resumes a dropped Whisper transfer from the first missing byte', async () => {
  const bytes = Buffer.from('tiny fixture')
  const ranges: (string | undefined)[] = []
  await withModelServer((req, res) => {
    ranges.push(req.headers.range)
    if (ranges.length === 1) {
      res.writeHead(200, { 'Content-Length': bytes.length })
      res.write(bytes.subarray(0, 4))
      setTimeout(() => res.destroy(), 50)
      return
    }
    res.writeHead(206, {
      'Content-Range': `bytes 4-${bytes.length - 1}/${bytes.length}`,
      'Content-Length': bytes.length - 4
    })
    res.end(bytes.subarray(4))
  }, async (url, modelsRoot) => {
    const downloader = new WhisperDownloader({
      modelId: 'tiny.en',
      modelsRoot,
      url,
      expectedSize: bytes.length,
      expectedSha256: createHash('sha256').update(bytes).digest('hex'),
      env: {},
      retryDelayMs: () => 0,
      maxAttempts: 2
    })
    const path = await downloader.download()
    expect(ranges).toEqual([undefined, 'bytes=4-'])
    expect(readFileSync(path)).toEqual(bytes)
    expect(downloader.isDownloaded()).toBe(true)
  })
})
