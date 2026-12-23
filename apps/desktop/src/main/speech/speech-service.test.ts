import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  IPC,
  type ParakeetDownloadCompletePayload,
  type ParakeetDownloadErrorPayload,
  type ParakeetDownloadProgressPayload,
  type SpeechProviderStatus
} from '../../shared/types'
import { normalizeDictationSettings } from '../../shared/dictation'
import { ProviderKeyStore } from '../provider-key-store'
import { SettingsStore } from '../settings-store'
import type { SpeechFetchLike } from './groq-stt'
import { ParakeetOnnxRunner } from './parakeet-daemon'
import { ParakeetDownloader } from './parakeet-downloader'
import { registerSpeechIpc, resampleAudioTo16k, SpeechService } from './speech-service'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' }
  })
}

function installFakeParakeetModel(downloader: ParakeetDownloader): void {
  const modelDir = downloader.getModelDir()
  mkdirSync(modelDir, { recursive: true })
  writeFileSync(join(modelDir, 'encoder-model.int8.onnx'), 'onnx')
}

interface SpeechHarness {
  dir: string
  settingsStore: SettingsStore
  keyStore: ProviderKeyStore
  downloader: ParakeetDownloader
  runner: ParakeetOnnxRunner
  setDaemonRunning: (running: boolean) => void
  startDaemonSpy: ReturnType<typeof vi.spyOn>
  stopDaemonSpy: ReturnType<typeof vi.spyOn>
  transcribeWavSpy: ReturnType<typeof vi.spyOn>
  onNotReadyNotice: ReturnType<typeof vi.fn<(message: string) => void>>
  onRequireSpeechSetup: ReturnType<typeof vi.fn<() => void>>
  service: SpeechService
}

