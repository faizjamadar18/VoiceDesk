import type { SpellingEntry } from '../../shared/dictation'
import type { GroqSpeechModelId } from '../../shared/types'
import type { ProviderKeySlot, ProviderKeyStore } from '../provider-key-store'
import {
  executeSpeechFetch,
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
  transcribeWavChunks,
  trimTrailingSilence,
  type TrimTrailingSilenceOptions
} from './wav-audio'

export {
  getWavDurationSec,
  isWavAudioSilent,
  splitWavIntoChunks,
  timeoutMsForBytes,
  toArrayBuffer,
  trimTrailingSilence,
  type SpeechFetchLike,
  type TrimTrailingSilenceOptions
}

export const GROQ_AUDIO_TRANSCRIPTIONS_ENDPOINT =
  'https://api.groq.com/openai/v1/audio/transcriptions'
export const GROQ_MODELS_ENDPOINT = 'https://api.groq.com/openai/v1/models'
export const GROQ_MAX_UPLOAD_BYTES = 24 * 1024 * 1024 // 24 MiB (< 25 MB Groq limit)
const GROQ_VERIFY_TIMEOUT_MS = 15_000
const WHISPER_PROMPT_TOKEN_BUDGET = 180

const GROQ_ERROR_MESSAGES: CloudSpeechErrorMessages = {
  providerName: 'Groq',
  invalidKeyMessage: 'Invalid API key. Please check your Groq API key in Speech Models.',
  quotaMessage: 'API quota exceeded. Please check your Groq account billing.'
}

const CJK_SCRIPT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x1100, 0x11ff],
  [0x3040, 0x30ff],
  [0x3400, 0x4dbf],
  [0x4e00, 0x9fff],
  [0xac00, 0xd7af],
  [0xf900, 0xfaff],
  [0x20000, 0x2ebef]
]

const MID_DENSITY_SCRIPT_RANGES: ReadonlyArray<readonly [number, number]> = [
  [0x370, 0x3ff],
  [0x400, 0x52f],
  [0x530, 0x58f],
  [0x590, 0x5ff],
  [0x600, 0x6ff],
  [0x700, 0x74f],
  [0x900, 0xdff],
  [0xe00, 0xe7f],
  [0x10a0, 0x10ff]
]

export interface GroqSpeechClientOptions {
  keyStore: ProviderKeyStore
  fetch?: SpeechFetchLike
  endpoint?: string
  maxUploadBytes?: number
  silenceThresholdMultiplier?: number
}

export interface GroqTranscribeOptions {
  modelId: GroqSpeechModelId
  language?: string
  prompt?: string
  temperature?: number
  signal?: AbortSignal
  skipSilence?: boolean
}

export type VerifyGroqKeyResult = VerifyCloudSpeechKeyResult

export type WhisperPromptEntry =
  | string
  | (Partial<SpellingEntry> & { text: string; createdAt?: number })

export interface BuildWhisperPromptOptions {
  userPrompt?: string
  maxTokens?: number
}

interface GroqVerboseResponse {
  text?: unknown
  segments?: Array<{ start?: unknown; end?: unknown; text?: unknown }>
}

export function isGroqSpeechModelId(value: unknown): value is GroqSpeechModelId {
  return value === 'whisper-large-v3-turbo-groq' || value === 'whisper-large-v3-groq'
}

export function groqSlotForModelId(modelId: GroqSpeechModelId): ProviderKeySlot {
  return `speech:${modelId}`
}

export function groqApiModelForId(modelId: GroqSpeechModelId): string {
  return modelId === 'whisper-large-v3-groq'
    ? 'whisper-large-v3'
    : 'whisper-large-v3-turbo'
}

function codePointInRanges(cp: number, ranges: ReadonlyArray<readonly [number, number]>): boolean {
  return ranges.some(([start, end]) => cp >= start && cp <= end)
}

function charsPerTokenForCodePoint(cp: number): number {
  if (codePointInRanges(cp, CJK_SCRIPT_RANGES)) return 1
  if (codePointInRanges(cp, MID_DENSITY_SCRIPT_RANGES)) return 2
  return 4
}

function estimateWhisperTokens(text: string): number {
  if (!text) return 0
  let sum = 0
  for (const ch of String(text)) {
    sum += 1 / charsPerTokenForCodePoint(ch.codePointAt(0) ?? 0)
  }
  return Math.max(1, Math.ceil(sum))
}

/**
 * Build a Whisper `prompt` string from custom dictionary spelling entries within
 * Vowen's 180-token budget using script-weighted char/token ratios.
 */
