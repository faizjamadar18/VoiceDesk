import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { KokoroDownloader } from './kokoro-downloader'

const bytes = Buffer.from('kokoro')

async function withModel(
  handler: RequestListener,
  check: (downloader: KokoroDownloader, root: string) => Promise<void>
): Promise<void> {
  const root = mkdtempSync(join(tmpdir(), 'voicedesk-kokoro-'))
  const server = createServer(handler)
  try {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Missing HTTP server')
    const downloader = new KokoroDownloader({
      root,
      files: [{
        path: 'onnx/model.onnx',
        url: `http://127.0.0.1:${address.port}/model.onnx`,
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex')
      }]
    })
    await check(downloader, root)
  } finally {
    server.close()
    server.closeAllConnections()
    rmSync(root, { recursive: true, force: true })
  }
}

it('rejects corrupt Kokoro bytes, retries once for concurrent callers and rechecks cached files', async () => {
  let requests = 0
  await withModel((_request, response) => {
    response.end(++requests === 1 ? Buffer.from('broken') : bytes)
  }, async (downloader, root) => {
    const path = join(root, 'onnx', 'model.onnx')
    await expect(downloader.ensure()).rejects.toThrow(/sha-?256|checksum|digest/i)
    expect(existsSync(path)).toBe(false)
    expect(existsSync(path + '.part')).toBe(false)

    expect(await Promise.all([downloader.ensure(), downloader.ensure()])).toEqual([root, root])
    expect(readFileSync(path)).toEqual(bytes)
    expect(await downloader.ensure()).toBe(root)
    expect(requests).toBe(2)

    writeFileSync(path, 'broken')
    await downloader.ensure()
    expect(requests).toBe(3)
    expect(readFileSync(path)).toEqual(bytes)
  })
})

it('cancels a shared transfer without publishing an unfinished model and permits a later retry', async () => {
  let started!: () => void
  const firstRequest = new Promise<void>(resolve => { started = resolve })
  let requests = 0
  await withModel((_request, response) => {
    if (++requests === 1) {
      started()
      return
    }
    response.end(bytes)
  }, async (downloader, root) => {
    const first = downloader.ensure()
    const second = downloader.ensure()
    await firstRequest
    downloader.cancel()
    await expect(first).rejects.toThrow(/cancel/i)
    await expect(second).rejects.toThrow(/cancel/i)
    expect(existsSync(join(root, 'onnx', 'model.onnx'))).toBe(false)
    expect(await downloader.ensure()).toBe(root)
    expect(requests).toBe(2)
  })
})
