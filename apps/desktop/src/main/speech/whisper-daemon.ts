import { spawn as nodeSpawn, type SpawnOptions } from 'node:child_process'
import { EventEmitter } from 'node:events'
import {
  existsSync as nodeExistsSync,
  unlinkSync as nodeUnlinkSync,
  writeFileSync as nodeWriteFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { cpus, tmpdir as nodeTmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { WhisperLocalSpeechModelId } from '../../shared/types'
import { findFreePort } from '../nemo-server'

export const WHISPER_VCREDIST_ERROR =
  'whisper-server failed to start (0xC0000135) — Microsoft Visual C++ Redistributable (x64) is missing or a required DLL could not be loaded.'

const STATUS_DLL_NOT_FOUND = 0xc0000135
const MAX_RESTART_ATTEMPTS = 3
const DEFAULT_HEALTH_INTERVAL_MS = 500
const DEFAULT_STARTUP_TIMEOUT_MS = 20_000
const DEFAULT_GRACE_MS = 2_000
const SHORT_AUDIO_RETRY_MAX_SECONDS = 120

const JUNK_TRANSCRIPTS = new Set(['.', 'thank you', 'thank you.'])
const CONNECTION_DROP_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'EPIPE'
])

export type WhisperDaemonState = 'stopped' | 'starting' | 'ready' | 'stopping'

export interface WhisperBinaryPaths {
  libPath: string
  serverPath: string
  cliPath: string
  vadModelPath: string
}

export interface WhisperPathResolveOptions {
  isPackaged?: boolean
  appPath?: string
  resourcesPath?: string
}

export interface SpawnedWhisperProcessLike extends EventEmitter {
  stdout: NodeJS.ReadableStream | null
  stderr: NodeJS.ReadableStream | null
  killed: boolean
  kill(signal?: NodeJS.Signals): boolean
}

export type WhisperSpawnLike = (
  command: string,
  args: string[],
  options: SpawnOptions
) => SpawnedWhisperProcessLike

export type WhisperFetchLike = (url: string, init?: RequestInit) => Promise<Response>

export interface WhisperDaemonDeps {
  spawn?: WhisperSpawnLike
  existsSync?: (path: string) => boolean
  fetch?: WhisperFetchLike
  allocatePort?: () => Promise<number>
  healthIntervalMs?: number
  startupTimeoutMs?: number
}

export interface WhisperDaemonStartOptions {
  serverPath: string
  modelPath: string
  libPath?: string | null
  vadModelPath?: string | null
}

export interface WhisperTranscribeOptions {
  modelId: WhisperLocalSpeechModelId
  prompt?: string
  temperature?: number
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

/** Resolve Whisper server, CLI, DLL directory, and Silero VAD model paths. */
export function resolveWhisperBinaryPaths(
  options: WhisperPathResolveOptions = {}
): WhisperBinaryPaths {
  const app = loadElectronApp()
  const isPackaged = options.isPackaged ?? Boolean(app?.isPackaged)
  const resourcesBase = isPackaged
    ? (options.resourcesPath ?? process.resourcesPath ?? process.cwd())
    : join(options.appPath ?? app?.getAppPath?.() ?? process.cwd(), 'resources')

  const libPath = join(resourcesBase, 'binaries', 'whisper')
  const serverExe = process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server'
  const cliExe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'

  return {
    libPath,
    serverPath: join(libPath, serverExe),
    cliPath: join(libPath, cliExe),
    vadModelPath: join(resourcesBase, 'models', 'ggml-silero-v5.1.2.bin')
  }
}

/** Compute Vowen's thread count: 66% of logical cores, clamped to [4, 8]. */
export function computeWhisperThreadCount(cpuCount = cpus().length): number {
  return Math.min(8, Math.max(4, Math.floor(0.66 * cpuCount)))
}

/** Build spawn environment with Whisper's DLL directory prepended to PATH. */
export function buildWhisperServerEnv(
  libPath: string | null | undefined,
  baseEnv: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv }
  if (libPath) {
    env.PATH = `${libPath}${delimiter}${baseEnv.PATH ?? ''}`
  }
  return env
}

