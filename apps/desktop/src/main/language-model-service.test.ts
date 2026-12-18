import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getDefaultLanguageModel,
  GROQ_LANGUAGE_MODELS,
  IPC,
  modelAcceptsImages,
  OPENROUTER_FALLBACK_MODELS,
  type LanguageModelStatus
} from '../shared/types'
import { DEFAULT_GROQ_MODEL } from './assistant/groq'
import {
  clearOpenRouterModelsCache,
  clearProviderLatches,
  completeProviderVision,
  ProviderVisionUnsupportedError,
  type FetchLike
} from './language-providers'
import {
  LanguageModelService,
  registerLanguageModelIpc,
  type IpcMainLike,
  type WebContentsWindowLike
} from './language-model-service'
import { ProviderKeyStore } from './provider-key-store'
import { SettingsStore } from './settings-store'

const directories: string[] = []

function makeHarness(options: { fetch?: FetchLike } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'kestrel-lm-'))
  directories.push(dir)

  const keyStore = new ProviderKeyStore(join(dir, 'provider-keys.json'), {
    encrypt: (plain) => Buffer.from(`enc:${plain}`, 'utf8').toString('base64'),
    decrypt: (cipher) => {
      const raw = Buffer.from(cipher, 'base64').toString('utf8')
      if (!raw.startsWith('enc:')) throw new Error('bad cipher')
      return raw.slice(4)
    }
  })
  const settingsStore = new SettingsStore(join(dir, 'settings.json'))
  settingsStore.setAccountId('test-account')
  keyStore.setAccountId('test-account')
  const service = new LanguageModelService({
    keyStore,
    settingsStore,
    fetch: options.fetch
  })

  return { dir, keyStore, settingsStore, service }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

beforeEach(() => {
  vi.unstubAllEnvs()
  clearOpenRouterModelsCache()
  clearProviderLatches()
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  for (const dir of directories.splice(0)) {
    rmSync(directoryCleanupPath(dir), { recursive: true, force: true })
  }
})

function directoryCleanupPath(dir: string): string {
  return dir
}

