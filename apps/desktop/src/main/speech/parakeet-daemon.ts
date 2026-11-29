import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { existsSync as nodeExistsSync, unlinkSync as nodeUnlinkSync, writeFileSync as nodeWriteFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir as nodeTmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { createInterface } from 'node:readline'

export const PARAKEET_ILLEGAL_INSTRUCTION_ERROR =
  'parakeet-cli crashed with an illegal instruction (0xC000001D) — this CPU is missing an instruction set the transcription engine needs.'

const STATUS_ILLEGAL_INSTRUCTION = 0xc000001d
const MAX_RESPAWN_ATTEMPTS = 5
const DEFAULT_COMMAND_TIMEOUT_MS = 300_000
const DEFAULT_READY_TIMEOUT_MS = 60_000
const DEFAULT_GRACE_MS = 2_000

export type DaemonState = 'stopped' | 'starting' | 'ready' | 'stopping'

export interface ParakeetBinaryPaths {
  parakeetCliPath: string
  onnxruntimePath: string
  libPath: string
}

export interface ParakeetPathResolveOptions {
  isPackaged?: boolean
  appPath?: string
  resourcesPath?: string
}

export interface SpawnedProcessLike extends EventEmitter {
  stdin: NodeJS.WritableStream | null
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  killed: boolean
  kill(signal?: NodeJS.Signals): boolean
}

export type SpawnLike = (
  command: string,
  args: string[],
  options: SpawnOptions
) => SpawnedProcessLike

export interface ParakeetDaemonDeps {
  spawn?: SpawnLike
  existsSync?: (path: string) => boolean
}

export interface ParakeetDaemonStartOptions {
  binaryPath: string
  modelDir: string
  libPath?: string | null
  verbose?: boolean
}

export interface ParakeetTranscribeResult {
  text: string
  segments: Array<{ start?: number; end?: number; text?: string }> | null
}

interface PendingCommand {
  resolve: (value: Record<string, unknown>) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout> | null
}

interface ElectronAppLike {
  isPackaged?: boolean
  getAppPath?: () => string
}

function loadElectronApp(): ElectronAppLike | null {
  try {
    const require = createRequire(import.meta.url)
    const electron = require('electron') as { app?: ElectronAppLike }
    return electron.app ?? null
  } catch {
    return null
  }
}

export function resolveParakeetBinaryPaths(
  options: ParakeetPathResolveOptions = {}
): ParakeetBinaryPaths {
  const app = loadElectronApp()
  const isPackaged = options.isPackaged ?? Boolean(app?.isPackaged)
  const binariesDir = isPackaged
    ? join(options.resourcesPath ?? process.resourcesPath ?? process.cwd(), 'binaries')
    : join(options.appPath ?? app?.getAppPath?.() ?? process.cwd(), 'resources', 'binaries')

  const exeName = process.platform === 'win32' ? 'parakeet-cli.exe' : 'parakeet-cli'
  return {
    parakeetCliPath: join(binariesDir, exeName),
    onnxruntimePath: join(binariesDir, 'onnxruntime.dll'),
    libPath: binariesDir
  }
}

export function buildParakeetOnnxEnv(
  libPath: string | null | undefined,
  baseEnv: NodeJS.ProcessEnv = process.env,
  existsSyncImpl: (path: string) => boolean = nodeExistsSync
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv }
  if (libPath) {
    env.PATH = `${libPath}${delimiter}${baseEnv.PATH ?? ''}`
    const dllPath = join(libPath, 'onnxruntime.dll')
    if (existsSyncImpl(dllPath)) {
      env.ORT_DYLIB_PATH = dllPath
    }
  }
  return env
}

function isIllegalInstructionCode(code: number | null): boolean {
  return typeof code === 'number' && (code >>> 0) === STATUS_ILLEGAL_INSTRUCTION
}

function formatParakeetText(result: { text?: unknown }): string {
  const raw = typeof result.text === 'string' ? result.text.trim() : ''
  return raw.replace(/\n+/g, ' ').replace(/\s+/g, ' ').trim()
}

/**
 * Long-lived `parakeet-cli --daemon` IPC client matching Vowen's `ParakeetOnnxDaemon`.
 * Communicates via newline-delimited JSON over stdin/stdout with automatic
 * exponential-backoff respawn on unexpected crashes.
 */