/** Strip bracketed Whisper tags, leading `>> `, collapse whitespace, and drop Vowen junk. */
export function cleanWhisperText(rawText: string): string {
  const stripped = rawText
    .replace(/\[.*?\]/g, '')
    .replace(/^\s*>>\s*/gm, '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*>>\s*/, '')
    .trim()

  if (!stripped || JUNK_TRANSCRIPTS.has(stripped.toLowerCase())) {
    return ''
  }
  return stripped
}

/** Detect Whisper decoding repetition loops on short audio clips. */
export function isRepetitiveWhisperOutput(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, ''))
    .filter(Boolean)

  if (words.length < 6) return false

  let runLength = 1
  const counts = new Map<string, number>()
  counts.set(words[0], 1)

  for (let i = 1; i < words.length; i += 1) {
    counts.set(words[i], (counts.get(words[i]) ?? 0) + 1)
    if (words[i] === words[i - 1]) {
      runLength += 1
      if (runLength >= 4) return true
    } else {
      runLength = 1
    }
  }

  const maxFreq = Math.max(...counts.values())
  if (maxFreq / words.length >= 0.55) return true
  if (words.length >= 10 && counts.size / words.length < 0.35) return true

  for (let n = 2; n <= 4; n += 1) {
    if (words.length < n * 3) continue
    for (let start = 0; start <= words.length - n * 3; start += 1) {
      const phrase = words.slice(start, start + n).join(' ')
      let repeats = 1
      for (let pos = start + n; pos + n <= words.length; pos += n) {
        if (words.slice(pos, pos + n).join(' ') === phrase) {
          repeats += 1
          if (repeats >= 3) return true
        } else {
          break
        }
      }
    }
  }

  return false
}

/** Estimate duration in seconds from a canonical RIFF/WAVE header. */
export function estimateWavDurationSeconds(wavBuffer: Uint8Array): number {
  if (wavBuffer.byteLength < 44) return 0
  const view = new DataView(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength)
  const riff =
    String.fromCharCode(
      view.getUint8(0),
      view.getUint8(1),
      view.getUint8(2),
      view.getUint8(3)
    ) === 'RIFF'
  const wave =
    String.fromCharCode(
      view.getUint8(8),
      view.getUint8(9),
      view.getUint8(10),
      view.getUint8(11)
    ) === 'WAVE'
  if (!riff || !wave) return 0

  const byteRate = view.getUint32(28, true)
  if (byteRate <= 0) return 0

  const headerDataSize = view.getUint32(40, true)
  const availableBytes = wavBuffer.byteLength - 44
  const dataBytes =
    headerDataSize > 0 ? Math.min(headerDataSize, availableBytes) : availableBytes
  return Math.max(0, dataBytes / byteRate)
}

function isDllNotFoundExitCode(code: number | null): boolean {
  return typeof code === 'number' && (code >>> 0) === STATUS_DLL_NOT_FOUND
}

function isConnectionDropError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  const withCause = error as Error & { code?: string; cause?: { code?: string; message?: string } }
  const codes = [withCause.code, withCause.cause?.code]
  if (codes.some((code) => typeof code === 'string' && CONNECTION_DROP_CODES.has(code))) {
    return true
  }
  const combined = `${error.message} ${withCause.cause?.message ?? ''}`
  return /ECONNRESET|ECONNREFUSED|ECONNABORTED|EPIPE|socket hang up/i.test(combined)
}

