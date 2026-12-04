import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodePcm16, encodeWav } from '../pcm'
import { ProviderKeyStore } from '../provider-key-store'
import {
  GROQ_MODELS_ENDPOINT,
  GroqSpeechClient,
  buildWhisperPrompt,
  getWavDurationSec,
  isRepetitiveGroqTranscript,
  isWavAudioSilent,
  timeoutMsForBytes,
  trimTrailingSilence,
  verifyGroqSpeechApiKey
} from './groq-stt'

const tempDirs: string[] = []

function makeKeyStore(): ProviderKeyStore {
  const dir = mkdtempSync(join(tmpdir(), 'kestrel-groq-stt-'))
  tempDirs.push(dir)
  return new ProviderKeyStore(join(dir, 'keys.json'), {
    encrypt: (p) => Buffer.from(p, 'utf8').toString('base64'),
    decrypt: (c) => Buffer.from(c, 'base64').toString('utf8')
  })
}

function speechWav(seconds: number, amplitude = 0.25, sampleRate = 16_000): Uint8Array {
  const count = Math.round(seconds * sampleRate)
  const samples = new Float32Array(count)
  for (let i = 0; i < count; i += 1) {
    samples[i] = i % 2 === 0 ? amplitude : -amplitude
  }
  return encodeWav(encodePcm16(samples), sampleRate, 1)
}

function silentWav(seconds = 1, sampleRate = 16_000): Uint8Array {
  const samples = new Float32Array(Math.round(seconds * sampleRate))
  return encodeWav(encodePcm16(samples), sampleRate, 1)
}

