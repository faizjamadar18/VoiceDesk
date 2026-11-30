import { EventEmitter } from 'node:events'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodePcm16, encodeWav } from '../pcm'
import {
  computeWhisperThreadCount,
  resolveWhisperBinaryPaths,
  WHISPER_VCREDIST_ERROR,
  WhisperRunner,
  WhisperServerDaemon,
  type SpawnedWhisperProcessLike
} from './whisper-daemon'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

function makeTestWav(durationSeconds = 1): Uint8Array {
  const sampleCount = Math.max(160, Math.round(16_000 * durationSeconds))
  return encodeWav(encodePcm16(new Float32Array(sampleCount)), 16_000, 1)
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

class FakeChildProcess extends EventEmitter implements SpawnedWhisperProcessLike {
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  killed = false
  killSignals: Array<NodeJS.Signals | undefined> = []

  kill(signal?: NodeJS.Signals): boolean {
    this.killed = true
    this.killSignals.push(signal)
    return true
  }
}

describe('resolveWhisperBinaryPaths & thread calculation', () => {
  it('resolves unpackaged and packaged whisper binary and VAD model paths', () => {
    const serverExe = process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server'
    const cliExe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'

    const dev = resolveWhisperBinaryPaths({
      isPackaged: false,
      appPath: 'C:\\repo\\apps\\desktop',
      resourcesPath: 'C:\\ignored'
    })
    expect(dev).toEqual({
      libPath: join('C:\\repo\\apps\\desktop', 'resources', 'binaries', 'whisper'),
      serverPath: join('C:\\repo\\apps\\desktop', 'resources', 'binaries', 'whisper', serverExe),
      cliPath: join('C:\\repo\\apps\\desktop', 'resources', 'binaries', 'whisper', cliExe),
      vadModelPath: join('C:\\repo\\apps\\desktop', 'resources', 'models', 'ggml-silero-v5.1.2.bin')
    })

    const prod = resolveWhisperBinaryPaths({
      isPackaged: true,
      appPath: 'C:\\ignored',
      resourcesPath: 'C:\\app\\resources'
    })
    expect(prod).toEqual({
      libPath: join('C:\\app\\resources', 'binaries', 'whisper'),
      serverPath: join('C:\\app\\resources', 'binaries', 'whisper', serverExe),
      cliPath: join('C:\\app\\resources', 'binaries', 'whisper', cliExe),
      vadModelPath: join('C:\\app\\resources', 'models', 'ggml-silero-v5.1.2.bin')
    })
  })

  it('computes threads clamped between 4 and 8 at 66% of CPU count', () => {
    expect(computeWhisperThreadCount(2)).toBe(4)
    expect(computeWhisperThreadCount(8)).toBe(5)
    expect(computeWhisperThreadCount(16)).toBe(8)
  })
})

describe('WhisperServerDaemon', () => {
  it('spawns whisper-server with exact Vowen flags (with VAD when present), polls health, and transcribes', async () => {
    const dir = makeTempDir('kestrel-whisper-srv-')
    const serverPath = join(dir, 'whisper-server.exe')
    const modelPath = join(dir, 'ggml-small.en.bin')
    const vadModelPath = join(dir, 'ggml-silero-v5.1.2.bin')
    writeFileSync(serverPath, 'exe')
    writeFileSync(modelPath, 'model')
    writeFileSync(vadModelPath, 'vad')

    const spawned: Array<{ cmd: string; args: string[]; env: NodeJS.ProcessEnv; proc: FakeChildProcess }> = []
    const fetchCalls: Array<{ url: string; init?: RequestInit }> = []
    let healthCount = 0

    const daemon = new WhisperServerDaemon({
      spawn: (cmd, args, opts) => {
        const proc = new FakeChildProcess()
        spawned.push({ cmd, args, env: opts.env ?? {}, proc })
        return proc
      },
      allocatePort: async () => 45678,
      healthIntervalMs: 5,
      startupTimeoutMs: 500,
      fetch: async (url, init) => {
        fetchCalls.push({ url, init })
        if (url === 'http://127.0.0.1:45678/') {
          healthCount += 1
          if (healthCount < 2) {
            throw new Error('ECONNREFUSED')
          }
          return new Response('ok', { status: 200 })
        }
        const form = init?.body as FormData
        expect(form.get('language')).toBe('en')
        expect(form.get('translate')).toBe('false')
        expect(form.get('temperature')).toBe('0')
        expect(form.get('temperature_inc')).toBe('0.2')
        expect(form.get('response_format')).toBe('json')
        expect(form.get('token_timestamps')).toBe('false')
        expect(form.get('no_context')).toBe('true')
        expect(form.get('prompt')).toBe('Kestrel glossary')
        const file = form.get('file') as File
        expect(file.name).toBe('audio.wav')
        return new Response(JSON.stringify({ text: '  >> [BLANK_AUDIO] Hello   Kestrel!  ' }), {
          status: 200,
          headers: { 'content-type': 'application/json' }
        })
      }
    })

    await daemon.start({ serverPath, modelPath, libPath: dir, vadModelPath })
    expect(daemon.isReady()).toBe(true)
    expect(spawned).toHaveLength(1)
    expect(spawned[0].cmd).toBe(serverPath)
    expect(spawned[0].env.PATH?.startsWith(`${dir}${delimiter}`)).toBe(true)

    const expectedThreads = computeWhisperThreadCount()
    expect(spawned[0].args).toEqual([
      '-m',
      modelPath,
      '--host',
      '127.0.0.1',
      '--port',
      '45678',
      '-t',
      String(expectedThreads),
      '-sns',
      '-nth',
      '0.75',
      '--vad',
      '-vm',
      vadModelPath,
      '-vt',
      '0.50',
      '-vspd',
      '250',
      '-vsd',
      '100',
      '-vp',
      '30',
      '-vo',
      '0.1'
    ])

    const text = await daemon.transcribe(makeTestWav(1), {
      modelId: 'small.en',
      prompt: 'Kestrel glossary'
    })
    expect(text).toBe('Hello Kestrel!')
    expect(fetchCalls.some((c) => c.url === 'http://127.0.0.1:45678/inference')).toBe(true)

    const stopP = daemon.stop()
    spawned[0].proc.emit('close', 0, null)
    await stopP
    expect(daemon.isRunning()).toBe(false)
  })

  it('omits VAD flags when vadModelPath is missing and omits prompt for tiny.en/base.en', async () => {
    const dir = makeTempDir('kestrel-whisper-novad-')
    const serverPath = join(dir, 'whisper-server.exe')
    const modelPath = join(dir, 'ggml-base.en.bin')
    writeFileSync(serverPath, 'exe')
    writeFileSync(modelPath, 'model')

    const spawnedArgs: string[][] = []
    let seenPrompt: FormDataEntryValue | null = 'unset'

    const daemon = new WhisperServerDaemon({
      spawn: (_cmd, args) => {
        spawnedArgs.push(args)
        return new FakeChildProcess()
      },
      allocatePort: async () => 45679,
      healthIntervalMs: 5,
      fetch: async (url, init) => {
        if (url.endsWith('/')) return new Response('ok', { status: 200 })
        const form = init?.body as FormData
        seenPrompt = form.get('prompt')
        return new Response(JSON.stringify({ text: 'Thank you.' }), { status: 200 })
      }
    })

    await daemon.start({
      serverPath,
      modelPath,
      libPath: dir,
      vadModelPath: join(dir, 'missing-silero.bin')
    })

    expect(spawnedArgs[0]).not.toContain('--vad')
    const cleaned = await daemon.transcribe(makeTestWav(1), {
      modelId: 'base.en',
      prompt: 'Should not be sent'
    })
    expect(seenPrompt).toBeNull()
    expect(cleaned).toBe('')
  })

  it('serializes concurrent transcribe calls and retries repetitive output once at temperature 0.4', async () => {
    const dir = makeTempDir('kestrel-whisper-queue-')
    const serverPath = join(dir, 'whisper-server.exe')
    const modelPath = join(dir, 'ggml-tiny.en.bin')
    writeFileSync(serverPath, 'exe')
    writeFileSync(modelPath, 'model')

    let inFlight = 0
    let maxConcurrent = 0
    const temperatures: string[] = []

    const daemon = new WhisperServerDaemon({
      spawn: () => new FakeChildProcess(),
      allocatePort: async () => 45680,
      healthIntervalMs: 5,
      fetch: async (url, init) => {
        if (url.endsWith('/')) return new Response('ok', { status: 200 })
        inFlight += 1
        maxConcurrent = Math.max(maxConcurrent, inFlight)
        await new Promise((r) => setTimeout(r, 15))
        const form = init?.body as FormData
        const temp = String(form.get('temperature'))
        temperatures.push(temp)
        inFlight -= 1
        if (temp === '0') {
          return new Response(JSON.stringify({ text: 'you you you you you you you you' }), {
            status: 200
          })
        }
        return new Response(JSON.stringify({ text: 'Clean retry transcript' }), { status: 200 })
      }
    })

    await daemon.start({ serverPath, modelPath, libPath: dir })

    const [r1, r2] = await Promise.all([
      daemon.transcribe(makeTestWav(2), { modelId: 'tiny.en' }),
      daemon.transcribe(makeTestWav(2), { modelId: 'tiny.en' })
    ])

    expect(maxConcurrent).toBe(1)
    expect(r1).toBe('Clean retry transcript')
    expect(r2).toBe('Clean retry transcript')
    expect(temperatures).toEqual(['0', '0.4', '0', '0.4'])
  })

  it('restarts and retries once on connection drop, and computes dynamic timeout from WAV duration', async () => {
    const dir = makeTempDir('kestrel-whisper-drop-')
    const serverPath = join(dir, 'whisper-server.exe')
    const modelPath = join(dir, 'ggml-base.en.bin')
    writeFileSync(serverPath, 'exe')
    writeFileSync(modelPath, 'model')

    let spawnCount = 0
    const procs: FakeChildProcess[] = []
    let inferenceAttempts = 0
    let observedSignal: AbortSignal | null | undefined

    const daemon = new WhisperServerDaemon({
      spawn: () => {
        spawnCount += 1
        const proc = new FakeChildProcess()
        procs.push(proc)
        return proc
      },
      allocatePort: async () => 45681 + spawnCount,
      healthIntervalMs: 5,
      fetch: async (url, init) => {
        if (url.endsWith('/')) return new Response('ok', { status: 200 })
        observedSignal = init?.signal
        inferenceAttempts += 1
        if (inferenceAttempts === 1) {
          const err = new Error('fetch failed') as Error & { cause?: { code?: string } }
          err.cause = { code: 'ECONNRESET' }
          throw err
        }
        return new Response(JSON.stringify({ text: 'Recovered after drop' }), { status: 200 })
      }
    })

    await daemon.start({ serverPath, modelPath, libPath: dir })
    const result = await daemon.transcribe(makeTestWav(5), { modelId: 'base.en' })

    expect(result).toBe('Recovered after drop')
    expect(spawnCount).toBe(2)
    expect(inferenceAttempts).toBe(2)
    expect(observedSignal).toBeDefined()
    // 5s WAV -> Math.ceil(180_000 + 8_000 * 5) = 220_000ms
    expect(daemon.computeTimeoutMs(makeTestWav(5))).toBe(220_000)
  })

  it('auto-restarts up to 3 times on unexpected crash and surfaces VC++ error on 0xC0000135', async () => {
    vi.useFakeTimers()
    const dir = makeTempDir('kestrel-whisper-crash-')
    const serverPath = join(dir, 'whisper-server.exe')
    const modelPath = join(dir, 'ggml-tiny.en.bin')
    writeFileSync(serverPath, 'exe')
    writeFileSync(modelPath, 'model')

    const procs: FakeChildProcess[] = []
    const daemon = new WhisperServerDaemon({
      spawn: () => {
        const proc = new FakeChildProcess()
        procs.push(proc)
        return proc
      },
      allocatePort: async () => 45690,
      healthIntervalMs: 10,
      fetch: async () => {
        if (procs.length === 1) {
          return new Response('ok', { status: 200 })
        }
        throw new Error('ECONNREFUSED')
      }
    })

    const fatals: Error[] = []
    daemon.on('fatal', (err: Error) => fatals.push(err))

    const startP = daemon.start({ serverPath, modelPath, libPath: dir })
    await vi.advanceTimersByTimeAsync(20)
    await startP

    // Crash 1..3 trigger restarts; Crash 4 triggers fatal
    procs[0].emit('close', 1, null)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(procs).toHaveLength(2)

    procs[1].emit('close', 1, null)
    await vi.advanceTimersByTimeAsync(2_500)
    expect(procs).toHaveLength(3)

    procs[2].emit('close', 1, null)
    await vi.advanceTimersByTimeAsync(4_500)
    expect(procs).toHaveLength(4)

    procs[3].emit('close', 1, null)
    expect(daemon.isFatal()).toBe(true)
    expect(fatals).toHaveLength(1)

    // 0xC0000135 during startup surfaces friendly VC++ error
    vi.useRealTimers()
    const vcProcs: FakeChildProcess[] = []
    const vcDaemon = new WhisperServerDaemon({
      spawn: () => {
        const p = new FakeChildProcess()
        vcProcs.push(p)
        queueMicrotask(() => p.emit('close', 0xc0000135, null))
        return p
      },
      allocatePort: async () => 45699,
      healthIntervalMs: 5,
      fetch: async () => {
        throw new Error('ECONNREFUSED')
      }
    })

    await expect(vcDaemon.start({ serverPath, modelPath, libPath: dir })).rejects.toThrow(
      WHISPER_VCREDIST_ERROR
    )
  })
})

describe('WhisperRunner model switching & whisper-cli fallback', () => {
  it('switches models by restarting daemon when modelPath changes', async () => {
    const dir = makeTempDir('kestrel-whisper-switch-')
    const serverPath = join(dir, 'whisper-server.exe')
    const cliPath = join(dir, 'whisper-cli.exe')
    const vadModelPath = join(dir, 'ggml-silero-v5.1.2.bin')
    const tinyPath = join(dir, 'ggml-tiny.en.bin')
    const mediumPath = join(dir, 'ggml-medium.en.bin')
    writeFileSync(serverPath, 'exe')
    writeFileSync(cliPath, 'cli')
    writeFileSync(vadModelPath, 'vad')
    writeFileSync(tinyPath, 'tiny')
    writeFileSync(mediumPath, 'medium')

    const spawnedModels: string[] = []
    const procs: FakeChildProcess[] = []
    const runner = new WhisperRunner({
      binaryPaths: { libPath: dir, serverPath, cliPath, vadModelPath },
      spawn: (_cmd, args) => {
        const mIdx = args.indexOf('-m')
        if (mIdx >= 0) spawnedModels.push(args[mIdx + 1])
        const p = new FakeChildProcess()
        procs.push(p)
        return p
      },
      allocatePort: async () => 45700 + procs.length,
      healthIntervalMs: 5,
      fetch: async (url) => {
        if (url.endsWith('/')) return new Response('ok', { status: 200 })
        return new Response(JSON.stringify({ text: 'Server OK' }), { status: 200 })
      }
    })

    await runner.startDaemon(tinyPath)
    expect(runner.getActiveModelPath()).toBe(tinyPath)

    // Switching to medium.en stops previous daemon and starts new one
    const switchP = runner.transcribeWav(makeTestWav(1), {
      modelId: 'medium.en',
      modelPath: mediumPath
    })
    await new Promise((r) => setTimeout(r, 10))
    procs[0].emit('close', 0, null)
    const text = await switchP

    expect(text).toBe('Server OK')
    expect(runner.getActiveModelPath()).toBe(mediumPath)
    expect(spawnedModels).toEqual([tinyPath, mediumPath])
  })

  it('falls back to one-shot whisper-cli with exact flags when server start fails', async () => {
    const dir = makeTempDir('kestrel-whisper-cli-')
    const serverPath = join(dir, 'whisper-server.exe')
    const cliPath = join(dir, 'whisper-cli.exe')
    const vadModelPath = join(dir, 'ggml-silero-v5.1.2.bin')
    const modelPath = join(dir, 'ggml-medium.en.bin')
    writeFileSync(serverPath, 'exe')
    writeFileSync(cliPath, 'cli')
    writeFileSync(vadModelPath, 'vad')
    writeFileSync(modelPath, 'model')

    const calls: Array<{ cmd: string; args: string[] }> = []
    let createdTempPath = ''

    const runner = new WhisperRunner({
      binaryPaths: { libPath: dir, serverPath, cliPath, vadModelPath },
      tmpdir: () => dir,
      spawn: (cmd, args) => {
        calls.push({ cmd, args })
        const proc = new FakeChildProcess()
        if (cmd === serverPath) {
          queueMicrotask(() => proc.emit('close', 1, null))
        } else {
          const fIdx = args.indexOf('-f')
          createdTempPath = fIdx >= 0 ? args[fIdx + 1] : ''
          expect(existsSync(createdTempPath)).toBe(true)
          queueMicrotask(() => {
            proc.stdout.write('  >> [Music] One shot fallback works  \n')
            proc.emit('close', 0, null)
          })
        }
        return proc
      },
      allocatePort: async () => 45710,
      healthIntervalMs: 5,
      fetch: async () => {
        throw new Error('ECONNREFUSED')
      }
    })

    const text = await runner.transcribeWav(makeTestWav(1), {
      modelId: 'medium.en',
      modelPath,
      prompt: 'Custom prompt'
    })

    expect(text).toBe('One shot fallback works')
    expect(calls).toHaveLength(2)
    expect(calls[1].cmd).toBe(cliPath)
    const threads = computeWhisperThreadCount()
    expect(calls[1].args).toEqual([
      '-m',
      modelPath,
      '-f',
      createdTempPath,
      '-l',
      'en',
      '--prompt',
      'Custom prompt',
      '--vad',
      '-vm',
      vadModelPath,
      '--vad-threshold',
      '0.50',
      '--vad-min-speech-duration-ms',
      '250',
      '--vad-min-silence-duration-ms',
      '100',
      '--vad-speech-pad-ms',
      '30',
      '--vad-samples-overlap',
      '0.1',
      '-t',
      String(threads),
      '-p',
      '1',
      '--temperature',
      '0.2',
      '-np',
      '--split-on-word'
    ])
    expect(existsSync(createdTempPath)).toBe(false)
  })
})