function supportsWhisperPrompt(modelId: WhisperLocalSpeechModelId): boolean {
  return modelId === 'small.en' || modelId === 'medium.en'
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/**
 * Persistent `whisper-server.exe` HTTP daemon with serialized inference queue,
 * connection-drop recovery, repetition retry, and bounded crash auto-restarts.
 */
export class WhisperServerDaemon extends EventEmitter {
  state: WhisperDaemonState = 'stopped'
  private proc: SpawnedWhisperProcessLike | null = null
  private port: number | null = null
  private startOptions: WhisperDaemonStartOptions | null = null
  private startingPromise: Promise<void> | null = null
  private restartAttempts = 0
  private fatal = false
  private restartTimer: ReturnType<typeof setTimeout> | null = null
  private stopRequested = false
  private outputTail = ''
  private queue: Promise<unknown> = Promise.resolve()

  private readonly spawnImpl: WhisperSpawnLike
  private readonly existsSyncImpl: (path: string) => boolean
  private readonly fetchImpl: WhisperFetchLike
  private readonly allocatePortImpl: () => Promise<number>
  private readonly healthIntervalMs: number
  private readonly startupTimeoutMs: number

  constructor(deps: WhisperDaemonDeps = {}) {
    super()
    this.spawnImpl = deps.spawn ?? ((cmd, args, opts) => nodeSpawn(cmd, args, opts))
    this.existsSyncImpl = deps.existsSync ?? nodeExistsSync
    this.fetchImpl = deps.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.allocatePortImpl = deps.allocatePort ?? (() => findFreePort('127.0.0.1'))
    this.healthIntervalMs = deps.healthIntervalMs ?? DEFAULT_HEALTH_INTERVAL_MS
    this.startupTimeoutMs = deps.startupTimeoutMs ?? DEFAULT_STARTUP_TIMEOUT_MS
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

  getPort(): number | null {
    return this.port
  }

  getModelPath(): string | null {
    return this.startOptions?.modelPath ?? null
  }

  computeTimeoutMs(wavBuffer: Uint8Array): number {
    return Math.ceil(180_000 + 8_000 * estimateWavDurationSeconds(wavBuffer))
  }

  start(options: WhisperDaemonStartOptions): Promise<void> {
    if (this.state === 'ready' && this.startOptions?.modelPath === options.modelPath) {
      return Promise.resolve()
    }
    if (this.state === 'starting' && this.startingPromise) {
      return this.startingPromise
    }

    if (!options.serverPath || !this.existsSyncImpl(options.serverPath)) {
      return Promise.reject(
        new Error(`whisper-server binary not found at: ${options.serverPath}`)
      )
    }
    if (!options.modelPath || !this.existsSyncImpl(options.modelPath)) {
      return Promise.reject(new Error(`Whisper model not found at: ${options.modelPath}`))
    }

    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }

    this.startOptions = { ...options }
    this.restartAttempts = 0
    this.fatal = false
    this.stopRequested = false
    this.state = 'starting'

    const promise = this.launchAndWaitForHealth().finally(() => {
      if (this.startingPromise === promise) {
        this.startingPromise = null
      }
    })
    this.startingPromise = promise
    return promise
  }

  async stop({ graceMs = DEFAULT_GRACE_MS }: { graceMs?: number } = {}): Promise<void> {
    if (this.restartTimer) {
      clearTimeout(this.restartTimer)
      this.restartTimer = null
    }
    this.stopRequested = true
    if (this.state === 'stopped') return
    this.state = 'stopping'

    const proc = this.proc
    this.port = null
    if (!proc || proc.killed) {
      this.proc = null
      this.state = 'stopped'
      return
    }

    const exited = new Promise<void>((resolve) => {
      proc.once('close', () => resolve())
    })

    try {
      proc.kill('SIGTERM')
    } catch {
      // Process already exited.
    }

    await Promise.race([exited, sleep(graceMs)])

    try {
      if (!proc.killed) proc.kill('SIGKILL')
    } catch {
      // Ignore kill errors.
    }

    this.proc = null
    this.state = 'stopped'
  }

  async shutdown(options?: { graceMs?: number }): Promise<void> {
    return this.stop(options)
  }

  async transcribe(
    wavBuffer: Uint8Array,
    options: WhisperTranscribeOptions
  ): Promise<string> {
    const task = this.queue.then(() => this.runSerializedTranscribe(wavBuffer, options))
    this.queue = task.catch(() => undefined)
    return task
  }

  private async runSerializedTranscribe(
    wavBuffer: Uint8Array,
    options: WhisperTranscribeOptions
  ): Promise<string> {
    const initialTemp = options.temperature ?? 0
    const raw = await this.postWithConnectionRetry(wavBuffer, {
      ...options,
      temperature: initialTemp
    })
    const cleaned = cleanWhisperText(raw)

    const durationSeconds = estimateWavDurationSeconds(wavBuffer)
    if (
      cleaned &&
      durationSeconds <= SHORT_AUDIO_RETRY_MAX_SECONDS &&
      initialTemp !== 0.4 &&
      isRepetitiveWhisperOutput(cleaned)
    ) {
      const retriedRaw = await this.postWithConnectionRetry(wavBuffer, {
        ...options,
        temperature: 0.4
      })
      return cleanWhisperText(retriedRaw)
    }

    return cleaned
  }

  private async postWithConnectionRetry(
    wavBuffer: Uint8Array,
    options: Required<Pick<WhisperTranscribeOptions, 'modelId' | 'temperature'>> & {
      prompt?: string
    }
  ): Promise<string> {
    try {
      return await this.postInference(wavBuffer, options)
    } catch (error) {
      if (!isConnectionDropError(error) || !this.startOptions) {
        throw error
      }
      const savedOptions = this.startOptions
      await this.stop()
      await this.start(savedOptions)
      return this.postInference(wavBuffer, options)
    }
  }

  private async postInference(
    wavBuffer: Uint8Array,
    options: {
      modelId: WhisperLocalSpeechModelId
      prompt?: string
      temperature: number
    }
  ): Promise<string> {
    if (!this.isReady() || this.port === null) {
      throw new Error('Whisper server daemon is not ready')
    }

    const form = new FormData()
    const bytes = new Uint8Array(wavBuffer)
    form.append('file', new Blob([bytes], { type: 'audio/wav' }), 'audio.wav')
    form.append('language', 'en')
    form.append('translate', 'false')
    form.append('temperature', String(options.temperature))
    form.append('temperature_inc', '0.2')
    form.append('response_format', 'json')
    form.append('token_timestamps', 'false')
    form.append('no_context', 'true')
    if (options.prompt?.trim() && supportsWhisperPrompt(options.modelId)) {
      form.append('prompt', options.prompt.trim())
    }

    const timeoutMs = this.computeTimeoutMs(wavBuffer)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)

    try {
      const response = await this.fetchImpl(`http://127.0.0.1:${this.port}/inference`, {
        method: 'POST',
        body: form,
        signal: controller.signal
      })
      if (!response.ok) {
        const body = await response.text().catch(() => '')
        throw new Error(
          `whisper-server returned HTTP ${response.status}${body ? `: ${body.slice(0, 200)}` : ''}`
        )
      }
      const data = (await response.json()) as { text?: unknown }
      return typeof data.text === 'string' ? data.text : ''
    } finally {
      clearTimeout(timer)
    }
  }

  private async launchAndWaitForHealth(): Promise<void> {
    const options = this.startOptions
    if (!options) throw new Error('Whisper server start options missing')

    const port = await this.allocatePortImpl()
    this.port = port
    this.outputTail = ''

    const threads = computeWhisperThreadCount()
    const args = [
      '-m',
      options.modelPath,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '-t',
      String(threads),
      '-sns',
      '-nth',
      '0.75'
    ]
    if (options.vadModelPath && this.existsSyncImpl(options.vadModelPath)) {
      args.push(
        '--vad',
        '-vm',
        options.vadModelPath,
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
      )
    }

    const proc = this.spawnImpl(options.serverPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      env: buildWhisperServerEnv(options.libPath, process.env)
    })
    this.proc = proc

    const capture = (chunk: Buffer): void => {
      this.outputTail = `${this.outputTail}${chunk.toString('utf8')}`.slice(-4_000)
    }
    proc.stdout?.on('data', capture)
    proc.stderr?.on('data', capture)

    const startup = {
      exited: false,
      exitCode: null as number | null,
      spawnError: null as Error | null
    }

    proc.on('error', (err: Error) => {
      startup.spawnError = err
      if (this.proc === proc) {
        this.emit('spawn-error', err)
      }
    })

    proc.on('close', (code: number | null, signal: NodeJS.Signals | null) => {
      startup.exited = true
      startup.exitCode = code
      if (this.proc === proc) {
        this.onProcessClose(code, signal)
      }
    })

    const startedAt = Date.now()
    while (Date.now() - startedAt < this.startupTimeoutMs) {
      if (this.stopRequested || this.state === 'stopping') {
        throw new Error('Whisper server stopped during startup')
      }
      if (startup.spawnError) {
        throw new Error(`Failed to spawn whisper-server: ${startup.spawnError.message}`)
      }
      if (startup.exited) {
        if (isDllNotFoundExitCode(startup.exitCode)) {
          throw new Error(WHISPER_VCREDIST_ERROR)
        }
        throw new Error(
          `whisper-server exited before ready (code=${startup.exitCode})${this.outputTail.trim() ? `: ${this.outputTail.trim()}` : ''}`
        )
      }
      if (this.state === 'stopped') {
        throw new Error('Whisper server stopped during startup')
      }
      try {
        const res = await this.fetchImpl(`http://127.0.0.1:${port}/`)
        if (res.status === 200) {
          this.state = 'ready'
          this.restartAttempts = 0
          this.emit('ready')
          return
        }
      } catch {
        // Server is still loading the GGML model.
      }
      await sleep(this.healthIntervalMs)
    }

    await this.stop()
    throw new Error(
      `whisper-server did not become ready within ${this.startupTimeoutMs}ms${this.outputTail.trim() ? `: ${this.outputTail.trim()}` : ''}`
    )
  }

  private onProcessClose(code: number | null, signal: NodeJS.Signals | null): void {
    const wasReady = this.state === 'ready'
    const wasStarting = this.state === 'starting'
    const wasStopping = this.state === 'stopping'

    this.proc = null
    this.port = null
    this.state = 'stopped'
    this.emit('exit', { code, signal })

    if (isDllNotFoundExitCode(code)) {
      this.fatal = true
      this.emit('fatal', new Error(WHISPER_VCREDIST_ERROR))
      return
    }

    if (!wasStopping && (wasReady || (wasStarting && this.restartAttempts > 0))) {
      this.scheduleRestart()
    }
  }

  private scheduleRestart(): void {
    if (!this.startOptions) return
    if (this.restartAttempts >= MAX_RESTART_ATTEMPTS) {
      this.fatal = true
      this.emit('fatal', new Error('Whisper server restart limit exceeded'))
      return
    }

    this.restartAttempts += 1
    const delayMs = 1_000 * 2 ** (this.restartAttempts - 1)
    this.emit('restarting', { attempt: this.restartAttempts, delayMs })

    this.restartTimer = setTimeout(() => {
      this.restartTimer = null
      if (!this.startOptions) return
      this.state = 'starting'
      void this.launchAndWaitForHealth().catch(() => undefined)
    }, delayMs)
  }
}

