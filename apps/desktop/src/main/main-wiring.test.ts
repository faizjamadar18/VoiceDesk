import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_DICTATION_SETTINGS } from '../shared/dictation'
import { DEFAULT_HANDS_FREE_HOTKEY, IPC, type AuthState, type KestrelApi } from '../shared/types'
import {
  AccountScopeCoordinator,
  applyCrossModeHotkeys,
  applyIntegrationActionPermissionChange,
  broadcastHistoryAndInsightsChanged,
  broadcastToWindows,
  buildMainWindowAppearanceOptions,
  buildNonProviderSettingsPatch,
  extractSpeechSynthesizeOptions,
  forwardCapturedKeyEvent,
  listNativeActions,
  openScreenRecordingSettings,
  planCrossModeHotkeyChanges,
  resolveNativeSystemTheme,
  resolveSpeechSynthesisOptions,
  restoreShortcutsAfterCapture,
  syncNativeThemeSource,
  toggleNativeAction,
  type BroadcastWindowLike,
  type HotkeyRegistrationBackend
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

  it('falls back to the default voice when a saved voice is no longer bundled', () => {
    expect(resolveSpeechSynthesisOptions(undefined, {
      agentVoiceId: 'af_sky',
      agentVoiceSpeed: 1.2
    }).voice).toBe('af_heart')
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
        extractSpeechSynthesizeOptions({ voice: 'af_bella', speed: -1 }),
        {
          agentVoiceId: 'gemini-live-zephyr',
          agentVoiceSpeed: 0.9
        }
      )
    ).toEqual({
      voice: 'af_bella',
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

  it('broadcastHistoryAndInsightsChanged sends both historyChanged and insightsChanged to live targets', () => {
    expect((IPC as { insightsChanged?: string }).insightsChanged).toBe('insights:changed')

    const main = createMockWindow()
    const sidebar = createMockWindow()
    const destroyed = createMockWindow({ destroyed: true })
    const destroyedContents = createMockWindow({ webContentsDestroyed: true })

    function* targetGenerator(): Generator<BroadcastWindowLike | null | undefined> {
      yield main.win
      yield null
      yield destroyed.win
      yield sidebar.win
      yield undefined
      yield destroyedContents.win
    }

    broadcastHistoryAndInsightsChanged(targetGenerator())

    expect(main.send).toHaveBeenCalledTimes(2)
    expect(main.send).toHaveBeenNthCalledWith(1, IPC.historyChanged)
    expect(main.send).toHaveBeenNthCalledWith(2, IPC.insightsChanged)
    expect(sidebar.send).toHaveBeenCalledTimes(2)
    expect(sidebar.send).toHaveBeenNthCalledWith(1, IPC.historyChanged)
    expect(sidebar.send).toHaveBeenNthCalledWith(2, IPC.insightsChanged)
    expect(destroyed.send).not.toHaveBeenCalled()
    expect(destroyedContents.send).not.toHaveBeenCalled()
  })
})

describe('AccountScopeCoordinator & preload insights sync', () => {
  const user1State: AuthState = {
    status: 'authenticated',
    user: { id: 'user-1', email: 'one@example.com' },
    tokens: { accessToken: 'tok-1', refreshToken: 'ref-1' }
  }
  const user2State: AuthState = {
    status: 'authenticated',
    user: { id: 'user-2', email: 'two@example.com' },
    tokens: { accessToken: 'tok-2', refreshToken: 'ref-2' }
  }

  it('notifies history and insights listeners once per active account change without orphan adoption', () => {
    const applyScope = vi.fn()
    const sendAuthStateChanged = vi.fn()
    const broadcastHistoryAndInsights = vi.fn()
    const coordinator = new AccountScopeCoordinator({
      applyScope,
      sendAuthStateChanged,
      broadcastHistoryAndInsights
    })

    // Startup hydration establishes initial scope without firing window broadcasts.
    coordinator.initialize(null)
    expect(applyScope).toHaveBeenCalledWith(null)
    expect(sendAuthStateChanged).not.toHaveBeenCalled()
    expect(broadcastHistoryAndInsights).not.toHaveBeenCalled()

    // Non-account-changing transitions while signed out do not trigger history/insights sync.
    const authenticating: AuthState = { status: 'authenticating', startedAt: 100 }
    const authError: AuthState = { status: 'error', message: 'cancelled' }
    coordinator.handleAuthStateChanged(authenticating)
    coordinator.handleAuthStateChanged(authError)
    expect(sendAuthStateChanged).toHaveBeenCalledTimes(2)
    expect(broadcastHistoryAndInsights).not.toHaveBeenCalled()

    // Sign-in: null -> user-1
    coordinator.handleAuthStateChanged(user1State)
    expect(applyScope).toHaveBeenLastCalledWith('user-1')
    expect(sendAuthStateChanged).toHaveBeenLastCalledWith(user1State)
    expect(broadcastHistoryAndInsights).toHaveBeenCalledTimes(1)

    // Token refresh for same user-1 forwards updated tokens without re-applying scope or duplicating broadcasts.
    const refreshedUser1State: AuthState = {
      ...user1State,
      tokens: { accessToken: 'tok-1b', refreshToken: 'ref-1b' }
    }
    coordinator.handleAuthStateChanged(refreshedUser1State)
    expect(applyScope).toHaveBeenCalledTimes(2)
    expect(sendAuthStateChanged).toHaveBeenLastCalledWith(refreshedUser1State)
    expect(broadcastHistoryAndInsights).toHaveBeenCalledTimes(1)

    // Account switch: user-1 -> user-2
    coordinator.handleAuthStateChanged(user2State)
    expect(applyScope).toHaveBeenLastCalledWith('user-2')
    expect(sendAuthStateChanged).toHaveBeenLastCalledWith(user2State)
    expect(broadcastHistoryAndInsights).toHaveBeenCalledTimes(2)

    // Sign-out: user-2 -> null
    const signedOut: AuthState = { status: 'unauthenticated' }
    coordinator.handleAuthStateChanged(signedOut)
    expect(applyScope).toHaveBeenLastCalledWith(null)
    expect(sendAuthStateChanged).toHaveBeenLastCalledWith(signedOut)
    expect(broadcastHistoryAndInsights).toHaveBeenCalledTimes(3)
  })

  it('notifies history and insights when auth state hydrates before explicit initialize', () => {
    const applyScope = vi.fn()
    const sendAuthStateChanged = vi.fn()
    const broadcastHistoryAndInsights = vi.fn()
    const coordinator = new AccountScopeCoordinator({
      applyScope,
      sendAuthStateChanged,
      broadcastHistoryAndInsights
    })

    coordinator.handleAuthStateChanged({ status: 'unauthenticated' })
    expect(applyScope).toHaveBeenCalledWith(null)
    expect(broadcastHistoryAndInsights).toHaveBeenCalledTimes(1)
  })

  it('exposes onInsightsChanged in preload subscribed to IPC.insightsChanged', async () => {
    vi.resetModules()
    const exposed: Record<string, unknown> = {}
    const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
    const on = vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
      const set = listeners.get(channel) ?? new Set()
      set.add(listener)
      listeners.set(channel, set)
    })
    const removeListener = vi.fn((channel: string, listener: (...args: unknown[]) => void) => {
      listeners.get(channel)?.delete(listener)
    })

    vi.doMock('electron', () => ({
      contextBridge: {
        exposeInMainWorld: (name: string, api: unknown) => {
          exposed[name] = api
        }
      },
      ipcRenderer: {
        invoke: vi.fn(),
        send: vi.fn(),
        sendSync: vi.fn(),
        on,
        removeListener
      }
    }))

    await import('../preload/index')
    vi.doUnmock('electron')

    const kestrel = exposed.kestrel as KestrelApi | undefined
    expect(typeof kestrel?.onInsightsChanged).toBe('function')

    const callback = vi.fn()
    const unsubscribe = kestrel!.onInsightsChanged(callback)
    expect(on).toHaveBeenCalledWith('insights:changed', expect.any(Function))

    for (const listener of listeners.get('insights:changed') ?? []) {
      listener({}, 'ignored-arg')
    }
    expect(callback).toHaveBeenCalledTimes(1)
    expect(callback).toHaveBeenCalledWith()

    unsubscribe()
    expect(removeListener).toHaveBeenCalledWith('insights:changed', expect.any(Function))
    expect(listeners.get('insights:changed')?.size ?? 0).toBe(0)
  })
})