export function buildWhisperPrompt(
  spellingEntries: readonly WhisperPromptEntry[] | null | undefined,
  options: BuildWhisperPromptOptions = {}
): string {
  const cleanUserPrompt = options.userPrompt ? String(options.userPrompt).trim() : ''
  if (!Array.isArray(spellingEntries) || spellingEntries.length === 0) {
    return cleanUserPrompt
  }

  const maxTokens = options.maxTokens ?? WHISPER_PROMPT_TOKEN_BUDGET
  const budget = Math.max(0, maxTokens - estimateWhisperTokens(cleanUserPrompt))

  const ordered = spellingEntries
    .map((entry, index) => ({
      entry,
      index,
      createdAt: typeof entry === 'object' && entry !== null ? entry.createdAt ?? 0 : 0
    }))
    .sort((a, b) => (b.createdAt !== a.createdAt ? b.createdAt - a.createdAt : a.index - b.index))

  const selected: string[] = []
  const seen = new Set<string>()
  let usedTokens = 0
  let truncated = false

  for (const { entry } of ordered) {
    const rawText = typeof entry === 'string' ? entry : entry?.text
    if (typeof rawText !== 'string' || !rawText.trim()) continue
    if (truncated) continue

    const term = rawText.trim()
    const lower = term.toLowerCase()
    if (seen.has(lower)) continue

    const cost = estimateWhisperTokens(term) + (selected.length > 0 ? 1 : 0)
    if (usedTokens + cost > budget) {
      truncated = true
      continue
    }

    seen.add(lower)
    selected.push(term)
    usedTokens += cost
  }

  if (selected.length === 0) return cleanUserPrompt
  const termsText = selected.join(', ')
  return cleanUserPrompt ? `${cleanUserPrompt}. ${termsText}` : `. ${termsText}`
}

/**
 * Detect Whisper decoding repetition loops (1..10 word n-grams), matching
 * Vowen 0.6.4 `RepetitionDetector.isRepetitive`.
 */
export function isRepetitiveGroqTranscript(text: string): boolean {
  if (!text || typeof text !== 'string') return false
  const words = text
    .toLowerCase()
    .replace(/[^\w\s]/g, '')
    .split(/\s+/)
    .filter((word) => word.length > 0)
  if (words.length < 12) return false

  const minConsecutiveRepeats = (n: number): number => (n >= 3 ? 4 : n === 2 ? 5 : 6)
  const maxN = Math.min(10, Math.floor(words.length / 3))

  for (let n = 1; n <= maxN; n += 1) {
    const ngrams: string[] = []
    for (let i = 0; i + n <= words.length; i += 1) {
      ngrams.push(words.slice(i, i + n).join(' '))
    }

    const counts = new Map<string, number>()
    let maxCount = 0
    let topGram = ''
    for (const gram of ngrams) {
      const next = (counts.get(gram) ?? 0) + 1
      counts.set(gram, next)
      if (next > maxCount) {
        maxCount = next
        topGram = gram
      }
    }

    const coverage = Math.min(1, (maxCount * n) / words.length)
    const distinctWords = new Set(topGram.split(' ').filter(Boolean)).size
    if (n >= 3 && maxCount >= 3 && coverage >= 0.4 && distinctWords >= 3) {
      return true
    }

    const minRun = minConsecutiveRepeats(n)
    for (let offset = 0; offset < n; offset += 1) {
      let run = 1
      for (let i = offset; i + n < ngrams.length; i += n) {
        if (ngrams[i] === ngrams[i + n]) {
          run += 1
          if (run >= minRun) return true
        } else {
          run = 1
        }
      }
    }
  }

  return false
}

function sanitizeGroqText(raw: unknown): string {
  if (typeof raw !== 'string') return ''
  return raw.replace(/\uFFFD/g, '').trim() === '' ? '' : raw
}

function groqCoverage(
  payload: GroqVerboseResponse,
  durationSec: number
): { lastEndSec: number; ratio: number; chars: number; short: boolean } {
  const segments = Array.isArray(payload.segments) ? payload.segments : []
  const lastEndSec = segments.reduce(
    (maxEnd, segment) => Math.max(maxEnd, Number(segment?.end) || 0),
    0
  )
  const ratio = durationSec > 0 ? lastEndSec / durationSec : 1
  const text = sanitizeGroqText(payload.text).trim()
  return {
    lastEndSec,
    ratio,
    chars: text.length,
    short: lastEndSec > 0 && ratio < 0.8
  }
}

/**
 * Verify a Groq Speech API key against `GET /openai/v1/models` with a 15 s timeout.
 */
