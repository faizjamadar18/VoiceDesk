import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GROQ_LANGUAGE_MODELS,
  IPC,
  OPENROUTER_FALLBACK_MODELS,
  type LanguageModelStatus
} from '../shared/types'
import { DEFAULT_GROQ_MODEL } from './assistant/groq'
import {
  clearOpenRouterModelsCache,
  clearProviderLatches,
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
    expect(status.customApiEntries).toEqual([])
    expect(status.learnedTextOnlyModels).toEqual({})
    expect(Object.keys(status.providers ?? {})).toEqual([
      'openai',
      'anthropic',
      'groq',
      'gemini',
      'deepseek',
      'openrouter',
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
        customApiEntries: [],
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
        customApiEntries: [],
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
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(
      'Bearer gsk_live_secret_9876'
    )
    const body = JSON.parse(String(calls[0].init.body)) as Record<string, unknown>
    expect(body).toMatchObject({
      model: 'openai/gpt-oss-120b',
      max_tokens: 10,
      messages: [
        {
          role: 'system',
          content:
            'You are a test assistant. Respond with only "OK" to confirm the connection is working.'
        },
        {
          role: 'user',
          content: 'Please confirm the connection is working by responding with "OK".'
        }
      ]
    })

    expect(result.ok).toBe(true)
    expect(result.status).toMatchObject({
      provider: 'groq',
      connected: true,
      model: 'openai/gpt-oss-120b',
      visionModel: 'qwen/qwen3.8-27b',
      maskedKey: 'gsk_••••9876'
    })
    expect(keyStore.getKey('language:groq')).toBe('gsk_live_secret_9876')
    expect(settingsStore.load().languageModel).toEqual({
      provider: 'groq',
      connected: true,
      model: 'openai/gpt-oss-120b',
      visionModel: 'qwen/qwen3.8-27b'
    })
    expect(service.getActiveConfig()).toEqual({
      apiKey: 'gsk_live_secret_9876',
      model: 'openai/gpt-oss-120b',
      visionModel: 'qwen/qwen3.8-27b'
    })
    expect(events).toHaveLength(1)
    expect(events[0].connected).toBe(true)
  })

  it('reuses a saved Speech Groq key when reuseSavedGroqKey is true', async () => {
    const fetchImpl: FetchLike = async (_url, init) => {
      expect((init.headers as Record<string, string>).Authorization).toBe(
        'Bearer gsk_speech_reused_4321'
      )
      return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    }
    const { service, keyStore } = makeHarness({ fetch: fetchImpl })
    keyStore.setKey('speech:whisper-large-v3-groq', 'gsk_speech_reused_4321')

    const result = await service.testAndConnectGroq({
      model: '',
      reuseSavedGroqKey: true
    })

    expect(result.ok).toBe(true)
    expect(result.status.model).toBe('openai/gpt-oss-20b')
    expect(keyStore.getKey('language:groq')).toBe('gsk_speech_reused_4321')
  })

  it('allows switching model on an already-connected Groq setup without re-entering the key', async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    )
    const { service } = makeHarness({ fetch: fetchMock as unknown as FetchLike })

    await service.testAndConnectGroq({
      apiKey: 'gsk_existing_key_1234',
      model: 'openai/gpt-oss-20b'
    })

    const switched = await service.testAndConnectGroq({
      model: 'openai/gpt-oss-120b'
    })

    expect(switched.ok).toBe(true)
    expect(switched.status.model).toBe('openai/gpt-oss-120b')
    expect(service.getActiveConfig()).toEqual({
      apiKey: 'gsk_existing_key_1234',
      model: 'openai/gpt-oss-120b',
      visionModel: 'qwen/qwen3.8-27b'
    })
    expect(fetchMock).toHaveBeenCalledTimes(2)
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

      const result = await service.testAndConnectGroq({
        apiKey: 'gsk_bad_key_0000',
        model: 'openai/gpt-oss-20b'
      })

      expect(result.ok).toBe(false)
      expect(result.error).toBe(expectedError)
      expect(result.status.connected).toBe(false)
      expect(keyStore.hasKey('language:groq')).toBe(false)
      expect(settingsStore.load().languageModel.connected).toBe(false)
      expect(events).toEqual([])
    }
  )

  it('disconnectGroq clears language:groq key while leaving speech keys intact', async () => {
    const fetchImpl: FetchLike = async () =>
      jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    const { service, keyStore, settingsStore } = makeHarness({ fetch: fetchImpl })

    keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_speech_keep')
    await service.testAndConnectGroq({
      apiKey: 'gsk_language_clear',
      model: 'openai/gpt-oss-120b'
    })

    const events: LanguageModelStatus[] = []
    service.onChange((status) => events.push(status))

    const result = await service.disconnectGroq()

    expect(result.ok).toBe(true)
    expect(result.status.connected).toBe(false)
    expect(result.status.maskedKey).toBeNull()
    expect(result.status.hasReusableSpeechGroqKey).toBe(true)
    expect(keyStore.hasKey('language:groq')).toBe(false)
    expect(keyStore.getKey('speech:whisper-large-v3-turbo-groq')).toBe('gsk_speech_keep')
    expect(settingsStore.load().languageModel.connected).toBe(false)
    expect(service.getActiveConfig()).toBeNull()
    expect(events).toHaveLength(1)
    expect(events[0].connected).toBe(false)
  })
})

describe('registerLanguageModelIpc', () => {
  it('registers handlers and broadcasts languageModelChanged to live windows', async () => {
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
      fetch: async () => jsonResponse({ choices: [{ message: { content: 'OK' } }] })
    })

    const dispose = registerLanguageModelIpc(ipcMain, service, () => [
      liveWin,
      destroyedWin,
      null
    ])

    const status = (await handlers.get(IPC.languageModelGetStatus)?.({})) as LanguageModelStatus
    expect(status.connected).toBe(false)

    await handlers.get(IPC.languageModelConnectGroq)?.({}, {
      apiKey: 'gsk_ipc_key_1234',
      model: 'openai/gpt-oss-20b'
    })

    expect(sentLive).toHaveLength(1)
    expect(sentLive[0].channel).toBe(IPC.languageModelChanged)
    expect((sentLive[0].payload as LanguageModelStatus).connected).toBe(true)
    expect(sentDestroyed).toEqual([])

    await handlers.get(IPC.languageModelDisconnectGroq)?.({})
    expect(sentLive).toHaveLength(2)
    expect((sentLive[1].payload as LanguageModelStatus).connected).toBe(false)

    dispose()
  })
})