export class ParakeetOnnxDaemon extends EventEmitter {
  state: DaemonState = 'stopped'
  private proc: SpawnedProcessLike | null = null
  private binaryPath: string | null = null
  private modelDir: string | null = null
  private libPath: string | null = null
  private verbose = false
  private readonly pending = new Map<string, PendingCommand>()
  private reqCounter = 0
  private respawnAttempts = 0
  private fatal = false
  private respawnTimer: ReturnType<typeof setTimeout> | null = null
  private readyPromise: Promise<void> | null = null
  private readyResolve: (() => void) | null = null
  private readyReject: ((error: Error) => void) | null = null

  private readonly spawnImpl: SpawnLike
  private readonly existsSyncImpl: (path: string) => boolean

  constructor(deps: ParakeetDaemonDeps = {}) {
    super()
    this.spawnImpl = deps.spawn ?? ((cmd, args, opts) => nodeSpawn(cmd, args, opts))
    this.existsSyncImpl = deps.existsSync ?? nodeExistsSync
  }

  private nextRequestId(): string {
    this.reqCounter = (this.reqCounter + 1) >>> 0
    return `p${this.reqCounter}`
  }

  isReady(): boolean {
    return this.state === 'ready'
  }

  isRunning(): boolean {
    return this.state === 'ready' || this.state === 'starting'
  }

  isFatal(): boolean {
    return this.fatal
  }

  async waitUntilReady({ timeoutMs = DEFAULT_READY_TIMEOUT_MS }: { timeoutMs?: number } = {}): Promise<void> {
    if (this.state === 'ready') return
    if (this.state === 'stopped') throw new Error('Daemon not started')
    if (!this.readyPromise) throw new Error('Daemon has no pending ready promise')

    if (timeoutMs <= 0) return this.readyPromise

    return Promise.race([
      this.readyPromise,
      new Promise<void>((_resolve, reject) => {
        setTimeout(() => reject(new Error(`Daemon ready timeout after ${timeoutMs}ms`)), timeoutMs)
      })
    ])
  }

