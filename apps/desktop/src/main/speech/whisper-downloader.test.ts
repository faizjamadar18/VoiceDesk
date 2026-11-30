import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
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