describe('LanguageModelService', () => {
  it('reports disconnected multi-provider defaults and ignores .env GROQ_API_KEY / KESTREL_GROQ_API_KEY', () => {
    vi.stubEnv('GROQ_API_KEY', 'gsk_env_ignored')
    vi.stubEnv('KESTREL_GROQ_API_KEY', 'gsk_kestrel_ignored')
    const { service } = makeHarness()

    const status = service.getStatus()

    expect(status.provider).toBe('groq')
    expect(status.connected).toBe(false)
    expect(status.model).toBe(DEFAULT_GROQ_MODEL)
    expect(status.availableModels).toEqual([...GROQ_LANGUAGE_MODELS])
    expect(status.maskedKey).toBeNull()
    expect(status.visionModel).toBe(DEFAULT_GROQ_MODEL)
    expect(status.hasReusableSpeechGroqKey).toBe(false)
    expect('customApiEntries' in status).toBe(false)
    expect('customName' in status).toBe(false)
    expect(status.learnedTextOnlyModels).toEqual({})
    expect(Object.keys(status.providers ?? {})).toEqual([
      'openai',
      'anthropic',
      'groq',
      'gemini',
      'deepseek',
      'openrouter',
      'sarvam',
      'mistral',
      'custom'
    ])
    expect(status.providers?.openai).toEqual({
      provider: 'openai',
      connected: false,
      model: 'gpt-5.4-nano',
      maskedKey: null,
      hasSavedKey: false
    })
    expect(service.getActiveConfig()).toBeNull()
  })

  it('requires both settings connected flag and stored key for non-custom providers', () => {
    const { service, settingsStore, keyStore } = makeHarness()

    settingsStore.save({
      languageModel: {
        provider: 'groq',
        connected: true,
        model: 'openai/gpt-oss-120b',
        configs: {
          groq: { provider: 'groq', connected: true, model: 'openai/gpt-oss-120b' }
        },
        learnedTextOnlyModels: {}
      }
    })
    expect(service.getStatus().connected).toBe(false)
    expect(service.getActiveConfig()).toBeNull()

    settingsStore.save({
      languageModel: {
        provider: 'groq',
        connected: false,
        model: 'openai/gpt-oss-120b',
        configs: {
          groq: { provider: 'groq', connected: false, model: 'openai/gpt-oss-120b' }
        },
        learnedTextOnlyModels: {}
      }
    })
    keyStore.setKey('language:groq', 'gsk_orphan_key')
    expect(service.getStatus().connected).toBe(false)
    expect(service.getStatus().maskedKey).toBeNull()
    expect(service.getActiveConfig()).toBeNull()
  })

  it('detects a reusable Speech Groq key without treating custom-server key as Groq', () => {
    const { service, keyStore } = makeHarness()

    keyStore.setKey('speech:custom-server', 'custom_token')
    expect(service.getStatus().hasReusableSpeechGroqKey).toBe(false)

    keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_speech_12345')
    expect(service.getStatus().hasReusableSpeechGroqKey).toBe(true)
  })

  it('rejects a blank API key for non-custom providers when disconnected without making any request', async () => {
    const fetchMock = vi.fn()
    const { service } = makeHarness({ fetch: fetchMock as unknown as FetchLike })

    const result = await service.testAndConnect({
      provider: 'openai',
      apiKey: '   ',
      model: 'gpt-5.4-nano'
    })

    expect(result.ok).toBe(false)
    expect(result.error).toBe('Please enter an API key')
    expect(result.status.connected).toBe(false)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('connects Groq via legacy testAndConnectGroq wrapper and sets active model without hardcoded vision fallback', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init })
      return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    }
    const { service, keyStore } = makeHarness({ fetch: fetchImpl })
    const events: LanguageModelStatus[] = []
    service.onChange((status) => events.push(status))

    const result = await service.testAndConnectGroq({
      apiKey: '  gsk_live_secret_9876  ',
      model: 'openai/gpt-oss-120b'
    })

    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe('https://api.groq.com/openai/v1/chat/completions')
    expect(result.ok).toBe(true)
    expect(result.status).toMatchObject({
      provider: 'groq',
      connected: true,
      model: 'openai/gpt-oss-120b',
      visionModel: 'openai/gpt-oss-120b',
      maskedKey: 'gsk_••••9876'
    })
    expect(keyStore.getKey('language:groq')).toBe('gsk_live_secret_9876')
    expect(service.getActiveConfig()).toMatchObject({
      provider: 'groq',
      apiKey: 'gsk_live_secret_9876',
      model: 'openai/gpt-oss-120b',
      visionModel: 'openai/gpt-oss-120b'
    })
    expect(events).toHaveLength(1)
  })

  it('connects multiple providers (OpenAI, Anthropic, Gemini) and supports one-click switchProvider', async () => {
    const fetchImpl: FetchLike = async (url) => {
      if (url.includes('anthropic.com')) {
        return jsonResponse({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'OK' }] })
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return jsonResponse({
          candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'OK' }] } }]
        })
      }
      return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    }

    const { service, keyStore } = makeHarness({ fetch: fetchImpl })

    const openaiRes = await service.testAndConnect({
      provider: 'openai',
      apiKey: 'sk-openai-1111',
      model: 'gpt-5.4-mini'
    })
    expect(openaiRes.ok).toBe(true)
    expect(openaiRes.status.provider).toBe('openai')

    const antRes = await service.testAndConnect({
      provider: 'anthropic',
      apiKey: 'sk-ant-2222',
      model: 'claude-haiku-4-5'
    })
    expect(antRes.ok).toBe(true)
    expect(antRes.status.provider).toBe('anthropic')
    expect(antRes.status.providers?.openai?.connected).toBe(true)
    expect(antRes.status.providers?.anthropic?.connected).toBe(true)
    expect(keyStore.getKey('language:openai')).toBe('sk-openai-1111')
    expect(keyStore.getKey('language:anthropic')).toBe('sk-ant-2222')

    const switched = service.switchProvider('openai')
    expect(switched.ok).toBe(true)
    expect(switched.message).toBe('Switched to OpenAI')
    expect(switched.status.provider).toBe('openai')
    expect(switched.status.model).toBe('gpt-5.4-mini')
    expect(service.getActiveConfig()).toMatchObject({
      provider: 'openai',
      apiKey: 'sk-openai-1111',
      model: 'gpt-5.4-mini'
    })

    const failSwitch = service.switchProvider('gemini')
    expect(failSwitch.ok).toBe(false)
    expect(failSwitch.status.provider).toBe('openai')
  })

  it('connects Sarvam via testAndConnect and supports switchProvider', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = []
    const fetchImpl: FetchLike = async (url, init) => {
      calls.push({ url, init })
      return jsonResponse({ choices: [{ finish_reason: 'stop', message: { content: 'OK' } }] })
    }

    const { service, keyStore } = makeHarness({ fetch: fetchImpl })

    const openaiRes = await service.testAndConnect({
      provider: 'openai',
      apiKey: 'sk-openai-1111',
      model: 'gpt-5.4-nano'
    })
    expect(openaiRes.ok).toBe(true)

    const sarvamRes = await service.testAndConnect({
      provider: 'sarvam',
      apiKey: '  sk_sarvam_secret_4321  ',
      model: 'sarvam-105b'
    })
    expect(sarvamRes.ok).toBe(true)
    expect(sarvamRes.message).toBe('Successfully connected to "Sarvam - sarvam-105b"')
    expect(sarvamRes.status.provider).toBe('sarvam')
    expect(sarvamRes.status.connected).toBe(true)
    expect(sarvamRes.status.model).toBe('sarvam-105b')
    expect(sarvamRes.status.maskedKey).toBe('sk_s••••4321')
    expect(sarvamRes.status.providers?.sarvam?.connected).toBe(true)
    expect(keyStore.getKey('language:sarvam')).toBe('sk_sarvam_secret_4321')
    expect(calls[1].url).toBe('https://api.sarvam.ai/v1/chat/completions')
    expect((calls[1].init.headers as Record<string, string>)['api-subscription-key']).toBe(
      'sk_sarvam_secret_4321'
    )

    expect(service.switchProvider('openai').ok).toBe(true)
    const switchedBack = service.switchProvider('sarvam')
    expect(switchedBack.ok).toBe(true)
    expect(switchedBack.message).toBe('Switched to Sarvam')
    expect(switchedBack.status.provider).toBe('sarvam')
    expect(switchedBack.status.model).toBe('sarvam-105b')
    expect(service.getActiveConfig()).toMatchObject({
      provider: 'sarvam',
      apiKey: 'sk_sarvam_secret_4321',
      model: 'sarvam-105b'
    })
  })

  it('supports keyless built-in custom API, format detection, acceptsImages, optional key removal, and rejects custom_*', async () => {
    const fetchImpl: FetchLike = async (url, init) => {
      if (url.endsWith('/chat/completions')) {
        return new Response('Not Found', { status: 404 })
      }
      expect(url).toBe('http://localhost:11434/v1/responses')
      const headers = init.headers as Record<string, string>
      expect(headers.Authorization).toBeUndefined()
      return jsonResponse({
        object: 'response',
        status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'OK' }] }]
      })
    }

    const { service, keyStore } = makeHarness({ fetch: fetchImpl })

    const rejectedCustom = await service.testAndConnect({
      provider: 'custom_17123456789' as never,
      baseUrl: 'http://localhost:11434/v1/',
      model: 'llama3.2'
    })
    expect(rejectedCustom.ok).toBe(false)
    expect(rejectedCustom.error).toBe('Unsupported language model provider.')

    const res = await service.testAndConnect({
      provider: 'custom',
      baseUrl: 'http://localhost:11434/v1/',
      model: 'llama3.2',
      acceptsImages: true
    })

    expect(res.ok).toBe(true)
    expect(res.status.provider).toBe('custom')
    expect(res.status.customApiFormat).toBe('responses')
    expect(res.status.acceptsImages).toBe(true)
    expect('customApiEntries' in res.status).toBe(false)
    expect('customName' in res.status).toBe(false)
    expect(res.status.providers?.custom).toMatchObject({
      provider: 'custom',
      connected: true,
      model: 'llama3.2',
      baseUrl: 'http://localhost:11434/v1',
      customApiFormat: 'responses',
      acceptsImages: true,
      hasSavedKey: false
    })
    expect('customName' in (res.status.providers?.custom ?? {})).toBe(false)
    expect(service.getActiveConfig()).toMatchObject({
      provider: 'custom',
      apiKey: '',
      model: 'llama3.2',
      baseUrl: 'http://localhost:11434/v1',
      customApiFormat: 'responses',
      acceptsImages: true
    })
    expect('customName' in (service.getActiveConfig() ?? {})).toBe(false)

    // Connect with optional key, then removeApiKey cleanly.
    const keyedFetch: FetchLike = async () => jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    const { service: keyedService, keyStore: keyedStore } = makeHarness({ fetch: keyedFetch })
    await keyedService.testAndConnect({
      provider: 'custom',
      apiKey: 'local-token-9999',
      baseUrl: 'http://127.0.0.1:8080/v1',
      model: 'gpt-4o-mini'
    })
    expect(keyedStore.getKey('language:custom')).toBe('local-token-9999')

    const removedKeyRes = await keyedService.testAndConnect({
      provider: 'custom',
      baseUrl: 'http://127.0.0.1:8080/v1',
      model: 'gpt-4o-mini',
      removeApiKey: true
    })
    expect(removedKeyRes.ok).toBe(true)
    expect(keyedStore.hasKey('language:custom')).toBe(false)
    expect(removedKeyRes.status.maskedKey).toBeNull()
    expect(keyStore.hasKey('language:custom')).toBe(false)
  })

  it('reuses a saved Speech Groq key and allows updating an already-connected provider without re-entering key', async () => {
    const seenAuths: string[] = []
    const fetchImpl: FetchLike = async (_url, init) => {
      seenAuths.push((init.headers as Record<string, string>).Authorization)
      return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    }
    const { service, keyStore } = makeHarness({ fetch: fetchImpl })
    keyStore.setKey('speech:whisper-large-v3-groq', 'gsk_speech_reused_4321')

    const reused = await service.testAndConnectGroq({
      model: '',
      reuseSavedGroqKey: true
    })
    expect(reused.ok).toBe(true)
    expect(reused.status.model).toBe('qwen/qwen3.8-27b')
    expect(keyStore.getKey('language:groq')).toBe('gsk_speech_reused_4321')

    const modelUpdated = await service.testAndConnect({
      provider: 'groq',
      model: 'openai/gpt-oss-120b'
    })
    expect(modelUpdated.ok).toBe(true)
    expect(modelUpdated.status.model).toBe('openai/gpt-oss-120b')
    expect(seenAuths).toEqual([
      'Bearer gsk_speech_reused_4321',
      'Bearer gsk_speech_reused_4321'
    ])
  })

  it('disconnects with fallbackProvider promotion and clears learnedTextOnlyModels on reconnect', async () => {
    const fetchImpl: FetchLike = async () => jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    const { service, keyStore, settingsStore } = makeHarness({ fetch: fetchImpl })

    await service.testAndConnect({
      provider: 'groq',
      apiKey: 'gsk_keep_1111',
      model: 'openai/gpt-oss-20b'
    })
    await service.testAndConnect({
      provider: 'custom',
      baseUrl: 'http://localhost:8000/v1',
      apiKey: 'custom_secret_2222',
      model: 'qwen-local'
    })

    // Learn text-only model for groq/custom, and confirm gemini/anthropic are ignored.
    service.learnTextOnlyModel('gemini', 'gemini-3.8-flash')
    service.learnTextOnlyModel('anthropic', 'claude-haiku-4-5')
    service.learnTextOnlyModel('groq', 'openai/gpt-oss-20b')
    expect(Object.keys(service.getStatus().learnedTextOnlyModels ?? {})).toEqual([
      'groq::openai/gpt-oss-20b'
    ])

    // Disconnect active built-in custom with fallback to groq.
    const disconnectedCustom = await service.disconnect({
      provider: 'custom',
      fallbackProvider: 'groq'
    })
    expect(disconnectedCustom.ok).toBe(true)
    expect(disconnectedCustom.status.provider).toBe('groq')
    expect(disconnectedCustom.status.connected).toBe(true)
    expect(keyStore.hasKey('language:custom')).toBe(false)
    expect(settingsStore.load().languageModel.configs.custom?.connected).toBe(false)

    // Reconnecting groq with the learned model clears the learnedTextOnlyModels entry.
    await service.testAndConnect({
      provider: 'groq',
      model: 'openai/gpt-oss-20b'
    })
    expect(service.getStatus().learnedTextOnlyModels).toEqual({})

    // Disconnecting without fallback sets connected=false while preserving speech keys.
    keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_speech_keep')
    const disconnectedGroq = await service.disconnectGroq()
    expect(disconnectedGroq.status.connected).toBe(false)
    expect(keyStore.getKey('speech:whisper-large-v3-turbo-groq')).toBe('gsk_speech_keep')
    expect(service.getActiveConfig()).toBeNull()
  })

  it.each([
    [
      '401 unauthorized',
      async () => jsonResponse({ error: { message: 'Invalid API key' } }, 401),
      'Invalid API key. Please check your API key and try again.'
    ],
    [
      '429 quota/rate limit',
      async () => jsonResponse({ error: { message: 'Rate limit exceeded' } }, 429),
      'API quota exceeded. Your API plan has reached its usage limit. Please check your billing details or try a different model.'
    ],
    [
      'network/timeout error',
      async () => {
        throw new DOMException('The operation timed out.', 'TimeoutError')
      },
      'Network error. Please check your internet connection and try again. If other apps are online, a VPN, proxy, firewall, or antivirus scanning HTTPS traffic may be blocking the request.'
    ]
  ])(
    'maps %s cleanly and does not persist key or connected state on failure',
    async (_label, handler, expectedError) => {
      const { service, keyStore, settingsStore } = makeHarness({ fetch: handler })
      const events: LanguageModelStatus[] = []
      service.onChange((status) => events.push(status))

      const result = await service.testAndConnect({
        provider: 'openai',
        apiKey: 'sk_bad_key_0000',
        model: 'gpt-5.4-nano'
      })

      expect(result.ok).toBe(false)
      expect(result.error).toBe(expectedError)
      expect(result.status.connected).toBe(false)
      expect(keyStore.hasKey('language:openai')).toBe(false)
      expect(settingsStore.load().languageModel.connected).toBe(false)
      expect(events).toEqual([])
    }
  )

  it('fetches OpenRouter models and falls back cleanly on failure', async () => {
    const okFetch: FetchLike = async () =>
      jsonResponse({
        data: [
          {
            id: 'openai/gpt-4.1',
            name: 'GPT-4.1',
            architecture: { input_modalities: ['text', 'image'] },
            supported_parameters: ['temperature']
          }
        ]
      })
    const { service } = makeHarness({ fetch: okFetch })
    const fetched = await service.fetchOpenRouterModels()
    expect(fetched).toEqual({
      ok: true,
      models: [{ id: 'openai/gpt-4.1', label: 'GPT-4.1' }]
    })

    clearOpenRouterModelsCache()
    const failFetch: FetchLike = async () => new Response('Server Error', { status: 500 })
    const { service: failService } = makeHarness({ fetch: failFetch })
    const fallback = await failService.fetchOpenRouterModels()
    expect(fallback.ok).toBe(false)
    expect(fallback.models).toEqual([...OPENROUTER_FALLBACK_MODELS])
  })

  it('defaults Groq to Qwen 3.8 27B (vision-capable) and labels GPT-OSS models as Text only', () => {
    expect(DEFAULT_GROQ_MODEL).toBe('qwen/qwen3.8-27b')
    expect(getDefaultLanguageModel('groq')).toBe('qwen/qwen3.8-27b')

    expect(GROQ_LANGUAGE_MODELS.map((m) => ({ id: m.id, label: m.label }))).toEqual([
      { id: 'qwen/qwen3.8-27b', label: 'Qwen 3.8 27B (Recommended)' },
      { id: 'openai/gpt-oss-20b', label: 'GPT-OSS 20B (Text only)' },
      { id: 'openai/gpt-oss-120b', label: 'GPT-OSS 120B (Text only)' }
    ])

    expect(modelAcceptsImages('groq', 'qwen/qwen3.8-27b')).toBe(true)
    expect(modelAcceptsImages('groq', 'meta-models/muse-spark-open')).toBe(true)
    expect(modelAcceptsImages('groq', 'meta-llama/llama-4-scout-17b-16e-instruct')).toBe(true)

    expect(modelAcceptsImages('groq', 'openai/gpt-oss-20b')).toBe(false)
    expect(modelAcceptsImages('groq', 'openai/gpt-oss-120b')).toBe(false)
    expect(modelAcceptsImages('groq', 'llama-3.3-70b-versatile')).toBe(false)
    expect(modelAcceptsImages('groq', 'llama-3.1-8b-instant')).toBe(false)
  })

  it('allows completeProviderVision for Groq qwen/qwen3.8-27b and rejects GPT-OSS models before fetch', async () => {
    const seenBodies: Array<Record<string, unknown>> = []
    const fetchImpl: FetchLike = async (_url, init) => {
      seenBodies.push(JSON.parse(String(init.body)) as Record<string, unknown>)
      return jsonResponse({ choices: [{ message: { content: 'Screen answer.' } }] })
    }

    const answer = await completeProviderVision(
      {
        provider: 'groq',
        apiKey: 'gsk_test',
        model: 'qwen/qwen3.8-27b'
      },
      {
        systemPrompt: 'Describe the screen',
        userPrompt: 'What is visible?',
        images: [{ base64: 'AAAA', mimeType: 'image/png' }]
      },
      fetchImpl
    )
    expect(answer).toBe('Screen answer.')
    expect(seenBodies).toHaveLength(1)
    expect(seenBodies[0].model).toBe('qwen/qwen3.8-27b')
    expect(seenBodies[0].reasoning_effort).toBe('none')

    for (const textOnlyModel of ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']) {
      await expect(
        completeProviderVision(
          {
            provider: 'groq',
            apiKey: 'gsk_test',
            model: textOnlyModel
          },
          {
            systemPrompt: 'Describe the screen',
            userPrompt: 'What is visible?',
            images: [{ base64: 'AAAA', mimeType: 'image/png' }]
          },
          fetchImpl
        )
      ).rejects.toBeInstanceOf(ProviderVisionUnsupportedError)
    }
    expect(seenBodies).toHaveLength(1)
  })
})

