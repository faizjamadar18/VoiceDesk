import { describe, expect, it, vi } from 'vitest'
import {
  PCM_JITTER_BUFFER_MS,
  SpeechPlayer,
  parsePcmMimeType,
  pcmBytesForMs,
  shouldFlushPcmPreroll,
  type SpeechAudioSink
} from './speech-player'
import { WebAudioSink } from './web-audio-sink'

async function flushMicrotasks(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve()
  }
}

function makeInt16Bytes(samples: number[]): Uint8Array {
  const buf = new ArrayBuffer(samples.length * 2)
  const view = new DataView(buf)
  samples.forEach((sample, i) => view.setInt16(i * 2, sample, true))
  return new Uint8Array(buf)
}

describe('SpeechPlayer audible callbacks', () => {
  it('invokes onScheduled only after decode succeeds and buffer is scheduled, and onError when decode fails', async () => {
    let time = 10
    const scheduledHandles: unknown[] = []
    let failDecode = false

    const sink: SpeechAudioSink = {
      async decode(bytes) {
        if (failDecode) throw new Error('corrupt wav')
        return { handle: { id: bytes[0] }, duration: 0.4 }
      },
      schedule(handle) {
        scheduledHandles.push(handle)
      },
      now: () => time,
      cancel: vi.fn()
    }

    const player = new SpeechPlayer(sink)
    const onScheduled = vi.fn()
    const onError = vi.fn()

    failDecode = true
    player.enqueue(new Uint8Array([1]), { onScheduled, onError })
    await Promise.resolve()
    await Promise.resolve()
    expect(onScheduled).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledTimes(1)
    expect(player.decodeFailures).toBe(1)

    failDecode = false
    player.enqueue(new Uint8Array([2]), { onScheduled, onError })
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()
    expect(scheduledHandles).toHaveLength(1)
    expect(onScheduled).toHaveBeenCalledTimes(1)
    expect(onError).toHaveBeenCalledTimes(1)
  })
})

