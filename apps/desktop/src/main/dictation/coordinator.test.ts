import { describe, expect, it, vi } from 'vitest'
import {
  DictationCoordinator,
  type AudioCaptureProvider,
  type DictationCoordinatorOptions,
  type DictationTranscriptMeta
} from './coordinator'
import { FakePasteService } from './paste'
import type { TranscriptionClient } from './transcription'
import type { WindowInfo } from './window-context'
import type { PillWindowController } from './pill-window'
import {
  PillWindowController as RealPillWindowController,
  type PillWindowPresenter
} from './pill-window'
import {
  normalizeDictationSettings,
  type DictationSettings
} from '../../shared/dictation'

const CASUAL = {
  capitalization: 'auto' as const,
  sentenceEndings: 'light' as const,
  exclamation: 'off' as const,
  greeting: 'inline' as const
}

function fakeAudioCapture(): AudioCaptureProvider {
  return {
    start: () => {},
    stop: async () => ({ audio: new Uint8Array([1, 2, 3]), mimeType: 'audio/wav' }),
    cancel: () => {}
  }
}

function fakeTranscription(text: string): TranscriptionClient {
  return {
    transcribe: async () => ({ text, latencyMs: 12 })
  }
}

interface Harness {
  coordinator: DictationCoordinator
  paste: FakePasteService
  meta: () => DictationTranscriptMeta | null
  run: () => Promise<string | null>
}

function createHarness(
  settings: DictationSettings | (() => DictationSettings),
  window: WindowInfo | null,
  options: Partial<DictationCoordinatorOptions> = {},
  transcript = 'um so my calendar link for cal dot com is ready'
): Harness {
  const paste = new FakePasteService()
  let captured: DictationTranscriptMeta | null = null

  const coordinator = new DictationCoordinator({
    audioCapture: fakeAudioCapture(),
    transcriptionClient: fakeTranscription(transcript),
    pasteService: paste,
    resolveWindowContext: () => window,
    getDictationSettings: typeof settings === 'function' ? settings : () => settings,
    onTranscript: (_raw, _polished, meta) => {
      captured = meta
    },
    ...options
  })

  return {
    coordinator,
    paste,
    meta: () => captured,
    run: async () => {
      await coordinator.start()
      // Let the background window resolver settle.
      await new Promise((resolve) => setTimeout(resolve, 0))
      return coordinator.stop()
    }
  }
}

function baseSettings(overrides: Partial<DictationSettings> = {}): DictationSettings {
  return normalizeDictationSettings({
    polishStyle: 'polished',
    writingContexts: [{ type: 'work_chat', structure: CASUAL, assignedApps: [] }],
    spellingEntries: [{ text: 'Cal.com', description: 'cal dot com' }],
    replacementEntries: [{ title: 'my calendar link', content: 'https://cal.com/me' }],
    ...overrides
  })
}