  start(options: ParakeetDaemonStartOptions): Promise<void> {
    if (this.state === 'ready') return Promise.resolve()
    if (this.state === 'starting' && this.readyPromise) return this.readyPromise

    this.binaryPath = options.binaryPath
    this.modelDir = options.modelDir || null
    this.libPath = options.libPath ?? null
    this.verbose = Boolean(options.verbose)

    if (!this.binaryPath || !this.existsSyncImpl(this.binaryPath)) {
      return Promise.reject(new Error(`parakeet-cli binary not found at: ${this.binaryPath}`))
    }
    if (!this.modelDir || !this.existsSyncImpl(this.modelDir)) {
      return Promise.reject(new Error(`Parakeet ONNX model dir not found: ${this.modelDir}`))
    }

    if (this.respawnTimer) {
      clearTimeout(this.respawnTimer)
      this.respawnTimer = null
    }

    this.state = 'starting'
    this.respawnAttempts = 0
    this.fatal = false
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve
      this.readyReject = reject
    })
    this.spawnDaemon()
    return this.readyPromise
  }

  async transcribeFile(
    filePath: string,
    options: { timestamps?: boolean; cleanup?: boolean; timeoutMs?: number } = {}
  ): Promise<ParakeetTranscribeResult> {
    if (!this.isReady()) throw new Error('Daemon not ready')

    const { timestamps = false, cleanup = true, timeoutMs = DEFAULT_COMMAND_TIMEOUT_MS } = options
    const { promise } = this.sendCommand(
      { type: 'transcribe', filePath, timestamps, cleanup },
      { timeoutMs }
    )
    const response = await promise
    return {
      text: typeof response.text === 'string' ? response.text : '',
      segments: Array.isArray(response.segments)
        ? (response.segments as ParakeetTranscribeResult['segments'])
        : null
    }
  }

  async ping(timeoutMs = 5_000): Promise<boolean> {
    if (!this.isReady()) throw new Error('Daemon not ready')
    const { promise } = this.sendCommand({ type: 'ping' }, { timeoutMs })
    await promise
    return true
  }

  async stop({ graceMs = DEFAULT_GRACE_MS }: { graceMs?: number } = {}): Promise<void> {
    if (this.respawnTimer) {
      clearTimeout(this.respawnTimer)
      this.respawnTimer = null
    }
    if (this.state === 'stopped') return
    this.state = 'stopping'

    const proc = this.proc
    if (!proc || proc.killed) {
      this.state = 'stopped'
      return
    }

    const exited = new Promise<void>((resolve) => {
      proc.once('close', () => resolve())
    })

    try {
      proc.stdin?.write(`${JSON.stringify({ type: 'shutdown' })}\n`)
    } catch {
      // Stdin may already be closed.
    }

    await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, graceMs))])

    try {
      if (!proc.killed) proc.kill('SIGTERM')
    } catch {
      // Ignore kill failure if process already exited.
    }

    await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 3_000))])
    this.state = 'stopped'
  }

  async shutdown(options?: { graceMs?: number }): Promise<void> {
    return this.stop(options)
  }

  private spawnDaemon(): void {
    if (!this.binaryPath || !this.modelDir) return
    const args = [this.modelDir, '--daemon']
    const proc = this.spawnImpl(this.binaryPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      env: buildParakeetOnnxEnv(this.libPath, process.env, this.existsSyncImpl)
    })
    this.proc = proc

    if (proc.stdout) {
      const rl = createInterface({ input: proc.stdout, crlfDelay: Number.POSITIVE_INFINITY })
      rl.on('line', (line) => this.onStdoutLine(line))
    }

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (this.verbose) {
        const text = chunk.toString('utf8').trim()
        if (text) console.warn('[ParakeetOnnxDaemon]', text)
      }
    })

    proc.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      if (this.proc === proc) {
        this.onProcessClose(code, signal)
      }
    })

    proc.on('error', (error: Error) => {
      if (this.proc === proc) {
        console.error('[ParakeetOnnxDaemon] Spawn error:', error)
        this.emit('spawn-error', error)
      }
    })
  }

  private onStdoutLine(line: string): void {
    if (!line.trim()) return

    let msg: Record<string, unknown>
    try {
      msg = JSON.parse(line) as Record<string, unknown>
    } catch {
      console.warn('[ParakeetOnnxDaemon] Non-JSON stdout line ignored:', line.slice(0, 200))
      return
    }

    if (typeof msg.id === 'string' && this.pending.has(msg.id)) {
      const pending = this.pending.get(msg.id)
      if (!pending) return
      this.pending.delete(msg.id)
      if (pending.timer) clearTimeout(pending.timer)
      if (msg.type === 'error') {
        const message = typeof msg.message === 'string' && msg.message ? msg.message : 'Daemon error'
        pending.reject(new Error(message))
      } else {
        pending.resolve(msg)
      }
      return
    }

    switch (msg.type) {
      case 'ready': {
        this.state = 'ready'
        this.respawnAttempts = 0
        if (this.readyResolve) {
          const resolve = this.readyResolve
          this.readyResolve = null
          this.readyReject = null
          resolve()
        }
        this.emit('ready')
        break
      }
      case 'error': {
        console.error('[ParakeetOnnxDaemon] Daemon error:', msg.message)
        this.emit('daemon-error', msg.message)
        break
      }
      default:
        break
    }
  }

  private onProcessClose(code: number | null, signal: NodeJS.Signals | null): void {
    const wasReady = this.state === 'ready'
    const wasStarting = this.state === 'starting'
    const wasStopping = this.state === 'stopping'

    const exitMessage = isIllegalInstructionCode(code)
      ? PARAKEET_ILLEGAL_INSTRUCTION_ERROR
      : `Daemon exited (code=${code})`

    for (const [, pending] of this.pending) {
      if (pending.timer) clearTimeout(pending.timer)
      pending.reject(new Error(exitMessage))
    }
    this.pending.clear()
    this.proc = null
    this.state = 'stopped'
    this.emit('exit', { code, signal })

    if (wasStarting && this.readyReject) {
      const reject = this.readyReject
      this.readyResolve = null
      this.readyReject = null
      reject(
        new Error(
          isIllegalInstructionCode(code)
            ? PARAKEET_ILLEGAL_INSTRUCTION_ERROR
            : `Daemon exited before ready (code=${code})`
        )
      )
    }

    if (!this.readyResolve && !this.readyReject) {
      this.readyPromise = null
    }

    if (!wasStopping && (wasReady || (wasStarting && this.respawnAttempts > 0))) {
      this.scheduleRespawn()
    }
  }

  private scheduleRespawn(): void {
    if (this.respawnAttempts >= MAX_RESPAWN_ATTEMPTS) {
      console.error('[ParakeetOnnxDaemon] Giving up after 5 respawn attempts')
      this.fatal = true
      this.emit('fatal', new Error('Daemon respawn limit exceeded'))
      return
    }

    this.respawnAttempts += 1
    const delayMs = Math.min(16_000, 1_000 * 2 ** (this.respawnAttempts - 1))
    this.emit('respawning', { attempt: this.respawnAttempts, delayMs })

    this.respawnTimer = setTimeout(() => {
      this.respawnTimer = null
      this.state = 'starting'
      this.readyPromise = new Promise<void>((resolve, reject) => {
        this.readyResolve = resolve
        this.readyReject = reject
      })
      this.readyPromise.catch(() => undefined)
      this.spawnDaemon()
    }, delayMs)
  }

  private sendCommand(
    command: Record<string, unknown>,
    options: { timeoutMs?: number } = {}
  ): { id: string | null; promise: Promise<Record<string, unknown>> } {
    if (!this.proc || this.proc.killed) {
      return { id: null, promise: Promise.reject(new Error('Daemon not running')) }
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_COMMAND_TIMEOUT_MS
    const id = typeof command.id === 'string' && command.id ? command.id : this.nextRequestId()
    const payload = { ...command, id }

    const promise = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer =
        timeoutMs > 0
          ? setTimeout(() => {
              this.pending.delete(id)
              reject(new Error(`Command ${String(command.type)} timed out after ${timeoutMs}ms`))
            }, timeoutMs)
          : null
      this.pending.set(id, { resolve, reject, timer })
    })

    try {
      this.proc.stdin?.write(`${JSON.stringify(payload)}\n`)
    } catch (error) {
      this.pending.delete(id)
      return {
        id,
        promise: Promise.reject(error instanceof Error ? error : new Error(String(error)))
      }
    }

    return { id, promise }
  }
}

