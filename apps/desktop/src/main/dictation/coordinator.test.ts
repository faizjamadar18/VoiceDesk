import { describe, expect, it, vi } from 'vitest'
import { encodePcm16, encodeWav } from '../pcm'
import {
  DictationCoordinator,
  NotchAudioCaptureProvider,
  type AudioCaptureProvider
} from './coordinator'
import type { TranscriptionClient } from './transcription'
import type { PillWindowController } from './pill-window'

function makeFakePill() {
  return {
    startRecording: vi.fn(),
    setHandsFree: vi.fn(),
    updateTargetApp: vi.fn(),
    setAudioLevel: vi.fn(),
    startTranscribing: vi.fn(),
    showSuccess: vi.fn(),
    showError: vi.fn(),
    showMicNotice: vi.fn(),
    clearMicNotice: vi.fn(),
    cancel: vi.fn()
  }
}

function makeCoordinator(options: {
  audioCapture: AudioCaptureProvider
  transcribeText?: string
  transcribe?: TranscriptionClient['transcribe']
  pillController?: ReturnType<typeof makeFakePill> | Partial<PillWindowController>
}) {
  const transcribe =
    options.transcribe ??
    vi.fn(async () => ({ text: options.transcribeText ?? 'hello world', latencyMs: 0 }))
  const paste = vi.fn(async () => {})
  const coordinator = new DictationCoordinator({
    audioCapture: options.audioCapture,
    transcriptionClient: { transcribe },
    pasteService: { paste },
    resolveWindowContext: () => null,
    pillController: options.pillController as PillWindowController | undefined
  })
  return { coordinator, transcribe, paste }
}

describe('DictationCoordinator mic notices', () => {
  it('shows no-signal mic notice for empty audio buffer and skips transcription', async () => {
    const pill = makeFakePill()
    const audioCapture: AudioCaptureProvider = {
      start: vi.fn(),
      stop: vi.fn(async () => ({ audio: new Uint8Array(0), mimeType: 'audio/wav' })),
      cancel: vi.fn()
    }
    const { coordinator, transcribe, paste } = makeCoordinator({
      audioCapture,
      pillController: pill
    })

    await coordinator.start()
    const result = await coordinator.stop()

    expect(result).toBeNull()
    expect(transcribe).not.toHaveBeenCalled()
    expect(paste).not.toHaveBeenCalled()
    expect(pill.showMicNotice).toHaveBeenCalledWith('no-signal')
    expect(pill.showError).not.toHaveBeenCalled()
    expect(coordinator.getState()).toBe('idle')
  })

  it('shows no-signal mic notice for 44-byte empty WAV from NotchAudioCaptureProvider', async () => {
    const pill = makeFakePill()
    const capture = new NotchAudioCaptureProvider()
    const { coordinator, transcribe, paste } = makeCoordinator({
      audioCapture: capture,
      pillController: pill
    })

    await coordinator.start()
    const result = await coordinator.stop()

    expect(result).toBeNull()
    expect(transcribe).not.toHaveBeenCalled()
    expect(paste).not.toHaveBeenCalled()
    expect(pill.showMicNotice).toHaveBeenCalledWith('no-signal')
    expect(pill.showError).not.toHaveBeenCalled()
  })

  it('shows no-signal mic notice for strictly all-zero WAV with >= 16,000 samples', async () => {
    const pill = makeFakePill()
    const capture = new NotchAudioCaptureProvider()
    const { coordinator, transcribe, paste } = makeCoordinator({
      audioCapture: capture,
      pillController: pill
    })

    await coordinator.start()
    coordinator.pushAudio(new Float32Array(16_000), 16_000)
    const result = await coordinator.stop()

    expect(result).toBeNull()
    expect(transcribe).not.toHaveBeenCalled()
    expect(paste).not.toHaveBeenCalled()
    expect(pill.showMicNotice).toHaveBeenCalledWith('no-signal')
    expect(pill.showError).not.toHaveBeenCalled()
  })

  it('transcribes non-silent audio and shows no-signal notice when transcript has no speakable content', async () => {
    const pill = makeFakePill()
    const capture = new NotchAudioCaptureProvider()
    const { coordinator, transcribe, paste } = makeCoordinator({
      audioCapture: capture,
      transcribeText: '...',
      pillController: pill
    })

    await coordinator.start()
    coordinator.pushAudio(new Float32Array(16_000).fill(0.1), 16_000)
    const result = await coordinator.stop()

    expect(result).toBeNull()
    expect(transcribe).toHaveBeenCalledTimes(1)
    expect(paste).not.toHaveBeenCalled()
    expect(pill.showMicNotice).toHaveBeenCalledWith('no-signal')
    expect(pill.showError).not.toHaveBeenCalled()
  })

  it('falls back to showError when mocked pillController omits showMicNotice', async () => {
    const pill = {
      startRecording: vi.fn(),
      setHandsFree: vi.fn(),
      updateTargetApp: vi.fn(),
      setAudioLevel: vi.fn(),
      startTranscribing: vi.fn(),
      showSuccess: vi.fn(),
      showError: vi.fn(),
      cancel: vi.fn()
    }
    const wav = encodeWav(encodePcm16(new Float32Array(16_000)), 16_000)
    const audioCapture: AudioCaptureProvider = {
      start: vi.fn(),
      stop: vi.fn(async () => ({ audio: wav, mimeType: 'audio/wav' })),
      cancel: vi.fn()
    }
    const { coordinator } = makeCoordinator({
      audioCapture,
      pillController: pill as unknown as Partial<PillWindowController>
    })

    await coordinator.start()
    await coordinator.stop()

    expect(pill.showError).toHaveBeenCalledWith('No audio detected')
  })

  it('classifies capture start errors for permission-denied and device-missing notices', async () => {
    const pill = makeFakePill()
    const denied = Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })
    const missing = Object.assign(new Error('Requested device not found'), { name: 'NotFoundError' })

    const deniedCoord = makeCoordinator({
      audioCapture: {
        start: vi.fn(async () => {
          throw denied
        }),
        stop: vi.fn(),
        cancel: vi.fn()
      },
      pillController: pill
    }).coordinator

    await expect(deniedCoord.start()).rejects.toThrow('Permission denied')
    expect(pill.showMicNotice).toHaveBeenCalledWith('permission-denied')
    expect(pill.showError).not.toHaveBeenCalled()

    pill.showMicNotice.mockClear()
    const missingCoord = makeCoordinator({
      audioCapture: {
        start: vi.fn(async () => {
          throw missing
        }),
        stop: vi.fn(),
        cancel: vi.fn()
      },
      pillController: pill
    }).coordinator

    await expect(missingCoord.start()).rejects.toThrow('Requested device not found')
    expect(pill.showMicNotice).toHaveBeenCalledWith('device-missing')
    expect(pill.showError).not.toHaveBeenCalled()
  })
})
