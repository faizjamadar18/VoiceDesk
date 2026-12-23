export interface DecodedSpeechAudio {
  handle: unknown
  duration: number
}

export interface SpeechAudioSink {
  decode(bytes: Uint8Array): Promise<DecodedSpeechAudio>
  decodePcm16?(bytes: Uint8Array, sampleRate: number): Promise<DecodedSpeechAudio>
  schedule(handle: unknown, at: number, onEnded: () => void): void
  now(): number
  cancel(): void
}

export interface SpeechPlayerOptions {
  /** Small head start so the first buffer never starts in the past. Default 0.05s. */
  leadSeconds?: number
}

export interface SpeechPlayerEnqueueCallbacks {
  mimeType?: string
  onScheduled?: () => void
  onError?: () => void
}

const DEFAULT_LEAD_SECONDS = 0.05
const DEFAULT_PCM_SAMPLE_RATE = 24_000

/** Matches VoiceOS 0.1.45 `PCM_JITTER_BUFFER_MS` preroll before starting PCM playback. */
export const PCM_JITTER_BUFFER_MS = 300

export function pcmBytesForMs(sampleRate: number, ms: number): number {
  return Math.round((sampleRate * 2 * ms) / 1000)
}

export function shouldFlushPcmPreroll(
  bufferedBytes: number,
  sampleRate: number,
  isFinal: boolean
): boolean {
  if (bufferedBytes <= 0) return false
  if (isFinal) return true
  return bufferedBytes >= pcmBytesForMs(sampleRate, PCM_JITTER_BUFFER_MS)
}

export function parsePcmMimeType(mimeType?: string): { sampleRate: number } | null {
  if (typeof mimeType !== 'string' || !/^audio\/pcm\b/i.test(mimeType.trim())) {
    return null
  }
  const match = /\brate\s*=\s*(\d+)/i.exec(mimeType)
  const parsed = match ? Number.parseInt(match[1], 10) : DEFAULT_PCM_SAMPLE_RATE
  const sampleRate = Number.isFinite(parsed) && parsed > 0 ? parsed : DEFAULT_PCM_SAMPLE_RATE
  return { sampleRate }
}

/**
 * Plays decoded speech buffers back to back. Decoding stays in arrival order,
 * so a slow decode can never reorder playback. Buffers are scheduled against a
 * running cursor, which keeps consecutive sentences gapless whenever synthesis
 * stays ahead of playback.
 *
 * Raw PCM16 LE chunks (`audio/pcm;rate=...`) accumulate until a 300 ms preroll
 * is buffered (or `finish()` is called), then bypass `decodeAudioData()` via
 * `sink.decodePcm16()` with odd-byte carryover across chunk boundaries.
 */
export class SpeechPlayer {
  private readonly sink: SpeechAudioSink
  private readonly leadSeconds: number
  private cursor: number | null = null
  private pending = 0
  private decodes: Promise<void> = Promise.resolve()
  private waiters: Array<() => void> = []
  private stopped = false
  private lateJoinCount = 0
  private decodeFailureCount = 0

  private pcmPrerollChunks: Uint8Array[] = []
  private pcmPrerollBytes = 0
  private pcmPrerollCallbacks: SpeechPlayerEnqueueCallbacks[] = []
  private pcmPrerollFlushed = false
  private pcmSampleRate: number | null = null
  private pcmLeftoverByte: number | null = null

  constructor(sink: SpeechAudioSink, options: SpeechPlayerOptions = {}) {
    this.sink = sink
    const lead = options.leadSeconds
    this.leadSeconds =
      typeof lead === 'number' && Number.isFinite(lead) && lead >= 0
        ? lead
        : DEFAULT_LEAD_SECONDS
  }

  /** Test/telemetry only: number of buffers that arrived after their slot passed. */
  get lateJoins(): number {
    return this.lateJoinCount
  }

  /** Test/telemetry only: number of buffers dropped because decoding failed. */
  get decodeFailures(): number {
    return this.decodeFailureCount
  }

  enqueue(bytes: Uint8Array, callbacks?: SpeechPlayerEnqueueCallbacks): void {
    if (this.stopped) return

    const pcm = parsePcmMimeType(callbacks?.mimeType)
    if (pcm === null) {
      if (this.pcmPrerollBytes > 0) {
        this.flushPcmPreroll()
      }
      this.pending += 1
      this.decodes = this.decodes.then(() => this.playOne(bytes, callbacks))
      return
    }

    if (this.pcmSampleRate !== null && this.pcmSampleRate !== pcm.sampleRate) {
      if (this.pcmPrerollBytes > 0) {
        this.flushPcmPreroll()
      }
      this.pcmLeftoverByte = null
    }
    this.pcmSampleRate = pcm.sampleRate

    if (bytes.byteLength === 0) return

    if (!this.pcmPrerollFlushed) {
      this.pcmPrerollChunks.push(bytes)
      this.pcmPrerollBytes += bytes.byteLength
      if (callbacks) this.pcmPrerollCallbacks.push(callbacks)

      const totalAvailable = this.pcmPrerollBytes + (this.pcmLeftoverByte !== null ? 1 : 0)
      if (shouldFlushPcmPreroll(totalAvailable, pcm.sampleRate, false)) {
        this.flushPcmPreroll()
      }
      return
    }

    this.dispatchPcmBytes([bytes], pcm.sampleRate, callbacks ? [callbacks] : [])
  }