export interface ParakeetRunnerOptions {
  daemon?: ParakeetOnnxDaemon
  binaryPaths?: ParakeetBinaryPaths
  spawn?: SpawnLike
  existsSync?: (path: string) => boolean
  writeFileSync?: (path: string, data: Uint8Array) => void
  unlinkSync?: (path: string) => void
  tmpdir?: () => string
}

/**
 * Transcribes WAV buffers using the persistent `ParakeetOnnxDaemon` when
 * running, or falls back to one-shot `parakeet-cli.exe <modelDir> <wavFile>`.
 */
export class ParakeetOnnxRunner {
  readonly daemon: ParakeetOnnxDaemon
  private readonly binaryPathsOverride?: ParakeetBinaryPaths
  private readonly spawnImpl: SpawnLike
  private readonly existsSyncImpl: (path: string) => boolean
  private readonly writeFileSyncImpl: (path: string, data: Uint8Array) => void
  private readonly unlinkSyncImpl: (path: string) => void
  private readonly tmpdirImpl: () => string

  constructor(options: ParakeetRunnerOptions = {}) {
    this.spawnImpl = options.spawn ?? ((cmd, args, opts) => nodeSpawn(cmd, args, opts))
    this.existsSyncImpl = options.existsSync ?? nodeExistsSync
    this.writeFileSyncImpl = options.writeFileSync ?? ((path, data) => nodeWriteFileSync(path, data))
    this.unlinkSyncImpl = options.unlinkSync ?? nodeUnlinkSync
    this.tmpdirImpl = options.tmpdir ?? nodeTmpdir
    this.binaryPathsOverride = options.binaryPaths
    this.daemon =
      options.daemon ??
      new ParakeetOnnxDaemon({
        spawn: this.spawnImpl,
        existsSync: this.existsSyncImpl
      })
  }

