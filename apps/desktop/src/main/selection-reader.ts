import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { app } from 'electron'

/**
 * Reads the text the user has highlighted in the foreground app through
 * VoiceOS's native `selection-reader.exe` (Windows UI Automation).
 *
 * This is the deliberate replacement for synthetic Ctrl+Insert clipboard
 * capture: the copy chord is unreliable while the user is still holding the
 * Agent hotkey and is unsupported by some apps, so the selection never landed
 * on the notch. The native reader speaks newline-delimited JSON over stdio:
 *
 *   → {"command":"get-text","format":"json","maxLength":100000,"requestId":"req_1"}
 *   ← {"requestId":"req_1","success":true,"text":"...","error":null,"length":3}
 */

export const MAX_SELECTED_TEXT_CHARS = 100_000
export const SELECTION_READER_TIMEOUT_MS = 5_000

const MAX_RESPONSE_BUFFER = 1024 * 1024
const MAX_RESPAWNS_PER_WINDOW = 5
const RESPAWN_WINDOW_MS = 60_000

export interface SelectionReaderResponse {
  requestId?: string
  success?: boolean
  text?: string | null
  error?: string | null
  errorCode?: string | null
  length?: number
}

interface PendingRequest {
  resolve: (value: SelectionReaderResponse) => void
  reject: (error: Error) => void
  timer: ReturnType<typeof setTimeout>
}

export interface SpawnedSelectionReader {
  stdin: { write(chunk: string): unknown } | null
  stdout: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null
  stderr?: { on(event: 'data', listener: (chunk: Buffer | string) => void): unknown } | null
  on(event: 'close' | 'error', listener: (...args: unknown[]) => void): unknown
  kill(): unknown
}

export interface SelectionReaderServiceOptions {
  binaryPath?: string | null
  spawnProcess?: (binaryPath: string) => SpawnedSelectionReader
  timeoutMs?: number
  now?: () => number
}

/** Resolve the bundled reader for dev (app resources) and packaged builds. */
export function findSelectionReaderBinary(): string | null {
  if (process.platform !== 'win32') {
    return null
  }

  const candidates: Array<string | null> = [
    typeof process.resourcesPath === 'string'
      ? join(process.resourcesPath, 'binaries', 'selection-reader.exe')
      : null,
    typeof app !== 'undefined' && typeof app.getAppPath === 'function'
      ? join(app.getAppPath(), 'resources', 'binaries', 'selection-reader.exe')
      : null,
    join(__dirname, '../../resources/binaries/selection-reader.exe'),
    join(__dirname, '../../../resources/binaries/selection-reader.exe'),
    resolve(process.cwd(), 'apps/desktop/resources/binaries/selection-reader.exe'),
    resolve(process.cwd(), 'resources/binaries/selection-reader.exe')
  ]

  for (const candidate of candidates) {
    if (candidate && existsSync(candidate)) {
      return candidate
    }
  }
  return null
}

/**
 * Owns the reader process. Requests are matched by `requestId`, time out after
 * five seconds, and reject cleanly when the process exits or crash-loops.
 */
export class SelectionReaderService {
  private readonly binaryPath: string | null
  private readonly spawnProcess: (binaryPath: string) => SpawnedSelectionReader
  private readonly timeoutMs: number
  private readonly now: () => number

  private child: SpawnedSelectionReader | null = null
  private readonly pending = new Map<string, PendingRequest>()
  private buffer = ''
  private seq = 0
  private respawns: number[] = []

  constructor(options: SelectionReaderServiceOptions = {}) {
    this.binaryPath =
      options.binaryPath === undefined ? findSelectionReaderBinary() : options.binaryPath
    this.spawnProcess =
      options.spawnProcess ?? ((binaryPath) => spawn(binaryPath, [], { stdio: ['pipe', 'pipe', 'pipe'] }))
    this.timeoutMs = options.timeoutMs ?? SELECTION_READER_TIMEOUT_MS
    this.now = options.now ?? (() => Date.now())
  }

  isAvailable(): boolean {
    return this.binaryPath !== null
  }

  isRunning(): boolean {
    return this.child !== null
  }

  /** Spawn the reader once; safe to call repeatedly. */
  initialize(): boolean {
    if (this.child) return true
    if (!this.binaryPath) return false

    try {
      const child = this.spawnProcess(this.binaryPath)
      this.buffer = ''
      child.stdout?.on('data', (chunk) => this.onData(chunk))
      child.stderr?.on('data', (chunk) => {
        console.warn('[SelectionReader]', String(chunk).trim())
      })
      child.on('close', (code) => this.onClose(code))
      child.on('error', (error) => this.onError(error))
      this.child = child
      return true
    } catch (error) {
      console.warn('[SelectionReader] Failed to start:', error)
      this.child = null
      return false
    }
  }

