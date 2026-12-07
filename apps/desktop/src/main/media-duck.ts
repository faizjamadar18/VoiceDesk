import { execFile as nodeExecFile } from 'node:child_process'
import { existsSync as nodeExistsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

export const DUCK_LEVEL = 0.2
export const MIN_DUCKED_MS = 450
export const WIN_DUCK_TIMEOUT_MS = 5000
export const MAC_OSASCRIPT_TIMEOUT_MS = 1000
export const AGENT_DUCK_IDLE_AFTER_SPEECH_MS = 1200
export const AGENT_DUCK_GRACE_AFTER_TURN_MS = 1500
export const AGENT_DUCK_MAX_HOLD_MS = 15_000

export type RecordingDuckMode = 'dictation' | 'agent'

export interface ExecFileOptions {
  encoding?: BufferEncoding
  timeout?: number
  windowsHide?: boolean
}

export type ExecFileCallback = (
  error: Error | null,
  stdout: string,
  stderr: string
) => void

export type ExecFileLike = (
  file: string,
  args: readonly string[],
  options: ExecFileOptions,
  callback: ExecFileCallback
) => unknown

export interface FindAudioDuckBinaryOptions {
  platform?: NodeJS.Platform
  resourcesPath?: string
  appPath?: string
  dirname?: string
  cwd?: string
  existsSync?: (path: string) => boolean
}

export interface MediaDuckControllerOptions {
  getEnabled: () => boolean
  platform?: NodeJS.Platform
  execFile?: ExecFileLike
  findBinary?: () => string | null
  ownExePath?: string
  now?: () => number
  setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout?: (id: ReturnType<typeof setTimeout>) => void
  minDuckedMs?: number
  idleAfterSpeechMs?: number
  graceAfterTurnMs?: number
  maxHoldMs?: number
}

interface ElectronAppLike {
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

export function findAudioDuckBinary(
  options: FindAudioDuckBinaryOptions = {}
): string | null {
  const platform = options.platform ?? process.platform
  if (platform !== 'win32') {
    return null
  }

  const electronApp = options.appPath === undefined ? loadElectronApp() : null
  const resourcesPath =
    options.resourcesPath ??
    (typeof process.resourcesPath === 'string' ? process.resourcesPath : undefined)
  const appPath =
    options.appPath ??
    (electronApp && typeof electronApp.getAppPath === 'function'
      ? electronApp.getAppPath()
      : undefined)
  const baseDir = options.dirname ?? __dirname
  const cwd = options.cwd ?? process.cwd()
  const exists = options.existsSync ?? nodeExistsSync

  const candidates: Array<string | null> = [
    resourcesPath ? join(resourcesPath, 'binaries', 'audio-duck.exe') : null,
    appPath ? join(appPath, 'resources', 'binaries', 'audio-duck.exe') : null,
    join(baseDir, '../../resources/binaries/audio-duck.exe'),
    join(baseDir, '../../../resources/binaries/audio-duck.exe'),
    resolve(cwd, 'apps/desktop/resources/binaries/audio-duck.exe'),
    resolve(cwd, 'resources/binaries/audio-duck.exe')
  ]

  for (const candidate of candidates) {
    if (candidate && exists(candidate)) {
      return candidate
    }
  }

  return null
}

function defaultExecFile(
  file: string,
  args: readonly string[],
  options: ExecFileOptions,
  callback: ExecFileCallback
): void {
  nodeExecFile(
    file,
    [...args],
    {
      encoding: options.encoding ?? 'utf8',
      timeout: options.timeout,
      windowsHide: options.windowsHide
    },
    (error, stdout, stderr) => {
      callback(error, stdout ?? '', stderr ?? '')
    }
  )
}

/**
 * Coordinates lowering other media volume while VoiceDesk listens or speaks:
 * - On Windows (`win32`), uses `audio-duck.exe` to duck only external sessions
 *   so VoiceDesk's own agent TTS stays audible across the `AgentMediaDuck` hold.
 * - On macOS (`darwin`), uses `osascript` to snapshot, duck, and restore global
 *   output volume (and skips holding after recording stops because global volume
 *   also governs VoiceDesk's own TTS).
 */
export class MediaDuckController {
  private readonly getEnabled: () => boolean
  private readonly platform: NodeJS.Platform
  private readonly execFileImpl: ExecFileLike
  private readonly findBinary: () => string | null
  private readonly ownExePath: string
  private readonly now: () => number
  private readonly setTimeoutImpl: (
    fn: () => void,
    ms: number
  ) => ReturnType<typeof setTimeout>
  private readonly clearTimeoutImpl: (id: ReturnType<typeof setTimeout>) => void
  private readonly minDuckedMs: number
  private readonly idleAfterSpeechMs: number
  private readonly graceAfterTurnMs: number
  private readonly maxHoldMs: number

  // Windows per-session state
  private capturedSessions: Map<number, number> | null = null
  private opChain: Promise<void> = Promise.resolve()

  // macOS global output volume state
  private originalVolume: number | null = null
  private originalMuted: boolean | null = null
  private didChangeSystemAudio = false
  private generation = 0
  private macOpChain: Promise<void> = Promise.resolve()

  // Shared duck/restore timing state
  private isDucked = false
  private duckStartedAt = 0
  private restoreTimer: ReturnType<typeof setTimeout> | null = null
  private mediaDuckActive = false
  private pendingOps = 0

  // AgentMediaDuck hold state (Windows post-capture / typed-turn speech)
  private holdActive = false
  private speaking = false
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private graceTimer: ReturnType<typeof setTimeout> | null = null
  private safetyTimer: ReturnType<typeof setTimeout> | null = null

  constructor(options: MediaDuckControllerOptions) {
    this.getEnabled = options.getEnabled
    this.platform = options.platform ?? process.platform
    this.execFileImpl = options.execFile ?? defaultExecFile
    this.findBinary = options.findBinary ?? (() => findAudioDuckBinary({ platform: this.platform }))
    this.ownExePath = options.ownExePath ?? process.execPath
    this.now = options.now ?? (() => Date.now())
    this.setTimeoutImpl = options.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms))
    this.clearTimeoutImpl = options.clearTimeout ?? ((id) => globalThis.clearTimeout(id))
    this.minDuckedMs = options.minDuckedMs ?? MIN_DUCKED_MS
    this.idleAfterSpeechMs = options.idleAfterSpeechMs ?? AGENT_DUCK_IDLE_AFTER_SPEECH_MS
    this.graceAfterTurnMs = options.graceAfterTurnMs ?? AGENT_DUCK_GRACE_AFTER_TURN_MS
    this.maxHoldMs = options.maxHoldMs ?? AGENT_DUCK_MAX_HOLD_MS
  }

  duckIsolatesOwnAudio(): boolean {
    return this.platform === 'win32'
  }

  hasCapturedSessions(): boolean {
    return this.capturedSessions !== null && this.capturedSessions.size > 0
  }

  isMediaDuckActive(): boolean {
    return this.mediaDuckActive
  }

  isHoldActive(): boolean {
    return this.holdActive
  }

  isActive(): boolean {
    return (
      this.mediaDuckActive ||
      this.holdActive ||
      this.isDucked ||
      this.didChangeSystemAudio ||
      this.hasCapturedSessions() ||
      this.pendingOps > 0
    )
  }

  snapshotVolume(): Promise<void> {
    if (this.platform !== 'darwin') return Promise.resolve()
    if (this.isDucked || this.didChangeSystemAudio) return Promise.resolve()
    const gen = this.generation
    return this.queueMacAudioOperation(async () => {
      if (gen !== this.generation || this.isDucked || this.didChangeSystemAudio) return
      const state = await this.getAudioStateAsync()
      if (state && gen === this.generation && !this.isDucked && !this.didChangeSystemAudio) {
        this.originalVolume = state.volume
        this.originalMuted = state.muted
        console.info(
          `[SystemAudio] Pre-cached audio state: volume=${this.originalVolume} muted=${this.originalMuted}`
        )
      }
    })
  }

  onRecordingStart(_options: { mode: RecordingDuckMode }): void {
    if (!this.getEnabled()) return
    this.cancelAgentDuckHold()
    this.mediaDuckActive = true
    this.duckSystemAudio()
  }

  onRecordingStop(options: { mode: RecordingDuckMode }): void {
    if (!this.mediaDuckActive) return
    this.mediaDuckActive = false
    if (options.mode === 'agent' && this.duckIsolatesOwnAudio()) {
      this.armAgentDuckHold()
    } else {
      this.restoreSystemAudio()
    }
  }

  onRecordingCancel(): void {
    if (!this.mediaDuckActive && !this.holdActive) return
    this.mediaDuckActive = false
    this.cancelAgentDuckHold()
    this.restoreSystemAudio()
  }

  onTypedAgentTurnStart(): void {
    if (!this.getEnabled() || !this.duckIsolatesOwnAudio()) return
    this.cancelAgentDuckHold()
    this.mediaDuckActive = true
    this.duckSystemAudio()
    this.armAgentDuckHold()
  }

  onAgentSpeakingChanged(speaking: boolean): void {
    if (!this.holdActive) return
    if (speaking) {
      this.speaking = true
      this.idleTimer = this.clearTimer(this.idleTimer)
      this.graceTimer = this.clearTimer(this.graceTimer)
      this.armSafetyTimer()
      return
    }
    this.speaking = false
    this.idleTimer = this.clearTimer(this.idleTimer)
    this.idleTimer = this.setTimeoutImpl(() => {
      this.idleTimer = null
      this.doAgentHoldRestore('agent finished speaking')
    }, this.idleAfterSpeechMs)
  }

  onAgentTurnSettled(): void {
    if (!this.holdActive || this.speaking) return
    this.graceTimer = this.clearTimer(this.graceTimer)
    this.graceTimer = this.setTimeoutImpl(() => {
      this.graceTimer = null
      if (!this.speaking) {
        this.doAgentHoldRestore('turn ended without speech')
      }
    }, this.graceAfterTurnMs)
  }

  async restoreIfActive(reason = 'restoreIfActive'): Promise<void> {
    const shouldRestore = this.isActive()

    this.mediaDuckActive = false
    this.holdActive = false
    this.speaking = false
    this.clearHoldTimers()
    this.clearRestoreTimer()

    if (!shouldRestore) {
      await Promise.all([this.opChain, this.macOpChain])
      return
    }

    console.info(`[AgentMediaDuck] Restoring media (${reason})`)

    if (this.platform === 'win32') {
      if (this.isDucked || this.hasCapturedSessions()) {
        this.isDucked = false
        await this.restoreOtherSessions()
      } else {
        await this.opChain
      }
      return
    }

    if (this.platform === 'darwin') {
      if (this.isDucked || this.didChangeSystemAudio) {
        const gen = ++this.generation
        this.isDucked = false
        await this.queueMacRestore(gen)
      } else {
        await this.macOpChain
      }
      return
    }

    this.isDucked = false
  }

  private clearTimer(
    timer: ReturnType<typeof setTimeout> | null
  ): ReturnType<typeof setTimeout> | null {
    if (timer !== null) {
      this.clearTimeoutImpl(timer)
    }
    return null
  }

  private clearHoldTimers(): void {
    this.idleTimer = this.clearTimer(this.idleTimer)
    this.graceTimer = this.clearTimer(this.graceTimer)
    this.safetyTimer = this.clearTimer(this.safetyTimer)
  }

  private clearRestoreTimer(): void {
    this.restoreTimer = this.clearTimer(this.restoreTimer)
  }

  private markDucked(): void {
    this.clearRestoreTimer()
    if (!this.isDucked) {
      this.duckStartedAt = this.now()
    }
    this.isDucked = true
  }

  private deferRestoreIfTooSoon(restore: () => void): boolean {
    const elapsed = this.now() - this.duckStartedAt
    const remaining = this.minDuckedMs - elapsed
    if (remaining <= 0) return false
    this.clearRestoreTimer()
    this.restoreTimer = this.setTimeoutImpl(() => {
      this.restoreTimer = null
      restore()
    }, remaining)
    return true
  }

  private armSafetyTimer(): void {
    this.safetyTimer = this.clearTimer(this.safetyTimer)
    this.safetyTimer = this.setTimeoutImpl(() => {
      this.safetyTimer = null
      if (this.speaking) {
        this.armSafetyTimer()
        return
      }
      this.doAgentHoldRestore('safety timeout')
    }, this.maxHoldMs)
  }

  private armAgentDuckHold(): void {
    this.holdActive = true
    this.speaking = false
    this.clearHoldTimers()
    this.armSafetyTimer()
    console.info('[AgentMediaDuck] Holding media duck until agent finishes speaking')
  }

  private cancelAgentDuckHold(): void {
    this.holdActive = false
    this.speaking = false
    this.clearHoldTimers()
  }

  private doAgentHoldRestore(reason: string): void {
    if (!this.holdActive) return
    this.holdActive = false
    this.speaking = false
    this.mediaDuckActive = false
    this.clearHoldTimers()
    console.info(`[AgentMediaDuck] Restoring media (${reason})`)
    this.restoreSystemAudio()
  }

  private duckSystemAudio(): void {
    if (this.platform === 'win32') {
      if (this.isDucked) {
        this.clearRestoreTimer()
        return
      }
      this.markDucked()
      void this.duckOtherSessions(DUCK_LEVEL, this.ownExePath)
      return
    }

    if (this.platform !== 'darwin') return

    if (this.isDucked) {
      this.clearRestoreTimer()
      return
    }
    const gen = ++this.generation
    this.markDucked()
    void this.queueMacAudioOperation(async () => {
      if (gen !== this.generation) return
      if (!this.didChangeSystemAudio) {
        const state = await this.getAudioStateAsync()
        if (gen !== this.generation) return
        if (!state) {
          console.warn(
            `[SystemAudio] Could not capture current audio state (gen=${gen}); skipping duck to avoid incorrect restore`
          )
          return
        }
        this.originalVolume = state.volume
        this.originalMuted = state.muted
        if (state.muted || state.volume === 0) {
          console.info(
            `[SystemAudio] Audio already muted/zero at start (gen=${gen}); skipping duck and restore`
          )
          return
        }
      }
      if (this.originalVolume === null) return
      this.didChangeSystemAudio = true
      const target = Math.round(this.originalVolume * DUCK_LEVEL)
      console.info(
        `[SystemAudio] Captured volume: ${this.originalVolume} (gen=${gen}). Ducking to ${target}.`
      )
      await this.setVolumeAsync(target)
    })
    console.info(`[SystemAudio] Ducking (gen=${gen}). Reading audio state first.`)
  }

  private restoreSystemAudio(): void {
    if (this.platform === 'win32') {
      if (!this.isDucked) return
      const restore = () => {
        if (!this.isDucked) return
        this.isDucked = false
        void this.restoreOtherSessions()
      }
      if (this.deferRestoreIfTooSoon(restore)) return
      restore()
      return
    }

    if (this.platform !== 'darwin') return
    if (!this.isDucked && !this.didChangeSystemAudio) {
      return
    }
    if (this.isDucked && this.deferRestoreIfTooSoon(() => this.restoreSystemAudio())) return
    this.clearRestoreTimer()
    const gen = ++this.generation
    this.isDucked = false
    void this.queueMacRestore(gen)
  }

  // Windows helper execution (serialized via opChain)
  private runWinHelper(args: string[], callback: (error: Error | null, stdout: string) => void): void {
    const helperPath = this.findBinary()
    if (!helperPath) {
      callback(new Error('audio-duck helper not found'), '')
      return
    }
    this.execFileImpl(
      helperPath,
      args,
      { encoding: 'utf8', timeout: WIN_DUCK_TIMEOUT_MS, windowsHide: true },
      (error, stdout, stderr) => {
        if (error && stderr) {
          console.error('[WinAudioSessions] helper stderr:', String(stderr).trim())
        }
        callback(error, stdout ?? '')
      }
    )
  }

  private enqueueWinOperation(operation: () => Promise<void>): Promise<void> {
    this.pendingOps += 1
    const next = this.opChain.then(async () => {
      try {
        await operation()
      } finally {
        this.pendingOps -= 1
      }
    })
    this.opChain = next
    return next
  }

  private duckOtherSessions(level: number, ownExePath: string): Promise<void> {
    return this.enqueueWinOperation(() => this.runWinDuck(level, ownExePath))
  }

  private runWinDuck(level: number, ownExePath: string): Promise<void> {
    return new Promise((resolvePromise) => {
      this.runWinHelper(['duck', String(level), ownExePath], (error, stdout) => {
        if (error) {
          console.error('[WinAudioSessions] Duck failed:', error)
          resolvePromise()
          return
        }
        const map = new Map<number, number>()
        for (const line of stdout.split(/\r?\n/)) {
          const [pidStr, volStr] = line.trim().split('|')
          const pid = Number(pidStr)
          const vol = Number(volStr)
          if (Number.isFinite(pid) && pid > 0 && Number.isFinite(vol)) {
            map.set(pid, vol)
          }
        }
        this.capturedSessions = map
        console.info(`[WinAudioSessions] Ducked ${map.size} session(s) to ${level}`)
        resolvePromise()
      })
    })
  }

  private restoreOtherSessions(): Promise<void> {
    return this.enqueueWinOperation(() => this.runWinRestore())
  }

  private runWinRestore(): Promise<void> {
    return new Promise((resolvePromise) => {
      const sessions = this.capturedSessions
      this.capturedSessions = null
      if (!sessions || sessions.size === 0) {
        resolvePromise()
        return
      }
      const data = [...sessions.entries()].map(([pid, vol]) => `${pid}:${vol}`).join(',')
      this.runWinHelper(['restore', data], (error) => {
        if (error) {
          console.error('[WinAudioSessions] Restore failed:', error)
        } else {
          console.info(`[WinAudioSessions] Restored ${sessions.size} session(s)`)
        }
        resolvePromise()
      })
    })
  }

  // macOS osascript execution (serialized via macOpChain)
  private queueMacAudioOperation(operation: () => Promise<void>): Promise<void> {
    this.pendingOps += 1
    const next = this.macOpChain.then(async () => {
      try {
        await operation()
      } catch (error) {
        console.error('[SystemAudio] macOS audio operation failed:', error)
      } finally {
        this.pendingOps -= 1
      }
    })
    this.macOpChain = next
    return next
  }

  private queueMacRestore(gen: number): Promise<void> {
    return this.queueMacAudioOperation(async () => {
      if (gen !== this.generation) return
      if (!this.didChangeSystemAudio) {
        console.info(
          `[SystemAudio] Restoring (gen=${gen}) — no restore needed (audio wasn't changed)`
        )
        return
      }
      if (this.originalMuted) {
        console.info(
          `[SystemAudio] Restoring (gen=${gen}) — original state was muted; keeping muted`
        )
        return
      }
      if (this.originalVolume === null) {
        console.warn(
          `[SystemAudio] Restoring (gen=${gen}) with no captured volume — skipping restore`
        )
        return
      }
      console.info(`[SystemAudio] Restoring (gen=${gen}). Volume: ${this.originalVolume}`)
      for (let attempt = 1; attempt <= 3; attempt += 1) {
        if (gen !== this.generation) return
        if (await this.setVolumeAsync(this.originalVolume)) {
          console.info(
            `[SystemAudio] Restore completed (gen=${gen}). Volume: ${this.originalVolume}`
          )
          this.didChangeSystemAudio = false
          this.originalVolume = null
          this.originalMuted = null
          return
        }
      }
      console.warn(
        `[SystemAudio] Restore failed (gen=${gen}); retaining original volume ${this.originalVolume} for recovery`
      )
    })
  }

  private getVolumeAsync(): Promise<number | null> {
    return new Promise((resolvePromise) => {
      this.execFileImpl(
        'osascript',
        ['-e', 'output volume of (get volume settings)'],
        { encoding: 'utf8', timeout: MAC_OSASCRIPT_TIMEOUT_MS },
        (error, stdout) => {
          if (error) {
            console.error('[SystemAudio] Failed to read macOS volume:', error)
            resolvePromise(null)
            return
          }
          resolvePromise(Number.parseInt(String(stdout ?? '').trim(), 10))
        }
      )
    })
  }

  private getMutedAsync(): Promise<boolean | null> {
    return new Promise((resolvePromise) => {
      this.execFileImpl(
        'osascript',
        ['-e', 'output muted of (get volume settings)'],
        { encoding: 'utf8', timeout: MAC_OSASCRIPT_TIMEOUT_MS },
        (error, stdout) => {
          if (error) {
            console.error('[SystemAudio] Failed to read macOS muted state:', error)
            resolvePromise(null)
            return
          }
          const value = String(stdout ?? '').trim().toLowerCase()
          if (value === 'true') resolvePromise(true)
          else if (value === 'false') resolvePromise(false)
          else resolvePromise(null)
        }
      )
    })
  }

  private getAudioStateAsync(): Promise<{ volume: number; muted: boolean } | null> {
    return Promise.all([this.getVolumeAsync(), this.getMutedAsync()]).then(([volume, muted]) => {
      if (volume === null || Number.isNaN(volume) || muted === null) {
        return null
      }
      return {
        volume: Math.max(0, Math.min(100, volume)),
        muted
      }
    })
  }

  private setVolumeAsync(volume: number): Promise<boolean> {
    const clamped = Math.max(0, Math.min(100, volume))
    return new Promise((resolvePromise) => {
      this.execFileImpl(
        'osascript',
        ['-e', `set volume output volume ${clamped}`],
        { encoding: 'utf8', timeout: MAC_OSASCRIPT_TIMEOUT_MS },
        (error) => {
          if (error) {
            console.error('[SystemAudio] Failed to set macOS volume:', error)
          }
          resolvePromise(!error)
        }
      )
    })
  }
}
