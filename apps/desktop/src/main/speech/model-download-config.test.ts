import { describe, expect, it } from 'vitest'
import { resolveNemotronDownloadConfig } from './nemotron-downloader'
import { resolveParakeetDownloadConfig } from './parakeet-downloader'
import { resolveWhisperDownloadConfig } from './whisper-downloader'

const release =
  'https://huggingface.co/faizjamadar18/voicedesk-speech-models/resolve/69aa95f5f470cf056bacb166b46260a3b1ed2b65'

describe('speech model downloads', () => {
  it('provides the pinned Parakeet archive for a clean install', () => {
    expect(resolveParakeetDownloadConfig({})).toMatchObject({
      url: `${release}/parakeet-tdt-0.6b-v2-int8.tar.gz`,
      expectedSize: 473_187_124,
      expectedSha256: 'f0d4d8f0cae72f78010e4f2c71e2b1f0efb934104833db11a13b9bac41dcd1c7'
    })
  })

  it('provides the pinned Nemotron model for a clean install', () => {
    expect(resolveNemotronDownloadConfig({})).toMatchObject({
      modelUrl: `${release}/nemotron-speech-streaming-en-0.6b.q8_0.gguf`,
      modelExpectedSize: 699_872_960,
      modelExpectedSha256: 'd9a01898d2a611c8764e23a1c2f45e70bbd5a425dc4de93692ac951dd603812d'
    })
  })

  it.each([
    ['tiny.en', 77_704_715, '921e4cf8686fdd993dcd081a5da5b6c365bfde1162e72b08d75ac75289920b1f'],
    ['base.en', 147_964_211, 'a03779c86df3323075f5e796cb2ce5029f00ec8869eee3fdfb897afe36c6d002'],
    ['small.en', 487_614_201, 'c6138d6d58ecc8322097e0f987c32f1be8bb0a18532a3f88f734d1bbf9c41e5d'],
    ['medium.en', 1_533_774_781, 'cc37e93478338ec7700281a7ac30a10128929eb8f427dda2e865faa8f6da4356']
  ] as const)('provides pinned Whisper %s for a clean install', (model, expectedSize, expectedSha256) => {
    expect(resolveWhisperDownloadConfig(model, {})).toMatchObject({
      url: `${release}/ggml-${model}.bin`,
      expectedSize,
      expectedSha256
    })
  })

  it('retains the release pin when the existing repository is configured as a full URL', () => {
    expect(resolveParakeetDownloadConfig({
      KESTREL_HF_SPEECH_REPO: 'https://huggingface.co/faizjamadar18/voicedesk-speech-models/'
    })).toEqual(resolveParakeetDownloadConfig({}))
  })

  it('uses main for other repositories without imposing the VoiceDesk release hash', () => {
    expect(resolveNemotronDownloadConfig({ KESTREL_HF_SPEECH_REPO: 'example/models' })).toMatchObject({
      modelUrl: 'https://huggingface.co/example/models/resolve/main/nemotron-speech-streaming-en-0.6b.q8_0.gguf',
      modelExpectedSha256: ''
    })
  })

  it('respects explicit revisions and per-model URL and hash overrides', () => {
    const env = {
      KESTREL_HF_SPEECH_REPO: 'example/models',
      KESTREL_HF_SPEECH_REVISION: 'v2',
      KESTREL_WHISPER_TINY_EN_URL: 'https://example.com/tiny.bin',
      KESTREL_WHISPER_TINY_EN_SHA256: 'AB'.repeat(32)
    }
    expect(resolveWhisperDownloadConfig('base.en', env)).toMatchObject({
      url: 'https://huggingface.co/example/models/resolve/v2/ggml-base.en.bin',
      expectedSha256: ''
    })
    expect(resolveWhisperDownloadConfig('tiny.en', env)).toMatchObject({
      url: 'https://example.com/tiny.bin',
      expectedSha256: 'ab'.repeat(32)
    })
  })
})