export async function verifyGroqSpeechApiKey(
  apiKey: string,
  fetchImpl: SpeechFetchLike = (url, init) => globalThis.fetch(url, init),
  modelsEndpoint: string = GROQ_MODELS_ENDPOINT
): Promise<VerifyGroqKeyResult> {
  return verifyCloudSpeechApiKey({
    apiKey,
    emptyKeyMessage: 'Groq API key is required.',
    url: modelsEndpoint,
    method: 'GET',
    headers: (trimmedKey) => ({ Authorization: `Bearer ${trimmedKey}` }),
    timeoutMs: GROQ_VERIFY_TIMEOUT_MS,
    fetchImpl,
    errorMessages: GROQ_ERROR_MESSAGES
  })
}

/**
 * BYOK Groq Speech client (`whisper-large-v3-turbo` and `whisper-large-v3`).
 * Reads the key strictly from its scoped `ProviderKeyStore` slot.
 */
export class GroqSpeechClient {
  private readonly keyStore: ProviderKeyStore
  private readonly fetchImpl: SpeechFetchLike
  private readonly endpoint: string
  private readonly maxUploadBytes: number
  private readonly silenceThresholdMultiplier: number

  constructor(options: GroqSpeechClientOptions) {
    this.keyStore = options.keyStore
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.endpoint = options.endpoint ?? GROQ_AUDIO_TRANSCRIPTIONS_ENDPOINT
    this.maxUploadBytes = options.maxUploadBytes ?? GROQ_MAX_UPLOAD_BYTES
    this.silenceThresholdMultiplier = options.silenceThresholdMultiplier ?? 2
  }

  async transcribe(wavBuffer: Uint8Array, options: GroqTranscribeOptions): Promise<string> {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }

    const slot = groqSlotForModelId(options.modelId)
    const apiKey = this.keyStore.getKey(slot)
    if (!apiKey) {
      throw new Error('Groq API key is required. Please configure it in Speech Models.')
    }

    const conditionedWav = trimTrailingSilence(wavBuffer)

    if (
      options.skipSilence !== false &&
      isWavAudioSilent(conditionedWav, this.silenceThresholdMultiplier)
    ) {
      return ''
    }

    if (conditionedWav.byteLength > this.maxUploadBytes) {
      const chunks = splitWavIntoChunks(conditionedWav, this.maxUploadBytes)
      if (chunks.length > 1) {
        return transcribeWavChunks(
          chunks,
          (chunk) => this.transcribeSingle(chunk, apiKey, options),
          options.signal
        )
      }
    }

    return this.transcribeSingle(conditionedWav, apiKey, options)
  }

  private async transcribeSingle(
    wavBuffer: Uint8Array,
    apiKey: string,
    options: GroqTranscribeOptions
  ): Promise<string> {
    const durationSec = getWavDurationSec(wavBuffer)
    const checkCoverage = durationSec > 60
    const apiModel = groqApiModelForId(options.modelId)

    const sendOnce = async (): Promise<GroqVerboseResponse> => {
      const form = new FormData()
      form.append(
        'file',
        new Blob([toArrayBuffer(wavBuffer)], { type: 'audio/wav' }),
        'audio.wav'
      )
      form.append('model', apiModel)
      form.append('temperature', String(options.temperature ?? 0))
      form.append('response_format', checkCoverage ? 'verbose_json' : 'json')
      if (checkCoverage) {
        form.append('timestamp_granularities[]', 'segment')
      }
      if (options.language && options.language !== 'auto') {
        form.append('language', options.language)
      }
      if (options.prompt) {
        form.append('prompt', options.prompt)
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
          errorMessages: GROQ_ERROR_MESSAGES
        }
      )

      let data: unknown
      try {
        data = await response.json()
      } catch {
        throw new Error('Groq returned an invalid JSON response.')
      }
      if (typeof data !== 'object' || data === null) {
        throw new Error('Groq returned an unexpected response.')
      }
      return data as GroqVerboseResponse
    }

    let payload = await sendOnce()

    if (checkCoverage && !options.signal?.aborted) {
      const first = groqCoverage(payload, durationSec)
      if (first.short) {
        console.warn(
          `[groq-stt] transcript ended early (${first.lastEndSec.toFixed(1)}s of ${durationSec.toFixed(1)}s); retrying once`
        )
        try {
          const retryPayload = await sendOnce()
          const retry = groqCoverage(retryPayload, durationSec)
          if (retry.chars > first.chars) {
            payload = retryPayload
          }
        } catch (error) {
          if (options.signal?.aborted) throw error
        }
      }
    }

    let text = sanitizeGroqText(payload.text)
    if (text && isRepetitiveGroqTranscript(text) && !options.signal?.aborted) {
      console.warn('[groq-stt] detected repetitive transcript; retrying once')
      try {
        const retryPayload = await sendOnce()
        text = sanitizeGroqText(retryPayload.text)
      } catch (error) {
        if (options.signal?.aborted) throw error
      }
    }

    return text
  }
}