describe('DictationCoordinator dictation settings', () => {
  it('applies the live settings to the pasted transcript', async () => {
    const harness = createHarness(baseSettings(), {
      processName: 'slack.exe',
      windowTitle: 'Slack'
    })

    const polished = await harness.run()

    expect(polished).toBe('So https://cal.com/me for Cal.com is ready')
    expect(harness.paste.pasted).toEqual(['So https://cal.com/me for Cal.com is ready'])
    expect(harness.meta()).toEqual({
      contextType: 'work_chat',
      style: 'polished',
      polishedBy: 'rules'
    })
  })

  it('lets the settings structure win over polishOptions.structure', async () => {
    const harness = createHarness(
      baseSettings(),
      { processName: 'slack.exe', windowTitle: 'Slack' },
      {
        polishOptions: { structure: { capitalization: 'never', sentenceEndings: 'proper' } }
      }
    )

    const polished = await harness.run()

    // Settings say capitalization "auto" and "light" endings, so no trailing period.
    expect(polished).toBe('So https://cal.com/me for Cal.com is ready')
  })

  it('reads the settings at transcript time, not at construction time', async () => {
    let current = baseSettings({ polishStyle: 'light' })
    const harness = createHarness(() => current, {
      processName: 'slack.exe',
      windowTitle: 'Slack'
    })

    await harness.coordinator.start()
    await new Promise((resolve) => setTimeout(resolve, 0))
    current = baseSettings({ polishStyle: 'polished' })
    const polished = await harness.coordinator.stop()

    expect(harness.meta()?.style).toBe('polished')
    // "polished" removes the leading filler.
    expect(polished).toBe('So https://cal.com/me for Cal.com is ready')
  })

  it('lets a pinned app override the heuristic context', async () => {
    const settings = normalizeDictationSettings({
      polishStyle: 'light',
      writingContexts: [{ type: 'email', assignedApps: ['Slack'] }]
    })
    const harness = createHarness(
      settings,
      { processName: 'slack.exe', windowTitle: 'Slack' },
      {},
      'this is a short message'
    )

    await harness.run()

    expect(harness.meta()?.contextType).toBe('email')
  })

  it('keeps the standalone behaviour without settings', async () => {
    const paste = new FakePasteService()
    const coordinator = new DictationCoordinator({
      audioCapture: fakeAudioCapture(),
      transcriptionClient: fakeTranscription('hello there'),
      pasteService: paste,
      resolveWindowContext: () => ({ processName: 'slack.exe', windowTitle: 'Slack' }),
      polishStyle: 'light'
    })

    await coordinator.start()
    await new Promise((resolve) => setTimeout(resolve, 0))
    const polished = await coordinator.stop()

    expect(polished).toBe('Hello there')
    expect(paste.pasted).toEqual(['Hello there'])
  })

  it('passes target app name and icon to pillController and keeps transcribing state until showSuccess', async () => {
    const paste = new FakePasteService()
    const calls: string[] = []

    const mockPillController = {
      startRecording: vi.fn().mockImplementation((opt) => {
        calls.push(`startRecording:${opt?.targetApp?.name}:${opt?.targetApp?.icon}`)
      }),
      updateTargetApp: vi.fn().mockImplementation((target) => {
        calls.push(`updateTargetApp:${target?.name}:${target?.icon}`)
      }),
      startTranscribing: vi.fn().mockImplementation(() => {
        calls.push('startTranscribing')
      }),
      showSuccess: vi.fn().mockImplementation(() => {
        calls.push('showSuccess')
      }),
      showError: vi.fn(),
      setAudioLevel: vi.fn()
    } as unknown as PillWindowController

    const windowInfo: WindowInfo = {
      appName: 'Slack',
      icon: 'data:image/png;base64,slack_icon'
    }

    const coordinator = new DictationCoordinator({
      audioCapture: fakeAudioCapture(),
      transcriptionClient: fakeTranscription('testing pill flow'),
      pasteService: paste,
      resolveWindowContext: () => windowInfo,
      pillController: mockPillController
    })

    await coordinator.start()
    expect(mockPillController.startRecording).toHaveBeenCalledWith({
      targetApp: { name: 'Slack', icon: 'data:image/png;base64,slack_icon' }
    })

    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mockPillController.updateTargetApp).toHaveBeenCalledWith({
      name: 'Slack',
      icon: 'data:image/png;base64,slack_icon'
    })

    await coordinator.stop()
    expect(mockPillController.startTranscribing).toHaveBeenCalled()
    expect(mockPillController.showSuccess).toHaveBeenCalled()

    // Ensure startTranscribing happened before paste and showSuccess happened after paste
    const transcribingIdx = calls.indexOf('startTranscribing')
    const successIdx = calls.indexOf('showSuccess')
    expect(transcribingIdx).toBeGreaterThan(-1)
    expect(successIdx).toBeGreaterThan(transcribingIdx)
  })

  it('skips polishLlm and falls back to rules when polishLlm.isConfigured returns false', async () => {
    const polishSpy = vi.fn(async () => 'should not be used')
    const harness = createHarness(
      baseSettings({ polishStyle: 'polished' }),
      { processName: 'slack.exe', windowTitle: 'Slack' },
      {
        polishLlm: {
          isConfigured: () => false,
          polish: polishSpy
        }
      }
    )

    const polished = await harness.run()

    expect(polishSpy).not.toHaveBeenCalled()
    expect(polished).toBe('So https://cal.com/me for Cal.com is ready')
    expect(harness.meta()?.polishedBy).toBe('rules')
  })
})