describe('registerLanguageModelIpc', () => {
  it('registers multi-provider and legacy handlers and broadcasts languageModelChanged to live windows', async () => {
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const ipcMain: IpcMainLike = {
      handle(channel, listener) {
        handlers.set(channel, listener)
      }
    }
    const sentLive: Array<{ channel: string; payload: unknown }> = []
    const sentDestroyed: Array<{ channel: string; payload: unknown }> = []
    const liveWin: WebContentsWindowLike = {
      isDestroyed: () => false,
      webContents: {
        isDestroyed: () => false,
        send: (channel, payload) => sentLive.push({ channel, payload })
      }
    }
    const destroyedWin: WebContentsWindowLike = {
      isDestroyed: () => true,
      webContents: {
        isDestroyed: () => true,
        send: (channel, payload) => sentDestroyed.push({ channel, payload })
      }
    }

    const { service } = makeHarness({
      fetch: async (url) => {
        if (url === 'https://openrouter.ai/api/v1/models') {
          return jsonResponse({ data: [{ id: 'm1', name: 'Model 1' }] })
        }
        return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
      }
    })

    const dispose = registerLanguageModelIpc(ipcMain, service, () => [
      liveWin,
      destroyedWin,
      null
    ])

    const status = (await handlers.get(IPC.languageModelGetStatus)?.({})) as LanguageModelStatus
    expect(status.connected).toBe(false)

    await handlers.get(IPC.languageModelConnect)?.(
      {},
      {
        provider: 'openai',
        apiKey: 'sk_ipc_key_1234',
        model: 'gpt-5.4-nano'
      }
    )
    expect(sentLive).toHaveLength(1)
    expect(sentLive[0].channel).toBe(IPC.languageModelChanged)
    expect((sentLive[0].payload as LanguageModelStatus).provider).toBe('openai')
    expect((sentLive[0].payload as LanguageModelStatus).connected).toBe(true)

    await handlers.get(IPC.languageModelConnectGroq)?.(
      {},
      {
        apiKey: 'gsk_ipc_key_5678',
        model: 'openai/gpt-oss-20b'
      }
    )
    expect(sentLive).toHaveLength(2)
    expect((sentLive[1].payload as LanguageModelStatus).provider).toBe('groq')

    await handlers.get(IPC.languageModelSwitch)?.({}, 'openai')
    expect(sentLive).toHaveLength(3)
    expect((sentLive[2].payload as LanguageModelStatus).provider).toBe('openai')

    const orModels = await handlers.get(IPC.languageModelFetchOpenRouterModels)?.({}, false)
    expect(orModels).toMatchObject({ ok: true, models: [{ id: 'm1', label: 'Model 1' }] })

    await handlers.get(IPC.languageModelDisconnect)?.({}, { provider: 'openai' })
    expect(sentLive).toHaveLength(4)
    expect((sentLive[3].payload as LanguageModelStatus).connected).toBe(false)
    expect(sentDestroyed).toEqual([])

    dispose()
  })
})

