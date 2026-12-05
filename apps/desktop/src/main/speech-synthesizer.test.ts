import { describe, expect, it, vi } from 'vitest'
import { KokoroSynthesizerEngine, type KokoroModel } from './speech-synthesizer'

function makeFakeModel(wavBytes = new Uint8Array([1, 2, 3, 4])): KokoroModel {
  return {
    generate: vi.fn(async () => ({
      toWav: () => wavBytes.slice().buffer
    }))
  }
}

describe('KokoroSynthesizerEngine', () => {
  it('clears cached modelPromise after a transient loader failure so subsequent synthesize retries cleanly', async () => {
    const model = makeFakeModel()
    const loader = vi
      .fn<() => Promise<KokoroModel>>()
      .mockRejectedValueOnce(new Error('Transient network failure'))
      .mockResolvedValueOnce(model)

    const engine = new KokoroSynthesizerEngine({ loader })

    await expect(engine.synthesize('Hello world')).rejects.toThrow('Transient network failure')

    const audio = await engine.synthesize('Hello again')
    expect(audio).toEqual(new Uint8Array([1, 2, 3, 4]))
    expect(loader).toHaveBeenCalledTimes(2)

    // Successful load remains cached for subsequent calls
    await engine.synthesize('Third call')
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('recovers cleanly in stream() after a transient loader failure', async () => {
    const model = makeFakeModel(new Uint8Array([5, 6, 7, 8]))
    const loader = vi
      .fn<() => Promise<KokoroModel>>()
      .mockRejectedValueOnce(new Error('Model download interrupted'))
      .mockResolvedValueOnce(model)

    const engine = new KokoroSynthesizerEngine({ loader })

    const firstAttempt = async () => {
      const chunks: Array<{ text: string; audio: Uint8Array }> = []
      for await (const chunk of engine.stream('First sentence.')) {
        chunks.push(chunk)
      }
      return chunks
    }

    await expect(firstAttempt()).rejects.toThrow('Model download interrupted')

    const secondChunks: Array<{ text: string; audio: Uint8Array }> = []
    for await (const chunk of engine.stream('Second sentence.')) {
      secondChunks.push(chunk)
    }

    expect(secondChunks).toEqual([{ text: 'Second sentence.', audio: new Uint8Array([5, 6, 7, 8]) }])
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('recovers cleanly when warmup() encounters a transient loader failure before subsequent warmup/synthesize/stream', async () => {
    const model = makeFakeModel(new Uint8Array([9, 10, 11, 12]))
    const loader = vi
      .fn<() => Promise<KokoroModel>>()
      .mockRejectedValueOnce(new Error('Warmup fetch failed'))
      .mockResolvedValueOnce(model)

    const engine = new KokoroSynthesizerEngine({ loader })

    // Warmup is best effort and does not throw
    await expect(engine.warmup()).resolves.toBeUndefined()
    expect(loader).toHaveBeenCalledTimes(1)

    // Subsequent warmup retries loading and warms up the model
    await expect(engine.warmup()).resolves.toBeUndefined()
    expect(loader).toHaveBeenCalledTimes(2)
    expect(model.generate).toHaveBeenCalledWith('Ready.', expect.any(Object))

    // Subsequent synthesize reuses the now-loaded model
    const audio = await engine.synthesize('Ready to speak')
    expect(audio).toEqual(new Uint8Array([9, 10, 11, 12]))
    expect(loader).toHaveBeenCalledTimes(2)
  })

  it('shares a single in-flight loader call across concurrent callers and retries after rejection', async () => {
    let rejectFirst!: (error: Error) => void
    const firstPromise = new Promise<KokoroModel>((_resolve, reject) => {
      rejectFirst = reject
    })
    const model = makeFakeModel()
    const loader = vi
      .fn<() => Promise<KokoroModel>>()
      .mockReturnValueOnce(firstPromise)
      .mockResolvedValueOnce(model)

    const engine = new KokoroSynthesizerEngine({ loader })

    const p1 = engine.synthesize('One')
    const p2 = engine.synthesize('Two')
    await Promise.resolve()
    expect(loader).toHaveBeenCalledTimes(1)

    rejectFirst(new Error('Concurrent load failed'))
    await expect(p1).rejects.toThrow('Concurrent load failed')
    await expect(p2).rejects.toThrow('Concurrent load failed')

    const retried = await engine.synthesize('Three')
    expect(retried).toEqual(new Uint8Array([1, 2, 3, 4]))
    expect(loader).toHaveBeenCalledTimes(2)
  })
})