describe('DictationCoordinator hands-free & cancellation race', () => {
  it('supports start({ handsFree }), enterHandsFree(), and cancel({ skipSound }) on PillWindowController', async () => {
    const presenterCalls: Array<{ method: string; arg?: unknown }> = []
    const presenter: PillWindowPresenter = {
      show: () => presenterCalls.push({ method: 'show' }),
      hide: () => presenterCalls.push({ method: 'hide' }),
      update: (payload) => presenterCalls.push({ method: 'update', arg: structuredClone(payload) }),
      setAudioLevel: (lvl) => presenterCalls.push({ method: 'setAudioLevel', arg: lvl }),
      reposition: () => undefined,
      handleReady: () => undefined,
      dispose: () => undefined,
      sendHandsFreeHint: (payload) => presenterCalls.push({ method: 'handsFreeHint', arg: payload }),
      sendSpaceHandsFreeHint: (payload) => presenterCalls.push({ method: 'spaceHint', arg: payload }),
      sendTimeLimitWarning: (payload) => presenterCalls.push({ method: 'timeWarning', arg: payload }),
      sendAutoEnded: () => presenterCalls.push({ method: 'autoEnded' })
    }
    const pillController = new RealPillWindowController(presenter)
    const paste = new FakePasteService()
    const coordinator = new DictationCoordinator({
      audioCapture: fakeAudioCapture(),
      transcriptionClient: fakeTranscription('hands free text'),
      pasteService: paste,
      resolveWindowContext: () => ({ appName: 'Slack' }),
      pillController
    })

    await coordinator.start({ handsFree: false })
    expect(coordinator.isHandsFree()).toBe(false)
    expect(pillController.getState().handsFree).toBe(false)

    coordinator.enterHandsFree()
    expect(coordinator.isHandsFree()).toBe(true)
    expect(pillController.getState()).toMatchObject({
      mode: 'recording',
      handsFree: true,
      skipSound: true
    })

    pillController.showHandsFreeHint({
      currentShortcutKeys: ['control', 'shift'],
      handsFreeShortcutKeys: ['control', 'shift', 'space']
    })
    pillController.showSpaceHandsFreeHint({ triggerKeys: ['control', 'shift'] })
    pillController.showTimeLimitWarning(60)
    pillController.showAutoEnded()

    expect(presenterCalls.some((c) => c.method === 'handsFreeHint')).toBe(true)
    expect(presenterCalls.some((c) => c.method === 'spaceHint')).toBe(true)
    expect(presenterCalls).toContainEqual({ method: 'timeWarning', arg: { remainingSeconds: 60 } })
    expect(presenterCalls.some((c) => c.method === 'autoEnded')).toBe(true)

    await coordinator.cancel({ skipSound: true })
    expect(coordinator.isHandsFree()).toBe(false)
    expect(coordinator.getState()).toBe('idle')
    expect(pillController.getState()).toMatchObject({ mode: 'idle', skipSound: true })

    await coordinator.start({ handsFree: true })
    expect(coordinator.isHandsFree()).toBe(true)
    expect(pillController.getState()).toMatchObject({ mode: 'recording', handsFree: true })
    await coordinator.stop()
    expect(coordinator.isHandsFree()).toBe(false)
    expect(paste.pasted).toEqual(['Hands free text'])

    pillController.dispose()
  })

  it('never pastes or flips to success when cancel() happens during async transcribe() or polish()', async () => {
    let resolveTranscribe!: (res: { text: string; latencyMs: number }) => void
    const paste = new FakePasteService()
    const mockPill = {
      startRecording: vi.fn(),
      updateTargetApp: vi.fn(),
      startTranscribing: vi.fn(),
      showSuccess: vi.fn(),
      showError: vi.fn(),
      setAudioLevel: vi.fn(),
      cancel: vi.fn(),
      setHandsFree: vi.fn()
    } as unknown as PillWindowController

    const coordinator = new DictationCoordinator({
      audioCapture: fakeAudioCapture(),
      transcriptionClient: {
        transcribe: () =>
          new Promise((resolve) => {
            resolveTranscribe = resolve
          })
      },
      pasteService: paste,
      resolveWindowContext: () => ({ appName: 'Slack' }),
      pillController: mockPill
    })

    await coordinator.start()
    const stopPromise = coordinator.stop()
    expect(coordinator.getState()).toBe('transcribing')
    await new Promise((r) => setTimeout(r, 0))

    // User cancels mid-transcription
    await coordinator.cancel({ skipSound: true })
    expect(coordinator.getState()).toBe('idle')

    // Late transcription resolves -> must NOT paste or showSuccess
    resolveTranscribe({ text: 'late transcript', latencyMs: 5 })
    const result = await stopPromise

    expect(result).toBeNull()
    expect(paste.pasted).toEqual([])
    expect(mockPill.showSuccess).not.toHaveBeenCalled()
    expect(mockPill.showError).not.toHaveBeenCalled()
    expect(coordinator.getState()).toBe('idle')

    // Also test cancel() during async polishLlm
    let resolvePolish!: (text: string) => void
    const coordinator2 = new DictationCoordinator({
      audioCapture: fakeAudioCapture(),
      transcriptionClient: fakeTranscription('raw text'),
      pasteService: paste,
      resolveWindowContext: () => ({ appName: 'Slack' }),
      polishLlm: {
        isConfigured: () => true,
        polish: () =>
          new Promise((resolve) => {
            resolvePolish = resolve
          })
      },
      pillController: mockPill
    })

    await coordinator2.start()
    const stopPromise2 = coordinator2.stop()
    await new Promise((r) => setTimeout(r, 0))
    await coordinator2.cancel({ skipSound: true })

    resolvePolish('Polished late text')
    const result2 = await stopPromise2

    expect(result2).toBeNull()
    expect(paste.pasted).toEqual([])
    expect(mockPill.showSuccess).toHaveBeenCalledTimes(0)
  })
})