function sseStreamResponse(events: string[]): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(encoder.encode(event))
      }
      controller.close()
    }
  })
  return new Response(stream, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' }
  })
}

describe('Provider SSE streaming dialects', () => {
  it('streams Anthropic, Gemini, and vision SSE deltas cleanly', async () => {
    const fetchMock = vi.fn(async (url: string, init: RequestInit) => {
      if (url.includes('anthropic.com')) {
        const body = JSON.parse(String(init.body)) as { stream?: boolean }
        expect(body.stream).toBe(true)
        return sseStreamResponse([
          'event: content_block_start\ndata: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hello "}}\n\n',
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Anthropic"}}\n\n',
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
          'event: message_stop\ndata: {"type":"message_stop"}\n\n'
        ])
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        expect(url).toContain(':streamGenerateContent')
        expect(url).toContain('alt=sse')
        return sseStreamResponse([
          'data: {"candidates":[{"content":{"parts":[{"text":"Gemini "}]}}]}\n\n',
          'data: {"candidates":[{"content":{"parts":[{"text":"stream"}]},"finishReason":"STOP"}]}\n\n'
        ])
      }
      return sseStreamResponse([
        'data: {"choices":[{"delta":{"content":"⟦VOICE⟧ It shows settings.\\n"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"LIVE_RESPONSE: The Settings window is open."},"finish_reason":"stop"}]}\n\n',
        'data: [DONE]\n\n'
      ])
    })

    const anthropicDeltas: string[] = []
    await expect(
      completeProviderVision(
        { provider: 'anthropic', apiKey: 'sk-ant', model: 'claude-sonnet-4-5' },
        {
          systemPrompt: 'sys',
          userPrompt: 'usr',
          images: [],
          onTextDelta: (d) => anthropicDeltas.push(d)
        },
        fetchMock as unknown as FetchLike
      )
    ).resolves.toBe('Hello Anthropic')
    expect(anthropicDeltas).toEqual(['Hello ', 'Anthropic'])

    const geminiDeltas: string[] = []
    await expect(
      completeProviderVision(
        { provider: 'gemini', apiKey: 'gem-key', model: 'gemini-2.5-flash' },
        {
          systemPrompt: 'sys',
          userPrompt: 'usr',
          images: [],
          onTextDelta: (d) => geminiDeltas.push(d)
        },
        fetchMock as unknown as FetchLike
      )
    ).resolves.toBe('Gemini stream')
    expect(geminiDeltas).toEqual(['Gemini ', 'stream'])

    const visionDeltas: string[] = []
    await expect(
      completeProviderVision(
        { provider: 'openai', apiKey: 'sk-oai', model: 'gpt-4o' },
        {
          systemPrompt: 'sys',
          userPrompt: 'what is on screen',
          images: [{ base64: 'ZmFrZQ==', mimeType: 'image/png' }],
          onTextDelta: (d) => visionDeltas.push(d)
        },
        fetchMock as unknown as FetchLike
      )
    ).resolves.toBe('⟦VOICE⟧ It shows settings.\nLIVE_RESPONSE: The Settings window is open.')
    expect(visionDeltas).toEqual([
      '⟦VOICE⟧ It shows settings.\n',
      'LIVE_RESPONSE: The Settings window is open.'
    ])
  })
})
