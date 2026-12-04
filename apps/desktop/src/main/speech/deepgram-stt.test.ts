import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodePcm16, encodeWav } from '../pcm'
import { ProviderKeyStore } from '../provider-key-store'
import {
  DEEPGRAM_LISTEN_ENDPOINT,
  DEEPGRAM_PROJECTS_ENDPOINT,
  DeepgramSpeechClient,
  deepgramApiModelForId,
  deepgramSlotForModelId,
  deepgramUsesNova3Shape,
  isDeepgramSpeechModelId,
  verifyDeepgramSpeechApiKey
} from './deepgram-stt'

const tempDirs: string[] = []

function makeKeyStore(): ProviderKeyStore {
  const dir = mkdtempSync(join(tmpdir(), 'kestrel-deepgram-stt-'))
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

describe('deepgram-stt helpers', () => {
  it('identifies Deepgram model ids, slots, api models, and Nova-3 shape', () => {
    expect(isDeepgramSpeechModelId('nova-2-deepgram')).toBe(true)
    expect(isDeepgramSpeechModelId('nova-3-deepgram')).toBe(true)
    expect(isDeepgramSpeechModelId('whisper-large-v3-groq')).toBe(false)
    expect(isDeepgramSpeechModelId(null)).toBe(false)

    expect(deepgramSlotForModelId('nova-2-deepgram')).toBe('speech:nova-2-deepgram')
    expect(deepgramSlotForModelId('nova-3-deepgram')).toBe('speech:nova-3-deepgram')

    expect(deepgramApiModelForId('nova-2-deepgram')).toBe('nova-2')
    expect(deepgramApiModelForId('nova-3-deepgram')).toBe('nova-3')

    expect(deepgramUsesNova3Shape('nova-2-deepgram')).toBe(false)
    expect(deepgramUsesNova3Shape('nova-3-deepgram')).toBe(true)
  })
})

describe('verifyDeepgramSpeechApiKey', () => {
  it('verifies a valid key via GET /v1/projects with Authorization: Token <key>', async () => {
    let seenUrl = ''
    let seenMethod = ''
    let seenAuth = ''

    const res = await verifyDeepgramSpeechApiKey('  dg_live_12345  ', async (url, init) => {
      seenUrl = url
      seenMethod = init?.method ?? ''
      seenAuth = new Headers(init?.headers).get('authorization') ?? ''
      return new Response(JSON.stringify({ projects: [] }), { status: 200 })
    })

    expect(res).toEqual({ ok: true })
    expect(seenUrl).toBe(DEEPGRAM_PROJECTS_ENDPOINT)
    expect(seenMethod).toBe('GET')
    expect(seenAuth).toBe('Token dg_live_12345')
  })

  it('rejects empty key, 401/403, JSON errors, timeouts, and network errors cleanly', async () => {
    expect(await verifyDeepgramSpeechApiKey('   ')).toEqual({
      ok: false,
      error: 'Deepgram API key is required.'
    })

    expect(
      await verifyDeepgramSpeechApiKey('dg_bad', async () => {
        return new Response(JSON.stringify({ err_msg: 'Invalid credentials.' }), { status: 401 })
      })
    ).toEqual({ ok: false, error: 'Invalid Deepgram API key.' })

    expect(
      await verifyDeepgramSpeechApiKey('dg_forbidden', async () => {
        return new Response(JSON.stringify({ message: 'Forbidden' }), { status: 403 })
      })
    ).toEqual({ ok: false, error: 'Invalid Deepgram API key.' })

    expect(
      await verifyDeepgramSpeechApiKey('dg_err', async () => {
        return new Response(JSON.stringify({ err_msg: 'Insufficient credits' }), { status: 402 })
      })
    ).toEqual({ ok: false, error: 'Insufficient credits' })

    expect(
      await verifyDeepgramSpeechApiKey('dg_timeout', async () => {
        throw new DOMException('Timed out', 'TimeoutError')
      })
    ).toEqual({
      ok: false,
      error: 'Deepgram API key verification timed out. Please try again.'
    })

    expect(
      await verifyDeepgramSpeechApiKey('dg_net', async () => {
        throw new Error('fetch failed ENOTFOUND api.deepgram.com')
      })
    ).toEqual({
      ok: false,
      error: 'Network error. Check your internet connection and try again.'
    })
  })
})

describe('DeepgramSpeechClient', () => {
  it('strictly reads API key from ProviderKeyStore slot and never process.env', async () => {
    vi.stubEnv('DEEPGRAM_API_KEY', 'dg_env_should_never_be_used')
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:nova-3-deepgram', 'dg_nova3_only')

    let fetchCalls = 0
    const client = new DeepgramSpeechClient({
      keyStore,
      fetch: async () => {
        fetchCalls += 1
        return new Response(JSON.stringify({}), { status: 200 })
      }
    })

    await expect(
      client.transcribe(speechWav(0.5), { modelId: 'nova-2-deepgram' })
    ).rejects.toThrow(/Deepgram API key is required/i)
    expect(fetchCalls).toBe(0)
  })

  it('skips silent WAV audio without making a Deepgram request', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:nova-2-deepgram', 'dg_nova2_key')

    let fetchCalls = 0
    const client = new DeepgramSpeechClient({
      keyStore,
      fetch: async () => {
        fetchCalls += 1
        return new Response(JSON.stringify({}), { status: 200 })
      }
    })

    const text = await client.transcribe(silentWav(1), { modelId: 'nova-2-deepgram' })
    expect(text).toBe('')
    expect(fetchCalls).toBe(0)
  })

  it('sends Nova-2 request with Token auth, audio/wav, language=en, and up to 50 keywords:2', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:nova-2-deepgram', 'dg_nova2_secret')

    let seenUrl = ''
    let seenMethod = ''
    let seenAuth = ''
    let seenContentType = ''
    let seenBodySize = 0

    const terms = Array.from({ length: 60 }, (_, i) => `Term${i + 1}`)
    terms.push('   ')

    const client = new DeepgramSpeechClient({
      keyStore,
      fetch: async (url, init) => {
        seenUrl = url
        seenMethod = init?.method ?? ''
        const headers = new Headers(init?.headers)
        seenAuth = headers.get('authorization') ?? ''
        seenContentType = headers.get('content-type') ?? ''
        if (init?.body instanceof ArrayBuffer) {
          seenBodySize = init.body.byteLength
        }
        return new Response(
          JSON.stringify({
            results: {
              channels: [{ alternatives: [{ transcript: 'Hello from Nova 2.' }] }]
            }
          }),
          { status: 200 }
        )
      }
    })

    const wav = speechWav(0.5)
    const text = await client.transcribe(wav, {
      modelId: 'nova-2-deepgram',
      vocabularyTerms: terms
    })

    expect(text).toBe('Hello from Nova 2.')
    expect(seenMethod).toBe('POST')
    expect(seenAuth).toBe('Token dg_nova2_secret')
    expect(seenContentType).toBe('audio/wav')
    expect(seenBodySize).toBe(wav.byteLength)

    const parsed = new URL(seenUrl)
    expect(`${parsed.origin}${parsed.pathname}`).toBe(DEEPGRAM_LISTEN_ENDPOINT)
    expect(parsed.searchParams.get('model')).toBe('nova-2')
    expect(parsed.searchParams.get('language')).toBe('en')
    expect(parsed.searchParams.get('smart_format')).toBe('true')
    expect(parsed.searchParams.get('punctuate')).toBe('true')

    const keywords = parsed.searchParams.getAll('keywords')
    expect(keywords).toHaveLength(50)
    expect(keywords[0]).toBe('Term1:2')
    expect(keywords[49]).toBe('Term50:2')
    expect(parsed.searchParams.getAll('keyterm')).toHaveLength(0)
  })

  it('sends Nova-3 request with up to 100 keyterms and 500 tokens total', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:nova-3-deepgram', 'dg_nova3_secret')

    let seenUrl = ''
    // 105 terms, each 5 tokens -> 100 terms = 500 tokens, or 55 terms * 10 tokens = 500 tokens cap
    const sixTokenTerms = Array.from({ length: 90 }, (_, i) => `w1 w2 w3 w4 w5 term${i + 1}`)
    // 83 * 6 = 498 tokens; 84th would be 504 > 500

    const client = new DeepgramSpeechClient({
      keyStore,
      fetch: async (url) => {
        seenUrl = url
        return new Response(
          JSON.stringify({
            results: {
              channels: [{ alternatives: [{ transcript: 'Hello from Nova 3.' }] }]
            }
          }),
          { status: 200 }
        )
      }
    })

    const text = await client.transcribe(speechWav(0.5), {
      modelId: 'nova-3-deepgram',
      vocabularyTerms: sixTokenTerms
    })

    expect(text).toBe('Hello from Nova 3.')
    const parsed = new URL(seenUrl)
    expect(parsed.searchParams.get('model')).toBe('nova-3')
    expect(parsed.searchParams.get('language')).toBe('en')
    expect(parsed.searchParams.get('smart_format')).toBe('true')
    expect(parsed.searchParams.get('punctuate')).toBe('true')

    const keyterms = parsed.searchParams.getAll('keyterm')
    expect(keyterms).toHaveLength(83)
    expect(parsed.searchParams.getAll('keywords')).toHaveLength(0)
  })

  it('caps Nova-3 keyterms at 100 terms even when total tokens are under 500', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:nova-3-deepgram', 'dg_nova3_secret')

    let seenUrl = ''
    const singleTokenTerms = Array.from({ length: 120 }, (_, i) => `Kestrel${i + 1}`)

    const client = new DeepgramSpeechClient({
      keyStore,
      fetch: async (url) => {
        seenUrl = url
        return new Response(
          JSON.stringify({
            results: {
              channels: [{ alternatives: [{ transcript: 'ok' }] }]
            }
          }),
          { status: 200 }
        )
      }
    })

    await client.transcribe(speechWav(0.5), {
      modelId: 'nova-3-deepgram',
      vocabularyTerms: singleTokenTerms
    })

    const parsed = new URL(seenUrl)
    expect(parsed.searchParams.getAll('keyterm')).toHaveLength(100)
  })

  it('surfaces Deepgram JSON error messages (err_msg / message / error)', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:nova-2-deepgram', 'dg_key')

    const client401 = new DeepgramSpeechClient({
      keyStore,
      fetch: async () =>
        new Response(JSON.stringify({ err_msg: 'Invalid credentials.' }), { status: 401 })
    })
    await expect(
      client401.transcribe(speechWav(0.5), { modelId: 'nova-2-deepgram' })
    ).rejects.toThrow(/Invalid Deepgram API key/i)

    const client400 = new DeepgramSpeechClient({
      keyStore,
      fetch: async () =>
        new Response(JSON.stringify({ err_msg: 'Bad audio format' }), { status: 400 })
    })
    await expect(
      client400.transcribe(speechWav(0.5), { modelId: 'nova-2-deepgram' })
    ).rejects.toThrow('Bad audio format')

    const clientErrorField = new DeepgramSpeechClient({
      keyStore,
      fetch: async () =>
        new Response(JSON.stringify({ error: 'Upstream failure' }), { status: 500 })
    })
    await expect(
      clientErrorField.transcribe(speechWav(0.5), { modelId: 'nova-2-deepgram' })
    ).rejects.toThrow('Upstream failure')
  })
})
