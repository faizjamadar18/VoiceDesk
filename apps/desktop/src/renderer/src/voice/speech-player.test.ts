import { describe, expect, it, vi } from 'vitest'
import { SpeechPlayer, type SpeechAudioSink } from './speech-player'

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
