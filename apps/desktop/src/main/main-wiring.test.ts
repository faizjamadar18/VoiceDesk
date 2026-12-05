import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_DICTATION_SETTINGS } from '../shared/dictation'
import { IPC } from '../shared/types'
import {
  broadcastToWindows,
  buildMainWindowAppearanceOptions,
  buildNonProviderSettingsPatch,
  extractSpeechSynthesizeOptions,
  resolveNativeSystemTheme,
  resolveSpeechSynthesisOptions,
  syncNativeThemeSource,
  type BroadcastWindowLike
} from './main-wiring'

describe('main-wiring appearance & theme helpers', () => {
  it('builds VoiceOS platform-matched BrowserWindow appearance options', () => {
    expect(buildMainWindowAppearanceOptions('darwin')).toEqual({
      transparent: true,
      vibrancy: 'sidebar',
      visualEffectState: 'active'
    })

    expect(buildMainWindowAppearanceOptions('win32')).toEqual({
      transparent: false,
      backgroundColor: '#ffffff'
    })

    expect(buildMainWindowAppearanceOptions('linux')).toEqual({
      transparent: false,
      backgroundColor: '#ffffff'
    })
  })

  it('resolves nativeTheme.shouldUseDarkColors to light or dark', () => {
    expect(resolveNativeSystemTheme({ shouldUseDarkColors: true })).toBe('dark')
    expect(resolveNativeSystemTheme({ shouldUseDarkColors: false })).toBe('light')
  })

  it('normalizes and syncs nativeTheme.themeSource and returns the resolved effective theme', () => {
    const fakeTheme = {
      themeSource: 'dark' as 'system' | 'light' | 'dark',
      shouldUseDarkColors: true
    }

    expect(syncNativeThemeSource('light', fakeTheme)).toBe('dark')
    expect(fakeTheme.themeSource).toBe('light')

    fakeTheme.shouldUseDarkColors = false
    expect(syncNativeThemeSource('invalid', fakeTheme)).toBe('light')
    expect(fakeTheme.themeSource).toBe('system')

    fakeTheme.shouldUseDarkColors = true
    expect(syncNativeThemeSource('dark', fakeTheme)).toBe('dark')
    expect(fakeTheme.themeSource).toBe('dark')
  })

  it('includes normalized appearanceTheme and agent voice settings in buildNonProviderSettingsPatch', () => {
    const patch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      dictationHotkey: 'Control+Shift',
      asrMode: 'nemo',
      appearanceTheme: 'light',
      agentVoiceId: 'fish-jarvis',
      agentVoiceSpeed: 1.5,
      agentVoiceEnabled: false,
      dictation: DEFAULT_DICTATION_SETTINGS
    })

    expect(patch.appearanceTheme).toBe('light')
    expect(patch.agentVoiceId).toBe('xai-leo')
    expect(patch.agentVoiceSpeed).toBe(2.0)
    expect(patch.agentVoiceEnabled).toBe(false)
    expect('agentMemory' in patch).toBe(false)
  })

  it('includes normalized agentMemory patch safely in buildNonProviderSettingsPatch when provided and ignores invalid values', () => {
    const inputMemory = {
      firstName: '  Grace  ',
      lastName: '  Hopper ',
      preferencesMd: '## About\r\n- Compiler pioneer',
      previousPreferencesMd: '',
      updatedAt: '2026-12-05T10:00:00.000Z'
    }
    const patch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      agentMemory: inputMemory
    })

    expect(patch.agentMemory).toEqual({
      firstName: 'Grace',
      lastName: 'Hopper',
      preferencesMd: '## About\n- Compiler pioneer',
      previousPreferencesMd: '',
      updatedAt: '2026-12-05T10:00:00.000Z'
    })

    inputMemory.firstName = 'ChangedAfterPatch'
    expect(patch.agentMemory?.firstName).toBe('Grace')

    const badPatch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      agentMemory: 'invalid-object' as unknown as NonNullable<
        Parameters<typeof buildNonProviderSettingsPatch>[0]['agentMemory']
      >
    })
    expect('agentMemory' in badPatch).toBe(false)
  })

  it('resolves speech synthesis options from caller overrides or persisted settings', () => {
    expect(
      resolveSpeechSynthesisOptions(undefined, {
        agentVoiceId: 'xai-leo',
        agentVoiceSpeed: 2.0
      })
    ).toEqual({
      voice: 'bm_george',
      speed: 2.0
    })

    // Preserves valid explicit numeric speed and resolves Kokoro voice / persona id
    expect(
      resolveSpeechSynthesisOptions(
        extractSpeechSynthesizeOptions({ voice: 'gemini-live-midnight', speed: 1.45 }),
        {
          agentVoiceId: 'gemini-live-zephyr',
          agentVoiceSpeed: 1.2
        }
      )
    ).toEqual({
      voice: 'am_michael',
      speed: 1.45
    })

    // Direct Kokoro id passes through; invalid speed falls back to normalized settings speed
    expect(
      resolveSpeechSynthesisOptions(
        extractSpeechSynthesizeOptions({ voice: 'af_sky', speed: -1 }),
        {
          agentVoiceId: 'gemini-live-zephyr',
          agentVoiceSpeed: 0.9
        }
      )
    ).toEqual({
      voice: 'af_sky',
      speed: 0.85
    })
  })
})

describe('broadcastToWindows', () => {
  function createMockWindow(
    overrides: { destroyed?: boolean; webContentsDestroyed?: boolean } = {}
  ): { win: BroadcastWindowLike; send: ReturnType<typeof vi.fn> } {
    const send = vi.fn()
    return {
      win: {
        isDestroyed: () => overrides.destroyed ?? false,
        webContents: {
          isDestroyed: () => overrides.webContentsDestroyed ?? false,
          send
        }
      },
      send
    }
  }

  it('sends channel and payload to every live window and skips destroyed or null entries', () => {
    const main = createMockWindow()
    const sidebar = createMockWindow()
    const notch = createMockWindow()
    const destroyedWin = createMockWindow({ destroyed: true })
    const destroyedWebContents = createMockWindow({ webContentsDestroyed: true })
    const payload = { agentVoiceId: 'xai-leo', agentVoiceSpeed: 1.2 }

    broadcastToWindows(
      [main.win, null, destroyedWin.win, sidebar.win, undefined, destroyedWebContents.win, notch.win],
      IPC.settingsChanged,
      payload
    )

    expect(main.send).toHaveBeenCalledTimes(1)
    expect(main.send).toHaveBeenCalledWith(IPC.settingsChanged, payload)
    expect(sidebar.send).toHaveBeenCalledTimes(1)
    expect(sidebar.send).toHaveBeenCalledWith(IPC.settingsChanged, payload)
    expect(notch.send).toHaveBeenCalledTimes(1)
    expect(notch.send).toHaveBeenCalledWith(IPC.settingsChanged, payload)
    expect(destroyedWin.send).not.toHaveBeenCalled()
    expect(destroyedWebContents.send).not.toHaveBeenCalled()
  })

  it('sends without a trailing undefined argument when payload is omitted', () => {
    const main = createMockWindow()

    broadcastToWindows([main.win], IPC.historyChanged)

    expect(main.send).toHaveBeenCalledTimes(1)
    expect(main.send).toHaveBeenCalledWith(IPC.historyChanged)
  })
})
