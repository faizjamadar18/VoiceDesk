import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  CLOUD_BYOK_SPEECH_MODEL_IDS,
  CLOUD_SPEECH_PROVIDER_CATALOG,
  SPEECH_MODEL_IDS,
  isCloudByokSpeechModelId
} from '../../shared/types'
import { encodePcm16, encodeWav } from '../pcm'
import { ProviderKeyStore } from '../provider-key-store'
import {
  GeminiSpeechClient,
  GEMINI_INTERACTIONS_ENDPOINT,
  GEMINI_MODELS_ENDPOINT,
  verifyGeminiSpeechApiKey
} from './gemini-stt'
import {
  OpenAISpeechClient,
  OPENAI_AUDIO_TRANSCRIPTIONS_ENDPOINT,
  OPENAI_MODELS_ENDPOINT,
  verifyOpenAISpeechApiKey
} from './openai-stt'
import {
  OPENROUTER_KEY_ENDPOINT,
  OPENROUTER_STT_DEFAULT_MODEL,
  OPENROUTER_STT_FALLBACK_MODELS,
  OPENROUTER_STT_MODELS_ENDPOINT,
  OPENROUTER_STT_TRANSCRIPTIONS_ENDPOINT,
  OpenRouterSpeechClient,
  clearOpenRouterSttModelsCache,
  fetchOpenRouterSttModels,
  openrouterSupportsVocabulary,
  verifyOpenRouterSpeechApiKey
} from './openrouter-stt'
import {
  SarvamSpeechClient,
  SARVAM_CHAT_ENDPOINT,
  SARVAM_STT_ENDPOINT,
  verifySarvamSpeechApiKey
} from './sarvam-stt'
import { getWavDurationSec, splitWavIntoChunks } from './wav-audio'

const tempDirs: string[] = []

