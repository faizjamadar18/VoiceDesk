import { EventEmitter } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  buildParakeetOnnxEnv,
  PARAKEET_ILLEGAL_INSTRUCTION_ERROR,
  ParakeetOnnxDaemon,
  ParakeetOnnxRunner,
  resolveParakeetBinaryPaths,
  type SpawnedProcessLike
} from './parakeet-daemon'

const tempDirs: string[] = []

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix))
  tempDirs.push(dir)
  return dir
}

afterEach(() => {
  vi.useRealTimers()
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

class FakeChildProcess extends EventEmitter implements SpawnedProcessLike {
  readonly stdinWrites: string[] = []
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  killed = false
  killSignals: Array<NodeJS.Signals | undefined> = []

  constructor() {
    super()
    this.stdin.on('data', (chunk: Buffer) => {
      this.stdinWrites.push(chunk.toString('utf8'))
    })
  }

  kill(signal?: NodeJS.Signals): boolean {
    this.killed = true
    this.killSignals.push(signal)
    return true
  }

  emitStdoutLine(obj: unknown): void {
    this.stdout.write(`${JSON.stringify(obj)}\n`)
  }
}

describe('resolveParakeetBinaryPaths & buildParakeetOnnxEnv', () => {
  it('resolves packaged and unpackaged binaries paths matching Kestrel layout', () => {
    const devPaths = resolveParakeetBinaryPaths({
      isPackaged: false,
      appPath: 'C:\\repo\\apps\\desktop',
      resourcesPath: 'C:\\ignored'
    })
    const cliName = process.platform === 'win32' ? 'parakeet-cli.exe' : 'parakeet-cli'
    expect(devPaths.libPath).toBe(join('C:\\repo\\apps\\desktop', 'resources', 'binaries'))
    expect(devPaths.parakeetCliPath).toBe(join('C:\\repo\\apps\\desktop', 'resources', 'binaries', cliName))
    expect(devPaths.onnxruntimePath).toBe(
      join('C:\\repo\\apps\\desktop', 'resources', 'binaries', 'onnxruntime.dll')
    )

    const prodPaths = resolveParakeetBinaryPaths({
      isPackaged: true,
      appPath: 'C:\\ignored',
      resourcesPath: 'C:\\app\\resources'
    })
    expect(prodPaths.libPath).toBe(join('C:\\app\\resources', 'binaries'))
    expect(prodPaths.parakeetCliPath).toBe(join('C:\\app\\resources', 'binaries', cliName))
  })

  it('prepends libPath to PATH and sets ORT_DYLIB_PATH when onnxruntime.dll exists', () => {
    const dir = makeTempDir('kestrel-bin-')
    const dll = join(dir, 'onnxruntime.dll')
    writeFileSync(dll, 'dll')

    const env = buildParakeetOnnxEnv(dir, { PATH: 'C:\\Windows\\System32' })
    expect(env.PATH).toBe(`${dir}${delimiter}C:\\Windows\\System32`)
    expect(env.ORT_DYLIB_PATH).toBe(dll)

    const emptyDir = makeTempDir('kestrel-bin-empty-')
    const envNoDll = buildParakeetOnnxEnv(emptyDir, { PATH: 'C:\\Windows' })
    expect(envNoDll.PATH).toBe(`${emptyDir}${delimiter}C:\\Windows`)
    expect(envNoDll.ORT_DYLIB_PATH).toBeUndefined()
  })
})

describe('ParakeetOnnxDaemon', () => {
  it('spawns --daemon, waits for ready, handles transcribeFile, ping, and shutdown', async () => {
    const dir = makeTempDir('kestrel-daemon-')
    const binPath = join(dir, 'parakeet-cli.exe')
    const dllPath = join(dir, 'onnxruntime.dll')
    const modelDir = join(dir, 'model')
    writeFileSync(binPath, 'exe')
    writeFileSync(dllPath, 'dll')
    mkdirSync(modelDir)

    const spawned: Array<{ cmd: string; args: string[]; env: NodeJS.ProcessEnv; proc: FakeChildProcess }> = []
    const daemon = new ParakeetOnnxDaemon({
      spawn: (cmd, args, options) => {
        const proc = new FakeChildProcess()
        spawned.push({ cmd, args, env: options.env ?? {}, proc })
        return proc
      }
    })

    const startPromise = daemon.start({ binaryPath: binPath, modelDir, libPath: dir })
    expect(daemon.isRunning()).toBe(true)
    expect(daemon.isReady()).toBe(false)
    expect(spawned).toHaveLength(1)
    expect(spawned[0].cmd).toBe(binPath)
    expect(spawned[0].args).toEqual([modelDir, '--daemon'])
    expect(spawned[0].env.ORT_DYLIB_PATH).toBe(dllPath)

    // Non-JSON stdout lines are ignored without throwing
    spawned[0].proc.stdout.write('loading model weights...\n')
    spawned[0].proc.emitStdoutLine({ type: 'ready' })
    await startPromise

    expect(daemon.isReady()).toBe(true)

    const pingPromise = daemon.ping()
    const pingCmd = JSON.parse(spawned[0].proc.stdinWrites[0].trim()) as { id: string; type: string }
    expect(pingCmd.type).toBe('ping')
    spawned[0].proc.emitStdoutLine({ id: pingCmd.id, type: 'pong' })
    await expect(pingPromise).resolves.toBe(true)

    const txPromise = daemon.transcribeFile('C:\\tmp\\clip.wav', {
      timestamps: false,
      cleanup: true
    })
    const txCmd = JSON.parse(spawned[0].proc.stdinWrites[1].trim()) as {
      id: string
      type: string
      filePath: string
      timestamps: boolean
      cleanup: boolean
    }
    expect(txCmd).toMatchObject({
      type: 'transcribe',
      filePath: 'C:\\tmp\\clip.wav',
      timestamps: false,
      cleanup: true
    })
    spawned[0].proc.emitStdoutLine({ id: txCmd.id, text: 'hello world' })
    await expect(txPromise).resolves.toEqual({ text: 'hello world', segments: null })

    const stopPromise = daemon.stop({ graceMs: 100 })
    const shutdownCmd = JSON.parse(spawned[0].proc.stdinWrites[2].trim()) as { type: string }
    expect(shutdownCmd).toEqual({ type: 'shutdown' })
    spawned[0].proc.emit('close', 0, null)
    await stopPromise
    expect(daemon.isRunning()).toBe(false)
  })

  it('respawns with exponential backoff up to 5 attempts after unexpected crash and emits fatal after limit', async () => {
    vi.useFakeTimers()
    const dir = makeTempDir('kestrel-respawn-')
    const binPath = join(dir, 'parakeet-cli.exe')
    const modelDir = join(dir, 'model')
    writeFileSync(binPath, 'exe')
    mkdirSync(modelDir)

    const procs: FakeChildProcess[] = []
    const daemon = new ParakeetOnnxDaemon({
      spawn: () => {
        const proc = new FakeChildProcess()
        procs.push(proc)
        return proc
      }
    })

    const respawns: Array<{ attempt: number; delayMs: number }> = []
    const fatals: Error[] = []
    daemon.on('respawning', (info: { attempt: number; delayMs: number }) => respawns.push(info))
    daemon.on('fatal', (err: Error) => fatals.push(err))

    const p = daemon.start({ binaryPath: binPath, modelDir, libPath: dir })
    procs[0].emitStdoutLine({ type: 'ready' })
    await p

    // Crash while ready -> schedules attempt 1 after 1000ms
    procs[0].emit('close', 1, null)
    expect(respawns).toEqual([{ attempt: 1, delayMs: 1000 }])

    const expectedDelays = [1_000, 2_000, 4_000, 8_000, 16_000]
    for (let i = 1; i <= 4; i += 1) {
      await vi.advanceTimersByTimeAsync(expectedDelays[i - 1])
      expect(procs).toHaveLength(i + 1)
      procs[i].emit('close', 1, null)
    }

    await vi.advanceTimersByTimeAsync(expectedDelays[4])
    expect(procs).toHaveLength(6)
    procs[5].emit('close', 1, null)

    expect(respawns).toEqual([
      { attempt: 1, delayMs: 1_000 },
      { attempt: 2, delayMs: 2_000 },
      { attempt: 3, delayMs: 4_000 },
      { attempt: 4, delayMs: 8_000 },
      { attempt: 5, delayMs: 16_000 }
    ])
    expect(daemon.isFatal()).toBe(true)
    expect(fatals).toHaveLength(1)
    expect(fatals[0].message).toContain('respawn limit exceeded')
  })

  it('surfaces clear 0xC000001D illegal instruction message if daemon exits before ready', async () => {
    const dir = makeTempDir('kestrel-avx-')
    const binPath = join(dir, 'parakeet-cli.exe')
    const modelDir = join(dir, 'model')
    writeFileSync(binPath, 'exe')
    mkdirSync(modelDir)

    const procs: FakeChildProcess[] = []
    const daemon = new ParakeetOnnxDaemon({
      spawn: () => {
        const proc = new FakeChildProcess()
        procs.push(proc)
        return proc
      }
    })

    const startPromise = daemon.start({ binaryPath: binPath, modelDir, libPath: dir })
    procs[0].emit('close', 0xc000001d, null)
    await expect(startPromise).rejects.toThrow(PARAKEET_ILLEGAL_INSTRUCTION_ERROR)
  })
})

describe('ParakeetOnnxRunner', () => {
  it('uses daemon when running and falls back to one-shot when stopped', async () => {
    const dir = makeTempDir('kestrel-runner-')
    const binPath = join(dir, 'parakeet-cli.exe')
    const modelDir = join(dir, 'model')
    writeFileSync(binPath, 'exe')
    mkdirSync(modelDir)

    const procs: FakeChildProcess[] = []
    const spawn = () => {
      const proc = new FakeChildProcess()
      procs.push(proc)
      return proc
    }
    const daemon = new ParakeetOnnxDaemon({ spawn })
    const runner = new ParakeetOnnxRunner({
      daemon,
      binaryPaths: {
        parakeetCliPath: binPath,
        onnxruntimePath: join(dir, 'onnxruntime.dll'),
        libPath: dir
      },
      spawn
    })

    // 1. One-shot fallback when daemon is stopped
    const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46])
    const oneShotPromise = runner.transcribeWav(wav, { modelDir })
    expect(procs).toHaveLength(1)
    expect(existsSync(join(tmpdir()))).toBe(true)
    procs[0].stdout.write(JSON.stringify({ text: '  one   shot\ntext  ' }))
    procs[0].emit('close', 0, null)
    await expect(oneShotPromise).resolves.toBe('one shot text')

    // 2. Daemon path when daemon is running
    const startP = daemon.start({ binaryPath: binPath, modelDir, libPath: dir })
    procs[1].emitStdoutLine({ type: 'ready' })
    await startP

    const daemonTxPromise = runner.transcribeWav(wav, { modelDir })
    await Promise.resolve()
    const cmd = JSON.parse(procs[1].stdinWrites[0].trim()) as { id: string; filePath: string }
    expect(existsSync(cmd.filePath)).toBe(true)
    procs[1].emitStdoutLine({ id: cmd.id, text: '  daemon   transcript\n' })
    await expect(daemonTxPromise).resolves.toBe('daemon transcript')
    expect(existsSync(cmd.filePath)).toBe(false)
  })

  it('surfaces 0xC000001D illegal instruction error in one-shot mode', async () => {
    const dir = makeTempDir('kestrel-oneshot-avx-')
    const binPath = join(dir, 'parakeet-cli.exe')
    const modelDir = join(dir, 'model')
    writeFileSync(binPath, 'exe')
    mkdirSync(modelDir)

    const procs: FakeChildProcess[] = []
    const daemon = new ParakeetOnnxDaemon({
      spawn: () => {
        const proc = new FakeChildProcess()
        procs.push(proc)
        return proc
      }
    })
    const runner = new ParakeetOnnxRunner({
      daemon,
      binaryPaths: {
        parakeetCliPath: binPath,
        onnxruntimePath: join(dir, 'onnxruntime.dll'),
        libPath: dir
      },
      spawn: () => {
        const proc = new FakeChildProcess()
        procs.push(proc)
        return proc
      }
    })

    const promise = runner.transcribeWav(new Uint8Array([1, 2, 3, 4]), { modelDir })
    procs[0].emit('close', -1073741795, null) // signed 32-bit representation of 0xC000001D
    await expect(promise).rejects.toThrow(PARAKEET_ILLEGAL_INSTRUCTION_ERROR)
  })
})
