import type { SpellingEntry } from '../../shared/dictation'
import type { GroqSpeechModelId } from '../../shared/types'
import { encodeWav } from '../pcm'
import type { ProviderKeySlot, ProviderKeyStore } from '../provider-key-store'

export const GROQ_AUDIO_TRANSCRIPTIONS_ENDPOINT =
  'https://api.groq.com/openai/v1/audio/transcriptions'
export const GROQ_MODELS_ENDPOINT = 'https://api.groq.com/openai/v1/models'
export const GROQ_MAX_UPLOAD_BYTES = 24 * 1024 * 1024 // 24 MiB (< 25 MB Groq limit)
const GROQ_VERIFY_TIMEOUT_MS = 15_000
const MIN_CHUNK_BYTES = 10 * 1024 // 10 KB minimum chunk threshold
const WHISPER_PROMPT_TOKEN_BUDGET = 180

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

export type SpeechFetchLike = (url: string, init?: RequestInit) => Promise<Response>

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

export interface VerifyGroqKeyResult {
  ok: boolean
  error?: string
}

export interface TrimTrailingSilenceOptions {
  leadOutMs?: number
  minTrimMs?: number
}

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

interface WavLayout {
  audioFormat: number
  bitsPerSample: number
  sampleRate: number
  channels: number
  blockAlign: number
  byteRate: number
  dataOffset: number
  dataLength: number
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

function asciiAt(buf: Uint8Array, start: number, len: number): string {
  let out = ''
  for (let i = 0; i < len && start + i < buf.byteLength; i += 1) {
    out += String.fromCharCode(buf[start + i])
  }
  return out
}

function parseWavLayout(wav: Uint8Array): WavLayout | null {
  if (wav.byteLength < 44) return null
  if (asciiAt(wav, 0, 4) !== 'RIFF' || asciiAt(wav, 8, 4) !== 'WAVE') return null

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  let audioFormat = 1
  let bitsPerSample = 16
  let sampleRate = 16_000
  let channels = 1
  let blockAlign = 2
  let byteRate = 0
  let offset = 12

  while (offset + 8 <= wav.byteLength) {
    const chunkId = asciiAt(wav, offset, 4)
    const chunkSize = view.getUint32(offset + 4, true)
    if (chunkId === 'fmt ') {
      if (offset + 24 <= wav.byteLength) {
        audioFormat = view.getUint16(offset + 8, true)
        channels = view.getUint16(offset + 10, true) || 1
        sampleRate = view.getUint32(offset + 12, true) || 16_000
        byteRate = view.getUint32(offset + 16, true)
        blockAlign = view.getUint16(offset + 20, true) || channels * 2
        bitsPerSample = view.getUint16(offset + 22, true) || 16
      }
    } else if (chunkId === 'data') {
      const available = wav.byteLength - (offset + 8)
      const dataLength =
        chunkSize === 0 || chunkSize === 0xffffffff || offset + 8 + chunkSize > wav.byteLength
          ? available
          : chunkSize
      return {
        audioFormat,
        bitsPerSample,
        sampleRate,
        channels,
        blockAlign,
        byteRate,
        dataOffset: offset + 8,
        dataLength
      }
    }
    offset += 8 + chunkSize + (chunkSize % 2)
  }

  return null
}

/** Compute WAV duration in seconds from `fmt ` byteRate and `data` size. */
export function getWavDurationSec(wav: Uint8Array): number {
  const layout = parseWavLayout(wav)
  if (!layout || layout.byteRate <= 0) return 0
  return layout.dataLength / layout.byteRate
}

/**
 * Trim trailing silence from 16-bit PCM WAV buffers using 20 ms RMS frames
 * with an adaptive noise floor (`min(max(120, 1.5 * p10), 0.05 * peak)`),
 * matching Vowen 0.6.4 (`leadOutMs=250`, `minTrimMs=200`).
 */
export function trimTrailingSilence(
  wavBuffer: Uint8Array,
  options: TrimTrailingSilenceOptions = {}
): Uint8Array {
  const leadOutMs = options.leadOutMs ?? 250
  const minTrimMs = options.minTrimMs ?? 200
  const layout = parseWavLayout(wavBuffer)
  if (!layout || layout.audioFormat !== 1 || layout.bitsPerSample !== 16) {
    return wavBuffer
  }

  const totalFrames = Math.floor(layout.dataLength / layout.blockAlign)
  if (totalFrames === 0) return wavBuffer

  const frameStep = Math.max(1, Math.floor((layout.sampleRate * 20) / 1000))
  const view = new DataView(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength)
  const frameRms: number[] = []
  let peak = 0

  for (let start = 0; start < totalFrames; start += frameStep) {
    const end = Math.min(start + frameStep, totalFrames)
    let sumSquares = 0
    let counted = 0
    for (let frame = start; frame < end; frame += 1) {
      for (let ch = 0; ch < layout.channels; ch += 1) {
        const sample = view.getInt16(
          layout.dataOffset + frame * layout.blockAlign + ch * 2,
          true
        )
        sumSquares += sample * sample
        counted += 1
      }
    }
    const rms = counted > 0 ? Math.sqrt(sumSquares / counted) : 0
    frameRms.push(rms)
    if (rms > peak) peak = rms
  }

  if (peak < 120) return wavBuffer

  const sorted = [...frameRms].sort((a, b) => a - b)
  const p10 = sorted[Math.floor(0.1 * (sorted.length - 1))]
  const threshold = Math.min(Math.max(120, 1.5 * p10), 0.05 * peak)

  let lastVoiceFrame = -1
  for (let i = frameRms.length - 1; i >= 0; i -= 1) {
    if (frameRms[i] >= threshold) {
      lastVoiceFrame = i
      break
    }
  }
  if (lastVoiceFrame < 0) return wavBuffer

  const leadOutFrames = Math.floor((layout.sampleRate * leadOutMs) / 1000)
  const keepFrames = Math.min(totalFrames, (lastVoiceFrame + 1) * frameStep + leadOutFrames)
  if (((totalFrames - keepFrames) / layout.sampleRate) * 1000 < minTrimMs) {
    return wavBuffer
  }

  const keptPcm = wavBuffer.subarray(
    layout.dataOffset,
    layout.dataOffset + keepFrames * layout.blockAlign
  )
  return encodeWav(keptPcm, layout.sampleRate, layout.channels)
}

/**
 * Check 16-bit PCM WAV RMS energy to skip silent recordings cleanly before
 * making a cloud API request.
 */
export function isWavAudioSilent(wav: Uint8Array, thresholdMultiplier = 2): boolean {
  const layout = parseWavLayout(wav)
  if (!layout) return false

  const sampleCount = Math.floor(layout.dataLength / 2)
  if (sampleCount === 0) return true

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const step = Math.max(1, Math.floor(sampleCount / 8_192))
  let sumSquares = 0
  let counted = 0

  for (let i = 0; i < sampleCount; i += step) {
    const sample = view.getInt16(layout.dataOffset + i * 2, true)
    sumSquares += sample * sample
    counted += 1
  }

  if (counted === 0) return true
  const rms = Math.sqrt(sumSquares / counted)
  return rms < 30 * thresholdMultiplier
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

function splitWavIntoChunks(wav: Uint8Array, maxBytes: number): Uint8Array[] {
  const layout = parseWavLayout(wav)
  if (!layout || wav.byteLength <= maxBytes) return [wav]

  const headerSize = 44
  const maxPcmBytes = Math.max(layout.blockAlign, maxBytes - headerSize)
  const alignedMaxPcm = Math.floor(maxPcmBytes / layout.blockAlign) * layout.blockAlign
  const pcmData = wav.subarray(layout.dataOffset, layout.dataOffset + layout.dataLength)

  const chunks: Uint8Array[] = []
  for (let offset = 0; offset < pcmData.byteLength; offset += alignedMaxPcm) {
    const slice = pcmData.subarray(offset, Math.min(pcmData.byteLength, offset + alignedMaxPcm))
    const chunkWav = encodeWav(slice, layout.sampleRate, layout.channels)
    if (chunkWav.byteLength > MIN_CHUNK_BYTES || chunks.length === 0) {
      chunks.push(chunkWav)
    }
  }
  return chunks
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

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

function extractErrorDetails(error: unknown): { message: string; code: string; name: string } {
  if (!(error instanceof Error)) {
    return { message: String(error ?? ''), code: '', name: '' }
  }
  const withCode = error as Error & { code?: unknown; cause?: { code?: unknown } }
  const code =
    typeof withCode.code === 'string'
      ? withCode.code
      : typeof withCode.cause?.code === 'string'
        ? withCode.cause.code
        : ''
  return { message: error.message, code, name: error.name }
}

function extractGroqBodyMessage(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { message?: unknown }
        message?: unknown
      }
      if (typeof parsed?.error?.message === 'string' && parsed.error.message.trim()) {
        return parsed.error.message.trim()
      }
      if (typeof parsed?.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim()
      }
    } catch {
      // Keep raw text when response body is not valid JSON.
    }
  }
  return trimmed
}