  terminate(): void {
    const child = this.child
    this.child = null
    this.buffer = ''
    this.rejectAll(new Error('Selection reader stopped'))
    if (child) {
      try {
        child.kill()
      } catch {
        // Already gone.
      }
    }
  }

  /** Ask the reader for the current selection. Never throws. */
  async getSelectedText(maxLength = MAX_SELECTED_TEXT_CHARS): Promise<string | null> {
    try {
      const response = await this.request(maxLength)
      if (response.errorCode === 'SELECTION_TOO_LONG') return null
      const text = typeof response.text === 'string' ? response.text : null
      if (!text) return null
      if (text.length > MAX_SELECTED_TEXT_CHARS) return null
      return text
    } catch {
      return null
    }
  }

  private request(maxLength: number): Promise<SelectionReaderResponse> {
    if (!this.child && !this.ensureRunning()) {
      return Promise.reject(new Error('Selection reader process not running'))
    }

    return new Promise<SelectionReaderResponse>((resolve, reject) => {
      const requestId = `req_${++this.seq}_${this.now()}`
      const timer = setTimeout(() => {
        if (!this.pending.delete(requestId)) return
        reject(new Error('Selected text request timed out'))
      }, this.timeoutMs)
      timer.unref?.()

      this.pending.set(requestId, { resolve, reject, timer })

      const command = JSON.stringify({
        command: 'get-text',
        format: 'json',
        maxLength,
        requestId
      })
      try {
        this.child?.stdin?.write(`${command}\n`)
      } catch (error) {
        this.settle(requestId, String(error))
      }
    })
  }

  private ensureRunning(): boolean {
    if (this.child) return true
    const now = this.now()
    this.respawns = this.respawns.filter((at) => now - at < RESPAWN_WINDOW_MS)
    if (this.respawns.length >= MAX_RESPAWNS_PER_WINDOW) {
      console.error('[SelectionReader] Crash-looping; not respawning')
      return false
    }
    this.respawns.push(now)
    return this.initialize()
  }

  private onData(data: Buffer | string): void {
    this.buffer += data.toString()
    if (this.buffer.length > MAX_RESPONSE_BUFFER) {
      this.rejectAll(new Error('Selection reader response too large'))
      this.buffer = ''
      return
    }

    let newline = this.buffer.indexOf('\n')
    while (newline !== -1) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      if (line) this.handleLine(line)
      newline = this.buffer.indexOf('\n')
    }
  }

  private handleLine(line: string): void {
    let response: SelectionReaderResponse
    try {
      response = JSON.parse(line) as SelectionReaderResponse
    } catch {
      console.warn('[SelectionReader] Malformed response:', line.slice(0, 200))
      return
    }
    if (typeof response.requestId !== 'string') return
    const pending = this.pending.get(response.requestId)
    if (!pending) return
    this.pending.delete(response.requestId)
    clearTimeout(pending.timer)
    pending.resolve(response)
  }

  private settle(requestId: string, message: string): void {
    const pending = this.pending.get(requestId)
    if (!pending) return
    this.pending.delete(requestId)
    clearTimeout(pending.timer)
    pending.reject(new Error(message))
  }

  private rejectAll(error: Error): void {
    for (const [, pending] of this.pending) {
      clearTimeout(pending.timer)
      pending.reject(error)
    }
    this.pending.clear()
  }

  private onClose(code: unknown): void {
    this.child = null
    this.buffer = ''
    this.rejectAll(new Error(`Selection reader exited (${String(code)})`))
  }

  private onError(error: unknown): void {
    this.child = null
    this.rejectAll(error instanceof Error ? error : new Error(String(error)))
  }
}

export const selectionReader = new SelectionReaderService()

/** True when the bundled native reader exists on this platform. */
export function isSelectionReaderAvailable(): boolean {
  return selectionReader.isAvailable()
}

/** Warm the process so the first capture is not delayed by a spawn. */
export function initializeSelectionReader(): boolean {
  return selectionReader.initialize()
}

export function stopSelectionReader(): void {
  selectionReader.terminate()
}

/** VoiceOS-compatible helper: the trimmed selection text, or null. */
export async function getSelectedTextString(
  maxLength: number = MAX_SELECTED_TEXT_CHARS
): Promise<string | null> {
  const text = await selectionReader.getSelectedText(maxLength)
  const trimmed = text?.trim()
  return trimmed ? trimmed : null
}