export interface WhisperRunnerOptions {
  daemon?: WhisperServerDaemon
  binaryPaths?: WhisperBinaryPaths
  spawn?: WhisperSpawnLike
  existsSync?: (path: string) => boolean
  writeFileSync?: (path: string, data: Uint8Array) => void
  unlinkSync?: (path: string) => void
  tmpdir?: () => string
  fetch?: WhisperFetchLike
  allocatePort?: () => Promise<number>
  healthIntervalMs?: number
  startupTimeoutMs?: number
}

/**
 * Coordinates the persistent `WhisperServerDaemon` (restarting cleanly when the
 * active GGML model changes) and falls back to one-shot `whisper-cli.exe` when
 * server startup fails.
 */
export class WhisperRunner {
  readonly daemon: WhisperServerDaemon
  private readonly binaryPathsOverride?: WhisperBinaryPaths
  private readonly spawnImpl: WhisperSpawnLike
  private readonly existsSyncImpl: (path: string) => boolean
  private readonly writeFileSyncImpl: (path: string, data: Uint8Array) => void
  private readonly unlinkSyncImpl: (path: string) => void
  private readonly tmpdirImpl: () => string
  private activeModelPath: string | null = null

  constructor(options: WhisperRunnerOptions = {}) {
    this.spawnImpl = options.spawn ?? ((cmd, args, opts) => nodeSpawn(cmd, args, opts))
    this.existsSyncImpl = options.existsSync ?? nodeExistsSync
    this.writeFileSyncImpl = options.writeFileSync ?? ((p, d) => nodeWriteFileSync(p, d))
    this.unlinkSyncImpl = options.unlinkSync ?? nodeUnlinkSync
    this.tmpdirImpl = options.tmpdir ?? nodeTmpdir
    this.binaryPathsOverride = options.binaryPaths
    this.daemon =
      options.daemon ??
      new WhisperServerDaemon({
        spawn: this.spawnImpl,
        existsSync: this.existsSyncImpl,
        fetch: options.fetch,
        allocatePort: options.allocatePort,
        healthIntervalMs: options.healthIntervalMs,
        startupTimeoutMs: options.startupTimeoutMs
      })
  }