function makeKeyStore(): ProviderKeyStore {
  const dir = mkdtempSync(join(tmpdir(), 'kestrel-cloud-speech-'))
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
  clearOpenRouterSttModelsCache()
  vi.unstubAllEnvs()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('Cloud BYOK Speech catalog & shared types', () => {
  it('registers all 8 BYOK cloud speech models in CLOUD_BYOK_SPEECH_MODEL_IDS and SPEECH_MODEL_IDS', () => {
    expect(CLOUD_BYOK_SPEECH_MODEL_IDS).toEqual([
      'whisper-large-v3-turbo-groq',
      'whisper-large-v3-groq',
      'nova-2-deepgram',
      'nova-3-deepgram',
      'saaras-v3-sarvam',
      'openai-transcribe',
      'gemini-transcribe',
      'openrouter-transcribe'
    ])
    for (const id of CLOUD_BYOK_SPEECH_MODEL_IDS) {
      expect(isCloudByokSpeechModelId(id)).toBe(true)
      expect(SPEECH_MODEL_IDS).toContain(id)
      const meta = CLOUD_SPEECH_PROVIDER_CATALOG[id]
      expect(meta.id).toBe(id)
      expect(meta.languages).toBe('English-only')
    }
    expect(isCloudByokSpeechModelId('custom-server')).toBe(false)
    expect(isCloudByokSpeechModelId('parakeet-tdt-0.6b-v2')).toBe(false)

    // Existing Groq & Deepgram UI test contracts remain intact
    expect(CLOUD_SPEECH_PROVIDER_CATALOG['whisper-large-v3-turbo-groq'].inputIdPrefix).toBe(
      'groq-speech-key-'
    )
    expect(CLOUD_SPEECH_PROVIDER_CATALOG['whisper-large-v3-turbo-groq'].keyPlaceholder).toBe(
      'Enter your Groq API key'
    )
    expect(CLOUD_SPEECH_PROVIDER_CATALOG['whisper-large-v3-turbo-groq'].details).toEqual([
      { label: 'Languages', value: 'English-only' }
    ])
    expect(CLOUD_SPEECH_PROVIDER_CATALOG['nova-2-deepgram'].inputIdPrefix).toBe('api-key-')
    expect(CLOUD_SPEECH_PROVIDER_CATALOG['nova-2-deepgram'].disconnectTitle).toBe(
      'Disconnect Deepgram'
    )

    // New providers match Vowen 0.6.4 metadata + English-only
    expect(CLOUD_SPEECH_PROVIDER_CATALOG['saaras-v3-sarvam']).toMatchObject({
      provider: 'Sarvam AI',
      subtitle: 'Saaras v4',
      modalTitle: 'Saaras v4 (Sarvam AI)',
      apiKeyUrl: 'https://dashboard.sarvam.ai',
      defaultModel: 'saaras:v4',
      reusableGroup: 'sarvam'
    })
    expect(CLOUD_SPEECH_PROVIDER_CATALOG['openai-transcribe']).toMatchObject({
      provider: 'OpenAI',
      subtitle: 'OpenAI',
      modalTitle: 'OpenAI (gpt-transcribe)',
      apiKeyUrl: 'https://platform.openai.com/api-keys',
      defaultModel: 'gpt-transcribe',
      reusableGroup: 'openai'
    })
    expect(CLOUD_SPEECH_PROVIDER_CATALOG['gemini-transcribe']).toMatchObject({
      provider: 'Google',
      subtitle: 'Gemini',
      modalTitle: 'Gemini (gemini-3.5-transcribe)',
      apiKeyUrl: 'https://aistudio.google.com/app/apikey',
      defaultModel: 'gemini-3.5-transcribe',
      reusableGroup: 'gemini'
    })
    expect(CLOUD_SPEECH_PROVIDER_CATALOG['openrouter-transcribe']).toMatchObject({
      provider: 'OpenRouter',
      subtitle: 'OpenRouter',
      modalTitle: 'OpenRouter',
      apiKeyUrl: 'https://openrouter.ai/keys',
      defaultModel: 'microsoft/mai-transcribe-2',
      allowModelSelection: true,
      reusableGroup: 'openrouter'
    })
  })
})

describe('wav-audio duration chunking', () => {
  it('splits WAV buffers by maxSeconds cleanly', () => {
    const wav = speechWav(6)
    const chunks = splitWavIntoChunks(wav, Number.POSITIVE_INFINITY, 2.5)
    expect(chunks).toHaveLength(3)
    expect(getWavDurationSec(chunks[0])).toBeCloseTo(2.5, 2)
    expect(getWavDurationSec(chunks[1])).toBeCloseTo(2.5, 2)
    expect(getWavDurationSec(chunks[2])).toBeCloseTo(1.0, 2)
  })
})

describe('SarvamSpeechClient & verifySarvamSpeechApiKey', () => {
  it('verifies key via POST /v1/chat/completions with Bearer + api-subscription-key', async () => {
    let seenUrl = ''
    let seenMethod = ''
    let seenAuth = ''
    let seenSubKey = ''
    let seenBody: Record<string, unknown> = {}

    const ok = await verifySarvamSpeechApiKey('  sarvam_key_123  ', async (url, init) => {
      seenUrl = url
      seenMethod = init?.method ?? ''
      const headers = new Headers(init?.headers)
      seenAuth = headers.get('authorization') ?? ''
      seenSubKey = headers.get('api-subscription-key') ?? ''
      seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
        status: 200
      })
    })

    expect(ok).toEqual({ ok: true })
    expect(seenUrl).toBe(SARVAM_CHAT_ENDPOINT)
    expect(seenMethod).toBe('POST')
    expect(seenAuth).toBe('Bearer sarvam_key_123')
    expect(seenSubKey).toBe('sarvam_key_123')
    expect(seenBody).toEqual({
      model: 'sarvam-105b',
      messages: [{ role: 'user', content: 'OK' }],
      max_tokens: 1
    })

    const bad = await verifySarvamSpeechApiKey('sarvam_bad', async () => {
      return new Response(JSON.stringify({ error: { message: 'Invalid subscription key' } }), {
        status: 401
      })
    })
    expect(bad.ok).toBe(false)
    expect(bad.error).toMatch(/Invalid API key/i)
  })

  it('transcribes via multipart FormData with saaras:v4, en-IN, sanitized keyterms, and 28s chunking', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:saaras-v3-sarvam', 'sarvam_live_key')

    const seenForms: Array<{
      url: string
      subKey: string
      model: FormDataEntryValue | null
      mode: FormDataEntryValue | null
      languageCode: FormDataEntryValue | null
      keyterms: FormDataEntryValue | null
    }> = []

    let chunkIndex = 0
    const client = new SarvamSpeechClient({
      keyStore,
      fetch: async (url, init) => {
        chunkIndex += 1
        const form = init?.body as FormData
        const headers = new Headers(init?.headers)
        seenForms.push({
          url,
          subKey: headers.get('api-subscription-key') ?? '',
          model: form.get('model'),
          mode: form.get('mode'),
          languageCode: form.get('language_code'),
          keyterms: form.get('keyterms')
        })
        return new Response(JSON.stringify({ transcript: `part-${chunkIndex}` }), { status: 200 })
      }
    })

    // Silent audio skipped
    expect(await client.transcribe(silentWav(1))).toBe('')
    expect(seenForms).toHaveLength(0)

    // Single chunk <= 28s with vocabulary sanitization (strip [,;], NFC, <=64 chars, max 50 terms)
    const tooLong = 'x'.repeat(65)
    const vocab = [
      'Kestrel,App;v2',
      'kestrel app v2',
      tooLong,
      ...Array.from({ length: 55 }, (_, i) => `Term${i}`)
    ]
    const singleText = await client.transcribe(speechWav(1), { vocabularyTerms: vocab })
    expect(singleText).toBe('part-1')
    expect(seenForms[0]).toEqual({
      url: SARVAM_STT_ENDPOINT,
      subKey: 'sarvam_live_key',
      model: 'saaras:v4',
      mode: 'transcribe',
      languageCode: 'en-IN',
      keyterms: JSON.stringify([
        'Kestrel App v2',
        ...Array.from({ length: 49 }, (_, i) => `Term${i}`)
      ])
    })

    // > 28s WAV auto-splits via 28s chunks
    chunkIndex = 0
    seenForms.length = 0
    const multiText = await client.transcribe(speechWav(30))
    expect(seenForms).toHaveLength(2)
    expect(multiText).toBe('part-1 part-2')
  })
})

