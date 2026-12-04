import type { DeepgramSpeechModelId } from '../../shared/types'
import type { ProviderKeySlot, ProviderKeyStore } from '../provider-key-store'
import {
  executeSpeechFetch,
  verifyCloudSpeechApiKey,
  type CloudSpeechErrorMessages,
  type SpeechFetchLike,
  type VerifyCloudSpeechKeyResult
} from './cloud-speech-http'
import { isWavAudioSilent, timeoutMsForBytes, toArrayBuffer } from './wav-audio'

export const DEEPGRAM_LISTEN_ENDPOINT = 'https://api.deepgram.com/v1/listen'
export const DEEPGRAM_PROJECTS_ENDPOINT = 'https://api.deepgram.com/v1/projects'

const DEEPGRAM_VERIFY_TIMEOUT_MS = 15_000
const NOVA2_MAX_KEYWORDS = 50
const NOVA3_MAX_KEYTERMS = 100
const NOVA3_MAX_KEYTERM_TOKENS = 500

const DEEPGRAM_ERROR_MESSAGES: CloudSpeechErrorMessages = {
  providerName: 'Deepgram',
  invalidKeyMessage: 'Invalid Deepgram API key.',
  isInvalidKey: (status) => status === 401 || status === 403
}

export interface DeepgramSpeechClientOptions {
  keyStore: ProviderKeyStore
  fetch?: SpeechFetchLike
  endpoint?: string
  silenceThresholdMultiplier?: number
}

export interface DeepgramTranscribeOptions {
  modelId: DeepgramSpeechModelId
  language?: string
  vocabularyTerms?: readonly string[]
  signal?: AbortSignal
  skipSilence?: boolean
}

export type VerifyDeepgramKeyResult = VerifyCloudSpeechKeyResult

interface DeepgramListenResponse {
  results?: {
    channels?: Array<{
      alternatives?: Array<{
        transcript?: unknown
      }>
    }>
  }
}

export function isDeepgramSpeechModelId(value: unknown): value is DeepgramSpeechModelId {
  return value === 'nova-2-deepgram' || value === 'nova-3-deepgram'
}

export function deepgramSlotForModelId(modelId: DeepgramSpeechModelId): ProviderKeySlot {
  return `speech:${modelId}`
}

export function deepgramApiModelForId(modelId: DeepgramSpeechModelId): 'nova-2' | 'nova-3' {
  return modelId === 'nova-3-deepgram' ? 'nova-3' : 'nova-2'
}

export function deepgramUsesNova3Shape(modelId: DeepgramSpeechModelId): boolean {
  return modelId === 'nova-3-deepgram'
}

function appendVocabularyParams(
  params: URLSearchParams,
  modelId: DeepgramSpeechModelId,
  vocabularyTerms?: readonly string[]
): void {
  if (!vocabularyTerms || vocabularyTerms.length === 0) return

  const cleaned = vocabularyTerms
    .map((term) => (typeof term === 'string' ? term.trim() : ''))
    .filter((term) => term.length > 0)

  if (cleaned.length === 0) return

  if (!deepgramUsesNova3Shape(modelId)) {
    for (const term of cleaned.slice(0, NOVA2_MAX_KEYWORDS)) {
      params.append('keywords', `${term}:2`)
    }
    return
  }

  let count = 0
  let totalTokens = 0
  for (const term of cleaned) {
    if (count >= NOVA3_MAX_KEYTERMS) break
    const tokens = term.split(/\s+/).filter(Boolean).length
    if (totalTokens + tokens > NOVA3_MAX_KEYTERM_TOKENS) break
    params.append('keyterm', term)
    count += 1
    totalTokens += tokens
  }
}

/**
 * Verify a Deepgram Speech API key against `GET /v1/projects` with a 15 s timeout.
 */
export async function verifyDeepgramSpeechApiKey(
  apiKey: string,
  fetchImpl: SpeechFetchLike = (url, init) => globalThis.fetch(url, init),
  projectsEndpoint: string = DEEPGRAM_PROJECTS_ENDPOINT
): Promise<VerifyDeepgramKeyResult> {
  return verifyCloudSpeechApiKey({
    apiKey,
    emptyKeyMessage: 'Deepgram API key is required.',
    url: projectsEndpoint,
    method: 'GET',
    headers: (trimmedKey) => ({ Authorization: `Token ${trimmedKey}` }),
    timeoutMs: DEEPGRAM_VERIFY_TIMEOUT_MS,
    fetchImpl,
    errorMessages: DEEPGRAM_ERROR_MESSAGES
  })
}

/**
 * BYOK Deepgram Speech client (`nova-2` and `nova-3`).
 * Reads the key strictly from its scoped `ProviderKeyStore` slot.
 */
export class DeepgramSpeechClient {
  private readonly keyStore: ProviderKeyStore
  private readonly fetchImpl: SpeechFetchLike
  private readonly endpoint: string
  private readonly silenceThresholdMultiplier: number

  constructor(options: DeepgramSpeechClientOptions) {
    this.keyStore = options.keyStore
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.endpoint = options.endpoint ?? DEEPGRAM_LISTEN_ENDPOINT
    this.silenceThresholdMultiplier = options.silenceThresholdMultiplier ?? 2
  }

  async transcribe(wavBuffer: Uint8Array, options: DeepgramTranscribeOptions): Promise<string> {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const slot = deepgramSlotForModelId(options.modelId)
    const apiKey = this.keyStore.getKey(slot)
    if (!apiKey) {
      throw new Error('Deepgram API key is required. Please configure it in Speech Models.')
    }

    if (
      options.skipSilence !== false &&
      isWavAudioSilent(wavBuffer, this.silenceThresholdMultiplier)
    ) {
      return ''
    }

    const params = new URLSearchParams()
    params.set('model', deepgramApiModelForId(options.modelId))
    params.set(
      'language',
      options.language && options.language !== 'auto' ? options.language : 'en'
    )
    params.set('smart_format', 'true')
    params.set('punctuate', 'true')
    appendVocabularyParams(params, options.modelId, options.vocabularyTerms)

    const response = await executeSpeechFetch(
      this.fetchImpl,
      `${this.endpoint}?${params.toString()}`,
      {
        method: 'POST',
        headers: {
          Authorization: `Token ${apiKey}`,
          'Content-Type': 'audio/wav'
        },
        body: toArrayBuffer(wavBuffer)
      },
      {
        timeoutMs: timeoutMsForBytes(wavBuffer.byteLength),
        signal: options.signal,
        context: 'transcription',
        errorMessages: DEEPGRAM_ERROR_MESSAGES
      }
    )

    let data: unknown
    try {
      data = await response.json()
    } catch {
      throw new Error('Deepgram returned an invalid JSON response.')
    }
    if (typeof data !== 'object' || data === null) {
      throw new Error('Deepgram returned an unexpected response.')
    }

    const payload = data as DeepgramListenResponse
    const transcript = payload?.results?.channels?.[0]?.alternatives?.[0]?.transcript
    return typeof transcript === 'string' ? transcript.trim() : ''
  }
}