describe('SpeechPlayer raw PCM16 LE streaming and preroll', () => {
  it('computes 300 ms preroll threshold and parses PCM MIME types', () => {
    expect(PCM_JITTER_BUFFER_MS).toBe(300)
    expect(pcmBytesForMs(24_000, 300)).toBe(14_400)
    expect(shouldFlushPcmPreroll(0, 24_000, true)).toBe(false)
    expect(shouldFlushPcmPreroll(14_399, 24_000, false)).toBe(false)
    expect(shouldFlushPcmPreroll(14_400, 24_000, false)).toBe(true)
    expect(shouldFlushPcmPreroll(100, 24_000, true)).toBe(true)
    expect(parsePcmMimeType('audio/pcm;rate=24000')).toEqual({ sampleRate: 24_000 })
    expect(parsePcmMimeType('audio/wav')).toBeNull()
    expect(parsePcmMimeType(undefined)).toBeNull()
  })

  it('buffers PCM16 below 300 ms, flushes at >= 300 ms, plays subsequent chunks immediately, and skips decode()', async () => {
    const decode = vi.fn(async () => ({ handle: 'wav', duration: 0.2 }))
    const decodedPcm: Array<{ bytes: Uint8Array; sampleRate: number }> = []
    const scheduled: Array<{ handle: unknown; at: number; onEnded: () => void }> = []

    const sink: SpeechAudioSink = {
      decode,
      async decodePcm16(bytes, sampleRate) {
        decodedPcm.push({ bytes: new Uint8Array(bytes), sampleRate })
        return { handle: { sampleCount: bytes.byteLength / 2 }, duration: bytes.byteLength / 2 / sampleRate }
      },
      schedule(handle, at, onEnded) {
        scheduled.push({ handle, at, onEnded })
      },
      now: () => 5,
      cancel: vi.fn()
    }

    const player = new SpeechPlayer(sink)
    const onScheduled = vi.fn()

    // Chunk 1: 10,000 bytes (< 14,400) -> held in preroll
    player.enqueue(new Uint8Array(10_000), { mimeType: 'audio/pcm;rate=24000', onScheduled })
    await flushMicrotasks()
    expect(decodedPcm).toHaveLength(0)
    expect(scheduled).toHaveLength(0)
    expect(onScheduled).not.toHaveBeenCalled()

    // Chunk 2: 4,400 bytes (total 14,400) -> flushes immediately
    player.enqueue(new Uint8Array(4_400), { mimeType: 'audio/pcm;rate=24000' })
    await flushMicrotasks()
    expect(decode).not.toHaveBeenCalled()
    expect(decodedPcm).toHaveLength(1)
    expect(decodedPcm[0].bytes.byteLength).toBe(14_400)
    expect(decodedPcm[0].sampleRate).toBe(24_000)
    expect(scheduled).toHaveLength(1)
    expect(onScheduled).toHaveBeenCalledTimes(1)

    // Chunk 3: 400 bytes (post-preroll) -> plays immediately without buffering
    player.enqueue(new Uint8Array(400), { mimeType: 'audio/pcm;rate=24000' })
    await flushMicrotasks()
    expect(decodedPcm).toHaveLength(2)
    expect(decodedPcm[1].bytes.byteLength).toBe(400)
    expect(scheduled).toHaveLength(2)
    expect(scheduled[1].at).toBeCloseTo(scheduled[0].at + 0.3, 5)
    expect(decode).not.toHaveBeenCalled()
  })

  it('flushes a single chunk >= 300 ms immediately and carries odd bytes cleanly across boundaries', async () => {
    const decodedPcm: Uint8Array[] = []
    const sink: SpeechAudioSink = {
      decode: vi.fn(),
      async decodePcm16(bytes, sampleRate) {
        decodedPcm.push(new Uint8Array(bytes))
        return { handle: null, duration: bytes.byteLength / 2 / sampleRate }
      },
      schedule: vi.fn(),
      now: () => 0,
      cancel: vi.fn()
    }

    const player = new SpeechPlayer(sink)
    const bigOdd = new Uint8Array(14_401)
    bigOdd[14_400] = 0x34 // low byte of next Int16 sample 0x1234
    player.enqueue(bigOdd, { mimeType: 'audio/pcm;rate=24000' })
    await flushMicrotasks()
    expect(decodedPcm).toHaveLength(1)
    expect(decodedPcm[0].byteLength).toBe(14_400)

    // Next 3 bytes: carryover [0x34] + [0x12, 0x78, 0x56] = 4 bytes (2 samples)
    player.enqueue(new Uint8Array([0x12, 0x78, 0x56]), { mimeType: 'audio/pcm;rate=24000' })
    await flushMicrotasks()
    expect(decodedPcm).toHaveLength(2)
    expect(Array.from(decodedPcm[1])).toEqual([0x34, 0x12, 0x78, 0x56])

    // Now test odd split post-preroll: 1 byte alone waits, next 1 byte emits 1 sample
    player.enqueue(new Uint8Array([0xef]), { mimeType: 'audio/pcm;rate=24000' })
    await flushMicrotasks()
    expect(decodedPcm).toHaveLength(2)

    player.enqueue(new Uint8Array([0xbe]), { mimeType: 'audio/pcm;rate=24000' })
    await flushMicrotasks()
    expect(decodedPcm).toHaveLength(3)
    expect(Array.from(decodedPcm[2])).toEqual([0xef, 0xbe])
  })

  it('flushes < 300 ms tail on finish(), awaits completion via finished(), and clears leftover bytes on cancel()', async () => {
    const endCallbacks: Array<() => void> = []
    const decodedPcm: Uint8Array[] = []
    const sink: SpeechAudioSink = {
      decode: vi.fn(),
      async decodePcm16(bytes, sampleRate) {
        decodedPcm.push(new Uint8Array(bytes))
        return { handle: null, duration: bytes.byteLength / 2 / sampleRate }
      },
      schedule(_handle, _at, onEnded) {
        endCallbacks.push(onEnded)
      },
      now: () => 1,
      cancel: vi.fn()
    }

    const player = new SpeechPlayer(sink)
    player.enqueue(makeInt16Bytes([1000, -1000]), { mimeType: 'audio/pcm;rate=24000' })
    await flushMicrotasks()
    expect(decodedPcm).toHaveLength(0)

    player.finish()
    let done = false
    const wait = player.finished().then(() => { done = true })
    await flushMicrotasks()
    expect(decodedPcm).toHaveLength(1)
    expect(decodedPcm[0].byteLength).toBe(4)
    expect(done).toBe(false)

    endCallbacks[0]()
    await wait
    expect(done).toBe(true)

    // cancel() drops buffered preroll and prevents any scheduling
    const cancelledPlayer = new SpeechPlayer(sink)
    cancelledPlayer.enqueue(new Uint8Array(100), { mimeType: 'audio/pcm;rate=24000' })
    cancelledPlayer.cancel()
    cancelledPlayer.finish()
    await flushMicrotasks()
    expect(decodedPcm).toHaveLength(1)
    expect(sink.cancel).toHaveBeenCalledTimes(1)
  })

  it('WebAudioSink decodes PCM16 LE via createBuffer without decodeAudioData or forced AudioContext sampleRate', async () => {
    const ctorOptions: unknown[] = []
    const decodeAudioData = vi.fn()
    const channelData = new Float32Array(2)
    const createBuffer = vi.fn((channels: number, length: number, sampleRate: number) => ({
      numberOfChannels: channels,
      length,
      sampleRate,
      duration: length / sampleRate,
      getChannelData: () => channelData
    }))

    const OrigAudioContext = globalThis.AudioContext
    globalThis.AudioContext = class MockAudioContext {
      state = 'running'
      currentTime = 0
      constructor(options?: unknown) {
        ctorOptions.push(options)
      }
      decodeAudioData = decodeAudioData
      createBuffer = createBuffer
    } as unknown as typeof AudioContext

    try {
      const sink = new WebAudioSink()
      const pcm = makeInt16Bytes([16384, -32768])
      const decoded = await sink.decodePcm16(pcm, 24_000)
      expect(ctorOptions).toEqual([undefined])
      expect(decodeAudioData).not.toHaveBeenCalled()
      expect(createBuffer).toHaveBeenCalledWith(1, 2, 24_000)
      expect(channelData[0]).toBeCloseTo(16384 / 32768, 5)
      expect(channelData[1]).toBeCloseTo(-1, 5)
      expect(decoded.duration).toBeCloseTo(2 / 24_000, 6)
    } finally {
      globalThis.AudioContext = OrigAudioContext
    }
  })
})
