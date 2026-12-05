import { describe, expect, it, vi } from 'vitest'
import { IPC } from '../shared/types'
import { SpeechStreamBridge } from './speech-stream'
import type { SpeechSynthesizerEngine } from './speech-synthesizer'
import { WorkerSpeechEngine, type WorkerLike } from './speech-worker-engine'

class FakeWorker implements WorkerLike {
  readonly posted: unknown[] = []
  private messageListeners: Array<(message: unknown) => void> = []
  private errorListeners: Array<(error: Error) => void> = []
  onPostMessage?: (message: unknown, worker: FakeWorker) => void
  terminated = false

  postMessage(message: unknown): void {
    this.posted.push(message)
    this.onPostMessage?.(message, this)
  }

  on(event: 'message' | 'error', listener: ((message: unknown) => void) | ((error: Error) => void)): void {
    if (event === 'message') {
      this.messageListeners.push(listener as (message: unknown) => void)
    } else {
      this.errorListeners.push(listener as (error: Error) => void)
    }
  }

  emitMessage(message: unknown): void {
    for (const listener of this.messageListeners) {
      listener(message)
    }
  }

  emitError(error: Error): void {
    for (const listener of this.errorListeners) {
      listener(error)
    }
  }

  terminate(): Promise<number> {
    this.terminated = true
    return Promise.resolve(0)
  }
}