function makeHarness(options: { fetch?: SpeechFetchLike } = {}): SpeechHarness {
  const dir = makeTempDir('kestrel-speech-svc-')
  const settingsStore = new SettingsStore(join(dir, 'settings.json'))
  settingsStore.setAccountId('test-account')
  const keyStore = new ProviderKeyStore(join(dir, 'provider-keys.json'), {
    encrypt: (plain) => Buffer.from(plain, 'utf8').toString('base64'),
    decrypt: (cipher) => Buffer.from(cipher, 'base64').toString('utf8')
  })
  keyStore.setAccountId('test-account')
  const downloader = new ParakeetDownloader({
    modelsRoot: join(dir, 'models'),
    expectedSize: 1024,
    expectedSha256: ''
  })
  const runner = new ParakeetOnnxRunner({
    binaryPaths: {
      parakeetCliPath: join(dir, 'parakeet-cli.exe'),
      onnxruntimePath: join(dir, 'onnxruntime.dll'),
      libPath: dir
    }
  })

  let daemonRunning = false
  vi.spyOn(runner.daemon, 'isRunning').mockImplementation(() => daemonRunning)
  const startDaemonSpy = vi.spyOn(runner, 'startDaemon').mockImplementation(async () => {
    daemonRunning = true
  })
  const stopDaemonSpy = vi.spyOn(runner, 'stopDaemon').mockImplementation(async () => {
    daemonRunning = false
  })
  const transcribeWavSpy = vi.spyOn(runner, 'transcribeWav').mockResolvedValue('parakeet result')

  const onNotReadyNotice = vi.fn<(message: string) => void>()
  const onRequireSpeechSetup = vi.fn<() => void>()
  const defaultFetch: SpeechFetchLike = async (url) => {
    if (url.endsWith('/models')) {
      return jsonResponse({
        data: [{ id: 'whisper-large-v3-turbo' }, { id: 'whisper-large-v3' }]
      })
    }
    return jsonResponse({ text: '' })
  }

  const service = new SpeechService({
    settingsStore,
    keyStore,
    downloader,
    parakeetRunner: runner,
    fetch: options.fetch ?? defaultFetch,
    onNotReadyNotice,
    onRequireSpeechSetup
  })

  return {
    dir,
    settingsStore,
    keyStore,
    downloader,
    runner,
    setDaemonRunning: (running: boolean) => {
      daemonRunning = running
    },
    startDaemonSpy,
    stopDaemonSpy,
    transcribeWavSpy,
    onNotReadyNotice,
    onRequireSpeechSetup,
    service
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('SpeechService readiness and prompting', () => {
  it('reports readiness accurately and prompts setup when no active model is ready', () => {
    const h = makeHarness()

    expect(h.service.isReady()).toBe(false)
    expect(h.service.ensureReadyOrPrompt()).toBe(false)
    expect(h.onNotReadyNotice).toHaveBeenCalledWith('No speech model ready')
    expect(h.onRequireSpeechSetup).toHaveBeenCalledTimes(1)

    h.keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_turbo_12345')
    h.settingsStore.save({
      speech: {
        activeModelId: 'whisper-large-v3-turbo-groq',
        customServer: { baseUrl: '', model: '', configured: false }
      }
    })

    expect(h.service.isReady()).toBe(true)
    expect(h.service.ensureReadyOrPrompt()).toBe(true)
    expect(h.onNotReadyNotice).toHaveBeenCalledTimes(1)
    expect(h.onRequireSpeechSetup).toHaveBeenCalledTimes(1)
  })
})

describe('SpeechService Groq keys, model selection, and disconnection', () => {
  it('stores manual Groq keys in separate model slots and supports reuseSavedGroqKey', async () => {
    const h = makeHarness()
    h.setDaemonRunning(true)

    const statuses: SpeechProviderStatus[] = []
    h.service.onStatusChange((status) => statuses.push(status))

    expect(
      await h.service.saveGroqKey({ modelId: 'whisper-large-v3-turbo-groq', apiKey: '   ' })
    ).toMatchObject({ ok: false, error: 'Groq API key is required.' })

    // Missing reusable key fails cleanly and ignores custom-server key
    h.keyStore.setKey('speech:custom-server', 'custom_secret')
    expect(
      await h.service.saveGroqKey({
        modelId: 'whisper-large-v3-turbo-groq',
        reuseSavedGroqKey: true
      })
    ).toMatchObject({ ok: false, error: 'No saved Groq API key found.' })

    const saveTurbo = await h.service.saveGroqKey({
      modelId: 'whisper-large-v3-turbo-groq',
      apiKey: '  gsk_turbo_11112222  '
    })
    expect(saveTurbo.ok).toBe(true)
    expect(h.keyStore.getKey('speech:whisper-large-v3-turbo-groq')).toBe('gsk_turbo_11112222')
    expect(h.keyStore.getKey('speech:whisper-large-v3-groq')).toBeNull()
    expect(h.service.getActiveModelId()).toBe('whisper-large-v3-turbo-groq')
    expect(h.stopDaemonSpy).toHaveBeenCalledTimes(1)

    // Reuse saved key from Turbo slot into Whisper v3 slot without activating
    const reuseV3 = await h.service.saveGroqKey({
      modelId: 'whisper-large-v3-groq',
      reuseSavedGroqKey: true,
      activate: false
    })
    expect(reuseV3.ok).toBe(true)
    expect(h.keyStore.getKey('speech:whisper-large-v3-groq')).toBe('gsk_turbo_11112222')
    expect(h.service.getActiveModelId()).toBe('whisper-large-v3-turbo-groq')
    expect(statuses.length).toBeGreaterThanOrEqual(2)
  })

  it('does not save Groq key or change activeModelId when verification returns 401 or network error', async () => {
    const fetchMock = vi.fn<SpeechFetchLike>()
    const h = makeHarness({ fetch: fetchMock })
    installFakeParakeetModel(h.downloader)
    await h.service.selectModel('parakeet-tdt-0.6b-v2')

    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { message: 'Invalid API Key' } }, 401)
    )
    const invalidRes = await h.service.saveGroqKey({
      modelId: 'whisper-large-v3-turbo-groq',
      apiKey: 'gsk_bad_401'
    })
    expect(invalidRes.ok).toBe(false)
    expect(invalidRes.error).toMatch(/Invalid API key/i)
    expect(h.keyStore.getKey('speech:whisper-large-v3-turbo-groq')).toBeNull()
    expect(h.service.getActiveModelId()).toBe('parakeet-tdt-0.6b-v2')

    fetchMock.mockRejectedValueOnce(new Error('fetch failed ENOTFOUND api.groq.com'))
    const networkRes = await h.service.saveGroqKey({
      modelId: 'whisper-large-v3-groq',
      apiKey: 'gsk_offline_key'
    })
    expect(networkRes.ok).toBe(false)
    expect(networkRes.error).toMatch(/Network error/i)
    expect(h.keyStore.getKey('speech:whisper-large-v3-groq')).toBeNull()
    expect(h.service.getActiveModelId()).toBe('parakeet-tdt-0.6b-v2')
  })

  it('awaits syncLocalEnginesForModel before resolving saveGroqKey', async () => {
    const h = makeHarness()
    h.setDaemonRunning(true)

    let resolveStop: (() => void) | null = null
    h.stopDaemonSpy.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveStop = resolve
        })
    )

    let settled = false
    const promise = h.service
      .saveGroqKey({
        modelId: 'whisper-large-v3-turbo-groq',
        apiKey: 'gsk_valid_wait'
      })
      .then((res) => {
        settled = true
        return res
      })

    // Wait a tick for verification fetch to complete and reach stopDaemon
    await vi.waitFor(() => expect(h.stopDaemonSpy).toHaveBeenCalledTimes(1))
    expect(settled).toBe(false)

    resolveStop!()
    const res = await promise
    expect(res.ok).toBe(true)
    expect(settled).toBe(true)
  })

  it('starts and stops the Parakeet daemon when switching active models', async () => {
    const h = makeHarness()
    expect(await h.service.selectModel('parakeet-tdt-0.6b-v2')).toMatchObject({
      ok: false,
      error: 'Selected speech model is not configured or downloaded.'
    })

    installFakeParakeetModel(h.downloader)
    h.keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_turbo_9999')

    const selectParakeet = await h.service.selectModel('parakeet-tdt-0.6b-v2')
    expect(selectParakeet.ok).toBe(true)
    expect(h.service.getActiveModelId()).toBe('parakeet-tdt-0.6b-v2')
    expect(h.startDaemonSpy).toHaveBeenCalledWith(h.downloader.getModelDir())

    const selectGroq = await h.service.selectModel('whisper-large-v3-turbo-groq')
    expect(selectGroq.ok).toBe(true)
    expect(h.service.getActiveModelId()).toBe('whisper-large-v3-turbo-groq')
    expect(h.stopDaemonSpy).toHaveBeenCalledTimes(1)
  })

  it('disconnects providers, clears credentials, and switches to fallback when ready', async () => {
    const h = makeHarness()
    installFakeParakeetModel(h.downloader)
    h.keyStore.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_turbo_1')
    h.keyStore.setKey('speech:whisper-large-v3-groq', 'gsk_v3_2')
    h.keyStore.setKey('speech:custom-server', 'sk_custom_3')
    h.settingsStore.save({
      speech: {
        activeModelId: 'whisper-large-v3-turbo-groq',
        customServer: { baseUrl: 'http://127.0.0.1:52625', model: '', configured: true }
      }
    })

    // Disconnect active Groq Turbo with Parakeet fallback -> clears only Turbo key and starts daemon
    const res1 = await h.service.disconnectProvider({
      modelId: 'whisper-large-v3-turbo-groq',
      fallbackModelId: 'parakeet-tdt-0.6b-v2'
    })
    expect(res1.ok).toBe(true)
    expect(h.keyStore.getKey('speech:whisper-large-v3-turbo-groq')).toBeNull()
    expect(h.keyStore.getKey('speech:whisper-large-v3-groq')).toBe('gsk_v3_2')
    expect(h.service.getActiveModelId()).toBe('parakeet-tdt-0.6b-v2')
    expect(h.startDaemonSpy).toHaveBeenCalledTimes(1)

    // Disconnect custom-server while Parakeet stays active -> clears customServer & key
    const res2 = await h.service.disconnectProvider({ modelId: 'custom-server' })
    expect(res2.ok).toBe(true)
    expect(h.keyStore.getKey('speech:custom-server')).toBeNull()
    expect(h.settingsStore.load().speech.customServer).toEqual({
      baseUrl: '',
      model: '',
      configured: false
    })
    expect(h.service.getActiveModelId()).toBe('parakeet-tdt-0.6b-v2')

    // Disconnect Parakeet with no fallback -> stops daemon and sets activeModelId to null
    const res3 = await h.service.disconnectProvider({
      modelId: 'parakeet-tdt-0.6b-v2',
      fallbackModelId: null
    })
    expect(res3.ok).toBe(true)
    expect(h.stopDaemonSpy).toHaveBeenCalled()
    expect(h.service.getActiveModelId()).toBeNull()
  })
})

describe('SpeechService Parakeet download, cancel, and delete', () => {
  it('emits download progress and completion, activates Parakeet, and supports delete', async () => {
    const h = makeHarness()
    const progressEvents: ParakeetDownloadProgressPayload[] = []
    const completeEvents: ParakeetDownloadCompletePayload[] = []
    h.service.onDownloadProgress((p) => progressEvents.push(p))
    h.service.onDownloadComplete((p) => completeEvents.push(p))

    vi.spyOn(h.downloader, 'download').mockImplementation(async (onProgress) => {
      onProgress?.({
        modelId: 'parakeet-tdt-0.6b-v2',
        downloaded: 512,
        total: 1024,
        progress: 50,
        downloadedMB: '0.5',
        totalMB: '1.0'
      })
      installFakeParakeetModel(h.downloader)
      return h.downloader.getModelDir()
    })

    const startRes = await h.service.startParakeetDownload()
    expect(startRes.ok).toBe(true)
    await h.service.waitForDownload()

    expect(progressEvents).toHaveLength(1)
    expect(progressEvents[0].progress).toBe(50)
    expect(completeEvents).toHaveLength(1)
    expect(completeEvents[0].status.parakeet.downloaded).toBe(true)
    expect(h.service.getActiveModelId()).toBe('parakeet-tdt-0.6b-v2')
    expect(h.startDaemonSpy).toHaveBeenCalledTimes(1)

    const delRes = await h.service.deleteParakeetModel()
    expect(delRes.ok).toBe(true)
    expect(h.stopDaemonSpy).toHaveBeenCalledTimes(1)
    expect(h.downloader.isDownloaded()).toBe(false)
    expect(h.service.getActiveModelId()).toBeNull()
  })

  it('emits cancelled download error on cancelParakeetDownload', async () => {
    const h = makeHarness()
    const errorEvents: ParakeetDownloadErrorPayload[] = []
    h.service.onDownloadError((p) => errorEvents.push(p))

    let rejectDownload: ((err: Error) => void) | null = null
    vi.spyOn(h.downloader, 'download').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectDownload = reject
        })
    )
    const cancelSpy = vi.spyOn(h.downloader, 'cancel').mockImplementation(() => {
      rejectDownload?.(new Error('Download cancelled'))
      return true
    })

    await h.service.startParakeetDownload()
    const cancelRes = h.service.cancelParakeetDownload()
    await h.service.waitForDownload()

    expect(cancelRes.ok).toBe(true)
    expect(cancelSpy).toHaveBeenCalledTimes(1)
    expect(errorEvents).toHaveLength(1)
    expect(errorEvents[0]).toMatchObject({
      modelId: 'parakeet-tdt-0.6b-v2',
      error: 'Download cancelled',
      cancelled: true
    })
  })
})