describe('multi-shortcut wiring helpers', () => {
  it('preserves agentHotkeys and dictationHotkeys in buildNonProviderSettingsPatch without aliasing caller arrays', () => {
    const agentHotkeys = ['Control+Alt', 'Alt+F8']
    const dictationHotkeys = ['Control+Shift', 'Alt+F9']

    const patch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      agentHotkeys,
      dictationHotkey: 'Control+Shift',
      dictationHotkeys,
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })

    expect(patch.agentHotkeys).toEqual(['Control+Alt', 'Alt+F8'])
    expect(patch.dictationHotkeys).toEqual(['Control+Shift', 'Alt+F9'])

    agentHotkeys.push('Alt+F10')
    dictationHotkeys.push('Alt+F11')
    expect(patch.agentHotkeys).toEqual(['Control+Alt', 'Alt+F8'])
    expect(patch.dictationHotkeys).toEqual(['Control+Shift', 'Alt+F9'])

    const singularOnlyPatch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })
    expect('agentHotkeys' in singularOnlyPatch).toBe(false)
    expect('dictationHotkeys' in singularOnlyPatch).toBe(false)
  })

  it('plans cross-mode swaps and releases only chords leaving both modes', () => {
    const swapPlan = planCrossModeHotkeyChanges(
      { agentHotkeys: ['Alt+F8'], dictationHotkeys: ['Alt+F9'] },
      { agentHotkeys: ['Alt+F9'], dictationHotkeys: ['Alt+F8'] }
    )
    expect(swapPlan).toEqual({
      agentChanged: true,
      dictationChanged: true,
      acceleratorsToRelease: [],
      acceleratorsToAcquire: [],
      previousAccelerators: ['Alt+F8', 'Alt+F9'],
      targetAccelerators: ['Alt+F9', 'Alt+F8']
    })

    const moveAndReplacePlan = planCrossModeHotkeyChanges(
      { agentHotkeys: ['Alt+F8', 'Alt+F11', 'Control+Alt'], dictationHotkeys: ['Alt+F9'] },
      { agentHotkeys: ['Alt+F9', 'Alt+F12'], dictationHotkeys: ['Alt+F8', 'Control+Shift'] }
    )
    expect(moveAndReplacePlan).toEqual({
      agentChanged: true,
      dictationChanged: true,
      acceleratorsToRelease: ['Alt+F11'],
      acceleratorsToAcquire: ['Alt+F12'],
      previousAccelerators: ['Alt+F8', 'Alt+F11', 'Alt+F9'],
      targetAccelerators: ['Alt+F9', 'Alt+F12', 'Alt+F8']
    })
  })

  function createFakeHotkeyBackend(options: {
    initialRegistered?: string[]
    initialAgentHotkeys?: string[]
    initialDictationHotkeys?: string[]
    captureActive?: boolean
    failRegister?: Set<string>
    failAgentHookOn?: string[]
    failDictationHookOn?: string[]
  } = {}) {
    const registered = new Set<string>(options.initialRegistered ?? [])
    const ops: string[] = []
    const hookHistory: { agent: string[][]; dictation: string[][] } = {
      agent: [],
      dictation: []
    }
    const state = {
      agentHotkeys: [...(options.initialAgentHotkeys ?? ['Control+Alt'])],
      dictationHotkeys: [...(options.initialDictationHotkeys ?? ['Control+Shift'])],
      hotkeyRegistered: true,
      hotkeyError: null as string | null
    }

    const backend: HotkeyRegistrationBackend = {
      isRegistered: (hotkey) => registered.has(hotkey),
      register: (hotkey) => {
        ops.push(`register:${hotkey}`)
        if (options.failRegister?.has(hotkey)) return false
        registered.add(hotkey)
        return true
      },
      unregister: (hotkey) => {
        ops.push(`unregister:${hotkey}`)
        registered.delete(hotkey)
      },
      isCaptureActive: () => options.captureActive ?? false,
      applyState: (next) => {
        state.agentHotkeys = [...next.agentHotkeys]
        state.dictationHotkeys = [...next.dictationHotkeys]
        state.hotkeyRegistered = next.hotkeyRegistered
        state.hotkeyError = next.hotkeyError
      },
      restartAgentHook: async () => {
        hookHistory.agent.push([...state.agentHotkeys])
        if (
          options.failAgentHookOn &&
          state.agentHotkeys.some((h) => options.failAgentHookOn?.includes(h))
        ) {
          return { ok: false, error: 'agent hook failed' }
        }
        return { ok: true, error: null }
      },
      restartDictationHook: async () => {
        hookHistory.dictation.push([...state.dictationHotkeys])
        if (
          options.failDictationHookOn &&
          state.dictationHotkeys.some((h) => options.failDictationHookOn?.includes(h))
        ) {
          return { ok: false, error: 'dictation hook failed' }
        }
        return { ok: true, error: null }
      }
    }

    return { registered, ops, hookHistory, state, backend }
  }

  it('releases removed chords before registering added chords and keeps swapped chords registered', async () => {
    const fake = createFakeHotkeyBackend({
      initialRegistered: ['Alt+F8', 'Alt+F11', 'Alt+F9'],
      initialAgentHotkeys: ['Alt+F8', 'Alt+F11'],
      initialDictationHotkeys: ['Alt+F9']
    })

    const result = await applyCrossModeHotkeys(
      { agentHotkeys: ['Alt+F8', 'Alt+F11'], dictationHotkeys: ['Alt+F9'] },
      { agentHotkeys: ['Alt+F9', 'Alt+F12'], dictationHotkeys: ['Alt+F8'] },
      fake.backend
    )

    expect(result).toEqual({ ok: true, error: null })
    expect(fake.ops).toEqual(['unregister:Alt+F11', 'register:Alt+F12'])
    expect([...fake.registered].sort()).toEqual(['Alt+F12', 'Alt+F8', 'Alt+F9'])
    expect(fake.state).toEqual({
      agentHotkeys: ['Alt+F9', 'Alt+F12'],
      dictationHotkeys: ['Alt+F8'],
      hotkeyRegistered: true,
      hotkeyError: null
    })
    expect(fake.hookHistory.agent).toEqual([['Alt+F9', 'Alt+F12']])
    expect(fake.hookHistory.dictation).toEqual([['Alt+F8']])
  })

  it('rolls back both modes cleanly when Dictation hook fails after Agent Mode was updated', async () => {
    const fake = createFakeHotkeyBackend({
      initialRegistered: ['Alt+F8', 'Alt+F11', 'Alt+F9'],
      initialAgentHotkeys: ['Alt+F8', 'Alt+F11'],
      initialDictationHotkeys: ['Alt+F9'],
      failDictationHookOn: ['Alt+F12']
    })

    const result = await applyCrossModeHotkeys(
      { agentHotkeys: ['Alt+F8', 'Alt+F11'], dictationHotkeys: ['Alt+F9'] },
      { agentHotkeys: ['Alt+F9'], dictationHotkeys: ['Alt+F8', 'Alt+F12'] },
      fake.backend
    )

    expect(result).toEqual({ ok: false, error: 'dictation hook failed' })
    expect([...fake.registered].sort()).toEqual(['Alt+F11', 'Alt+F8', 'Alt+F9'])
    expect(fake.state).toEqual({
      agentHotkeys: ['Alt+F8', 'Alt+F11'],
      dictationHotkeys: ['Alt+F9'],
      hotkeyRegistered: true,
      hotkeyError: null
    })
    expect(fake.hookHistory.agent).toEqual([['Alt+F9'], ['Alt+F8', 'Alt+F11']])
    expect(fake.hookHistory.dictation).toEqual([['Alt+F8', 'Alt+F12'], ['Alt+F9']])
  })

  it('rolls back globalShortcut reservations cleanly when registering a new chord fails', async () => {
    const fake = createFakeHotkeyBackend({
      initialRegistered: ['Alt+F8', 'Alt+F9'],
      initialAgentHotkeys: ['Alt+F8'],
      initialDictationHotkeys: ['Alt+F9'],
      failRegister: new Set(['Alt+F12'])
    })

    const result = await applyCrossModeHotkeys(
      { agentHotkeys: ['Alt+F8'], dictationHotkeys: ['Alt+F9'] },
      { agentHotkeys: ['Alt+F10'], dictationHotkeys: ['Alt+F12'] },
      fake.backend
    )

    expect(result.ok).toBe(false)
    expect(result.error).toContain('Alt+F12')
    expect([...fake.registered].sort()).toEqual(['Alt+F8', 'Alt+F9'])
    expect(fake.state.agentHotkeys).toEqual(['Alt+F8'])
    expect(fake.state.dictationHotkeys).toEqual(['Alt+F9'])
    expect(fake.hookHistory.agent).toEqual([])
    expect(fake.hookHistory.dictation).toEqual([])
  })

  it('does not re-register released chords on rollback while shortcut capture is active', async () => {
    const fake = createFakeHotkeyBackend({
      initialRegistered: [],
      initialAgentHotkeys: ['Alt+F8'],
      initialDictationHotkeys: ['Alt+F9'],
      captureActive: true,
      failAgentHookOn: ['Alt+F10']
    })

    const result = await applyCrossModeHotkeys(
      { agentHotkeys: ['Alt+F8'], dictationHotkeys: ['Alt+F9'] },
      { agentHotkeys: ['Alt+F10'], dictationHotkeys: ['Alt+F9'] },
      fake.backend
    )

    expect(result).toEqual({ ok: false, error: 'agent hook failed' })
    expect([...fake.registered]).toEqual([])
    expect(fake.state.agentHotkeys).toEqual(['Alt+F8'])
    expect(fake.state.hotkeyRegistered).toBe(true)
    expect(fake.state.hotkeyError).toBeNull()
    expect(fake.hookHistory.agent).toEqual([['Alt+F10'], ['Alt+F8']])
  })

  it('does not emit a transient hotkeyError when applying shortcuts while capture is active', async () => {
    const fake = createFakeHotkeyBackend({
      initialRegistered: [],
      initialAgentHotkeys: ['Alt+F8'],
      initialDictationHotkeys: ['Alt+F9'],
      captureActive: true
    })

    const result = await applyCrossModeHotkeys(
      { agentHotkeys: ['Alt+F8'], dictationHotkeys: ['Alt+F9'] },
      { agentHotkeys: ['Alt+F8'], dictationHotkeys: ['Alt+F10'] },
      fake.backend
    )

    expect(result).toEqual({ ok: true, error: null })
    expect(fake.state).toEqual({
      agentHotkeys: ['Alt+F8'],
      dictationHotkeys: ['Alt+F10'],
      hotkeyRegistered: true,
      hotkeyError: null
    })
  })

  it('restoreShortcutsAfterCapture re-registers both modes accelerators and reports failures cleanly', () => {
    const registered = new Set<string>(['Alt+F8'])
    const failSet = new Set<string>(['Alt+F10'])
    const registry = {
      isRegistered: (hotkey: string) => registered.has(hotkey),
      register: (hotkey: string) => {
        if (failSet.has(hotkey)) return false
        registered.add(hotkey)
        return true
      },
      unregister: (hotkey: string) => {
        registered.delete(hotkey)
      }
    }

    const okResult = restoreShortcutsAfterCapture(
      {
        agentHotkeys: ['Control+Alt', 'Alt+F8', 'Alt+F9'],
        dictationHotkeys: ['Control+Shift', 'Alt+F11']
      },
      registry
    )
    expect(okResult).toEqual({
      hotkeyRegistered: true,
      hotkeyError: null,
      failedDictationHotkeys: []
    })
    expect([...registered].sort()).toEqual(['Alt+F11', 'Alt+F8', 'Alt+F9'])

    registered.clear()
    failSet.add('Alt+F9')
    const failResult = restoreShortcutsAfterCapture(
      {
        agentHotkeys: ['Alt+F8', 'Alt+F9'],
        dictationHotkeys: ['Alt+F10', 'Alt+F11']
      },
      registry
    )
    expect(failResult.hotkeyRegistered).toBe(false)
    expect(failResult.hotkeyError).toContain('Alt+F9')
    expect(failResult.failedDictationHotkeys).toEqual(['Alt+F10'])
    expect([...registered].sort()).toEqual(['Alt+F11', 'Alt+F8'])
  })

  it('includes handsFreeHotkey and double-tap flags in buildNonProviderSettingsPatch only when supplied', () => {
    const patch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      handsFreeHotkey: DEFAULT_HANDS_FREE_HOTKEY,
      dictationDoubleTapEnabled: false,
      agentDoubleTapEnabled: true,
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })

    expect(patch.handsFreeHotkey).toBe(DEFAULT_HANDS_FREE_HOTKEY)
    expect(patch.dictationDoubleTapEnabled).toBe(false)
    expect(patch.agentDoubleTapEnabled).toBe(true)

    const omittedPatch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })
    expect('handsFreeHotkey' in omittedPatch).toBe(false)
    expect('dictationDoubleTapEnabled' in omittedPatch).toBe(false)
    expect('agentDoubleTapEnabled' in omittedPatch).toBe(false)
  })

  it('plans handsFreeHotkey globalShortcut release/acquire transitions alongside mode hotkeys', () => {
    const plan = planCrossModeHotkeyChanges(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      },
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Alt+Shift+Space'
      }
    )

    expect(plan).toEqual({
      agentChanged: false,
      dictationChanged: false,
      handsFreeChanged: true,
      acceleratorsToRelease: ['Control+Shift+Space'],
      acceleratorsToAcquire: ['Alt+Shift+Space'],
      previousAccelerators: ['Alt+F8', 'Control+Shift+Space'],
      targetAccelerators: ['Alt+F8', 'Alt+Shift+Space']
    })

    // Swapping a mode accelerator with handsFreeHotkey keeps it registered without churn
    const swapPlan = planCrossModeHotkeyChanges(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Alt+F9'
      },
      {
        agentHotkeys: ['Alt+F9'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Alt+F8'
      }
    )
    expect(swapPlan).toEqual({
      agentChanged: true,
      dictationChanged: false,
      handsFreeChanged: true,
      acceleratorsToRelease: [],
      acceleratorsToAcquire: [],
      previousAccelerators: ['Alt+F8', 'Alt+F9'],
      targetAccelerators: ['Alt+F9', 'Alt+F8']
    })

    // Modifier-only handsFreeHotkey is skipped from globalShortcut accelerators
    const modifierOnlyPlan = planCrossModeHotkeyChanges(
      {
        agentHotkeys: ['Control+Alt'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      },
      {
        agentHotkeys: ['Control+Alt'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Alt+Shift'
      }
    )
    expect(modifierOnlyPlan).toEqual({
      agentChanged: false,
      dictationChanged: false,
      handsFreeChanged: true,
      acceleratorsToRelease: ['Control+Shift+Space'],
      acceleratorsToAcquire: [],
      previousAccelerators: ['Control+Shift+Space'],
      targetAccelerators: []
    })
  })

  it('registers, rolls back, and partially degrades handsFreeHotkey without blocking mode triggers', async () => {
    const registered = new Set<string>(['Alt+F8', 'Control+Shift+Space'])
    const ops: string[] = []
    const hookHistory = { agent: 0, dictation: 0, handsFree: 0 }
    let failRegister = new Set<string>()
    let failHandsFreeHook = false
    let captureActive = false
    const state = {
      agentHotkeys: ['Alt+F8'],
      dictationHotkeys: ['Control+Shift'],
      handsFreeHotkey: 'Control+Shift+Space' as string | undefined,
      hotkeyRegistered: true,
      hotkeyError: null as string | null,
      handsFreeHotkeyRegistered: true as boolean | undefined,
      handsFreeHotkeyError: null as string | null | undefined
    }

    const backend: HotkeyRegistrationBackend = {
      isRegistered: (hotkey) => registered.has(hotkey),
      register: (hotkey) => {
        ops.push(`register:${hotkey}`)
        if (failRegister.has(hotkey)) return false
        registered.add(hotkey)
        return true
      },
      unregister: (hotkey) => {
        ops.push(`unregister:${hotkey}`)
        registered.delete(hotkey)
      },
      isCaptureActive: () => captureActive,
      applyState: (next) => {
        state.agentHotkeys = [...next.agentHotkeys]
        state.dictationHotkeys = [...next.dictationHotkeys]
        state.handsFreeHotkey = next.handsFreeHotkey
        state.hotkeyRegistered = next.hotkeyRegistered
        state.hotkeyError = next.hotkeyError
        state.handsFreeHotkeyRegistered = next.handsFreeHotkeyRegistered
        state.handsFreeHotkeyError = next.handsFreeHotkeyError
      },
      restartAgentHook: async () => {
        hookHistory.agent += 1
        return { ok: true, error: null }
      },
      restartDictationHook: async () => {
        hookHistory.dictation += 1
        return { ok: true, error: null }
      },
      restartHandsFreeHook: async () => {
        hookHistory.handsFree += 1
        if (failHandsFreeHook && state.handsFreeHotkey === 'Alt+Shift+Space') {
          return { ok: false, error: 'hands-free hook failed' }
        }
        return { ok: true, error: null }
      }
    }

    // 1) Successful handsFreeHotkey change
    const ok = await applyCrossModeHotkeys(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      },
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Alt+Shift+Space'
      },
      backend
    )
    expect(ok).toEqual({ ok: true, error: null })
    expect(ops).toEqual(['unregister:Control+Shift+Space', 'register:Alt+Shift+Space'])
    expect(state.handsFreeHotkey).toBe('Alt+Shift+Space')
    expect(state.handsFreeHotkeyRegistered).toBe(true)
    expect(state.handsFreeHotkeyError).toBeNull()
    expect(hookHistory).toEqual({ agent: 0, dictation: 0, handsFree: 1 })

    // 2) Rollback restores previous handsFreeHotkey when restartHandsFreeHook fails
    failHandsFreeHook = true
    await applyCrossModeHotkeys(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Alt+Shift+Space'
      },
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      },
      backend
    )
    expect(registered.has('Control+Shift+Space')).toBe(true)

    const rollbackResult = await applyCrossModeHotkeys(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      },
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Alt+Shift+Space'
      },
      backend
    )
    expect(rollbackResult).toEqual({ ok: false, error: 'hands-free hook failed' })
    expect([...registered].sort()).toEqual(['Alt+F8', 'Control+Shift+Space'])
    expect(state.handsFreeHotkey).toBe('Control+Shift+Space')
    expect(state.handsFreeHotkeyRegistered).toBe(true)
    expect(state.handsFreeHotkeyError).toBeNull()

    // 3) Partial failure: handsFreeHotkey globalShortcut failure tracks handsFreeHotkeyRegistered=false
    //    and handsFreeHotkeyError without blocking Agent/Dictation or rolling back
    failHandsFreeHook = false
    failRegister = new Set(['Alt+Shift+Space'])
    const partialFail = await applyCrossModeHotkeys(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      },
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Alt+Shift+Space'
      },
      backend
    )
    expect(partialFail).toEqual({ ok: true, error: null })
    expect(registered.has('Alt+F8')).toBe(true)
    expect(registered.has('Alt+Shift+Space')).toBe(false)
    expect(state.handsFreeHotkey).toBe('Alt+Shift+Space')
    expect(state.hotkeyRegistered).toBe(true)
    expect(state.hotkeyError).toBeNull()
    expect(state.handsFreeHotkeyRegistered).toBe(false)
    expect(state.handsFreeHotkeyError).toContain('Alt+Shift+Space')

    // 4) Mode failure still rolls back handsFreeHotkey change
    failRegister = new Set(['Alt+F12'])
    const modeFail = await applyCrossModeHotkeys(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      },
      {
        agentHotkeys: ['Alt+F12'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Meta+Space'
      },
      backend
    )
    expect(modeFail.ok).toBe(false)
    expect(registered.has('Alt+F8')).toBe(true)
    expect(registered.has('Meta+Space')).toBe(false)
    expect(state.handsFreeHotkey).toBe('Control+Shift+Space')

    // 5) Capture active suppresses transient handsFreeHotkeyError
    captureActive = true
    registered.clear()
    failRegister = new Set(['Alt+Shift+Space'])
    const captureResult = await applyCrossModeHotkeys(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      },
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Alt+Shift+Space'
      },
      backend
    )
    expect(captureResult).toEqual({ ok: true, error: null })
    expect(state.handsFreeHotkeyRegistered).toBe(true)
    expect(state.handsFreeHotkeyError).toBeNull()
  })

  it('restoreShortcutsAfterCapture restores handsFreeHotkey and reports its registration separately', () => {
    const registered = new Set<string>()
    const failSet = new Set<string>(['Control+Shift+Space'])
    const registry = {
      isRegistered: (hotkey: string) => registered.has(hotkey),
      register: (hotkey: string) => {
        if (failSet.has(hotkey)) return false
        registered.add(hotkey)
        return true
      },
      unregister: (hotkey: string) => {
        registered.delete(hotkey)
      }
    }

    const partialFail = restoreShortcutsAfterCapture(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      },
      registry
    )
    expect(partialFail.hotkeyRegistered).toBe(true)
    expect(partialFail.hotkeyError).toBeNull()
    expect(partialFail.failedDictationHotkeys).toEqual([])
    expect(partialFail.handsFreeHotkeyRegistered).toBe(false)
    expect(partialFail.handsFreeHotkeyError).toContain('Ctrl+Shift+Space')

    failSet.clear()
    const restoredOk = restoreShortcutsAfterCapture(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      },
      registry
    )
    expect(restoredOk).toEqual({
      hotkeyRegistered: true,
      hotkeyError: null,
      failedDictationHotkeys: [],
      handsFreeHotkeyRegistered: true,
      handsFreeHotkeyError: null
    })
    expect(registered.has('Control+Shift+Space')).toBe(true)

    const modifierOnly = restoreShortcutsAfterCapture(
      {
        agentHotkeys: ['Alt+F8'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Alt+Shift'
      },
      registry
    )
    expect(modifierOnly.handsFreeHotkeyRegistered).toBe(true)
    expect(modifierOnly.handsFreeHotkeyError).toBeNull()
  })

  it('forwards and sanitizes integrationActionPermissions in buildNonProviderSettingsPatch and omits when absent', () => {
    const omittedPatch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })
    expect('integrationActionPermissions' in omittedPatch).toBe(false)

    const inputPermissions: Record<string, boolean> = {
      'gmail:send': false,
      'googlecalendar:delete': false,
      'gmail:read': false
    }
    const patch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      integrationActionPermissions: inputPermissions
    })
    expect(patch.integrationActionPermissions).toEqual({
      'gmail:send': false
    })
    inputPermissions['slack:send'] = false
    expect(patch.integrationActionPermissions).toEqual({
      'gmail:send': false
    })
  })

  it('validates and enforces pinned/non-confirmable rules in applyIntegrationActionPermissionChange', () => {
    expect(applyIntegrationActionPermissionChange({}, 'gmail', 'send', false)).toEqual({
      'gmail:send': false
    })
    expect(
      applyIntegrationActionPermissionChange({ 'gmail:send': false }, 'gmail', 'send', true)
    ).toEqual({
      'gmail:send': true
    })

    // Pinned destructive delete and non-confirmable actions cannot be toggled off
    expect(
      applyIntegrationActionPermissionChange(
        { 'gmail:send': false },
        'googlecalendar',
        'delete',
        false
      )
    ).toEqual({
      'gmail:send': false
    })
    expect(
      applyIntegrationActionPermissionChange(
        { 'gmail:send': false },
        'googlesuper',
        'drive-delete',
        false
      )
    ).toEqual({
      'gmail:send': false
    })
    expect(
      applyIntegrationActionPermissionChange({ 'gmail:send': false }, 'gmail', 'read', false)
    ).toEqual({
      'gmail:send': false
    })

    expect(() =>
      applyIntegrationActionPermissionChange({}, 'spotify', 'play', false)
    ).toThrow(/invalid integration action permission/i)
    expect(() =>
      applyIntegrationActionPermissionChange({}, 'gmail', '', false)
    ).toThrow(/invalid integration action permission/i)
    expect(() =>
      applyIntegrationActionPermissionChange({}, 'gmail', 'send', 'no')
    ).toThrow(/invalid integration action permission/i)
  })

  it('forwards launchAtLogin, startInBackground, closeToTray, and onboardingCompleted in buildNonProviderSettingsPatch only when supplied', () => {
    const omitted = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })
    expect('launchAtLogin' in omitted).toBe(false)
    expect('startInBackground' in omitted).toBe(false)
    expect('closeToTray' in omitted).toBe(false)
    expect('onboardingCompleted' in omitted).toBe(false)

    const patch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      launchAtLogin: false,
      startInBackground: true,
      closeToTray: false,
      onboardingCompleted: true
    })
    expect(patch.launchAtLogin).toBe(false)
    expect(patch.startInBackground).toBe(true)
    expect(patch.closeToTray).toBe(false)
    expect(patch.onboardingCompleted).toBe(true)

    const coerced = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      launchAtLogin: 'yes' as unknown as boolean,
      startInBackground: 'yes' as unknown as boolean,
      closeToTray: 0 as unknown as boolean,
      onboardingCompleted: 1 as unknown as boolean
    })
    expect(coerced.launchAtLogin).toBe(true)
    expect(coerced.startInBackground).toBe(false)
    expect(coerced.closeToTray).toBe(true)
    expect(coerced.onboardingCompleted).toBe(false)
  })

  it('forwards toggleSounds, muteWhenDictating, and mic fields in buildNonProviderSettingsPatch only when supplied', () => {
    const omitted = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })
    expect('toggleSounds' in omitted).toBe(false)
    expect('muteWhenDictating' in omitted).toBe(false)
    expect('micDeviceId' in omitted).toBe(false)
    expect('micSelected' in omitted).toBe(false)
    expect('preferredMicDeviceId' in omitted).toBe(false)
    expect('preferredMicSelected' in omitted).toBe(false)
    expect('micExplicitlySet' in omitted).toBe(false)

    const patch = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      toggleSounds: false,
      muteWhenDictating: false,
      micDeviceId: '  usb-mic-1  ',
      micSelected: '  Blue Yeti  ',
      preferredMicDeviceId: '  usb-mic-2  ',
      preferredMicSelected: '  Shure MV7  ',
      micExplicitlySet: true
    })
    expect(patch.toggleSounds).toBe(false)
    expect(patch.muteWhenDictating).toBe(false)
    expect(patch.micDeviceId).toBe('usb-mic-1')
    expect(patch.micSelected).toBe('Blue Yeti')
    expect(patch.preferredMicDeviceId).toBe('usb-mic-2')
    expect(patch.preferredMicSelected).toBe('Shure MV7')
    expect(patch.micExplicitlySet).toBe(true)

    const coerced = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      toggleSounds: 'yes' as unknown as boolean,
      muteWhenDictating: 0 as unknown as boolean,
      micDeviceId: '   ',
      micSelected: 123 as unknown as string,
      preferredMicDeviceId: '',
      preferredMicSelected: '   ',
      micExplicitlySet: 1 as unknown as boolean
    })
    expect(coerced.toggleSounds).toBe(true)
    expect(coerced.muteWhenDictating).toBe(true)
    expect(coerced.micDeviceId).toBe('default')
    expect(coerced.micSelected).toBe('Auto select')
    expect(coerced.preferredMicDeviceId).toBe('default')
    expect(coerced.preferredMicSelected).toBe('Auto select')
    expect(coerced.micExplicitlySet).toBe(false)
  })

  it('forwards and normalizes remindersEnabled in buildNonProviderSettingsPatch only when supplied', () => {
    const omitted = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })
    expect('remindersEnabled' in omitted).toBe(false)

    const disabled = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      remindersEnabled: false
    })
    expect(disabled.remindersEnabled).toBe(false)

    const enabled = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      remindersEnabled: true
    })
    expect(enabled.remindersEnabled).toBe(true)

    const coerced = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      remindersEnabled: 'no' as unknown as boolean
    })
    expect(coerced.remindersEnabled).toBe(true)
  })

  it('forwards and normalizes VoiceOS visibility fields in buildNonProviderSettingsPatch only when supplied', () => {
    const omitted = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })
    expect('showBarAlways' in omitted).toBe(false)
    expect('hideSideNotchWhenMinimized' in omitted).toBe(false)
    expect('sideNotchHiddenUntil' in omitted).toBe(false)
    expect('hideTopNotch' in omitted).toBe(false)

    const enabled = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      showBarAlways: true,
      hideSideNotchWhenMinimized: true,
      sideNotchHiddenUntil: 1_800_000_600_000,
      hideTopNotch: true
    })
    expect(enabled.showBarAlways).toBe(true)
    expect(enabled.hideSideNotchWhenMinimized).toBe(true)
    expect(enabled.sideNotchHiddenUntil).toBe(1_800_000_600_000)
    expect(enabled.hideTopNotch).toBe(true)

    const cleared = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      showBarAlways: false,
      hideSideNotchWhenMinimized: false,
      sideNotchHiddenUntil: 0,
      hideTopNotch: false
    })
    expect(cleared.showBarAlways).toBe(false)
    expect(cleared.hideSideNotchWhenMinimized).toBe(false)
    expect(cleared.sideNotchHiddenUntil).toBe(0)
    expect(cleared.hideTopNotch).toBe(false)

    const coerced = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      showBarAlways: 'yes' as unknown as boolean,
      hideSideNotchWhenMinimized: 1 as unknown as boolean,
      sideNotchHiddenUntil: Number.NaN,
      hideTopNotch: 'true' as unknown as boolean
    })
    expect(coerced.showBarAlways).toBe(false)
    expect(coerced.hideSideNotchWhenMinimized).toBe(false)
    expect(coerced.sideNotchHiddenUntil).toBe(0)
    expect(coerced.hideTopNotch).toBe(false)

    const negativeAndInf = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      sideNotchHiddenUntil: -42
    })
    expect(negativeAndInf.sideNotchHiddenUntil).toBe(0)

    const inf = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      sideNotchHiddenUntil: Number.POSITIVE_INFINITY
    })
    expect(inf.sideNotchHiddenUntil).toBe(0)
  })

  it('forwards and normalizes nativeActionToggles in buildNonProviderSettingsPatch only when supplied', () => {
    const omitted = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })
    expect('nativeActionToggles' in omitted).toBe(false)

    const patched = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      nativeActionToggles: {
        editText: false,
        reminders: false,
        viewScreen: false
      } as unknown as Record<string, boolean> as never
    })
    expect(patched.nativeActionToggles).toEqual({
      insertText: false,
      createPrompt: true,
      editText: false,
      openApp: true
    })
    expect('reminders' in (patched.nativeActionToggles as Record<string, unknown>)).toBe(false)
  })
})

