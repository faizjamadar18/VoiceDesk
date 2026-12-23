import { describe, expect, it, vi } from 'vitest'
import { IPC, type SpeechChunkPayload } from '../shared/types'
import {
  DEFAULT_KOKORO_SAMPLE_RATE,
  float32ToPcm16Le,
  pcm16DurationMs,
  pcmMimeType,
  trimTrailingSilencePcm
} from './speech-audio'
import { SpeechStreamBridge } from './speech-stream'
import { KokoroSynthesizerEngine, SpeechSynthesizer } from './speech-synthesizer'
import { WorkerSpeechEngine, type WorkerLike } from './speech-worker-engine'

function makeFakeWav(): ArrayBuffer {
  const buf = new ArrayBuffer(44 + 4)
  const view = new DataView(buf)
  const writeAscii = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i))
  }
  writeAscii(0, 'RIFF')
  view.setUint32(4, buf.byteLength - 8, true)
  writeAscii(8, 'WAVE')
  writeAscii(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, 24000, true)
  view.setUint32(28, 48000, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeAscii(36, 'data')
  view.setUint32(40, 4, true)
  view.setInt16(44, 12000, true)
  view.setInt16(46, -12000, true)
  return buf
}

describe('PCM16 LE streaming helpers', () => {
  it('trims trailing silence directly on Float32Array samples and keeps tail pad', () => {
    const sampleRate = 1000
    const samples = new Float32Array(600)
    samples[49] = 0.5 // last audible at index 49 (50 ms)

    const trimmed = trimTrailingSilencePcm(samples, sampleRate, {
      keepSilenceMs: 100,
      threshold: 0.004
    })
    expect(trimmed.length).toBe(150)
    expect(samples.length).toBe(600) // pure: input untouched
  })

  it('clamps out-of-range and non-finite Float32 samples into little-endian Int16 bytes', () => {
    const bytes = float32ToPcm16Le(new Float32Array([2, -2, 0.5, -0.5, Number.NaN]))
    expect(bytes.byteLength).toBe(10)
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    expect(view.getInt16(0, true)).toBe(32767)
    expect(view.getInt16(2, true)).toBe(-32768)
    expect(view.getInt16(4, true)).toBe(Math.round(0.5 * 0x7fff))
    expect(view.getInt16(6, true)).toBe(Math.round(-0.5 * 0x8000))
    expect(view.getInt16(8, true)).toBe(0)
    expect(pcm16DurationMs(bytes, 24000)).toBeCloseTo((5 / 24000) * 1000)
    expect(pcmMimeType(DEFAULT_KOKORO_SAMPLE_RATE)).toBe('audio/pcm;rate=24000')
  })
})

describe('raw PCM16 LE speech streaming end-to-end', () => {
  it('streams trimmed raw PCM16 LE without RIFF header while synthesize() keeps returning WAV', async () => {
    const sampleRate = 24_000
    const rawSamples = new Float32Array(sampleRate) // 1.0 s
    for (let i = 0; i < 4800; i += 1) rawSamples[i] = 0.25 // first 200 ms audible, rest silence
    const toWav = vi.fn(() => makeFakeWav())

    const engine = new KokoroSynthesizerEngine({
      loader: async () => ({
        generate: async () => ({
          audio: rawSamples,
          sampling_rate: sampleRate,
          toWav
        })
      })
    })

    // stream() yields raw PCM16 LE without calling toWav()
    const chunks: Array<{ text: string; audio: Uint8Array; mimeType?: string }> = []
    for await (const chunk of engine.stream('Hello world.')) {
      chunks.push(chunk)
    }
    expect(chunks).toHaveLength(1)
    expect(chunks[0].mimeType).toBe('audio/pcm;rate=24000')
    expect(chunks[0].audio.byteLength % 2).toBe(0)
    // 200 ms audible + 100 ms kept silence = 300 ms = 7,200 samples = 14,400 bytes
    expect(chunks[0].audio.byteLength).toBe(14_400)
    expect(String.fromCharCode(...chunks[0].audio.subarray(0, 4))).not.toBe('RIFF')
    expect(toWav).not.toHaveBeenCalled()

    // synthesize() still returns WAV
    const wav = await engine.synthesize('Hello world.')
    expect(wav).not.toBeNull()
    expect(String.fromCharCode(...wav!.subarray(0, 4))).toBe('RIFF')
    expect(toWav).toHaveBeenCalledTimes(1)
  })

  it('forwards mimeType through SpeechSynthesizer, WorkerSpeechEngine, and SpeechStreamBridge', async () => {
    const pcmBytes = new Uint8Array([0x01, 0x02, 0x03, 0x04])
    const listeners = new Map<string, (arg: unknown) => void>()
    const fakeWorker: WorkerLike = {
      on(event, listener) {
        listeners.set(event, listener as (arg: unknown) => void)
      },
      postMessage(message) {
        const msg = message as { type: string; id: string }
        if (msg.type === 'stream') {
          queueMicrotask(() => {
            listeners.get('message')?.({
              type: 'chunk',
              id: msg.id,
              index: 0,
              text: 'Hi there.',
              audio: pcmBytes,
              mimeType: 'audio/pcm;rate=24000'
            })
            listeners.get('message')?.({ type: 'done', id: msg.id })
          })
        }
      },
      terminate: () => Promise.resolve(0)
    }

    const workerEngine = new WorkerSpeechEngine({ createWorker: () => fakeWorker })
    const synthesizer = new SpeechSynthesizer({ engine: workerEngine })
    const sent: Array<{ channel: string; payload: unknown }> = []
    const bridge = new SpeechStreamBridge({
      synthesizeStream: (text, options) => synthesizer.synthesizeStream(text, options),
      send: (channel, payload) => sent.push({ channel, payload })
    })

    bridge.start('req-1', 'Hi there.')
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(sent).toHaveLength(2)
    expect(sent[0].channel).toBe(IPC.speechChunk)
    expect(sent[0].payload as SpeechChunkPayload).toEqual({
      requestId: 'req-1',
      index: 0,
      text: 'Hi there.',
      audio: pcmBytes,
      mimeType: 'audio/pcm;rate=24000'
    })
    expect(sent[1].channel).toBe(IPC.speechStreamDone)
  })
})