  getBinaryPaths(): WhisperBinaryPaths {
    return this.binaryPathsOverride ?? resolveWhisperBinaryPaths()
  }

  getActiveModelPath(): string | null {
    return this.activeModelPath
  }

  async startDaemon(modelPath: string): Promise<void> {
    if (this.activeModelPath && this.activeModelPath !== modelPath && this.daemon.isRunning()) {
      await this.stopDaemon()
    }
    const paths = this.getBinaryPaths()
    await this.daemon.start({
      serverPath: paths.serverPath,
      modelPath,
      libPath: paths.libPath,
      vadModelPath: paths.vadModelPath
    })
    this.activeModelPath = modelPath
  }

  async stopDaemon(options?: { graceMs?: number }): Promise<void> {
    this.activeModelPath = null
    await this.daemon.stop(options)
  }

  async transcribeWav(
    wavBuffer: Uint8Array,
    options: {
      modelId: WhisperLocalSpeechModelId
      modelPath: string
      prompt?: string
      temperature?: number
    }
  ): Promise<string> {
    const { modelId, modelPath, prompt, temperature } = options
    if (!modelPath || !this.existsSyncImpl(modelPath)) {
      throw new Error('Whisper model not found. Please download it in Speech Models.')
    }

    try {
      await this.startDaemon(modelPath)
      return await this.daemon.transcribe(wavBuffer, { modelId, prompt, temperature })
    } catch (error) {
      if (this.daemon.isReady() && this.activeModelPath === modelPath) {
        throw error
      }
      this.activeModelPath = null
      return this.transcribeOneShot(wavBuffer, { modelId, modelPath, prompt })
    }
  }