describe('SpeechService testAndSaveCustomServer', () => {
  it('validates server URL, rejects mismatched model IDs, and saves valid configs', async () => {
    const fetchMock = vi.fn<SpeechFetchLike>()
    const h = makeHarness({ fetch: fetchMock })

    expect(
      await h.service.testAndSaveCustomServer({ baseUrl: '  ', model: '' })
    ).toMatchObject({ ok: false, error: 'Server URL is required.' })
    expect(fetchMock).not.toHaveBeenCalled()

    // Server exposes a different model ID than what user typed -> reject without saving
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: [{ id: '.nemotron-speech-streaming-en-0.6b.q8_0.gguf' }]
      })
    )
    const rejected = await h.service.testAndSaveCustomServer({
      baseUrl: 'http://127.0.0.1:52625/',
      model: 'Local',
      apiKey: 'sk-should-not-save'
    })
    expect(rejected.ok).toBe(false)
    expect(rejected.error).toContain('Local')
    expect(rejected.error).toContain('.nemotron-speech-streaming-en-0.6b.q8_0.gguf')
    expect(h.settingsStore.load().speech.customServer.configured).toBe(false)
    expect(h.service.getActiveModelId()).toBeNull()
    expect(h.keyStore.getKey('speech:custom-server')).toBeNull()

    // Blank model (single-model server) succeeds and stores config + optional key
    fetchMock.mockResolvedValueOnce(
      jsonResponse({
        data: [{ id: '.nemotron-speech-streaming-en-0.6b.q8_0.gguf' }]
      })
    )
    const saved = await h.service.testAndSaveCustomServer({
      baseUrl: 'http://127.0.0.1:52625/',
      model: '   ',
      apiKey: 'sk-custom-saved'
    })
    expect(saved.ok).toBe(true)
    expect(h.service.getActiveModelId()).toBe('custom-server')
    expect(h.settingsStore.load().speech.customServer).toEqual({
      baseUrl: 'http://127.0.0.1:52625',
      model: '',
      configured: true
    })
    expect(h.keyStore.getKey('speech:custom-server')).toBe('sk-custom-saved')
  })
})

describe('SpeechService createLiveTranscriber', () => {
  it('resamples 48 kHz audio to 16 kHz and routes WAV to Parakeet, Groq, and Custom Server', async () => {
    const resampled = resampleAudioTo16k(new Float32Array(480), 48_000)
    expect(resampled.length).toBe(160)

    const seenUrls: string[] = []
    const fetchMock: SpeechFetchLike = async (url, init) => {
      seenUrls.push(url)
      if (url.includes('groq.com')) {
        return jsonResponse({ text: '  groq   hello  ' })
      }
      if (url.endsWith('/models')) {
        return jsonResponse({ data: [{ id: 'whisper-large-v3' }] })
      }
      const form = init?.body as FormData
      const file = form.get('file') as File
      const wav = new Uint8Array(await file.arrayBuffer())
      // Verify 16 kHz sample rate in WAV header (bytes 24..27 little-endian)
      const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
      expect(view.getUint32(24, true)).toBe(16_000)
      return jsonResponse({ text: '  custom   transcript\n' })
    }

    const h = makeHarness({ fetch: fetchMock })
    const transcriber = h.service.createLiveTranscriber()
    expect(transcriber.isReady()).toBe(false)

    // 1. Parakeet route
    installFakeParakeetModel(h.downloader)
    await h.service.selectModel('parakeet-tdt-0.6b-v2')
    expect(transcriber.isReady()).toBe(true)

    const turn1 = transcriber.startTurn()
    turn1.push(new Float32Array(4_800).fill(0.2), 48_000)
    await expect(turn1.finish()).resolves.toMatchObject({
      text: 'parakeet result',
      provider: 'parakeet-tdt-0.6b-v2'
    })
    expect(h.transcribeWavSpy).toHaveBeenCalledTimes(1)

    // 2. Groq route
    await h.service.saveGroqKey({
      modelId: 'whisper-large-v3-turbo-groq',
      apiKey: 'gsk_live_key'
    })
    const turn2 = transcriber.startTurn()
    const tone48k = new Float32Array(4_800)
    for (let i = 0; i < tone48k.length; i += 1) {
      tone48k[i] = i % 2 === 0 ? 0.3 : -0.3
    }
    turn2.push(tone48k, 48_000)
    await expect(turn2.finish()).resolves.toMatchObject({
      text: 'groq hello',
      provider: 'whisper-large-v3-turbo-groq'
    })

    // 3. Custom server route
    await h.service.testAndSaveCustomServer({
      baseUrl: 'http://127.0.0.1:52625',
      model: 'whisper-large-v3'
    })
    const turn3 = transcriber.startTurn()
    turn3.push(tone48k, 48_000)
    await expect(turn3.finish()).resolves.toMatchObject({
      text: 'custom transcript',
      provider: 'custom-server'
    })
    expect(seenUrls).toEqual([
      'https://api.groq.com/openai/v1/models',
      'https://api.groq.com/openai/v1/audio/transcriptions',
      'http://127.0.0.1:52625/v1/models',
      'http://127.0.0.1:52625/v1/audio/transcriptions'
    ])

    // 4. Empty audio & cancellation
    const emptyTurn = transcriber.startTurn()
    await expect(emptyTurn.finish()).resolves.toMatchObject({ text: '' })

    const cancelledTurn = transcriber.startTurn()
    cancelledTurn.push(tone48k, 48_000)
    cancelledTurn.cancel()
    await expect(cancelledTurn.finish()).resolves.toMatchObject({ text: '' })
  })

  it('passes dictation spellingEntries as Whisper prompt to Groq and cancels in-flight turns cleanly', async () => {
    let seenPrompt: FormDataEntryValue | null = null
    let transcriptionCall = 0
    let inFlightStarted = false
    let abortObserved = false

    const fetchMock: SpeechFetchLike = (url, init) => {
      if (url.endsWith('/models')) {
        return Promise.resolve(jsonResponse({ data: [{ id: 'whisper-large-v3-turbo' }] }))
      }
      transcriptionCall += 1
      const form = init?.body as FormData
      seenPrompt = form.get('prompt')
      if (transcriptionCall === 1) {
        return Promise.resolve(jsonResponse({ text: 'ok' }))
      }
      inFlightStarted = true
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          abortObserved = true
          reject(new DOMException('Aborted', 'AbortError'))
        })
      })
    }

    const h = makeHarness({ fetch: fetchMock })
    h.settingsStore.save({
      dictation: normalizeDictationSettings({
        spellingEntries: [
          { id: '1', text: 'Kestrel' },
          { id: '2', text: 'Cal.com' }
        ]
      })
    })
    await h.service.saveGroqKey({
      modelId: 'whisper-large-v3-turbo-groq',
      apiKey: 'gsk_prompt_key'
    })

    const transcriber = h.service.createLiveTranscriber()
    const tone = new Float32Array(1_600)
    for (let i = 0; i < tone.length; i += 1) tone[i] = i % 2 === 0 ? 0.3 : -0.3

    const t1 = transcriber.startTurn()
    t1.push(tone, 16_000)
    await expect(t1.finish()).resolves.toMatchObject({ text: 'ok' })
    expect(seenPrompt).toBe('. Kestrel, Cal.com')

    // Second turn cancelled while in flight
    h.settingsStore.save({
      dictation: normalizeDictationSettings({
        spellingEntries: [{ id: '1', text: 'InFlight' }]
      })
    })
    const t2 = transcriber.startTurn()
    t2.push(tone, 16_000)
    const pending = t2.finish()
    await vi.waitFor(() => expect(inFlightStarted).toBe(true))
    t2.cancel()
    await expect(pending).resolves.toMatchObject({ text: '' })
    expect(abortObserved).toBe(true)
  })
})

