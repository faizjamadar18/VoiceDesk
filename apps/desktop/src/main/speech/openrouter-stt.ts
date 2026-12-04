import type { OpenRouterSttModelOption } from '../../shared/types'
import type { ProviderKeySlot, ProviderKeyStore } from '../provider-key-store'
import {
  executeSpeechFetch,
  postCloudSpeechJson,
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
  transcribeWavChunks,
  wavToBase64
} from './wav-audio'

export const OPENROUTER_STT_DEFAULT_MODEL = 'microsoft/mai-transcribe-2'
export const OPENROUTER_STT_TRANSCRIPTIONS_ENDPOINT =
  'https://openrouter.ai/api/v1/audio/transcriptions'
export const OPENROUTER_STT_MODELS_ENDPOINT =
  'https://openrouter.ai/api/v1/models?output_modalities=transcription'
export const OPENROUTER_KEY_ENDPOINT = 'https://openrouter.ai/api/v1/key'
export const OPENROUTER_MAX_UPLOAD_BYTES = 0x1000000 // 16 MiB
export const OPENROUTER_SPEECH_SLOT: ProviderKeySlot = 'speech:openrouter-transcribe'

const OPENROUTER_MODELS_CACHE_TTL_MS = 3_600_000
const OPENROUTER_MODELS_TIMEOUT_MS = 10_000
const OPENROUTER_PHRASE_LIST_MAX_TERMS = 500
const OPENROUTER_PHRASE_LIST_MAX_WORDS = 6

const OPENROUTER_VOCABULARY_MODELS = new Set([
  'microsoft/mai-transcribe-2',
  'microsoft/mai-transcribe-1.5'
])

export const OPENROUTER_STT_FALLBACK_MODELS: readonly OpenRouterSttModelOption[] = [
  { value: 'microsoft/mai-transcribe-2', label: 'MicrosoftAI: MAI-Transcribe 2' },
  { value: 'microsoft/mai-transcribe-1.5', label: 'MicrosoftAI: MAI-Transcribe 1.5' },
  { value: 'deepgram/nova-3', label: 'Deepgram: Nova-3' },
  { value: 'openai/gpt-transcribe', label: 'OpenAI: GPT Transcribe' },
  { value: 'openai/gpt-4o-transcribe', label: 'OpenAI: GPT-4o Transcribe' },
  { value: 'openai/gpt-4o-mini-transcribe', label: 'OpenAI: GPT-4o Mini Transcribe' },
  { value: 'openai/whisper-1', label: 'OpenAI: Whisper 1' },
  { value: 'openai/whisper-large-v3', label: 'OpenAI: Whisper Large V3' },
  { value: 'openai/whisper-large-v3-turbo', label: 'OpenAI: Whisper Large V3 Turbo' },
  { value: 'google/chirp-3', label: 'Google: Chirp 3' },
  { value: 'x-ai/grok-stt-1.0', label: 'SpaceXAI: Grok STT 1.0' },
  { value: 'mistralai/voxtral-mini-transcribe', label: 'Mistral: Voxtral Mini Transcribe' },
  { value: 'mistralai/voxtral-mini-3b-2507', label: 'Mistral: Voxtral Mini 3B 2507' },
  {
    value: 'mistralai/voxtral-small-24b-2507-stt',
    label: 'Mistral: Voxtral Small 24B 2507 STT'
  },
  { value: 'qwen/qwen3-asr-flash-2026-02-10', label: 'Qwen: Qwen3 ASR Flash' },
  { value: 'qwen/qwen3-asr-1.7b', label: 'Qwen: Qwen3 ASR 1.7B' },
  { value: 'qwen/qwen3-asr-0.6b', label: 'Qwen: Qwen3 ASR 0.6B' },
  { value: 'nvidia/parakeet-tdt-0.6b-v3', label: 'NVIDIA: Parakeet TDT 0.6B v3' },
  {
    value: 'nvidia/nemotron-3.5-asr-streaming-multilingual-0.6b',
    label: 'NVIDIA: Nemotron 3.5 ASR Streaming Multilingual 0.6B'
  },
  { value: 'fish-audio/transcribe-1', label: 'Fish Audio: Transcribe 1' }
] as const

let openRouterSttModelsCache: OpenRouterSttModelOption[] | null = null
let openRouterSttModelsCacheTime = 0