describe('OpenAISpeechClient & verifyOpenAISpeechApiKey', () => {
  it('verifies key via GET /v1/models and maps 401/403', async () => {
    let seenUrl = ''
    let seenAuth = ''
    const ok = await verifyOpenAISpeechApiKey('  sk-openai-123  ', async (url, init) => {
      seenUrl = url
      seenAuth = new Headers(init?.headers).get('authorization') ?? ''
      return new Response(JSON.stringify({ data: [] }), { status: 200 })
    })
    expect(ok).toEqual({ ok: true })
    expect(seenUrl).toBe(OPENAI_MODELS_ENDPOINT)
    expect(seenAuth).toBe('Bearer sk-openai-123')

    const bad = await verifyOpenAISpeechApiKey('sk-bad', async () => {
      return new Response(JSON.stringify({ error: { message: 'Incorrect API key' } }), {
        status: 401
      })
    })
    expect(bad.ok).toBe(false)
    expect(bad.error).toMatch(/Invalid API key/i)
  })

  it('transcribes via multipart FormData with gpt-transcribe, languages[]=en, keywords[], and byte chunking', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:openai-transcribe', 'sk-openai-live')

    const seen: Array<{
      url: string
      auth: string
      model: FormDataEntryValue | null
      responseFormat: FormDataEntryValue | null
      languages: FormDataEntryValue[]
      prompt: FormDataEntryValue | null
      keywords: FormDataEntryValue[]
    }> = []

    let call = 0
    const client = new OpenAISpeechClient({
      keyStore,
      maxUploadBytes: 32_044,
      fetch: async (url, init) => {
        call += 1
        const form = init?.body as FormData
        seen.push({
          url,
          auth: new Headers(init?.headers).get('authorization') ?? '',
          model: form.get('model'),
          responseFormat: form.get('response_format'),
          languages: form.getAll('languages[]'),
          prompt: form.get('prompt'),
          keywords: form.getAll('keywords[]')
        })
        return new Response(JSON.stringify({ text: `  openai-${call}  ` }), { status: 200 })
      }
    })

    const single = await client.transcribe(speechWav(0.5), {
      prompt: 'Dictation context',
      vocabularyTerms: ['<Kestrel>\nAI', ...Array.from({ length: 55 }, (_, i) => `Word${i}`)]
    })
    expect(single).toBe('openai-1')
    expect(seen[0].url).toBe(OPENAI_AUDIO_TRANSCRIPTIONS_ENDPOINT)
    expect(seen[0].auth).toBe('Bearer sk-openai-live')
    expect(seen[0].model).toBe('gpt-transcribe')
    expect(seen[0].responseFormat).toBe('json')
    expect(seen[0].languages).toEqual(['en'])
    expect(seen[0].prompt).toBe('Dictation context')
    expect(seen[0].keywords).toHaveLength(50)
    expect(seen[0].keywords[0]).toBe('Kestrel AI')

    call = 0
    seen.length = 0
    const chunked = await client.transcribe(speechWav(2.5))
    expect(seen).toHaveLength(3)
    expect(chunked).toBe('openai-1 openai-2 openai-3')
  })
})

