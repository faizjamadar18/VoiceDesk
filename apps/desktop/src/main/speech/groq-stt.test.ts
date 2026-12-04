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
})