export function clearOpenRouterSttModelsCache(): void {
  openRouterSttModelsCache = null
  openRouterSttModelsCacheTime = 0
}

export function openrouterSupportsVocabulary(model: string): boolean {
  return OPENROUTER_VOCABULARY_MODELS.has(String(model || '').trim())
}

function buildOpenRouterErrorMessages(model: string): CloudSpeechErrorMessages {
  return {
    providerName: 'OpenRouter',
    invalidKeyMessage: 'Invalid API key. Please check your OpenRouter API key in Speech Models.',
    rateLimitMessage: 'OpenRouter rate limit exceeded. Please wait a moment and try again.',
    transcriptionTimeoutMessage: `OpenRouter timed out transcribing this audio with ${model}. Try a faster model.`,
    statusOverrides: {
      402: 'OpenRouter account has insufficient credit. Top up at openrouter.ai/credits.',
      404: `OpenRouter has no model "${model}". Pick a different one in Speech Models.`,
      504: `OpenRouter timed out transcribing this audio with ${model}. Try a faster model.`,
      524: `OpenRouter timed out transcribing this audio with ${model}. Try a faster model.`
    }
  }
}

export interface FetchOpenRouterSttModelsOptions {
  forceRefresh?: boolean
  endpoint?: string
  timeoutMs?: number
}

/**
 * Fetch OpenRouter's transcription-capable models (`output_modalities=transcription`)
 * with a 1-hour in-memory cache and safe fallback to the 20 bundled Vowen models.
 */
export async function fetchOpenRouterSttModels(
  fetchImpl: SpeechFetchLike = (url, init) => globalThis.fetch(url, init),
  options: FetchOpenRouterSttModelsOptions = {}
): Promise<OpenRouterSttModelOption[]> {
  const now = Date.now()
  if (
    !options.forceRefresh &&
    openRouterSttModelsCache &&
    now - openRouterSttModelsCacheTime < OPENROUTER_MODELS_CACHE_TTL_MS
  ) {
    return openRouterSttModelsCache.map((item) => ({ ...item }))
  }

  const endpoint = options.endpoint ?? OPENROUTER_STT_MODELS_ENDPOINT
  const timeoutMs = options.timeoutMs ?? OPENROUTER_MODELS_TIMEOUT_MS

  try {
    const response = await executeSpeechFetch(
      fetchImpl,
      endpoint,
      {
        method: 'GET',
        headers: { Accept: 'application/json' }
      },
      {
        timeoutMs,
        context: 'verification',
        errorMessages: buildOpenRouterErrorMessages(OPENROUTER_STT_DEFAULT_MODEL)
      }
    )

    const payload = (await response.json()) as { data?: unknown }
    const rawList = Array.isArray(payload?.data) ? payload.data : []
    const models: OpenRouterSttModelOption[] = rawList
      .filter(
        (item): item is { id: string; name: string } =>
          typeof item === 'object' &&
          item !== null &&
          typeof (item as { id?: unknown }).id === 'string' &&
          (item as { id: string }).id.trim().length > 0 &&
          typeof (item as { name?: unknown }).name === 'string' &&
          (item as { name: string }).name.trim().length > 0
      )
      .map((item) => ({ value: item.id.trim(), label: item.name.trim() }))
      .sort((a, b) => a.label.localeCompare(b.label))

    if (models.length === 0) {
      throw new Error('OpenRouter returned an empty STT model list.')
    }

    openRouterSttModelsCache = models
    openRouterSttModelsCacheTime = now
    return models.map((item) => ({ ...item }))
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.warn(`[openrouter-stt] model list fetch failed (${message}); using fallback catalog`)
    return OPENROUTER_STT_FALLBACK_MODELS.map((item) => ({ ...item }))
  }
}

export interface VerifyOpenRouterKeyOptions {
  keyEndpoint?: string
  modelsEndpoint?: string
  forceRefreshModels?: boolean
}

/**
 * Verify an OpenRouter API key against `GET /api/v1/key` and ensure the
 * selected STT model exists in OpenRouter's transcription catalog.
 */