  getBinaryPaths(): ParakeetBinaryPaths {
    return this.binaryPathsOverride ?? resolveParakeetBinaryPaths()
  }

  async startDaemon(modelDir: string): Promise<void> {
    const paths = this.getBinaryPaths()
    await this.daemon.start({
      binaryPath: paths.parakeetCliPath,
      modelDir,
      libPath: paths.libPath
    })
  }

  async stopDaemon(options?: { graceMs?: number }): Promise<void> {
    await this.daemon.stop(options)
  }

  async transcribeWav(
    wavBuffer: Uint8Array,
    options: { modelDir: string; timestamps?: boolean }
  ): Promise<string> {
    const { modelDir, timestamps = false } = options
    if (!modelDir || !this.existsSyncImpl(modelDir)) {
      throw new Error('Parakeet ONNX model not found. Please download it in Speech Models.')
    }

    if (this.daemon.isRunning()) {
      return this.transcribeViaDaemon(wavBuffer, timestamps)
    }
    return this.transcribeOneShot(wavBuffer, modelDir, timestamps)
  }

  private async transcribeViaDaemon(wavBuffer: Uint8Array, timestamps: boolean): Promise<string> {
    if (!this.daemon.isReady()) {
      await this.daemon.waitUntilReady({ timeoutMs: DEFAULT_COMMAND_TIMEOUT_MS })
    }

    const tempPath = join(
      this.tmpdirImpl(),
      `kestrel_parakeet_${Date.now()}_${process.pid}_${Math.random().toString(36).slice(2, 8)}.wav`
    )
    this.writeFileSyncImpl(tempPath, wavBuffer)

    try {
      const result = await this.daemon.transcribeFile(tempPath, {
        timestamps,
        cleanup: true
      })
      return formatParakeetText(result)
    } finally {
      if (this.existsSyncImpl(tempPath)) {
        try {
          this.unlinkSyncImpl(tempPath)
        } catch {
          // Ignore temp cleanup failures.
        }
      }
    }
  }

  private async transcribeOneShot(
    wavBuffer: Uint8Array,
    modelDir: string,
    timestamps: boolean
  ): Promise<string> {
    const paths = this.getBinaryPaths()
    if (!paths.parakeetCliPath || !this.existsSyncImpl(paths.parakeetCliPath)) {
      throw new Error('parakeet-cli binary not found. Please rebuild the app.')
    }

    const tempPath = join(
      this.tmpdirImpl(),
      `kestrel_parakeet_${Date.now()}_${process.pid}_${Math.random().toString(36).slice(2, 8)}.wav`
    )
    this.writeFileSyncImpl(tempPath, wavBuffer)

    try {
      const args = [modelDir, tempPath]
      if (timestamps) args.push('--timestamps')

      const stdout = await new Promise<string>((resolve, reject) => {
        const proc = this.spawnImpl(paths.parakeetCliPath, args, {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          env: buildParakeetOnnxEnv(paths.libPath, process.env, this.existsSyncImpl)
        })

        let out = ''
        let err = ''
        proc.stdout?.on('data', (chunk: Buffer) => {
          out += chunk.toString('utf8')
        })
        proc.stderr?.on('data', (chunk: Buffer) => {
          err += chunk.toString('utf8')
        })
        proc.on('close', (code: number | null) => {
          if (code !== 0) {
            if (isIllegalInstructionCode(code)) {
              reject(new Error(PARAKEET_ILLEGAL_INSTRUCTION_ERROR))
              return
            }
            reject(new Error(err.trim() || `parakeet-cli exited with code ${code}`))
            return
          }
          resolve(out.trim())
        })
        proc.on('error', (error: Error) => {
          reject(new Error(`Failed to spawn parakeet-cli: ${error.message}`))
        })
      })

      let parsed: { text?: unknown }
      try {
        parsed = JSON.parse(stdout) as { text?: unknown }
      } catch {
        parsed = { text: stdout }
      }
      return formatParakeetText(parsed)
    } finally {
      if (this.existsSyncImpl(tempPath)) {
        try {
          this.unlinkSyncImpl(tempPath)
        } catch {
          // Ignore temp cleanup failures.
        }
      }
    }
  }
}