describe('native actions IPC helpers', () => {
  it('exposes VoiceOS-compatible native action IPC channels', () => {
    expect(IPC.nativeActionsList).toBe('native-actions:list')
    expect(IPC.nativeActionsToggle).toBe('native-actions:toggle')
    expect(IPC.openScreenRecordingSettings).toBe('open-screen-recording-settings')
  })

  it('lists wired native actions on win32, darwin, and unsupported platforms', async () => {
    const winResult = await listNativeActions({
      platform: 'win32',
      getToggles: () => ({ insertText: false, createPrompt: true, editText: true, openApp: false }),
      getScreenPermissionStatus: () => 'denied'
    })
    expect(winResult).toEqual({
      success: true,
      platformSupported: true,
      actions: [
        { id: 'insertText', enabled: false, available: true },
        { id: 'createPrompt', enabled: true, available: true },
        { id: 'editText', enabled: true, available: true },
        { id: 'openApp', enabled: false, available: true }
      ],
      screenRecordingPermission: 'granted'
    })

    const macResult = await listNativeActions({
      platform: 'darwin',
      getToggles: () => ({ insertText: true, createPrompt: true, editText: true, openApp: true }),
      getScreenPermissionStatus: () => 'denied'
    })
    expect(macResult).toEqual({
      success: true,
      platformSupported: true,
      actions: [
        { id: 'insertText', enabled: true, available: true },
        { id: 'createPrompt', enabled: true, available: true },
        { id: 'editText', enabled: true, available: true },
        { id: 'openApp', enabled: true, available: true }
      ],
      screenRecordingPermission: 'denied'
    })

    const linuxResult = await listNativeActions({
      platform: 'linux',
      getToggles: () => ({ insertText: true, createPrompt: true, editText: true, openApp: true }),
      getScreenPermissionStatus: () => 'denied'
    })
    expect(linuxResult).toEqual({
      success: true,
      platformSupported: false,
      actions: [
        { id: 'insertText', enabled: false, available: false },
        { id: 'createPrompt', enabled: false, available: false },
        { id: 'editText', enabled: false, available: false },
        { id: 'openApp', enabled: false, available: false }
      ],
      screenRecordingPermission: 'granted'
    })
  })

  it('rejects reminders and unknown action ids without persisting or broadcasting', async () => {
    const saveToggles = vi.fn()
    const broadcastSettings = vi.fn()

    const remindersRes = await toggleNativeAction(
      {
        platform: 'win32',
        getToggles: () => ({ insertText: true, createPrompt: true, editText: true, openApp: true }),
        saveToggles,
        broadcastSettings,
        getScreenPermissionStatus: () => 'granted',
        requestScreenPermission: vi.fn()
      },
      { id: 'reminders', enabled: false }
    )
    expect(remindersRes.success).toBe(false)
    expect(remindersRes.error).toMatch(/reminders/i)
    expect(saveToggles).not.toHaveBeenCalled()
    expect(broadcastSettings).not.toHaveBeenCalled()

    const unknownRes = await toggleNativeAction(
      {
        platform: 'win32',
        getToggles: () => ({ insertText: true, createPrompt: true, editText: true, openApp: true }),
        saveToggles,
        broadcastSettings,
        getScreenPermissionStatus: () => 'granted',
        requestScreenPermission: vi.fn()
      },
      { id: 'controlPlayback', enabled: false }
    )
    expect(unknownRes.success).toBe(false)
    expect(saveToggles).not.toHaveBeenCalled()
  })

  it('persists wired action toggles, broadcasts settingsChanged, and requests screen permission on darwin for insertText', async () => {
    let stored = { insertText: false, createPrompt: true, editText: true, openApp: true }
    const saveToggles = vi.fn((next) => {
      stored = next
      return { nativeActionToggles: next } as never
    })
    const broadcastSettings = vi.fn()
    const requestScreenPermission = vi.fn(async () => ({
      granted: false,
      status: { microphone: 'granted', accessibility: 'granted', screen: 'denied' } as const
    }))

    const winEditRes = await toggleNativeAction(
      {
        platform: 'win32',
        getToggles: () => stored,
        saveToggles,
        broadcastSettings,
        getScreenPermissionStatus: () => 'granted',
        requestScreenPermission
      },
      { id: 'editText', enabled: false }
    )
    expect(winEditRes).toEqual({
      success: true,
      actions: [
        { id: 'insertText', enabled: false, available: true },
        { id: 'createPrompt', enabled: true, available: true },
        { id: 'editText', enabled: false, available: true },
        { id: 'openApp', enabled: true, available: true }
      ]
    })
    expect(saveToggles).toHaveBeenCalledWith({
      insertText: false,
      createPrompt: true,
      editText: false,
      openApp: true
    })
    expect(broadcastSettings).toHaveBeenCalledTimes(1)
    expect(requestScreenPermission).not.toHaveBeenCalled()

    // Enabling insertText on darwin requests screen permission when not granted
    const macScreenRes = await toggleNativeAction(
      {
        platform: 'darwin',
        getToggles: () => stored,
        saveToggles,
        broadcastSettings,
        getScreenPermissionStatus: () => 'not-determined',
        requestScreenPermission
      },
      { id: 'insertText', enabled: true }
    )
    expect(requestScreenPermission).toHaveBeenCalledTimes(1)
    expect(macScreenRes).toEqual({
      success: true,
      actions: [
        { id: 'insertText', enabled: true, available: true },
        { id: 'createPrompt', enabled: true, available: true },
        { id: 'editText', enabled: false, available: true },
        { id: 'openApp', enabled: true, available: true }
      ],
      screenRecordingPermission: 'denied'
    })
  })

  it('opens macOS screen recording settings only on darwin', async () => {
    const requestScreenPermission = vi.fn(async () => ({
      granted: true,
      status: { microphone: 'granted', accessibility: 'granted', screen: 'granted' } as const
    }))
    const openExternal = vi.fn(async () => undefined)

    await openScreenRecordingSettings({
      platform: 'win32',
      requestScreenPermission,
      openExternal
    })
    expect(requestScreenPermission).not.toHaveBeenCalled()
    expect(openExternal).not.toHaveBeenCalled()

    await openScreenRecordingSettings({
      platform: 'darwin',
      requestScreenPermission,
      openExternal
    })
    expect(requestScreenPermission).toHaveBeenCalledTimes(1)
    expect(openExternal).toHaveBeenCalledWith(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'
    )
  })
})