describe('WorkerSpeechEngine', () => {
  it('runs single-shot synthesize on the worker thread with voice and speed options', async () => {
    const worker = new FakeWorker()
    const audioBytes = new Uint8Array([1, 2, 3, 4])
    worker.onPostMessage = (raw) => {
      const msg = raw as { type: string; id: string }
      if (msg.type === 'synthesize') {
        queueMicrotask(() => {
          worker.emitMessage({ type: 'synthesized', id: msg.id, audio: audioBytes })
        })
      }
    }

    const fallback: SpeechSynthesizerEngine = {
      synthesize: vi.fn().mockResolvedValue(new Uint8Array([9, 9]))
    }

    const engine = new WorkerSpeechEngine({
      createWorker: () => worker,
      fallback
    })

    const result = await engine.synthesize('Hello world', { voice: 'bm_george', speed: 1.2 })

    expect(result).toEqual(audioBytes)
    expect(fallback.synthesize).not.toHaveBeenCalled()
    expect(worker.posted).toEqual([
      {
        type: 'synthesize',
        id: 'speech-1',
        text: 'Hello world',
        voice: 'bm_george',
        speed: 1.2
      }
    ])
  })

  it('returns null when worker synthesis resolves with null', async () => {
    const worker = new FakeWorker()
    worker.onPostMessage = (raw) => {
      const msg = raw as { type: string; id: string }
      if (msg.type === 'synthesize') {
        queueMicrotask(() => {
          worker.emitMessage({ type: 'synthesized', id: msg.id, audio: null })
        })
      }
    }

    const engine = new WorkerSpeechEngine({
      createWorker: () => worker
    })

    const result = await engine.synthesize('   ')
    expect(result).toBeNull()
  })

  it('falls back to fallback.synthesize when worker sends an error message and fallback is configured', async () => {
    const worker = new FakeWorker()
    worker.onPostMessage = (raw) => {
      const msg = raw as { type: string; id: string }
      if (msg.type === 'synthesize') {
        queueMicrotask(() => {
          worker.emitMessage({ type: 'error', id: msg.id, message: 'Kokoro decode error' })
        })
      }
    }

    const fallbackBytes = new Uint8Array([9, 10])
    const fallback: SpeechSynthesizerEngine = {
      synthesize: vi.fn().mockResolvedValue(fallbackBytes)
    }

    const engine = new WorkerSpeechEngine({
      createWorker: () => worker,
      fallback
    })

    const result = await engine.synthesize('Hello', { voice: 'bm_george', speed: 1.25 })
    expect(result).toEqual(fallbackBytes)
    expect(fallback.synthesize).toHaveBeenCalledWith('Hello', { voice: 'bm_george', speed: 1.25 })
  })

  it('rejects synthesize when worker sends an error message and no fallback is configured', async () => {
    const worker = new FakeWorker()
    worker.onPostMessage = (raw) => {
      const msg = raw as { type: string; id: string }
      if (msg.type === 'synthesize') {
        queueMicrotask(() => {
          worker.emitMessage({ type: 'error', id: msg.id, message: 'Kokoro decode error' })
        })
      }
    }

    const engine = new WorkerSpeechEngine({
      createWorker: () => worker
    })

    await expect(engine.synthesize('Hello')).rejects.toThrow('Kokoro decode error')
  })

  it('falls back to fallback.synthesize when spawning the worker fails', async () => {
    const fallbackBytes = new Uint8Array([7, 8])
    const fallback: SpeechSynthesizerEngine = {
      synthesize: vi.fn().mockResolvedValue(fallbackBytes)
    }

    const engine = new WorkerSpeechEngine({
      createWorker: () => {
        throw new Error('Cannot spawn worker')
      },
      fallback
    })

    const result = await engine.synthesize('Hello', { voice: 'af_bella', speed: 0.85 })

    expect(result).toEqual(fallbackBytes)
    expect(fallback.synthesize).toHaveBeenCalledWith('Hello', { voice: 'af_bella', speed: 0.85 })
  })

  it('falls back to fallback.synthesize when posting to the worker fails', async () => {
    const fallbackBytes = new Uint8Array([5, 6])
    const fallback: SpeechSynthesizerEngine = {
      synthesize: vi.fn().mockResolvedValue(fallbackBytes)
    }
    const brokenWorker: WorkerLike = {
      postMessage: () => {
        throw new Error('postMessage failed')
      },
      on: () => undefined,
      terminate: () => Promise.resolve(0)
    }

    const engine = new WorkerSpeechEngine({
      createWorker: () => brokenWorker,
      fallback
    })

    const result = await engine.synthesize('Hello', { voice: 'am_michael', speed: 2.0 })

    expect(result).toEqual(fallbackBytes)
    expect(fallback.synthesize).toHaveBeenCalledWith('Hello', { voice: 'am_michael', speed: 2.0 })
  })

  it('falls back to fallback.synthesize when worker emits an error event and fallback is configured', async () => {
    const worker = new FakeWorker()
    const fallbackBytes = new Uint8Array([11, 12])
    const fallback: SpeechSynthesizerEngine = {
      synthesize: vi.fn().mockResolvedValue(fallbackBytes)
    }

    const engine = new WorkerSpeechEngine({
      createWorker: () => worker,
      fallback
    })

    const promise = engine.synthesize('Hello', { voice: 'af_sky', speed: 1.1 })
    worker.emitError(new Error('Worker crashed'))

    await expect(promise).resolves.toEqual(fallbackBytes)
    expect(fallback.synthesize).toHaveBeenCalledWith('Hello', { voice: 'af_sky', speed: 1.1 })
  })

  it('rejects pending synthesize when worker emits an error event and no fallback is configured', async () => {
    const worker = new FakeWorker()
    const engine = new WorkerSpeechEngine({
      createWorker: () => worker
    })

    const promise = engine.synthesize('Hello')
    worker.emitError(new Error('Worker crashed'))

    await expect(promise).rejects.toThrow('Worker crashed')
  })

  it('forwards voice and speed on stream()', async () => {
    const worker = new FakeWorker()
    const chunkAudio = new Uint8Array([10, 20])
    worker.onPostMessage = (raw) => {
      const msg = raw as { type: string; id: string }
      if (msg.type === 'stream') {
        queueMicrotask(() => {
          worker.emitMessage({ type: 'chunk', id: msg.id, text: 'Hi', audio: chunkAudio })
          worker.emitMessage({ type: 'done', id: msg.id })
        })
      }
    }

    const engine = new WorkerSpeechEngine({
      createWorker: () => worker
    })

    const chunks: Array<{ text: string; audio: Uint8Array }> = []
    for await (const chunk of engine.stream('Hi', { voice: 'af_nicole', speed: 0.85 })) {
      chunks.push(chunk)
    }

    expect(chunks).toEqual([{ text: 'Hi', audio: chunkAudio }])
    expect(worker.posted).toEqual([
      {
        type: 'stream',
        id: 'speech-1',
        text: 'Hi',
        voice: 'af_nicole',
        speed: 0.85
      }
    ])
  })
})

describe('SpeechStreamBridge', () => {
  it('forwards voice and speed options to synthesizeStream', async () => {
    const sent: Array<{ channel: string; payload: unknown }> = []
    const synthesizeStream = vi.fn(async function* () {
      yield { index: 0, text: 'Hello', audio: new Uint8Array([1, 2]) }
    })

    const bridge = new SpeechStreamBridge({
      synthesizeStream,
      send: (channel, payload) => sent.push({ channel, payload })
    })

    bridge.start('req-1', 'Hello', { voice: 'bm_george', speed: 2.0 })
    await new Promise((resolve) => setTimeout(resolve, 10))

    expect(synthesizeStream).toHaveBeenCalledWith('Hello', { voice: 'bm_george', speed: 2.0 })
    expect(sent.map((entry) => entry.channel)).toEqual([IPC.speechChunk, IPC.speechStreamDone])
  })
})