describe('GeminiSpeechClient & verifyGeminiSpeechApiKey', () => {
  it('verifies key via GET /v1beta/models with x-goog-api-key header', async () => {
    let seenUrl = ''
    let seenKey = ''
    const ok = await verifyGeminiSpeechApiKey('  AIzaTestKey123  ', async (url, init) => {
      seenUrl = url
      seenKey = new Headers(init?.headers).get('x-goog-api-key') ?? ''
      return new Response(JSON.stringify({ models: [] }), { status: 200 })
    })
    expect(ok).toEqual({ ok: true })
    expect(seenUrl).toBe(GEMINI_MODELS_ENDPOINT)
    expect(seenKey).toBe('AIzaTestKey123')

    const bad400 = await verifyGeminiSpeechApiKey('AIzaBad', async () => {
      return new Response(
        JSON.stringify({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }),
        { status: 400 }
      )
    })
    expect(bad400.ok).toBe(false)
    expect(bad400.error).toMatch(/Invalid API key/i)
  })

  it('transcribes via POST /v1beta/interactions with verbatim transcription_config, custom_vocabulary, and splits large payloads', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:gemini-transcribe', 'AIzaLiveKey')

    const seenPayloads: Array<{
      url: string
      apiKey: string
      body: Record<string, unknown>
    }> = []

    let idx = 0
    const client = new GeminiSpeechClient({
      keyStore,
      maxBase64Bytes: 44_000, // forces chunking for 2.5s (80KB raw => ~107KB base64)
      fetch: async (url, init) => {
        idx += 1
        seenPayloads.push({
          url,
          apiKey: new Headers(init?.headers).get('x-goog-api-key') ?? '',
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        })
        return new Response(
          JSON.stringify({
            steps: [
              { content: [{ text: `stepA-${idx} ` }] },
              { content: [{ text: `stepB-${idx}` }] }
            ]
          }),
          { status: 200 }
        )
      }
    })

    const single = await client.transcribe(speechWav(0.5), {
      prompt: 'Prefer American spelling',
      vocabularyTerms: Array.from({ length: 550 }, (_, i) => `Custom${i}`)
    })
    expect(single).toBe('stepA-1 stepB-1')
    expect(seenPayloads[0].url).toBe(GEMINI_INTERACTIONS_ENDPOINT)
    expect(seenPayloads[0].apiKey).toBe('AIzaLiveKey')
    const body = seenPayloads[0].body as {
      model: string
      input: Array<{ type: string; content: Array<Record<string, unknown>> }>
      generation_config: {
        transcription_config: {
          mode: string
          language_codes: string[]
          custom_vocabulary?: string[]
        }
      }
    }
    expect(body.model).toBe('gemini-3.5-transcribe')
    expect(body.input[0].type).toBe('user_input')
    expect(body.input[0].content[0]).toEqual({ type: 'text', text: 'Prefer American spelling' })
    expect(body.input[0].content[1]).toMatchObject({
      type: 'audio',
      mime_type: 'audio/wav'
    })
    expect(typeof body.input[0].content[1].data).toBe('string')
    expect(body.generation_config.transcription_config.mode).toBe('verbatim')
    expect(body.generation_config.transcription_config.language_codes).toEqual(['en'])
    expect(body.generation_config.transcription_config.custom_vocabulary).toHaveLength(500)

    idx = 0
    seenPayloads.length = 0
    const chunked = await client.transcribe(speechWav(2.5))
    expect(seenPayloads.length).toBeGreaterThan(1)
    expect(chunked).toContain('stepA-1 stepB-1')
  })
})