describe('registerSpeechIpc payload validation', () => {
  it('validates payloads and modelIds for speechSaveGroqKey, speechSelectModel, and speechDisconnectProvider', async () => {
    const h = makeHarness()
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const ipcMain = {
      handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, listener)
      }
    }

    const unsubscribe = registerSpeechIpc(ipcMain, h.service, () => [])

    const saveHandler = handlers.get(IPC.speechSaveGroqKey)!
    const selectHandler = handlers.get(IPC.speechSelectModel)!
    const disconnectHandler = handlers.get(IPC.speechDisconnectProvider)!

    expect(await saveHandler(null, null)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/invalid|model/i)
    })
    expect(
      await saveHandler(null, { modelId: 'parakeet-tdt-0.6b-v2', apiKey: 'gsk_wrong_model' })
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/unsupported|invalid|model/i)
    })
    expect(await saveHandler(null, ['whisper-large-v3-turbo-groq'])).toMatchObject({
      ok: false,
      error: expect.stringMatching(/invalid|model/i)
    })

    expect(await selectHandler(null, null)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/unsupported|invalid|not configured/i)
    })
    expect(await selectHandler(null, 'bogus-model')).toMatchObject({
      ok: false,
      error: expect.stringMatching(/unsupported|invalid|not configured/i)
    })

    expect(await disconnectHandler(null, null)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/invalid|model/i)
    })
    expect(await disconnectHandler(null, { modelId: 'bogus-model' })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/unsupported|invalid|model/i)
    })

    unsubscribe()
  })
})

describe('SpeechService Nemotron EN lifecycle, download, and transcription', () => {
  it('downloads Nemotron EN, manages NemoServer across model switches, routes live turns, and supports delete', async () => {
    const h = makeHarness()
    const { NemotronDownloader } = await import('./nemotron-downloader')
    const nemotronDownloader = new NemotronDownloader({
      home: h.dir,
      env: {}
    })

    let nemoRunning = false
    const startNemoSpy = vi.fn(async () => {
      nemoRunning = true
      return 'http://127.0.0.1:41234'
    })
    const stopNemoSpy = vi.fn(async () => {
      nemoRunning = false
    })
    const mockNemoServer = {
      get baseUrl() {
        return nemoRunning ? 'http://127.0.0.1:41234' : null
      },
      get running() {
        return nemoRunning
      },
      start: startNemoSpy,
      stop: stopNemoSpy
    }

    const createNemoTranscriber = vi.fn((baseUrl: string) => ({
      startTurn: (handlers?: { onPartial?: (text: string) => void }) => ({
        push: (samples: Float32Array, sampleRate: number) => {
          expect(baseUrl).toBe('http://127.0.0.1:41234')
          expect(samples.length).toBeGreaterThan(0)
          expect(sampleRate).toBe(48_000)
          handlers?.onPartial?.('hello nemotron')
        },
        finish: async () => ({
          text: 'Hello Nemotron.',
          latencyMs: 12,
          provider: 'nemo-speech'
        }),
        cancel: () => {}
      })
    }))

    const svc = new SpeechService({
      settingsStore: h.settingsStore,
      keyStore: h.keyStore,
      downloader: h.downloader,
      parakeetRunner: h.runner,
      nemotronDownloader,
      nemoServer: mockNemoServer as never,
      createNemoTranscriber
    })

    const progressEvents: Array<{ modelId: string; progress: number }> = []
    const completeEvents: Array<{ modelId: string; downloaded: boolean }> = []
    svc.onLocalDownloadProgress((p) =>
      progressEvents.push({ modelId: p.modelId, progress: p.progress })
    )
    svc.onLocalDownloadComplete((p) =>
      completeEvents.push({ modelId: p.modelId, downloaded: p.status.nemotron.downloaded })
    )

    vi.spyOn(nemotronDownloader, 'download').mockImplementation(async (onProgress) => {
      onProgress?.({
        modelId: 'nemotron-streaming-en',
        downloaded: 500,
        total: 1000,
        progress: 50,
        downloadedMB: '0.5',
        totalMB: '1.0'
      })
      mkdirSync(join(h.dir, 'models'), { recursive: true })
      mkdirSync(join(h.dir, 'bin', 'nemo-speech', 'bin'), { recursive: true })
      writeFileSync(nemotronDownloader.getModelPath(), 'gguf')
      writeFileSync(nemotronDownloader.getExecutablePath(), 'exe')
      return {
        modelPath: nemotronDownloader.getModelPath(),
        executablePath: nemotronDownloader.getExecutablePath()
      }
    })

    const startRes = await svc.startLocalModelDownload('nemotron-streaming-en')
    expect(startRes.ok).toBe(true)
    await svc.waitForDownload('nemotron-streaming-en')

    expect(progressEvents).toEqual([{ modelId: 'nemotron-streaming-en', progress: 50 }])
    expect(completeEvents).toEqual([{ modelId: 'nemotron-streaming-en', downloaded: true }])
    expect(svc.getActiveModelId()).toBe('nemotron-streaming-en')
    expect(startNemoSpy).toHaveBeenCalledTimes(1)

    const partials: string[] = []
    const transcriber = svc.createLiveTranscriber()
    expect(transcriber.isReady()).toBe(true)
    const turn = transcriber.startTurn({ onPartial: (t) => partials.push(t) })
    turn.push(new Float32Array(480).fill(0.2), 48_000)
    await expect(turn.finish()).resolves.toMatchObject({
      text: 'Hello Nemotron.',
      provider: 'nemotron-streaming-en'
    })
    expect(partials).toEqual(['hello nemotron'])

    // Switching to Parakeet stops NemoServer and starts Parakeet daemon
    installFakeParakeetModel(h.downloader)
    await svc.selectModel('parakeet-tdt-0.6b-v2')
    expect(stopNemoSpy).toHaveBeenCalledTimes(1)
    expect(h.startDaemonSpy).toHaveBeenCalledTimes(1)

    // Switching back to Nemotron stops Parakeet daemon and starts NemoServer
    await svc.selectModel('nemotron-streaming-en')
    expect(h.stopDaemonSpy).toHaveBeenCalledTimes(1)
    expect(startNemoSpy).toHaveBeenCalledTimes(2)

    // Deleting Nemotron stops NemoServer, deletes .gguf, and clears activeModelId
    const delRes = await svc.deleteLocalModel('nemotron-streaming-en')
    expect(delRes.ok).toBe(true)
    expect(stopNemoSpy).toHaveBeenCalledTimes(2)
    expect(nemotronDownloader.isDownloaded()).toBe(false)
    expect(svc.getActiveModelId()).toBeNull()
  })
})

