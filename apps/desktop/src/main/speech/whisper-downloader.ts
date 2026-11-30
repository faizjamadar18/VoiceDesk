import type { WhisperLocalSpeechModelId } from '../../shared/types'
import { resolveHuggingFaceSpeechUrl } from './http-download'

export interface WhisperModelSpec {
  readonly modelId: WhisperLocalSpeechModelId
  readonly filename: string
  readonly expectedSize: number
  readonly urlEnvVar: string
  readonly sha256EnvVar: string
  readonly sizeEnvVar: string
  readonly displayName: string
}

export const WHISPER_MODEL_SPECS: Record<WhisperLocalSpeechModelId, WhisperModelSpec> = {
  'tiny.en': {
    modelId: 'tiny.en',
    filename: 'ggml-tiny.en.bin',
    expectedSize: 77_704_715,
    urlEnvVar: 'KESTREL_WHISPER_TINY_EN_URL',
    sha256EnvVar: 'KESTREL_WHISPER_TINY_EN_SHA256',
    sizeEnvVar: 'KESTREL_WHISPER_TINY_EN_SIZE',
    displayName: 'Whisper Tiny (English)'
  },
  'base.en': {
    modelId: 'base.en',
    filename: 'ggml-base.en.bin',
    expectedSize: 147_964_211,
    urlEnvVar: 'KESTREL_WHISPER_BASE_EN_URL',
    sha256EnvVar: 'KESTREL_WHISPER_BASE_EN_SHA256',
    sizeEnvVar: 'KESTREL_WHISPER_BASE_EN_SIZE',
    displayName: 'Whisper Base (English)'
  },
  'small.en': {
    modelId: 'small.en',
    filename: 'ggml-small.en.bin',
    expectedSize: 487_614_201,
    urlEnvVar: 'KESTREL_WHISPER_SMALL_EN_URL',
    sha256EnvVar: 'KESTREL_WHISPER_SMALL_EN_SHA256',
    sizeEnvVar: 'KESTREL_WHISPER_SMALL_EN_SIZE',
    displayName: 'Whisper Small (English)'
  },
  'medium.en': {
    modelId: 'medium.en',
    filename: 'ggml-medium.en.bin',
    expectedSize: 1_533_774_781,
    urlEnvVar: 'KESTREL_WHISPER_MEDIUM_EN_URL',
    sha256EnvVar: 'KESTREL_WHISPER_MEDIUM_EN_SHA256',
    sizeEnvVar: 'KESTREL_WHISPER_MEDIUM_EN_SIZE',
    displayName: 'Whisper Medium (English)'
  }
}

/** Tolerance ratio matching Vowen's 1% GGML file size validation. */
const SIZE_TOLERANCE_RATIO = 0.01

export interface WhisperDownloadConfig {
  url: string
  expectedSize: number
  expectedSha256: string
  authToken?: string
}

/** Resolve download URL, expected size, optional SHA-256, and HF token for a Whisper model. */
export function resolveWhisperDownloadConfig(
  modelId: WhisperLocalSpeechModelId,
  env: NodeJS.ProcessEnv = process.env
): WhisperDownloadConfig {
  const spec = WHISPER_MODEL_SPECS[modelId]
  const url = resolveHuggingFaceSpeechUrl(spec.filename, env, {
    directEnvVar: spec.urlEnvVar,
    fallbackUrl: ''
  })
  const expectedSha256 = (env[spec.sha256EnvVar]?.trim() || '').toLowerCase()
  const rawSize = env[spec.sizeEnvVar]?.trim()
  const parsedSize = rawSize ? Number(rawSize) : Number.NaN
  const expectedSize =
    Number.isFinite(parsedSize) && parsedSize > 0 ? Math.round(parsedSize) : spec.expectedSize
  const authToken = env.KESTREL_HF_TOKEN?.trim() || env.HF_TOKEN?.trim() || undefined

  return {
    url,
    expectedSize,
    expectedSha256,
    authToken
  }
}