export async function verifyOpenRouterSpeechApiKey(
  apiKey: string,
  model?: string,
  fetchImpl: SpeechFetchLike = (url, init) => globalThis.fetch(url, init),
  options: VerifyOpenRouterKeyOptions = {}
): Promise<VerifyCloudSpeechKeyResult> {
  const targetModel = (model || '').trim() || OPENROUTER_STT_DEFAULT_MODEL
  const keyCheck = await verifyCloudSpeechApiKey({
    apiKey,
    emptyKeyMessage: 'An OpenRouter API key is required.',
    url: options.keyEndpoint ?? OPENROUTER_KEY_ENDPOINT,
    method: 'GET',
    headers: (trimmedKey) => ({ Authorization: `Bearer ${trimmedKey}` }),
    timeoutMs: OPENROUTER_MODELS_TIMEOUT_MS,
    fetchImpl,
    errorMessages: {
      ...buildOpenRouterErrorMessages(targetModel),
      invalidKeyMessage: 'OpenRouter rejected that API key.'
    }
  })

  if (!keyCheck.ok) return keyCheck

  const models = await fetchOpenRouterSttModels(fetchImpl, {
    endpoint: options.modelsEndpoint,
    forceRefresh: options.forceRefreshModels
  })
  if (!models.some((item) => item.value === targetModel)) {
    return {
      ok: false,
      error: `"${targetModel}" is not an OpenRouter speech-to-text model. Pick one from the list.`
    }
  }

  return { ok: true }
}

export interface OpenRouterSpeechClientOptions {
  keyStore: ProviderKeyStore
  fetch?: SpeechFetchLike
  endpoint?: string
  maxUploadBytes?: number
  silenceThresholdMultiplier?: number
}

export interface OpenRouterTranscribeOptions {
  model?: string
  language?: string
  vocabularyTerms?: readonly string[]
  signal?: AbortSignal
  skipSilence?: boolean
}

interface OpenRouterTranscriptionResponse {
  text?: unknown
}

/**
 * BYOK OpenRouter Speech client (English-only).
 * Reads the key strictly from its scoped `ProviderKeyStore` slot.
 */
export class OpenRouterSpeechClient {
  private readonly keyStore: ProviderKeyStore
  private readonly fetchImpl: SpeechFetchLike
  private readonly endpoint: string
  private readonly maxUploadBytes: number
  private readonly silenceThresholdMultiplier: number

  constructor(options: OpenRouterSpeechClientOptions) {
    this.keyStore = options.keyStore
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.endpoint = options.endpoint ?? OPENROUTER_STT_TRANSCRIPTIONS_ENDPOINT
    this.maxUploadBytes = options.maxUploadBytes ?? OPENROUTER_MAX_UPLOAD_BYTES
    this.silenceThresholdMultiplier = options.silenceThresholdMultiplier ?? 2
  }

  async transcribe(
    wavBuffer: Uint8Array,
    options: OpenRouterTranscribeOptions = {}
  ): Promise<string> {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const apiKey = this.keyStore.getKey(OPENROUTER_SPEECH_SLOT)
    if (!apiKey) {
      throw new Error('OpenRouter API key is required. Please configure it in Speech Models.')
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
    options: OpenRouterTranscribeOptions
  ): Promise<string> {
    const model = options.model?.trim() || OPENROUTER_STT_DEFAULT_MODEL
    const terms = openrouterSupportsVocabulary(model)
      ? sanitizeSpeechVocabularyTerms(options.vocabularyTerms, {
          maxTerms: OPENROUTER_PHRASE_LIST_MAX_TERMS,
          maxWordsPerTerm: OPENROUTER_PHRASE_LIST_MAX_WORDS
        })
      : []

    const body: Record<string, unknown> = {
      model,
      input_audio: {
        data: wavToBase64(wavBuffer),
        format: 'wav'
      },
      response_format: 'json',
      language: 'en'
    }
    if (terms.length > 0) {
      body.provider = {
        options: {
          azure: {
            phraseList: {
              phrases: terms
            }
          }
        }
      }
    }

    const payload = await postCloudSpeechJson<OpenRouterTranscriptionResponse>(
      this.fetchImpl,
      this.endpoint,
      {
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': 'https://vowen.app',
        'X-Title': 'Vowen'
      },
      body,
      {
        timeoutMs: timeoutMsForBytes(wavBuffer.byteLength),
        signal: options.signal,
        context: 'transcription',
        errorMessages: buildOpenRouterErrorMessages(model)
      }
    )

    return typeof payload.text === 'string' ? payload.text.trim() : ''
  }
}
