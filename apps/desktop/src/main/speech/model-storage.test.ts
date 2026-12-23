import { mkdtempSync, realpathSync, rmdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { createActiveDownloadState, downloadFileWithResume } from './http-download'
import { NemotronDownloader } from './nemotron-downloader'
import { ParakeetDownloader } from './parakeet-downloader'

const disk = vi.hoisted(() => ({ bavail: 500_000_000, bsize: 1 }))

vi.mock('node:fs', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:fs')>(),
  statfsSync: vi.fn(() => disk)
}))

it('reserves disk space to extract the Nemotron engine even when the ZIP fits', async () => {
  const root = realpathSync(tmpdir())
  const prefix = 'voicedesk-nemo-storage-'
  const home = mkdtempSync(join(root, prefix))
  const httpGet = vi.fn(() => {
    throw new Error('Unexpected download request')
  })
  disk.bavail = 20_000_000
  try {
    const downloader = new NemotronDownloader({ home, env: {}, httpGet, maxAttempts: 1 })
    await expect(downloader.download()).rejects.toThrow(/not enough disk space/i)
    expect(httpGet).not.toHaveBeenCalled()
  } finally {
    disk.bavail = 500_000_000
    if (dirname(home) !== root || !basename(home).startsWith(prefix) || realpathSync(home) !== home) {
      throw new Error('Unexpected temporary directory')
    }
    rmSync(home, { recursive: true, force: true })
  }
})

it('reserves disk space for Parakeet extraction even when its archive fits', async () => {
  const modelsRoot = mkdtempSync(join(tmpdir(), 'voicedesk-parakeet-storage-'))
  const httpGet = vi.fn(() => {
    throw new Error('Unexpected download request')
  })
  try {
    const downloader = new ParakeetDownloader({ modelsRoot, env: {}, httpGet, maxAttempts: 1 })
    await expect(downloader.download()).rejects.toThrow(/not enough disk space/i)
    expect(httpGet).not.toHaveBeenCalled()
  } finally {
    rmdirSync(modelsRoot)
  }
})

it('reports insufficient disk space before making a model download request', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'voicedesk-storage-'))
  const httpGet = vi.fn(() => {
    throw new Error('Unexpected download request')
  })
  try {
    await expect(
      downloadFileWithResume({
        url: 'https://example.com/model.bin',
        partPath: join(directory, 'model.bin.part'),
        expectedSize: Number.MAX_SAFE_INTEGER,
        label: 'Speech model',
        maxRedirects: 1,
        maxAttempts: 1,
        retryDelayMs: () => 0,
        requestTimeoutMs: 1000,
        httpGet,
        state: createActiveDownloadState(),
        onProgress: () => {}
      })
    ).rejects.toThrow(/not enough disk space/i)
    expect(httpGet).not.toHaveBeenCalled()
  } finally {
    rmdirSync(directory)
  }
})