describe('SpeechService local Whisper models lifecycle, download, and transcription', () => {
  it('populates status.whisper, downloads, warms up, routes WAV turns, switches models, and deletes cleanly', async () => {
    const h = makeHarness()
    const { WhisperDownloader } = await import('./whisper-downloader')
    const { WhisperRunner } = await import('./whisper-daemon')

    const modelsRoot = join(h.dir, 'models')
    const tinyDl = new WhisperDownloader({ modelId: 'tiny.en', modelsRoot, expectedSize: 100, env: {} })
    const baseDl = new WhisperDownloader({ modelId: 'base.en', modelsRoot, expectedSize: 100, env: {} })
    const smallDl = new WhisperDownloader({ modelId: 'small.en', modelsRoot, expectedSize: 100, env: {} })
    const mediumDl = new WhisperDownloader({ modelId: 'medium.en', modelsRoot, expectedSize: 100, env: {} })

    const whisperRunner = new WhisperRunner({
      binaryPaths: {
        libPath: h.dir,
        serverPath: join(h.dir, 'whisper-server.exe'),
        cliPath: join(h.dir, 'whisper-cli.exe'),
        vadModelPath: join(h.dir, 'ggml-silero-v5.1.2.bin')
      }
    })

    let whisperRunning = false
    let activeWhisperModelPath: string | null = null
    vi.spyOn(whisperRunner.daemon, 'isRunning').mockImplementation(() => whisperRunning)
    vi.spyOn(whisperRunner, 'getActiveModelPath').mockImplementation(() => activeWhisperModelPath)
    const startWhisperSpy = vi.spyOn(whisperRunner, 'startDaemon').mockImplementation(async (mp) => {
      whisperRunning = true
      activeWhisperModelPath = mp
    })
    const stopWhisperSpy = vi.spyOn(whisperRunner, 'stopDaemon').mockImplementation(async () => {
      whisperRunning = false
      activeWhisperModelPath = null
    })
    const transcribeWhisperSpy = vi
      .spyOn(whisperRunner, 'transcribeWav')
      .mockResolvedValue('  whisper   local  result  ')

    const svc = new SpeechService({
      settingsStore: h.settingsStore,
      keyStore: h.keyStore,
      downloader: h.downloader,
      parakeetRunner: h.runner,
      whisperDownloaders: {
        'tiny.en': tinyDl,
        'base.en': baseDl,
        'small.en': smallDl,
        'medium.en': mediumDl
      },
      whisperRunner
    })

    // Initial status has all 4 whisper slots
    const initialStatus = svc.getStatus()
    expect(Object.keys(initialStatus.whisper).sort()).toEqual([
      'base.en',
      'medium.en',
      'small.en',
      'tiny.en'
    ])
    expect(initialStatus.whisper['small.en'].downloaded).toBe(false)

    const progressEvents: Array<{ modelId: string; progress: number }> = []
    const completeEvents: Array<{ modelId: string; downloaded: boolean }> = []
    svc.onLocalDownloadProgress((p) =>
      progressEvents.push({ modelId: p.modelId, progress: p.progress })
    )
    svc.onLocalDownloadComplete((p) =>
      completeEvents.push({ modelId: p.modelId, downloaded: p.status.whisper['small.en'].downloaded })
    )

    vi.spyOn(smallDl, 'download').mockImplementation(async (onProgress) => {
      onProgress?.({
        modelId: 'small.en',
        downloaded: 50,
        total: 100,
        progress: 50,
        downloadedMB: '0.0',
        totalMB: '0.0'
      })
      mkdirSync(modelsRoot, { recursive: true })
      writeFileSync(smallDl.getModelPath(), Buffer.alloc(100, 1))
      return smallDl.getModelPath()
    })

    const startRes = await svc.startLocalModelDownload('small.en')
    expect(startRes.ok).toBe(true)
    await svc.waitForDownload('small.en')

    expect(progressEvents).toEqual([{ modelId: 'small.en', progress: 50 }])
    expect(completeEvents).toEqual([{ modelId: 'small.en', downloaded: true }])
    expect(svc.getActiveModelId()).toBe('small.en')
    expect(svc.isModelReady('small.en')).toBe(true)
    expect(startWhisperSpy).toHaveBeenCalledWith(smallDl.getModelPath())

    // Transcribe turn routes to WhisperRunner (omits prompt when spellingEntries is empty)
    const transcriber = svc.createLiveTranscriber()
    expect(transcriber.isReady()).toBe(true)
    const turn = transcriber.startTurn()
    turn.push(new Float32Array(1600).fill(0.1), 16_000)
    await expect(turn.finish()).resolves.toMatchObject({
      text: 'whisper local result',
      provider: 'small.en'
    })
    expect(transcribeWhisperSpy).toHaveBeenCalledWith(expect.any(Uint8Array), {
      modelId: 'small.en',
      modelPath: smallDl.getModelPath()
    })
    expect(transcribeWhisperSpy.mock.calls.at(-1)?.[1]).not.toHaveProperty('prompt')

    // Local Whisper forwards prompt built from dictation.spellingEntries
    h.settingsStore.save({
      dictation: normalizeDictationSettings({
        spellingEntries: [
          { id: '1', text: 'Kanuel', description: 'kay null' },
          { id: '2', text: 'Kestrel' }
        ]
      })
    })
    transcribeWhisperSpy.mockClear()
    const promptedTurn = transcriber.startTurn()
    promptedTurn.push(new Float32Array(1600).fill(0.1), 16_000)
    await expect(promptedTurn.finish()).resolves.toMatchObject({
      text: 'whisper local result',
      provider: 'small.en'
    })
    expect(transcribeWhisperSpy).toHaveBeenCalledWith(expect.any(Uint8Array), {
      modelId: 'small.en',
      modelPath: smallDl.getModelPath(),
      prompt: '. Kanuel, Kestrel'
    })

    // Switching to another Whisper model restarts WhisperRunner with new model path
    mkdirSync(modelsRoot, { recursive: true })
    writeFileSync(tinyDl.getModelPath(), Buffer.alloc(100, 2))
    await svc.selectModel('tiny.en')
    expect(startWhisperSpy).toHaveBeenLastCalledWith(tinyDl.getModelPath())

    // warmupActiveModel warms up active Whisper model
    startWhisperSpy.mockClear()
    await svc.warmupActiveModel()
    expect(startWhisperSpy).toHaveBeenCalledWith(tinyDl.getModelPath())

    // Deleting inactive Whisper model ('small.en') does not stop active WhisperRunner ('tiny.en')
    const delInactive = await svc.deleteLocalModel('small.en')
    expect(delInactive.ok).toBe(true)
    expect(stopWhisperSpy).not.toHaveBeenCalled()
    expect(smallDl.isDownloaded()).toBe(false)
    expect(svc.getActiveModelId()).toBe('tiny.en')

    // Switching to Parakeet stops WhisperRunner
    installFakeParakeetModel(h.downloader)
    await svc.selectModel('parakeet-tdt-0.6b-v2')
    expect(stopWhisperSpy).toHaveBeenCalledTimes(1)
    expect(h.startDaemonSpy).toHaveBeenCalledTimes(1)

    // Switching back to tiny.en stops Parakeet and starts WhisperRunner
    await svc.selectModel('tiny.en')
    expect(h.stopDaemonSpy).toHaveBeenCalledTimes(1)
    expect(startWhisperSpy).toHaveBeenLastCalledWith(tinyDl.getModelPath())

    // Deleting active tiny.en stops WhisperRunner and clears activeModelId
    const delActive = await svc.deleteLocalModel('tiny.en')
    expect(delActive.ok).toBe(true)
    expect(stopWhisperSpy).toHaveBeenCalledTimes(2)
    expect(tinyDl.isDownloaded()).toBe(false)
    expect(svc.getActiveModelId()).toBeNull()

    // shutdown() cancels active Whisper download and stops WhisperRunner
    let rejectDownload: ((err: Error) => void) | null = null
    vi.spyOn(baseDl, 'download').mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectDownload = reject
        })
    )
    vi.spyOn(baseDl, 'isDownloading').mockReturnValue(true)
    const cancelSpy = vi.spyOn(baseDl, 'cancel').mockImplementation(() => {
      rejectDownload?.(new Error('Download cancelled'))
      return true
    })
    await svc.startLocalModelDownload('base.en')
    whisperRunning = true
    await svc.shutdown()
    await svc.waitForDownload('base.en')
    expect(cancelSpy).toHaveBeenCalledTimes(1)
    expect(stopWhisperSpy).toHaveBeenCalledTimes(3)
  })
})