describe('OpenRouterSpeechClient, models catalog, & verifyOpenRouterSpeechApiKey', () => {
  it('fetches OpenRouter STT models with 1h cache and falls back to the 20 Vowen models on failure', async () => {
    expect(OPENROUTER_STT_FALLBACK_MODELS).toHaveLength(20)
    expect(OPENROUTER_STT_DEFAULT_MODEL).toBe('microsoft/mai-transcribe-2')
    expect(openrouterSupportsVocabulary('microsoft/mai-transcribe-2')).toBe(true)
    expect(openrouterSupportsVocabulary('microsoft/mai-transcribe-1.5')).toBe(true)
    expect(openrouterSupportsVocabulary('openai/whisper-1')).toBe(false)

    let modelCalls = 0
    const modelsFetch = async (url: string): Promise<Response> => {
      modelCalls += 1
      expect(url).toBe(OPENROUTER_STT_MODELS_ENDPOINT)
      return new Response(
        JSON.stringify({
          data: [
            { id: 'openai/whisper-1', name: 'OpenAI: Whisper 1' },
            { id: 'microsoft/mai-transcribe-2', name: 'MicrosoftAI: MAI-Transcribe 2' }
          ]
        }),
        { status: 200 }
      )
    }

    const first = await fetchOpenRouterSttModels(modelsFetch)
    expect(first).toEqual([
      { value: 'microsoft/mai-transcribe-2', label: 'MicrosoftAI: MAI-Transcribe 2' },
      { value: 'openai/whisper-1', label: 'OpenAI: Whisper 1' }
    ])
    const cached = await fetchOpenRouterSttModels(modelsFetch)
    expect(cached).toEqual(first)
    expect(modelCalls).toBe(1)

    clearOpenRouterSttModelsCache()
    const fallback = await fetchOpenRouterSttModels(async () => new Response('fail', { status: 503 }))
    expect(fallback).toEqual([...OPENROUTER_STT_FALLBACK_MODELS])
  })

  it('verifies OpenRouter key against /v1/key and checks selected model is in STT list', async () => {
    const fetchMock = async (url: string, init?: RequestInit): Promise<Response> => {
      if (url === OPENROUTER_KEY_ENDPOINT) {
        const auth = new Headers(init?.headers).get('authorization')
        if (auth === 'Bearer sk-or-bad') {
          return new Response(JSON.stringify({ error: { message: 'Invalid credentials' } }), {
            status: 401
          })
        }
        return new Response(JSON.stringify({ data: { label: 'key' } }), { status: 200 })
      }
      return new Response(
        JSON.stringify({
          data: [{ id: 'microsoft/mai-transcribe-2', name: 'MicrosoftAI: MAI-Transcribe 2' }]
        }),
        { status: 200 }
      )
    }

    const badKey = await verifyOpenRouterSpeechApiKey('sk-or-bad', undefined, fetchMock)
    expect(badKey.ok).toBe(false)
    expect(badKey.error).toMatch(/rejected|invalid/i)

    const okDefault = await verifyOpenRouterSpeechApiKey('sk-or-good', undefined, fetchMock)
    expect(okDefault).toEqual({ ok: true })

    const missingModel = await verifyOpenRouterSpeechApiKey(
      'sk-or-good',
      'nonexistent/stt-model',
      fetchMock
    )
    expect(missingModel.ok).toBe(false)
    expect(missingModel.error).toContain('nonexistent/stt-model')
  })

  it('transcribes via OpenRouter JSON endpoint with azure phraseList only for supported models and maps 402/404/504', async () => {
    const keyStore = makeKeyStore()
    keyStore.setKey('speech:openrouter-transcribe', 'sk-or-live')

    const seenBodies: Array<Record<string, unknown>> = []
    let seenHeaders: Record<string, string> = {}

    const client = new OpenRouterSpeechClient({
      keyStore,
      maxUploadBytes: 32_044,
      fetch: async (url, init) => {
        expect(url).toBe(OPENROUTER_STT_TRANSCRIPTIONS_ENDPOINT)
        const h = new Headers(init?.headers)
        seenHeaders = {
          authorization: h.get('authorization') ?? '',
          contentType: h.get('content-type') ?? '',
          referer: h.get('http-referer') ?? '',
          title: h.get('x-title') ?? ''
        }
        seenBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>)
        return new Response(JSON.stringify({ text: '  Hello OpenRouter  ' }), { status: 200 })
      }
    })

    const res1 = await client.transcribe(speechWav(0.5), {
      model: 'microsoft/mai-transcribe-2',
      vocabularyTerms: ['Kestrel', 'Cal.com', 'one two three four five six seven']
    })
    expect(res1).toBe('Hello OpenRouter')
    expect(seenHeaders).toEqual({
      authorization: 'Bearer sk-or-live',
      contentType: 'application/json',
      referer: 'https://vowen.app',
      title: 'Vowen'
    })
    expect(seenBodies[0]).toMatchObject({
      model: 'microsoft/mai-transcribe-2',
      input_audio: { format: 'wav' },
      response_format: 'json',
      language: 'en',
      provider: {
        options: {
          azure: {
            phraseList: {
              phrases: ['Kestrel', 'Cal.com']
            }
          }
        }
      }
    })

    // Non-Azure model omits provider.options.azure
    const res2 = await client.transcribe(speechWav(0.5), {
      model: 'openai/whisper-1',
      vocabularyTerms: ['Kestrel']
    })
    expect(res2).toBe('Hello OpenRouter')
    expect(seenBodies[1].provider).toBeUndefined()

    // Auto-chunks > maxUploadBytes
    seenBodies.length = 0
    await client.transcribe(speechWav(2.5))
    expect(seenBodies).toHaveLength(3)

    // Maps 402, 404, 504/524
    for (const [status, regex] of [
      [402, /insufficient credit/i],
      [404, /no model|unavailable/i],
      [504, /timed out/i],
      [524, /timed out/i]
    ] as const) {
      const errClient = new OpenRouterSpeechClient({
        keyStore,
        fetch: async () => new Response('err', { status })
      })
      await expect(errClient.transcribe(speechWav(0.5))).rejects.toThrow(regex)
    }
  })
})
