import type { ProviderKeySlot, ProviderKeyStore } from '../provider-key-store'
import {
  executeSpeechFetch,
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
  toArrayBuffer,
  transcribeWavChunks
} from './wav-audio'

export const SARVAM_STT_ENDPOINT = 'https://api.sarvam.ai/speech-to-text'
export const SARVAM_CHAT_ENDPOINT = 'https://api.sarvam.ai/v1/chat/completions'
export const SARVAM_DEFAULT_MODEL = 'saaras:v4'
export const SARVAM_SPEECH_SLOT: ProviderKeySlot = 'speech:saaras-v3-sarvam'
const SARVAM_MAX_CHUNK_SECONDS = 28
const SARVAM_KEYTERMS_MAX_TERMS = 50
const SARVAM_KEYTERMS_MAX_CHARS = 64

const SARVAM_ERROR_MESSAGES: CloudSpeechErrorMessages = {
  providerName: 'Sarvam AI',
  invalidKeyMessage: 'Invalid API key. Please check your Sarvam AI API key in Speech Models.',
  quotaMessage: 'API quota exceeded. Please check your Sarvam AI account billing.'
}

export interface SarvamSpeechClientOptions {
  keyStore: ProviderKeyStore
  fetch?: SpeechFetchLike
  endpoint?: string
  maxChunkSeconds?: number
  silenceThresholdMultiplier?: number
}

export interface SarvamTranscribeOptions {
  model?: string
  language?: string
  vocabularyTerms?: readonly string[]
  signal?: AbortSignal
  skipSilence?: boolean
}

interface SarvamSttResponse {
  transcript?: unknown
}

/** Format spelling entries for Sarvam's `keyterms` multipart field (max 50, <=64 chars, no `,;`). */
export function buildSarvamKeyterms(terms?: readonly string[]): string[] {
  return sanitizeSpeechVocabularyTerms(terms, {
    maxTerms: SARVAM_KEYTERMS_MAX_TERMS,
    maxCharsPerTerm: SARVAM_KEYTERMS_MAX_CHARS,
    forbiddenChars: /[,;]/g,
    normalizeNfc: true
  })
}

/** Verify a Sarvam AI API key using a minimal 1-token chat completion request. */
export async function verifySarvamSpeechApiKey(
  apiKey: string,
  fetchImpl: SpeechFetchLike = (url, init) => globalThis.fetch(url, init),
  endpoint: string = SARVAM_CHAT_ENDPOINT
): Promise<VerifyCloudSpeechKeyResult> {
  return verifyCloudSpeechApiKey({
    apiKey,
    emptyKeyMessage: 'Sarvam AI API key is required.',
    url: endpoint,
    method: 'POST',
    headers: (trimmedKey) => ({
      Authorization: `Bearer ${trimmedKey}`,
      'api-subscription-key': trimmedKey,
      'Content-Type': 'application/json'
    }),
    body: JSON.stringify({
      model: 'sarvam-105b',
      messages: [{ role: 'user', content: 'OK' }],
      max_tokens: 1
    }),
    fetchImpl,
    errorMessages: SARVAM_ERROR_MESSAGES
  })
}

/**
 * BYOK Sarvam AI Speech client (`saaras:v4`, English-only).
 * Reads the key strictly from its scoped `ProviderKeyStore` slot.
 */
export class SarvamSpeechClient {
  private readonly keyStore: ProviderKeyStore
  private readonly fetchImpl: SpeechFetchLike
  private readonly endpoint: string
  private readonly maxChunkSeconds: number
  private readonly silenceThresholdMultiplier: number

  constructor(options: SarvamSpeechClientOptions) {
    this.keyStore = options.keyStore
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.endpoint = options.endpoint ?? SARVAM_STT_ENDPOINT
    this.maxChunkSeconds = options.maxChunkSeconds ?? SARVAM_MAX_CHUNK_SECONDS
    this.silenceThresholdMultiplier = options.silenceThresholdMultiplier ?? 2
  }

  async transcribe(
    wavBuffer: Uint8Array,
    options: SarvamTranscribeOptions = {}
  ): Promise<string> {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const apiKey = this.keyStore.getKey(SARVAM_SPEECH_SLOT)
    if (!apiKey) {
      throw new Error('Sarvam AI API key is required. Please configure it in Speech Models.')
    }

    if (
      options.skipSilence !== false &&
      isWavAudioSilent(wavBuffer, this.silenceThresholdMultiplier)
    ) {
      return ''
    }

    if (getWavDurationSec(wavBuffer) > this.maxChunkSeconds) {
      const chunks = splitWavIntoChunks(wavBuffer, Number.POSITIVE_INFINITY, this.maxChunkSeconds)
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
    options: SarvamTranscribeOptions
  ): Promise<string> {
    const form = new FormData()
    form.append(
      'file',
      new Blob([toArrayBuffer(wavBuffer)], { type: 'audio/wav' }),
      'audio.wav'
    )
    form.append('model', options.model?.trim() || SARVAM_DEFAULT_MODEL)
    form.append('mode', 'transcribe')
    form.append('language_code', 'en-IN')

    const keyterms = buildSarvamKeyterms(options.vocabularyTerms)
    if (keyterms.length > 0) {
      form.append('keyterms', JSON.stringify(keyterms))
    }

    const response = await executeSpeechFetch(
      this.fetchImpl,
      this.endpoint,
      {
        method: 'POST',
        headers: { 'api-subscription-key': apiKey },
        body: form
      },
      {
        timeoutMs: timeoutMsForBytes(wavBuffer.byteLength),
        signal: options.signal,
        context: 'transcription',
        errorMessages: SARVAM_ERROR_MESSAGES
      }
    )

    let data: unknown
    try {
      data = await response.json()
    } catch {
      throw new Error('Sarvam AI returned an invalid JSON response.')
    }
    if (typeof data !== 'object' || data === null) {
      throw new Error('Sarvam AI returned an unexpected response.')
    }

    const payload = data as SarvamSttResponse
    return typeof payload.transcript === 'string' ? payload.transcript.trim() : ''
  }
}