  private async transcribeOneShot(
    wavBuffer: Uint8Array,
    options: {
      modelId: WhisperLocalSpeechModelId
      modelPath: string
      prompt?: string
    }
  ): Promise<string> {
    const paths = this.getBinaryPaths()
    if (!paths.cliPath || !this.existsSyncImpl(paths.cliPath)) {
      throw new Error('whisper-cli binary not found. Please rebuild the app.')
    }

    const tempPath = join(
      this.tmpdirImpl(),
      `kestrel_whisper_${Date.now()}_${process.pid}_${Math.random().toString(36).slice(2, 8)}.wav`
    )
    this.writeFileSyncImpl(tempPath, wavBuffer)

    try {
      const threads = computeWhisperThreadCount()
      const args = ['-m', options.modelPath, '-f', tempPath, '-l', 'en']
      if (options.prompt?.trim() && supportsWhisperPrompt(options.modelId)) {
        args.push('--prompt', options.prompt.trim())
      }
      if (paths.vadModelPath && this.existsSyncImpl(paths.vadModelPath)) {
        args.push(
          '--vad',
          '-vm',
          paths.vadModelPath,
          '--vad-threshold',
          '0.50',
          '--vad-min-speech-duration-ms',
          '250',
          '--vad-min-silence-duration-ms',
          '100',
          '--vad-speech-pad-ms',
          '30',
          '--vad-samples-overlap',
          '0.1'
        )
      }
      args.push(
        '-t',
        String(threads),
        '-p',
        '1',
        '--temperature',
        '0.2',
        '-np',
        '--split-on-word'
      )

      const stdout = await new Promise<string>((resolve, reject) => {
        const proc = this.spawnImpl(paths.cliPath, args, {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
          env: buildWhisperServerEnv(paths.libPath, process.env)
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
            if (isDllNotFoundExitCode(code)) {
              reject(new Error(WHISPER_VCREDIST_ERROR))
              return
            }
            reject(new Error(err.trim() || `whisper-cli exited with code ${code}`))
            return
          }
          resolve(out)
        })
        proc.on('error', (error: Error) => {
          reject(new Error(`Failed to spawn whisper-cli: ${error.message}`))
        })
      })

      return cleanWhisperText(stdout)
    } finally {
      if (this.existsSyncImpl(tempPath)) {
        try {
          this.unlinkSyncImpl(tempPath)
        } catch {
          // Ignore temp cleanup errors.
        }
      }
    }
  }
}