describe('SpeechService Deepgram keys, transcription, disconnection, and IPC', () => {
  it('stores manual Deepgram keys in separate model slots and supports reuseSavedDeepgramKey', async () => {
    const fetchMock = vi.fn<SpeechFetchLike>(async (url) => {
      if (url.endsWith('/v1/projects')) {
        return jsonResponse({ projects: [{ project_id: 'p1' }] })
      }
      return jsonResponse({
        results: { channels: [{ alternatives: [{ transcript: 'deepgram transcript' }] }] }
      })
    })
    const h = makeHarness({ fetch: fetchMock })
    h.setDaemonRunning(true)

    const statuses: SpeechProviderStatus[] = []
    h.service.onStatusChange((status) => statuses.push(status))

    expect(
      await h.service.saveDeepgramKey({ modelId: 'nova-2-deepgram', apiKey: '   ' })
    ).toMatchObject({ ok: false, error: 'Deepgram API key is required.' })

    h.keyStore.setKey('speech:custom-server', 'custom_secret')
    expect(
      await h.service.saveDeepgramKey({
        modelId: 'nova-2-deepgram',
        reuseSavedDeepgramKey: true
      })
    ).toMatchObject({ ok: false, error: 'No saved Deepgram API key found.' })

    const saveNova2 = await h.service.saveDeepgramKey({
      modelId: 'nova-2-deepgram',
      apiKey: '  dg_nova2_11112222  '
    })
    expect(saveNova2.ok).toBe(true)
    expect(h.keyStore.getKey('speech:nova-2-deepgram')).toBe('dg_nova2_11112222')
    expect(h.keyStore.getKey('speech:nova-3-deepgram')).toBeNull()
    expect(h.service.getActiveModelId()).toBe('nova-2-deepgram')
    expect(h.service.isReady()).toBe(true)
    expect(h.stopDaemonSpy).toHaveBeenCalledTimes(1)
    expect(saveNova2.status.deepgramNova2).toEqual({
      configured: true,
      maskedKey: 'dg_n••••2222'
    })
    expect(saveNova2.status.deepgramNova3).toEqual({
      configured: false,
      maskedKey: null
    })
    expect(saveNova2.status.hasReusableDeepgramKey).toBe(true)

    const reuseNova3 = await h.service.saveDeepgramKey({
      modelId: 'nova-3-deepgram',
      reuseSavedDeepgramKey: true,
      activate: false
    })
    expect(reuseNova3.ok).toBe(true)
    expect(h.keyStore.getKey('speech:nova-3-deepgram')).toBe('dg_nova2_11112222')
    expect(h.service.getActiveModelId()).toBe('nova-2-deepgram')
    expect(statuses.length).toBeGreaterThanOrEqual(2)
  })

  it('does not save Deepgram key or change activeModelId when verification fails', async () => {
    const fetchMock = vi.fn<SpeechFetchLike>()
    const h = makeHarness({ fetch: fetchMock })
    installFakeParakeetModel(h.downloader)
    await h.service.selectModel('parakeet-tdt-0.6b-v2')

    fetchMock.mockResolvedValueOnce(jsonResponse({ err_msg: 'Invalid credentials.' }, 401))
    const invalidRes = await h.service.saveDeepgramKey({
      modelId: 'nova-3-deepgram',
      apiKey: 'dg_bad_401'
    })
    expect(invalidRes.ok).toBe(false)
    expect(invalidRes.error).toMatch(/Invalid Deepgram API key/i)
    expect(h.keyStore.getKey('speech:nova-3-deepgram')).toBeNull()
    expect(h.service.getActiveModelId()).toBe('parakeet-tdt-0.6b-v2')
  })

  it('transcribes via Deepgram with spellingEntries vocabulary and disconnects cleanly', async () => {
    let seenUrl = ''
    const fetchMock = vi.fn<SpeechFetchLike>(async (url) => {
      if (url.endsWith('/v1/projects')) {
        return jsonResponse({ projects: [] })
      }
      seenUrl = url
      return jsonResponse({
        results: { channels: [{ alternatives: [{ transcript: 'Hello Kestrel' }] }] }
      })
    })
    const h = makeHarness({ fetch: fetchMock })
    h.settingsStore.save({
      dictation: normalizeDictationSettings({
        spellingEntries: [{ id: '1', text: 'Kestrel' }]
      })
    })

    await h.service.saveDeepgramKey({
      modelId: 'nova-3-deepgram',
      apiKey: 'dg_live_transcribe'
    })

    const transcriber = h.service.createLiveTranscriber()
    const tone = new Float32Array(16_000)
    for (let i = 0; i < tone.length; i += 1) {
      tone[i] = i % 2 === 0 ? 0.25 : -0.25
    }
    const turn = transcriber.startTurn()
    turn.push(tone, 16_000)
    await expect(turn.finish()).resolves.toMatchObject({
      text: 'Hello Kestrel',
      provider: 'nova-3-deepgram'
    })

    const parsed = new URL(seenUrl)
    expect(parsed.searchParams.get('model')).toBe('nova-3')
    expect(parsed.searchParams.get('language')).toBe('en')
    expect(parsed.searchParams.getAll('keyterm')).toEqual(['Kestrel'])

    const disconnected = await h.service.disconnectProvider({ modelId: 'nova-3-deepgram' })
    expect(disconnected.ok).toBe(true)
    expect(h.keyStore.getKey('speech:nova-3-deepgram')).toBeNull()
    expect(h.service.getActiveModelId()).toBeNull()
    expect(disconnected.status.deepgramNova3.configured).toBe(false)
  })

  it('validates payloads and modelIds for speechSaveDeepgramKey IPC', async () => {
    const h = makeHarness()
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const ipcMain = {
      handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, listener)
      }
    }

    const unsubscribe = registerSpeechIpc(ipcMain, h.service, () => [])
    const saveDeepgramHandler = handlers.get(IPC.speechSaveDeepgramKey)!
    expect(saveDeepgramHandler).toBeTypeOf('function')

    expect(await saveDeepgramHandler(null, null)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/invalid|model/i)
    })
    expect(
      await saveDeepgramHandler(null, { modelId: 'whisper-large-v3-groq', apiKey: 'dg_wrong' })
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/unsupported|invalid|model/i)
    })

    unsubscribe()
  })
})