function mapGroqSpeechError(
  error: unknown,
  status?: number,
  context: 'transcription' | 'verification' = 'transcription'
): Error {
  const { message, code, name } = extractErrorDetails(error)
  const parsedMessage = extractGroqBodyMessage(message)
  const combined = `${parsedMessage} ${code} ${name}`

  if (status === 401 || status === 403 || /\b401\b|unauthorized|invalid.*api.*key/i.test(combined)) {
    return new Error('Invalid API key. Please check your Groq API key in Speech Models.')
  }
  if (/quota|billing/i.test(combined)) {
    return new Error('API quota exceeded. Please check your Groq account billing.')
  }
  if (status === 429 || /\b429\b|rate.?limit/i.test(combined)) {
    return new Error('Rate limit exceeded. Please wait a moment and try again.')
  }
  if (name === 'TimeoutError' || /timed?\s*out/i.test(combined)) {
    return new Error(
      context === 'verification'
        ? 'Groq API key verification timed out. Please try again.'
        : 'Groq transcription timed out. Please try again.'
    )
  }
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|fetch failed|network/i.test(combined)) {
    return new Error('Network error. Check your internet connection and try again.')
  }
  if (parsedMessage && parsedMessage !== message) {
    return new Error(parsedMessage)
  }
  return error instanceof Error
    ? error
    : new Error(
        parsedMessage ||
          (context === 'verification'
            ? 'Groq API key verification failed.'
            : 'Groq transcription failed.')
      )
}