afterEach(() => {
  vi.unstubAllEnvs()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('isWavAudioSilent & getWavDurationSec', () => {
  it('detects silent WAV vs speech WAV and computes duration accurately', () => {
    expect(isWavAudioSilent(silentWav(1))).toBe(true)
    expect(isWavAudioSilent(speechWav(1, 0.2))).toBe(false)
    expect(getWavDurationSec(speechWav(2.5))).toBeCloseTo(2.5, 2)
    expect(getWavDurationSec(new Uint8Array([1, 2, 3]))).toBe(0)
  })
})

describe('GroqSpeechClient', () => {
  it('strictly uses ProviderKeyStore slot and never reads process.env.GROQ_API_KEY', async () => {
    vi.stubEnv('GROQ_API_KEY', 'gsk_env_should_never_be_used')
    const keyStore = makeKeyStore()
    keyStore.setKey('language:groq', 'gsk_llm_slot_should_not_be_used')

    let fetchCalls = 0
    const client = new GroqSpeechClient({
      keyStore,
      fetch: async () => {
        fetchCalls += 1
        return new Response(JSON.stringify({ text: 'nope' }), { status: 200 })
      }
    })

    await expect(
      client.transcribe(speechWav(0.5), { modelId: 'whisper-large-v3-turbo-groq' })
    ).rejects.toThrow(/API key is required/i)
    expect(fetchCalls).toBe(0)
  })

  it('skips silent audio cleanly without calling Groq API', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_turbo_key')
    let fetchCalls = 0
    const client = new GroqSpeechClient({
      keyStore,
      fetch: async () => {
        fetchCalls += 1
        return new Response(JSON.stringify({ text: 'hallucination' }), { status: 200 })
      }
    })

    const text = await client.transcribe(silentWav(1), {
      modelId: 'whisper-large-v3-turbo-groq'
    })
    expect(text).toBe('')
    expect(fetchCalls).toBe(0)
  })

  it('sends multipart FormData with exact Groq model name for both turbo and v3', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_turbo')
    keyStore.setKey('speech:whisper-large-v3-groq', 'gsk_v3')

    const seen: Array<{ url: string; auth: string; model: FormDataEntryValue | null; format: FormDataEntryValue | null; language: FormDataEntryValue | null }> = []
    const client = new GroqSpeechClient({
      keyStore,
      fetch: async (url, init) => {
        const form = init?.body as FormData
        const headers = init?.headers as Record<string, string>
        seen.push({
          url,
          auth: headers.Authorization,
          model: form.get('model'),
          format: form.get('response_format'),
          language: form.get('language')
        })
        return new Response(JSON.stringify({ text: 'ok' }), { status: 200 })
      }
    })

    await expect(
      client.transcribe(speechWav(1), { modelId: 'whisper-large-v3-turbo-groq', language: 'en' })
    ).resolves.toBe('ok')
    await expect(
      client.transcribe(speechWav(1), { modelId: 'whisper-large-v3-groq', language: 'auto' })
    ).resolves.toBe('ok')

    expect(seen).toEqual([
      {
        url: 'https://api.groq.com/openai/v1/audio/transcriptions',
        auth: 'Bearer gsk_turbo',
        model: 'whisper-large-v3-turbo',
        format: 'json',
        language: 'en'
      },
      {
        url: 'https://api.groq.com/openai/v1/audio/transcriptions',
        auth: 'Bearer gsk_v3',
        model: 'whisper-large-v3',
        format: 'json',
        language: null
      }
    ])
  })

  it('uses verbose_json for >60s audio and retries once when coverage is < 80%', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_turbo')

    let calls = 0
    const formats: Array<FormDataEntryValue | null> = []
    const client = new GroqSpeechClient({
      keyStore,
      fetch: async (_url, init) => {
        calls += 1
        const form = init?.body as FormData
        formats.push(form.get('response_format'))
        if (calls === 1) {
          return new Response(
            JSON.stringify({
              text: 'short cut',
              segments: [{ start: 0, end: 30, text: 'short cut' }]
            }),
            { status: 200 }
          )
        }
        return new Response(
          JSON.stringify({
            text: 'full transcript covering almost the whole recording',
            segments: [{ start: 0, end: 62, text: 'full transcript covering almost the whole recording' }]
          }),
          { status: 200 }
        )
      }
    })

    const result = await client.transcribe(speechWav(65), {
      modelId: 'whisper-large-v3-turbo-groq'
    })

    expect(calls).toBe(2)
    expect(formats).toEqual(['verbose_json', 'verbose_json'])
    expect(result).toBe('full transcript covering almost the whole recording')
  })

  it('chunks WAV files exceeding maxUploadBytes and joins chunk transcripts', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:whisper-large-v3-groq', 'gsk_v3')

    const uploadedSizes: number[] = []
    let idx = 0
    const client = new GroqSpeechClient({
      keyStore,
      maxUploadBytes: 32_044, // 1 second of 16kHz PCM16 + 44-byte WAV header
      fetch: async (_url, init) => {
        idx += 1
        const form = init?.body as FormData
        const file = form.get('file') as File
        uploadedSizes.push(file.size)
        return new Response(JSON.stringify({ text: `chunk-${idx}` }), { status: 200 })
      }
    })

    // 2.5 seconds => ~80,044 bytes => 3 chunks (1s, 1s, 0.5s)
    const result = await client.transcribe(speechWav(2.5), {
      modelId: 'whisper-large-v3-groq'
    })

    expect(result).toBe('chunk-1 chunk-2 chunk-3')
    expect(uploadedSizes).toHaveLength(3)
    expect(uploadedSizes.every((size) => size <= 32_044)).toBe(true)
  })

  it('maps 401, 429, and network errors to clear messages', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_bad')

    const unauthorizedClient = new GroqSpeechClient({
      keyStore,
      fetch: async () => new Response('Invalid API key', { status: 401 })
    })
    await expect(
      unauthorizedClient.transcribe(speechWav(0.5), { modelId: 'whisper-large-v3-turbo-groq' })
    ).rejects.toThrow(/Invalid API key/i)

    const rateLimitedClient = new GroqSpeechClient({
      keyStore,
      fetch: async () => new Response('Rate limit exceeded', { status: 429 })
    })
    await expect(
      rateLimitedClient.transcribe(speechWav(0.5), { modelId: 'whisper-large-v3-turbo-groq' })
    ).rejects.toThrow(/Rate limit exceeded/i)

    const networkClient = new GroqSpeechClient({
      keyStore,
      fetch: async () => {
        throw new Error('fetch failed ECONNREFUSED')
      }
    })
    await expect(
      networkClient.transcribe(speechWav(0.5), { modelId: 'whisper-large-v3-turbo-groq' })
    ).rejects.toThrow(/Network error/i)
  })

  it('extracts JSON error.message for 400/413/5xx responses instead of surfacing raw JSON', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_ok')

    for (const [status, message] of [
      [400, 'Audio file is too short.'],
      [413, 'Request Entity Too Large'],
      [503, 'Service temporarily unavailable']
    ] as const) {
      const client = new GroqSpeechClient({
        keyStore,
        fetch: async () =>
          new Response(JSON.stringify({ error: { message, type: 'api_error' } }), { status })
      })
      await expect(
        client.transcribe(speechWav(0.5), { modelId: 'whisper-large-v3-turbo-groq' })
      ).rejects.toThrow(new RegExp(`^${message.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))
    }
  })

  it('trims trailing silence before silence check and upload', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_ok')

    const speechCount = 16_000 // 1.0s
    const silenceCount = 32_000 // 2.0s trailing silence
    const samples = new Float32Array(speechCount + silenceCount)
    for (let i = 0; i < speechCount; i += 1) {
      samples[i] = i % 2 === 0 ? 0.25 : -0.25
    }
    const wavWithTrailingSilence = encodeWav(encodePcm16(samples), 16_000, 1)

    let uploadedBytes = 0
    const client = new GroqSpeechClient({
      keyStore,
      fetch: async (_url, init) => {
        const form = init?.body as FormData
        const file = form.get('file') as File
        uploadedBytes = file.size
        return new Response(JSON.stringify({ text: 'trimmed ok' }), { status: 200 })
      }
    })

    const text = await client.transcribe(wavWithTrailingSilence, {
      modelId: 'whisper-large-v3-turbo-groq'
    })
    expect(text).toBe('trimmed ok')
    // 1.0s speech + 0.25s lead-out = 1.25s => 40_044 bytes (vs 96_044 untrimmed)
    expect(uploadedBytes).toBe(44 + 20_000 * 2)
  })

  it('retries once on repetitive Groq output and guards U+FFFD-only replacement strings', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_ok')

    let calls = 0
    const repetitive = Array.from({ length: 6 }, () => 'thank you very much').join(' ')
    const retryClient = new GroqSpeechClient({
      keyStore,
      fetch: async () => {
        calls += 1
        return new Response(
          JSON.stringify({ text: calls === 1 ? repetitive : 'thank you' }),
          { status: 200 }
        )
      }
    })

    await expect(
      retryClient.transcribe(speechWav(0.5), { modelId: 'whisper-large-v3-turbo-groq' })
    ).resolves.toBe('thank you')
    expect(calls).toBe(2)

    // Does not retry when AbortSignal is already aborted before retry
    const controller = new AbortController()
    let abortedCalls = 0
    const abortClient = new GroqSpeechClient({
      keyStore,
      fetch: async () => {
        abortedCalls += 1
        controller.abort()
        return new Response(JSON.stringify({ text: repetitive }), { status: 200 })
      }
    })
    await expect(
      abortClient.transcribe(speechWav(0.5), {
        modelId: 'whisper-large-v3-turbo-groq',
        signal: controller.signal
      })
    ).resolves.toBe(repetitive)
    expect(abortedCalls).toBe(1)

    // Guards U+FFFD-only replacement responses cleanly
    const replacementClient = new GroqSpeechClient({
      keyStore,
      fetch: async () => new Response(JSON.stringify({ text: '  \uFFFD\uFFFD  ' }), { status: 200 })
    })
    await expect(
      replacementClient.transcribe(speechWav(0.5), { modelId: 'whisper-large-v3-turbo-groq' })
    ).resolves.toBe('')
  })
})

describe('Vowen Groq parity helpers', () => {
  it('verifyGroqSpeechApiKey sends GET /models with Bearer auth and maps errors cleanly', async () => {
    let seenUrl = ''
    let seenAuth = ''
    let seenMethod = ''
    let seenSignal: AbortSignal | undefined

    const ok = await verifyGroqSpeechApiKey('  gsk_valid_key  ', async (url, init) => {
      seenUrl = url
      seenMethod = init?.method ?? ''
      seenAuth = (init?.headers as Record<string, string>)?.Authorization ?? ''
      seenSignal = init?.signal ?? undefined
      return new Response(JSON.stringify({ data: [] }), { status: 200 })
    })
    expect(ok).toEqual({ ok: true })
    expect(seenUrl).toBe(GROQ_MODELS_ENDPOINT)
    expect(seenMethod).toBe('GET')
    expect(seenAuth).toBe('Bearer gsk_valid_key')
    expect(seenSignal).toBeDefined()

    const unauthorized = await verifyGroqSpeechApiKey('gsk_bad', async () => {
      return new Response(JSON.stringify({ error: { message: 'Invalid API Key' } }), {
        status: 401
      })
    })
    expect(unauthorized.ok).toBe(false)
    expect(unauthorized.error).toMatch(/Invalid API key/i)

    const forbidden = await verifyGroqSpeechApiKey('gsk_bad', async () => {
      return new Response(JSON.stringify({ error: { message: 'Forbidden' } }), { status: 403 })
    })
    expect(forbidden.ok).toBe(false)
    expect(forbidden.error).toMatch(/Invalid API key/i)

    const rateLimited = await verifyGroqSpeechApiKey('gsk_rate', async () => {
      return new Response(JSON.stringify({ error: { message: 'Too many requests' } }), {
        status: 429
      })
    })
    expect(rateLimited.ok).toBe(false)
    expect(rateLimited.error).toMatch(/Rate limit/i)

    const quota = await verifyGroqSpeechApiKey('gsk_quota', async () => {
      return new Response(
        JSON.stringify({ error: { message: 'Insufficient quota, check billing' } }),
        { status: 429 }
      )
    })
    expect(quota.ok).toBe(false)
    expect(quota.error).toMatch(/quota/i)

    const timedOut = await verifyGroqSpeechApiKey('gsk_slow', async () => {
      throw new DOMException('The operation timed out', 'TimeoutError')
    })
    expect(timedOut.ok).toBe(false)
    expect(timedOut.error).toMatch(/timed out/i)

    const network = await verifyGroqSpeechApiKey('gsk_offline', async () => {
      throw new Error('fetch failed ENOTFOUND api.groq.com')
    })
    expect(network.ok).toBe(false)
    expect(network.error).toMatch(/Network error/i)
  })

  it('trimTrailingSilence preserves non-silent or sub-minTrim audio and trims long trailing silence', () => {
    // Low-peak silence stays untouched
    const quiet = encodeWav(encodePcm16(new Float32Array(16_000)), 16_000, 1)
    expect(trimTrailingSilence(quiet)).toBe(quiet)

    // 1.0s speech + 0.3s silence => leadOut 0.25s leaves 50ms < 200ms minTrimMs -> untouched
    const shortTail = new Float32Array(16_000 + 4_800)
    for (let i = 0; i < 16_000; i += 1) shortTail[i] = i % 2 === 0 ? 0.3 : -0.3
    const shortTailWav = encodeWav(encodePcm16(shortTail), 16_000, 1)
    expect(trimTrailingSilence(shortTailWav)).toBe(shortTailWav)

    // 0.5s speech + 1.0s silence => trims to 0.75s (0.5s + 250ms leadOut)
    const longTail = new Float32Array(8_000 + 16_000)
    for (let i = 0; i < 8_000; i += 1) longTail[i] = i % 2 === 0 ? 0.3 : -0.3
    const longTailWav = encodeWav(encodePcm16(longTail), 16_000, 1)
    const trimmed = trimTrailingSilence(longTailWav)
    expect(trimmed.byteLength).toBe(44 + (8_000 + 4_000) * 2)
  })

  it('buildWhisperPrompt formats terms and enforces script-weighted 180-token budget', () => {
    expect(buildWhisperPrompt([])).toBe('')
    expect(
      buildWhisperPrompt([
        { id: '1', text: 'Kestrel' },
        { id: '2', text: 'kestrel' },
        { id: '3', text: 'Cal.com' }
      ])
    ).toBe('. Kestrel, Cal.com')

    // CJK characters count as 1 token per character; 180 CJK terms (1 char + 1 separator) fit ~90 terms
    const cjkEntries = Array.from({ length: 120 }, (_, i) => ({
      id: String(i),
      text: String.fromCodePoint(0x4e00 + i)
    }))
    const cjkPrompt = buildWhisperPrompt(cjkEntries)
    const selectedCjk = cjkPrompt.slice(2).split(', ')
    // 1st term: 1 token; next 89 terms: 1 + 1 = 2 tokens each => 1 + 178 = 179 <= 180; 91st would be 181
    expect(selectedCjk).toHaveLength(90)

    // Mid-density script (Cyrillic) counts as 2 chars per token: 2 chars => 1 token (+ 1 separator) => 90 terms
    const cyrillicEntries = Array.from({ length: 100 }, (_, i) =>
      String.fromCodePoint(0x0410 + (i % 26), 0x0430 + Math.floor(i / 26))
    )
    expect(buildWhisperPrompt(cyrillicEntries).slice(2).split(', ')).toHaveLength(90)

    // Latin counts as 4 chars per token: 4 chars => 1 token (+ 1 separator) => 90 terms
    const latinEntries = Array.from({ length: 100 }, (_, i) => `w${String(i).padStart(3, '0')}`)
    expect(buildWhisperPrompt(latinEntries).slice(2).split(', ')).toHaveLength(90)
  })

  it('isRepetitiveGroqTranscript detects n-gram loops and ignores normal speech', () => {
    expect(isRepetitiveGroqTranscript('short text')).toBe(false)
    expect(
      isRepetitiveGroqTranscript(
        'This is a completely normal dictation sentence with more than twelve distinct spoken words.'
      )
    ).toBe(false)
    expect(
      isRepetitiveGroqTranscript('hello hello hello hello hello hello world again today yes no maybe')
    ).toBe(true)
    expect(
      isRepetitiveGroqTranscript(
        'please check the status please check the status please check the status please check the status'
      )
    ).toBe(true)
  })

  it('timeoutMsForBytes scales from 120s min up to 1200s max per 20KB', () => {
    expect(timeoutMsForBytes(0)).toBe(120_000)
    expect(timeoutMsForBytes(100_000)).toBe(120_000)
    expect(timeoutMsForBytes(4_000_000)).toBe(200_000)
    expect(timeoutMsForBytes(30_000_000)).toBe(1_200_000)
  })
})