describe('SpeechService unified cloud BYOK providers (Sarvam, OpenAI, Gemini, OpenRouter)', () => {
  it('populates getStatus().cloud for all 8 cloud models, supports saveCloudKey + reuseSavedKey + disconnect', async () => {
    const fetchMock = vi.fn<SpeechFetchLike>(async (url) => {
      if (url === 'https://api.sarvam.ai/v1/chat/completions') {
        return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
      }
      if (url === 'https://api.openai.com/v1/models') {
        return jsonResponse({ data: [{ id: 'gpt-transcribe' }] })
      }
      if (url === 'https://generativelanguage.googleapis.com/v1beta/models') {
        return jsonResponse({ models: [] })
      }
      if (url === 'https://openrouter.ai/api/v1/key') {
        return jsonResponse({ data: { label: 'key' } })
      }
      if (url.startsWith('https://openrouter.ai/api/v1/models')) {
        return jsonResponse({
          data: [
            { id: 'microsoft/mai-transcribe-2', name: 'MicrosoftAI: MAI-Transcribe 2' },
            { id: 'openai/whisper-large-v3', name: 'OpenAI: Whisper Large V3' }
          ]
        })
      }
      return jsonResponse({ text: '' })
    })
    const h = makeHarness({ fetch: fetchMock })

    // Initial cloud map has all 8 models unconfigured and hasReusableKey false
    const initial = h.service.getStatus()
    expect(Object.keys(initial.cloud).sort()).toEqual([
      'gemini-transcribe',
      'nova-2-deepgram',
      'nova-3-deepgram',
      'openai-transcribe',
      'openrouter-transcribe',
      'saaras-v3-sarvam',
      'whisper-large-v3-groq',
      'whisper-large-v3-turbo-groq'
    ])
    expect(initial.cloud['openrouter-transcribe']).toEqual({
      configured: false,
      maskedKey: null,
      hasReusableKey: false,
      model: 'microsoft/mai-transcribe-2'
    })

    // Seed language:sarvam key -> status reports hasReusableKey=true for saaras-v3-sarvam
    h.keyStore.setKey('language:sarvam', 'sarvam_from_llm_1234')
    expect(h.service.getStatus().cloud['saaras-v3-sarvam'].hasReusableKey).toBe(true)

    const reuseSarvam = await h.service.saveCloudKey({
      modelId: 'saaras-v3-sarvam',
      reuseSavedKey: true
    })
    expect(reuseSarvam.ok).toBe(true)
    expect(h.keyStore.getKey('speech:saaras-v3-sarvam')).toBe('sarvam_from_llm_1234')
    expect(h.service.getActiveModelId()).toBe('saaras-v3-sarvam')
    expect(h.service.isReady()).toBe(true)
    expect(reuseSarvam.status.cloud['saaras-v3-sarvam']).toMatchObject({
      configured: true,
      maskedKey: 'sarv••••1234',
      model: 'saaras:v4'
    })

    // Save OpenAI, Gemini, and OpenRouter (with custom model override)
    const saveOpenAi = await h.service.saveCloudKey({
      modelId: 'openai-transcribe',
      apiKey: 'sk-openai-test-5678',
      activate: false
    })
    expect(saveOpenAi.ok).toBe(true)
    expect(h.service.getActiveModelId()).toBe('saaras-v3-sarvam')

    const saveGemini = await h.service.saveCloudKey({
      modelId: 'gemini-transcribe',
      apiKey: 'AIzaGeminiTest9999',
      activate: false
    })
    expect(saveGemini.ok).toBe(true)

    const saveOpenRouter = await h.service.saveCloudKey({
      modelId: 'openrouter-transcribe',
      apiKey: 'sk-or-test-0001',
      model: 'openai/whisper-large-v3',
      activate: true
    })
    expect(saveOpenRouter.ok).toBe(true)
    expect(h.service.getActiveModelId()).toBe('openrouter-transcribe')
    expect(saveOpenRouter.status.cloud['openrouter-transcribe']).toMatchObject({
      configured: true,
      maskedKey: 'sk-o••••0001',
      model: 'openai/whisper-large-v3'
    })
    expect(h.settingsStore.load().speech.cloud?.['openrouter-transcribe']?.model).toBe(
      'openai/whisper-large-v3'
    )

    // Changing OpenRouter model while already configured keeps existing key without re-entry
    const updateOpenRouterModel = await h.service.saveCloudKey({
      modelId: 'openrouter-transcribe',
      model: 'microsoft/mai-transcribe-2',
      activate: true
    })
    expect(updateOpenRouterModel.ok).toBe(true)
    expect(h.keyStore.getKey('speech:openrouter-transcribe')).toBe('sk-or-test-0001')
    expect(updateOpenRouterModel.status.cloud['openrouter-transcribe']).toMatchObject({
      configured: true,
      maskedKey: 'sk-o••••0001',
      model: 'microsoft/mai-transcribe-2'
    })
    expect(h.settingsStore.load().speech.cloud?.['openrouter-transcribe']?.model).toBe(
      'microsoft/mai-transcribe-2'
    )

    // Disconnect OpenRouter with fallback to Sarvam
    const disc = await h.service.disconnectProvider({
      modelId: 'openrouter-transcribe',
      fallbackModelId: 'saaras-v3-sarvam'
    })
    expect(disc.ok).toBe(true)
    expect(h.keyStore.getKey('speech:openrouter-transcribe')).toBeNull()
    expect(h.service.getActiveModelId()).toBe('saaras-v3-sarvam')
    expect(disc.status.cloud['openrouter-transcribe'].configured).toBe(false)
    expect(disc.status.cloud['openrouter-transcribe'].model).toBe('microsoft/mai-transcribe-2')
  })

  it('routes live audio turns to Sarvam, OpenAI, Gemini, and OpenRouter with spelling vocabulary', async () => {
    const requests: Array<{ url: string; body: unknown }> = []
    const fetchMock = vi.fn<SpeechFetchLike>(async (url, init) => {
      if (url === 'https://api.sarvam.ai/v1/chat/completions') {
        return jsonResponse({ choices: [{ message: { content: 'OK' } }] })
      }
      if (url === 'https://api.openai.com/v1/models') {
        return jsonResponse({ data: [] })
      }
      if (url === 'https://generativelanguage.googleapis.com/v1beta/models') {
        return jsonResponse({ models: [] })
      }
      if (url === 'https://openrouter.ai/api/v1/key') {
        return jsonResponse({ data: {} })
      }
      if (url.startsWith('https://openrouter.ai/api/v1/models')) {
        return jsonResponse({
          data: [{ id: 'microsoft/mai-transcribe-2', name: 'MicrosoftAI: MAI-Transcribe 2' }]
        })
      }
      if (url === 'https://api.sarvam.ai/speech-to-text') {
        requests.push({ url, body: (init?.body as FormData).get('keyterms') })
        return jsonResponse({ transcript: 'sarvam hello' })
      }
      if (url === 'https://api.openai.com/v1/audio/transcriptions') {
        requests.push({ url, body: (init?.body as FormData).getAll('keywords[]') })
        return jsonResponse({ text: 'openai hello' })
      }
      if (url === 'https://generativelanguage.googleapis.com/v1beta/interactions') {
        requests.push({ url, body: JSON.parse(String(init?.body ?? '{}')) })
        return jsonResponse({ steps: [{ content: [{ text: 'gemini hello' }] }] })
      }
      if (url === 'https://openrouter.ai/api/v1/audio/transcriptions') {
        requests.push({ url, body: JSON.parse(String(init?.body ?? '{}')) })
        return jsonResponse({ text: 'openrouter hello' })
      }
      return jsonResponse({})
    })

    const h = makeHarness({ fetch: fetchMock })
    h.settingsStore.save({
      dictation: normalizeDictationSettings({
        spellingEntries: [{ id: '1', text: 'Kestrel' }]
      })
    })

    const tone = new Float32Array(16_000)
    for (let i = 0; i < tone.length; i += 1) {
      tone[i] = i % 2 === 0 ? 0.25 : -0.25
    }
    const transcriber = h.service.createLiveTranscriber()

    await h.service.saveCloudKey({ modelId: 'saaras-v3-sarvam', apiKey: 'sarvam_k' })
    const tSarvam = transcriber.startTurn()
    tSarvam.push(tone, 16_000)
    await expect(tSarvam.finish()).resolves.toMatchObject({
      text: 'sarvam hello',
      provider: 'saaras-v3-sarvam'
    })

    await h.service.saveCloudKey({ modelId: 'openai-transcribe', apiKey: 'openai_k' })
    const tOpenai = transcriber.startTurn()
    tOpenai.push(tone, 16_000)
    await expect(tOpenai.finish()).resolves.toMatchObject({
      text: 'openai hello',
      provider: 'openai-transcribe'
    })

    await h.service.saveCloudKey({ modelId: 'gemini-transcribe', apiKey: 'gemini_k' })
    const tGemini = transcriber.startTurn()
    tGemini.push(tone, 16_000)
    await expect(tGemini.finish()).resolves.toMatchObject({
      text: 'gemini hello',
      provider: 'gemini-transcribe'
    })

    await h.service.saveCloudKey({
      modelId: 'openrouter-transcribe',
      apiKey: 'openrouter_k',
      model: 'microsoft/mai-transcribe-2'
    })
    const tOpenRouter = transcriber.startTurn()
    tOpenRouter.push(tone, 16_000)
    await expect(tOpenRouter.finish()).resolves.toMatchObject({
      text: 'openrouter hello',
      provider: 'openrouter-transcribe'
    })

    expect(requests.map((r) => r.url)).toEqual([
      'https://api.sarvam.ai/speech-to-text',
      'https://api.openai.com/v1/audio/transcriptions',
      'https://generativelanguage.googleapis.com/v1beta/interactions',
      'https://openrouter.ai/api/v1/audio/transcriptions'
    ])
    expect(requests[0].body).toBe(JSON.stringify(['Kestrel']))
    expect(requests[1].body).toEqual(['Kestrel'])
    expect(
      (requests[2].body as { generation_config: { transcription_config: { custom_vocabulary: string[] } } })
        .generation_config.transcription_config.custom_vocabulary
    ).toEqual(['Kestrel'])
    expect(
      (requests[3].body as { provider: { options: { azure: { phraseList: { phrases: string[] } } } } })
        .provider.options.azure.phraseList.phrases
    ).toEqual(['Kestrel'])
  })

  it('registers speechSaveCloudKey and speechFetchOpenRouterModels IPC handlers', async () => {
    const fetchMock = vi.fn<SpeechFetchLike>(async (url) => {
      if (url.startsWith('https://openrouter.ai/api/v1/models')) {
        return jsonResponse({
          data: [{ id: 'microsoft/mai-transcribe-2', name: 'MicrosoftAI: MAI-Transcribe 2' }]
        })
      }
      if (url === 'https://api.openai.com/v1/models') {
        return jsonResponse({ data: [] })
      }
      return jsonResponse({})
    })
    const h = makeHarness({ fetch: fetchMock })
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>()
    const ipcMain = {
      handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, listener)
      }
    }

    const unsubscribe = registerSpeechIpc(ipcMain, h.service, () => [])
    const saveCloudHandler = handlers.get(IPC.speechSaveCloudKey)!
    const fetchOrModelsHandler = handlers.get(IPC.speechFetchOpenRouterModels)!
    expect(saveCloudHandler).toBeTypeOf('function')
    expect(fetchOrModelsHandler).toBeTypeOf('function')

    expect(await saveCloudHandler(null, null)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/invalid|model/i)
    })
    expect(
      await saveCloudHandler(null, { modelId: 'custom-server', apiKey: 'bad' })
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/unsupported|invalid|model/i)
    })

    const saved = await saveCloudHandler(null, {
      modelId: 'openai-transcribe',
      apiKey: 'sk-ipc-openai-1234'
    })
    expect(saved).toMatchObject({ ok: true })
    expect(h.keyStore.getKey('speech:openai-transcribe')).toBe('sk-ipc-openai-1234')

    const models = await fetchOrModelsHandler(null, true)
    expect(models).toEqual([
      { value: 'microsoft/mai-transcribe-2', label: 'MicrosoftAI: MAI-Transcribe 2' }
    ])

    unsubscribe()
  })
})