export function timeoutMsForBytes(byteLength: number): number {
  const safeBytes = Number.isFinite(byteLength) && byteLength > 0 ? byteLength : 0
  return Math.min(1_200_000, Math.max(120_000, 1_000 * Math.ceil(safeBytes / 20_000)))
}

/**
 * Verify a Groq Speech API key against `GET /openai/v1/models` with a 15 s timeout.
 */
export async function verifyGroqSpeechApiKey(
  apiKey: string,
  fetchImpl: SpeechFetchLike = (url, init) => globalThis.fetch(url, init),
  modelsEndpoint: string = GROQ_MODELS_ENDPOINT
): Promise<VerifyGroqKeyResult> {
  const trimmedKey = typeof apiKey === 'string' ? apiKey.trim() : ''
  if (!trimmedKey) {
    return { ok: false, error: 'Groq API key is required.' }
  }

  const timeoutSignal = AbortSignal.timeout(GROQ_VERIFY_TIMEOUT_MS)
  let response: Response
  try {
    response = await fetchImpl(modelsEndpoint, {
      method: 'GET',
      headers: { Authorization: `Bearer ${trimmedKey}` },
      signal: timeoutSignal
    })
  } catch (error) {
    if (timeoutSignal.aborted && error instanceof Error && error.name === 'AbortError') {
      return {
        ok: false,
        error: mapGroqSpeechError(
          new DOMException('Verification timed out', 'TimeoutError'),
          undefined,
          'verification'
        ).message
      }
    }
    return {
      ok: false,
      error: mapGroqSpeechError(error, undefined, 'verification').message
    }
  }

  if (response.status >= 400) {
    let errorBody = ''
    try {
      errorBody = await response.text()
    } catch {
      errorBody = ''
    }
    const mapped = mapGroqSpeechError(
      new Error(errorBody || `Groq HTTP ${response.status}`),
      response.status,
      'verification'
    )
    return { ok: false, error: mapped.message }
  }

  return { ok: true }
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
        const parts: string[] = []
        for (const chunk of chunks) {
          if (options.signal?.aborted) {
            throw new DOMException('Aborted', 'AbortError')
          }
          const text = await this.transcribeSingle(chunk, apiKey, options)
          if (text.trim()) parts.push(text.trim())
        }
        return parts.join(' ')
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
      if (options.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError')
      }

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

      const timeoutSignal = AbortSignal.timeout(timeoutMsForBytes(wavBuffer.byteLength))
      const signal = options.signal
        ? AbortSignal.any([options.signal, timeoutSignal])
        : timeoutSignal

      let response: Response
      try {
        response = await this.fetchImpl(this.endpoint, {
          method: 'POST',
          headers: { Authorization: `Bearer ${apiKey}` },
          body: form,
          signal
        })
      } catch (error) {
        if (options.signal?.aborted) {
          throw error instanceof Error ? error : new Error('Aborted')
        }
        if (timeoutSignal.aborted && error instanceof Error && error.name === 'AbortError') {
          throw mapGroqSpeechError(new DOMException('Request timed out', 'TimeoutError'))
        }
        throw mapGroqSpeechError(error)
      }

      if (response.status >= 400) {
        let errorBody = ''
        try {
          errorBody = await response.text()
        } catch {
          errorBody = ''
        }
        throw mapGroqSpeechError(
          new Error(errorBody || `Groq HTTP ${response.status}`),
          response.status
        )
      }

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