describe('onboarding progress & key-event forwarding helpers', () => {
  it('passes onboardingStep and skippedDictation through buildNonProviderSettingsPatch when valid', () => {
    const omitted = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS
    })
    expect('onboardingStep' in omitted).toBe(false)
    expect('skippedDictation' in omitted).toBe(false)

    const valid = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      onboardingStep: 3.9,
      skippedDictation: true
    })
    expect(valid.onboardingStep).toBe(3)
    expect(valid.skippedDictation).toBe(true)

    const invalid = buildNonProviderSettingsPatch({
      hotkey: 'Control+Alt',
      asrMode: 'nemo',
      dictation: DEFAULT_DICTATION_SETTINGS,
      onboardingStep: 0,
      skippedDictation: 'true' as unknown as boolean
    })
    expect('onboardingStep' in invalid).toBe(false)
    expect(invalid.skippedDictation).toBe(false)
  })

  it('applies and restores Shift+CapsLock without globalShortcut reservation', async () => {
    const registered = new Set<string>()
    const register = vi.fn((hotkey: string) => {
      if (hotkey.toLowerCase().includes('capslock')) return false
      registered.add(hotkey)
      return true
    })
    const unregister = vi.fn((hotkey: string) => {
      registered.delete(hotkey)
    })
    const backend: HotkeyRegistrationBackend = {
      isRegistered: (hotkey) => registered.has(hotkey),
      register,
      unregister,
      isCaptureActive: () => false,
      applyState: vi.fn(),
      restartAgentHook: vi.fn(async () => ({ ok: true, error: null })),
      restartDictationHook: vi.fn(async () => ({ ok: true, error: null })),
      restartHandsFreeHook: vi.fn(async () => ({ ok: true, error: null }))
    }

    const result = await applyCrossModeHotkeys(
      {
        agentHotkeys: ['Control+Alt'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: DEFAULT_HANDS_FREE_HOTKEY
      },
      {
        agentHotkeys: ['Shift+CapsLock'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: DEFAULT_HANDS_FREE_HOTKEY
      },
      backend
    )
    expect(result).toEqual({ ok: true, error: null })
    expect(register).not.toHaveBeenCalledWith('Shift+CapsLock')

    const restored = restoreShortcutsAfterCapture(
      {
        agentHotkeys: ['Shift+CapsLock'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: DEFAULT_HANDS_FREE_HOTKEY
      },
      backend
    )
    expect(restored.hotkeyRegistered).toBe(true)
    expect(restored.hotkeyError).toBeNull()
    expect(register).not.toHaveBeenCalledWith('Shift+CapsLock')
  })

  it('forwards IPC.keyEvent only when capture is enabled and mainWindow is alive and visible', () => {
    const event = { type: 'keydown' as const, key: 'control-left', eventTimeMs: 12345 }
    const send = vi.fn()
    const visibleWin = {
      isDestroyed: () => false,
      isVisible: () => true,
      webContents: { isDestroyed: () => false, send }
    }

    expect(forwardCapturedKeyEvent(visibleWin, false, event)).toBe(false)
    expect(forwardCapturedKeyEvent(null, true, event)).toBe(false)
    expect(
      forwardCapturedKeyEvent(
        { ...visibleWin, isVisible: () => false },
        true,
        event
      )
    ).toBe(false)
    expect(
      forwardCapturedKeyEvent(
        { ...visibleWin, isDestroyed: () => true },
        true,
        event
      )
    ).toBe(false)
    expect(
      forwardCapturedKeyEvent(
        { ...visibleWin, webContents: { isDestroyed: () => true, send } },
        true,
        event
      )
    ).toBe(false)
    expect(send).not.toHaveBeenCalled()

    expect(forwardCapturedKeyEvent(visibleWin, true, event)).toBe(true)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith(IPC.keyEvent, event)
  })
})
