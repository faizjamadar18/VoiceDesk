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
  isWavAudioSilent,
  splitWavIntoChunks,
  timeoutMsForBytes,
  toArrayBuffer,
  transcribeWavChunks
} from './wav-audio'

export const OPENAI_AUDIO_TRANSCRIPTIONS_ENDPOINT =
  'https://api.openai.com/v1/audio/transcriptions'
export const OPENAI_MODELS_ENDPOINT = 'https://api.openai.com/v1/models'
export const OPENAI_DEFAULT_MODEL = 'gpt-transcribe'
export const OPENAI_MAX_UPLOAD_BYTES = 0x1800000 // 24 MiB (< 25 MB OpenAI limit)
export const OPENAI_SPEECH_SLOT: ProviderKeySlot = 'speech:openai-transcribe'
const OPENAI_MAX_KEYWORDS = 50

const OPENAI_ERROR_MESSAGES: CloudSpeechErrorMessages = {
  providerName: 'OpenAI',
  invalidKeyMessage: 'Invalid API key. Please check your OpenAI API key in Speech Models.',
  quotaMessage: 'API quota exceeded. Please check your OpenAI account billing.'
}

export interface OpenAISpeechClientOptions {
  keyStore: ProviderKeyStore
  fetch?: SpeechFetchLike
  endpoint?: string
  maxUploadBytes?: number
  silenceThresholdMultiplier?: number
}

export interface OpenAITranscribeOptions {
  model?: string
  language?: string
  prompt?: string
  vocabularyTerms?: readonly string[]
  signal?: AbortSignal
  skipSilence?: boolean
}

interface OpenAITranscriptionResponse {
  text?: unknown
}

/** Format spelling entries for OpenAI `keywords[]` multipart fields. */
export function buildOpenAIKeywords(terms?: readonly string[]): string[] {
  return sanitizeSpeechVocabularyTerms(terms, {
    maxTerms: OPENAI_MAX_KEYWORDS,
    forbiddenChars: /[<>\r\n]+/g
  })
}

/** Verify an OpenAI Speech API key against `GET /v1/models`. */
export async function verifyOpenAISpeechApiKey(
  apiKey: string,
  fetchImpl: SpeechFetchLike = (url, init) => globalThis.fetch(url, init),
  modelsEndpoint: string = OPENAI_MODELS_ENDPOINT
): Promise<VerifyCloudSpeechKeyResult> {
  return verifyCloudSpeechApiKey({
    apiKey,
    emptyKeyMessage: 'OpenAI API key is required.',
    url: modelsEndpoint,
    method: 'GET',
    headers: (trimmedKey) => ({ Authorization: `Bearer ${trimmedKey}` }),
    fetchImpl,
    errorMessages: OPENAI_ERROR_MESSAGES
  })
}

/**
 * BYOK OpenAI Speech client (`gpt-transcribe`, English-only).
 * Reads the key strictly from its scoped `ProviderKeyStore` slot.
 */
export class OpenAISpeechClient {
  private readonly keyStore: ProviderKeyStore
  private readonly fetchImpl: SpeechFetchLike
  private readonly endpoint: string
  private readonly maxUploadBytes: number
  private readonly silenceThresholdMultiplier: number

  constructor(options: OpenAISpeechClientOptions) {
    this.keyStore = options.keyStore
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.endpoint = options.endpoint ?? OPENAI_AUDIO_TRANSCRIPTIONS_ENDPOINT
    this.maxUploadBytes = options.maxUploadBytes ?? OPENAI_MAX_UPLOAD_BYTES
    this.silenceThresholdMultiplier = options.silenceThresholdMultiplier ?? 2
  }

  async transcribe(
    wavBuffer: Uint8Array,
    options: OpenAITranscribeOptions = {}
  ): Promise<string> {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const apiKey = this.keyStore.getKey(OPENAI_SPEECH_SLOT)
    if (!apiKey) {
      throw new Error('OpenAI API key is required. Please configure it in Speech Models.')
    }

    if (
      options.skipSilence !== false &&
      isWavAudioSilent(wavBuffer, this.silenceThresholdMultiplier)
    ) {
      return ''
    }

    if (wavBuffer.byteLength > this.maxUploadBytes) {
      const chunks = splitWavIntoChunks(wavBuffer, this.maxUploadBytes)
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
    options: OpenAITranscribeOptions
  ): Promise<string> {
    const form = new FormData()
    form.append(
      'file',
      new Blob([toArrayBuffer(wavBuffer)], { type: 'audio/wav' }),
      'audio.wav'
    )
    form.append('model', options.model?.trim() || OPENAI_DEFAULT_MODEL)
    form.append('response_format', 'json')
    form.append('languages[]', 'en')
    if (options.prompt && options.prompt.trim()) {
      form.append('prompt', options.prompt.trim())
    }
    for (const keyword of buildOpenAIKeywords(options.vocabularyTerms)) {
      form.append('keywords[]', keyword)
    }

    const response = await executeSpeechFetch(
      this.fetchImpl,
      this.endpoint,
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form
      },
      {
        timeoutMs: timeoutMsForBytes(wavBuffer.byteLength),
        signal: options.signal,
        context: 'transcription',
        errorMessages: OPENAI_ERROR_MESSAGES
      }
    )

    let data: unknown
    try {
      data = await response.json()
    } catch {
      throw new Error('OpenAI returned an invalid JSON response.')
    }
    if (typeof data !== 'object' || data === null) {
      throw new Error('OpenAI returned an unexpected response.')
    }

    const payload = data as OpenAITranscriptionResponse
    return typeof payload.text === 'string' ? payload.text.trim() : ''
  }
}
