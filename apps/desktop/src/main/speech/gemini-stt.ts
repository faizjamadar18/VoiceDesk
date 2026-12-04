import type { ProviderKeySlot, ProviderKeyStore } from '../provider-key-store'
import {
  postCloudSpeechJson,
  sanitizeSpeechVocabularyTerms,
  verifyCloudSpeechApiKey,
  type CloudSpeechErrorMessages,
  type SpeechFetchLike,
  type VerifyCloudSpeechKeyResult
} from './cloud-speech-http'
import {
  getWavDurationSec,
  isWavAudioSilent,
  splitWavIntoChunks,
  timeoutMsForBytes,
  transcribeWavChunks,
  wavToBase64
} from './wav-audio'

export const GEMINI_INTERACTIONS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/interactions'
export const GEMINI_MODELS_ENDPOINT =
  'https://generativelanguage.googleapis.com/v1beta/models'
export const GEMINI_DEFAULT_MODEL = 'gemini-3.5-transcribe'
export const GEMINI_MAX_DURATION_SEC = 3300
export const GEMINI_MAX_BASE64_BYTES = 0x1200000 // 18 MiB
export const GEMINI_SPEECH_SLOT: ProviderKeySlot = 'speech:gemini-transcribe'
const GEMINI_MAX_CUSTOM_VOCABULARY = 500
const GEMINI_MIN_TIMEOUT_MS = 600_000

const GEMINI_ERROR_MESSAGES: CloudSpeechErrorMessages = {
  providerName: 'Google Gemini',
  invalidKeyMessage:
    'Invalid API key. Please check your Google Gemini API key in Speech Models.',
  quotaMessage:
    'Gemini rate limit or quota exceeded. Please wait or check your Google AI Studio billing.',
  rateLimitMessage:
    'Gemini rate limit or quota exceeded. Please wait or check your Google AI Studio billing.',
  isInvalidKey: (status, combined) =>
    status === 401 ||
    status === 403 ||
    (status === 400 && /api.?key/i.test(combined)) ||
    /\b401\b|unauthorized|invalid.*api.*key/i.test(combined)
}

export interface GeminiSpeechClientOptions {
  keyStore: ProviderKeyStore
  fetch?: SpeechFetchLike
  endpoint?: string
  maxDurationSec?: number
  maxBase64Bytes?: number
  silenceThresholdMultiplier?: number
}

export interface GeminiTranscribeOptions {
  model?: string
  language?: string
  prompt?: string
  vocabularyTerms?: readonly string[]
  signal?: AbortSignal
  skipSilence?: boolean
}

interface GeminiInteractionsResponse {
  steps?: Array<{
    content?: Array<{
      text?: unknown
    }>
  }>
}

function estimateBase64Bytes(byteLength: number): number {
  return Math.ceil(byteLength / 3) * 4
}

/** Verify a Google Gemini API key against `GET /v1beta/models` with `x-goog-api-key`. */
export async function verifyGeminiSpeechApiKey(
  apiKey: string,
  fetchImpl: SpeechFetchLike = (url, init) => globalThis.fetch(url, init),
  modelsEndpoint: string = GEMINI_MODELS_ENDPOINT
): Promise<VerifyCloudSpeechKeyResult> {
  return verifyCloudSpeechApiKey({
    apiKey,
    emptyKeyMessage: 'Google Gemini API key is required.',
    url: modelsEndpoint,
    method: 'GET',
    headers: (trimmedKey) => ({ 'x-goog-api-key': trimmedKey }),
    fetchImpl,
    errorMessages: GEMINI_ERROR_MESSAGES
  })
}

/**
 * BYOK Google Gemini Speech client (`gemini-3.5-transcribe`, English-only).
 * Reads the key strictly from its scoped `ProviderKeyStore` slot.
 */
export class GeminiSpeechClient {
  private readonly keyStore: ProviderKeyStore
  private readonly fetchImpl: SpeechFetchLike
  private readonly endpoint: string
  private readonly maxDurationSec: number
  private readonly maxBase64Bytes: number
  private readonly silenceThresholdMultiplier: number

  constructor(options: GeminiSpeechClientOptions) {
    this.keyStore = options.keyStore
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.endpoint = options.endpoint ?? GEMINI_INTERACTIONS_ENDPOINT
    this.maxDurationSec = options.maxDurationSec ?? GEMINI_MAX_DURATION_SEC
    this.maxBase64Bytes = options.maxBase64Bytes ?? GEMINI_MAX_BASE64_BYTES
    this.silenceThresholdMultiplier = options.silenceThresholdMultiplier ?? 2
  }

  async transcribe(
    wavBuffer: Uint8Array,
    options: GeminiTranscribeOptions = {}
  ): Promise<string> {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const apiKey = this.keyStore.getKey(GEMINI_SPEECH_SLOT)
    if (!apiKey) {
      throw new Error(
        'Google Gemini API key is required. Please configure it in Speech Models.'
      )
    }

    if (
      options.skipSilence !== false &&
      isWavAudioSilent(wavBuffer, this.silenceThresholdMultiplier)
    ) {
      return ''
    }

    const durationSec = getWavDurationSec(wavBuffer)
    const estimatedBase64 = estimateBase64Bytes(wavBuffer.byteLength)
    if (durationSec > this.maxDurationSec || estimatedBase64 > this.maxBase64Bytes) {
      const maxRawBytes = Math.floor((this.maxBase64Bytes * 3) / 4)
      const chunks = splitWavIntoChunks(wavBuffer, maxRawBytes, this.maxDurationSec)
      if (chunks.length > 1) {
        return transcribeWavChunks(
          chunks,
          (chunk) => this.transcribeSingle(chunk, apiKey, options),
          options.signal
        )
      }
    }

    return this.transcribeSingle(wavBuffer, apiKey, options)
  }

  private async transcribeSingle(
    wavBuffer: Uint8Array,
    apiKey: string,
    options: GeminiTranscribeOptions
  ): Promise<string> {
    const content: Array<Record<string, unknown>> = []
    const cleanPrompt = options.prompt?.trim()
    if (cleanPrompt) {
      content.push({ type: 'text', text: cleanPrompt })
    }
    content.push({
      type: 'audio',
      data: wavToBase64(wavBuffer),
      mime_type: 'audio/wav'
    })

    const customVocab = sanitizeSpeechVocabularyTerms(options.vocabularyTerms, {
      maxTerms: GEMINI_MAX_CUSTOM_VOCABULARY
    })

    const payload = await postCloudSpeechJson<GeminiInteractionsResponse>(
      this.fetchImpl,
      this.endpoint,
      { 'x-goog-api-key': apiKey },
      {
        model: options.model?.trim() || GEMINI_DEFAULT_MODEL,
        input: [{ type: 'user_input', content }],
        generation_config: {
          transcription_config: {
            mode: 'verbatim',
            language_codes: ['en'],
            ...(customVocab.length > 0 ? { custom_vocabulary: customVocab } : {})
          }
        }
      },
      {
        timeoutMs: Math.max(GEMINI_MIN_TIMEOUT_MS, timeoutMsForBytes(wavBuffer.byteLength)),
        signal: options.signal,
        context: 'transcription',
        errorMessages: GEMINI_ERROR_MESSAGES
      }
    )

    const steps = Array.isArray(payload.steps) ? payload.steps : []
    const parts: string[] = []
    for (const step of steps) {
      if (!step || typeof step !== 'object' || !Array.isArray(step.content)) continue
      for (const item of step.content) {
        if (item && typeof item === 'object' && typeof item.text === 'string') {
          parts.push(item.text)
        }
      }
    }
    return parts.join('').trim()
  }
}