  /** Flushes any buffered PCM16 preroll shorter than 300 ms when the stream ends. */
  finish(): void {
    if (this.stopped) return
    if (this.pcmPrerollBytes > 0) {
      this.flushPcmPreroll()
    }
    this.pcmLeftoverByte = null
  }

  /** Resolves once every enqueued buffer has finished playing. */
  finished(): Promise<void> {
    if (this.stopped || this.pending === 0) return Promise.resolve()
    return new Promise((resolve) => {
      this.waiters.push(resolve)
    })
  }

  cancel(): void {
    if (this.stopped) return
    this.stopped = true
    this.pending = 0
    this.cursor = null
    this.resetPcmState()
    this.sink.cancel()
    this.releaseWaiters()
  }

  private flushPcmPreroll(): void {
    const chunks = this.pcmPrerollChunks
    const callbacks = this.pcmPrerollCallbacks
    const sampleRate = this.pcmSampleRate ?? DEFAULT_PCM_SAMPLE_RATE
    this.pcmPrerollChunks = []
    this.pcmPrerollBytes = 0
    this.pcmPrerollCallbacks = []
    this.pcmPrerollFlushed = true

    if (chunks.length === 0) return
    this.dispatchPcmBytes(chunks, sampleRate, callbacks)
  }

  private dispatchPcmBytes(
    chunks: Uint8Array[],
    sampleRate: number,
    callbacks: SpeechPlayerEnqueueCallbacks[]
  ): void {
    const evenBytes = this.takeEvenPcmBytes(chunks)
    if (evenBytes.byteLength < 2) return

    this.pending += 1
    this.decodes = this.decodes.then(() => this.playOnePcm(evenBytes, sampleRate, callbacks))
  }

  private takeEvenPcmBytes(chunks: Uint8Array[]): Uint8Array {
    const hasLeftover = this.pcmLeftoverByte !== null
    let combined: Uint8Array
    if (!hasLeftover && chunks.length === 1) {
      combined = chunks[0]
    } else {
      let total = hasLeftover ? 1 : 0
      for (const chunk of chunks) total += chunk.byteLength
      combined = new Uint8Array(total)
      let offset = 0
      if (hasLeftover) {
        combined[0] = this.pcmLeftoverByte as number
        offset = 1
      }
      for (const chunk of chunks) {
        combined.set(chunk, offset)
        offset += chunk.byteLength
      }
    }

    if (combined.byteLength % 2 === 1) {
      this.pcmLeftoverByte = combined[combined.byteLength - 1]
      return combined.subarray(0, combined.byteLength - 1)
    }
    this.pcmLeftoverByte = null
    return combined
  }

  private resetPcmState(): void {
    this.pcmPrerollChunks = []
    this.pcmPrerollBytes = 0
    this.pcmPrerollCallbacks = []
    this.pcmPrerollFlushed = false
    this.pcmSampleRate = null
    this.pcmLeftoverByte = null
  }

  private async playOne(
    bytes: Uint8Array,
    callbacks?: SpeechPlayerEnqueueCallbacks
  ): Promise<void> {
    if (this.stopped) return

    let decoded: DecodedSpeechAudio
    try {
      decoded = await this.sink.decode(bytes)
    } catch {
      this.decodeFailureCount += 1
      this.settleBuffer()
      callbacks?.onError?.()
      return
    }
    this.scheduleDecoded(decoded, callbacks ? [callbacks] : [])
  }

  private async playOnePcm(
    bytes: Uint8Array,
    sampleRate: number,
    callbacks: SpeechPlayerEnqueueCallbacks[]
  ): Promise<void> {
    if (this.stopped) return

    let decoded: DecodedSpeechAudio
    try {
      if (typeof this.sink.decodePcm16 !== 'function') {
        throw new Error('SpeechAudioSink does not support PCM16 decoding')
      }
      decoded = await this.sink.decodePcm16(bytes, sampleRate)
    } catch {
      this.decodeFailureCount += 1
      this.settleBuffer()
      for (const cb of callbacks) cb.onError?.()
      return
    }
    this.scheduleDecoded(decoded, callbacks)
  }

  private scheduleDecoded(
    decoded: DecodedSpeechAudio,
    callbacks: SpeechPlayerEnqueueCallbacks[]
  ): void {
    if (this.stopped) return

    const duration =
      Number.isFinite(decoded.duration) && decoded.duration > 0 ? decoded.duration : 0
    const earliest = this.sink.now() + this.leadSeconds
    const previousEnd = this.cursor
    const start = previousEnd === null ? earliest : Math.max(earliest, previousEnd)
    if (previousEnd !== null && start > previousEnd) this.lateJoinCount += 1
    this.cursor = start + duration

    let ended = false
    const onEnded = (): void => {
      if (ended) return
      ended = true
      if (this.stopped) return
      this.settleBuffer()
    }

    try {
      this.sink.schedule(decoded.handle, start, onEnded)
      for (const cb of callbacks) cb.onScheduled?.()
    } catch {
      this.settleBuffer()
      for (const cb of callbacks) cb.onError?.()
    }
  }

  private settleBuffer(): void {
    if (this.pending > 0) this.pending -= 1
    if (this.pending === 0) this.releaseWaiters()
  }

  private releaseWaiters(): void {
    const waiters = this.waiters
    this.waiters = []
    for (const resolve of waiters) resolve()
  }
}
