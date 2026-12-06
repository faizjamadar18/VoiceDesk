import {
  getAgentVoiceOptionById,
  normalizeAgentVoiceSpeed,
  resolveKokoroVoiceId
} from '../shared/agent-voices'
import {
  IPC,
  findIntegrationAction,
  hotkeyLabel,
  integrationActionPermissionKey,
  isIntegrationId,
  normalizeAgentMemorySettings,
  normalizeAppearanceTheme,
  normalizeIntegrationActionPermissions,
  shortcutKey,
  type AgentMemorySettings,
  type AppearanceTheme,
  type AsrMode,
  type DictationSettings,
  type EffectiveTheme,
  type KestrelSettings,
  type SettingsNavigationTab,
  type SpeechSynthesizeOptions
} from '../shared/types'
import { isElectronAccelerator } from './hotkey'

export interface BroadcastWindowLike {
  isDestroyed(): boolean
  webContents: {
    isDestroyed(): boolean
    send(channel: string, ...args: unknown[]): void
  }
}

export interface NavigableWindowLike extends BroadcastWindowLike {
  webContents: BroadcastWindowLike['webContents'] & {
    isLoading(): boolean
  }
}

/**
 * Send an IPC message to every live, non-destroyed window in `windows`.
 */
export function broadcastToWindows(
  windows: Iterable<BroadcastWindowLike | null | undefined>,
  channel: string,
  payload?: unknown
): void {
  for (const win of windows) {
    if (!win || win.isDestroyed() || win.webContents.isDestroyed()) continue
    if (payload === undefined) {
      win.webContents.send(channel)
    } else {
      win.webContents.send(channel, payload)
    }
  }
}

export interface TabNavigationCoordinatorOptions<TWindow extends NavigableWindowLike> {
  getMainWindow: () => TWindow | null
  createMainWindow: () => TWindow
  showMainWindow: () => void
}

/**
 * Coordinates opening the main settings window to a specific tab, ensuring
 * newly created or still-loading windows receive the navigation target once
 * `did-finish-load` completes without replaying stale tabs on later reloads.
 */
export class TabNavigationCoordinator<TWindow extends NavigableWindowLike> {
  private readonly getMainWindow: () => TWindow | null
  private readonly createMainWindow: () => TWindow
  private readonly showMainWindow: () => void
  private pendingTab: SettingsNavigationTab | null = null

  constructor(options: TabNavigationCoordinatorOptions<TWindow>) {
    this.getMainWindow = options.getMainWindow
    this.createMainWindow = options.createMainWindow
    this.showMainWindow = options.showMainWindow
  }

  openToTab(tab: SettingsNavigationTab): void {
    const existing = this.getMainWindow()
    const wasMissing = !existing || existing.isDestroyed()
    const win = wasMissing ? this.createMainWindow() : existing

    if (win.isDestroyed()) return
    this.showMainWindow()

    if (wasMissing || win.webContents.isLoading()) {
      this.pendingTab = tab
    } else {
      this.pendingTab = null
    }

    if (!win.webContents.isDestroyed()) {
      win.webContents.send(IPC.navigateTab, tab)
    }
  }

  handleDidFinishLoad(win: TWindow): void {
    if (this.pendingTab === null || this.getMainWindow() !== win) return
    if (win.isDestroyed() || win.webContents.isDestroyed()) {
      this.pendingTab = null
      return
    }
    const target = this.pendingTab
    this.pendingTab = null
    win.webContents.send(IPC.navigateTab, target)
  }

  clearPendingForWindow(win: TWindow): void {
    if (this.getMainWindow() === win) {
      this.pendingTab = null
    }
  }
}

export interface NonProviderSettingsInput {
  hotkey: string
  agentHotkeys?: string[]
  dictationHotkey?: string
  dictationHotkeys?: string[]
  handsFreeHotkey?: string
  dictationDoubleTapEnabled?: boolean
  agentDoubleTapEnabled?: boolean
  asrMode: AsrMode
  appearanceTheme?: AppearanceTheme
  agentVoiceId?: string
  agentVoiceSpeed?: number
  agentVoiceEnabled?: boolean
  agentMemory?: AgentMemorySettings
  integrationActionPermissions?: Record<string, boolean>
  dictation: DictationSettings
}

/**
 * Build a settings patch restricted to general/dictation fields so `saveSettings`
 * never clobbers `speech` or `languageModel` state owned by their services.
 */
export function buildNonProviderSettingsPatch(
  input: NonProviderSettingsInput
): Partial<KestrelSettings> {
  const hasAgentMemoryObject =
    typeof input.agentMemory === 'object' &&
    input.agentMemory !== null &&
    !Array.isArray(input.agentMemory)
  const hasIntegrationActionPermissionsObject =
    typeof input.integrationActionPermissions === 'object' &&
    input.integrationActionPermissions !== null &&
    !Array.isArray(input.integrationActionPermissions)

  return {
    hotkey: input.hotkey,
    ...(input.agentHotkeys !== undefined ? { agentHotkeys: [...input.agentHotkeys] } : {}),
    ...(input.dictationHotkey !== undefined ? { dictationHotkey: input.dictationHotkey } : {}),
    ...(input.dictationHotkeys !== undefined
      ? { dictationHotkeys: [...input.dictationHotkeys] }
      : {}),
    ...(input.handsFreeHotkey !== undefined ? { handsFreeHotkey: input.handsFreeHotkey } : {}),
    ...(input.dictationDoubleTapEnabled !== undefined
      ? { dictationDoubleTapEnabled: input.dictationDoubleTapEnabled !== false }
      : {}),
    ...(input.agentDoubleTapEnabled !== undefined
      ? { agentDoubleTapEnabled: input.agentDoubleTapEnabled !== false }
      : {}),
    asrMode: input.asrMode,
    ...(input.appearanceTheme !== undefined
      ? { appearanceTheme: normalizeAppearanceTheme(input.appearanceTheme) }
      : {}),
    ...(input.agentVoiceId !== undefined
      ? { agentVoiceId: getAgentVoiceOptionById(input.agentVoiceId).id }
      : {}),
    ...(input.agentVoiceSpeed !== undefined
      ? { agentVoiceSpeed: normalizeAgentVoiceSpeed(input.agentVoiceSpeed) }
      : {}),
    ...(input.agentVoiceEnabled !== undefined
      ? { agentVoiceEnabled: input.agentVoiceEnabled !== false }
      : {}),
    ...(hasAgentMemoryObject
      ? { agentMemory: normalizeAgentMemorySettings(input.agentMemory) }
      : {}),
    dictation: input.dictation
  }
}

/** Extract valid optional voice/speed synthesis overrides from an IPC payload. */
export function extractSpeechSynthesizeOptions(
  raw: unknown
): SpeechSynthesizeOptions | undefined {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return undefined
  }
  const source = raw as Record<string, unknown>
  const voice =
    typeof source.voice === 'string' && source.voice.trim().length > 0
      ? source.voice.trim()
      : undefined
  const speed =
    typeof source.speed === 'number' && Number.isFinite(source.speed) && source.speed > 0
      ? source.speed
      : undefined
  if (voice === undefined && speed === undefined) {
    return undefined
  }
  return {
    ...(voice !== undefined ? { voice } : {}),
    ...(speed !== undefined ? { speed } : {})
  }
}

/**
 * Resolve Kokoro voice and speed from explicit caller options or persisted agent settings.
 * Valid positive numeric caller speeds are preserved; missing/invalid speeds normalize to a preset.
 */
export function resolveSpeechSynthesisOptions(
  options: SpeechSynthesizeOptions | undefined,
  currentSettings: Pick<KestrelSettings, 'agentVoiceId' | 'agentVoiceSpeed'>
): { voice: string; speed: number } {
  const voice = resolveKokoroVoiceId(options?.voice ?? currentSettings.agentVoiceId)
  const speed =
    typeof options?.speed === 'number' && Number.isFinite(options.speed) && options.speed > 0
      ? options.speed
      : normalizeAgentVoiceSpeed(currentSettings.agentVoiceSpeed)
  return { voice, speed }
}

export interface MainWindowAppearanceOptions {
  transparent: boolean
  vibrancy?: 'sidebar'
  visualEffectState?: 'active'
  backgroundColor?: string
}

/**
 * Platform-specific BrowserWindow appearance matching VoiceOS: macOS uses a
 * transparent vibrancy sidebar window; Windows/Linux use a `#ffffff` backing
 * color with a transparent renderer root so Chromium paints the active
 * `color-scheme` backdrop behind translucent surfaces.
 */
export function buildMainWindowAppearanceOptions(
  platform: NodeJS.Platform = process.platform
): MainWindowAppearanceOptions {
  if (platform === 'darwin') {
    return {
      transparent: true,
      vibrancy: 'sidebar',
      visualEffectState: 'active'
    }
  }
  return {
    transparent: false,
    backgroundColor: '#ffffff'
  }
}

export interface NativeThemeLike {
  themeSource: AppearanceTheme
  shouldUseDarkColors: boolean
}

/** Map Electron's `nativeTheme.shouldUseDarkColors` to `'light' | 'dark'`. */
export function resolveNativeSystemTheme(
  target: Pick<NativeThemeLike, 'shouldUseDarkColors'>
): EffectiveTheme {
  return target.shouldUseDarkColors ? 'dark' : 'light'
}

/** Normalize `appearanceTheme`, sync `nativeTheme.themeSource`, and return the resolved theme. */
export function syncNativeThemeSource(
  appearanceTheme: unknown,
  target: NativeThemeLike
): EffectiveTheme {
  const normalized = normalizeAppearanceTheme(appearanceTheme)
  if (target.themeSource !== normalized) {
    target.themeSource = normalized
  }
  return resolveNativeSystemTheme(target)
}

export interface RuntimeAsrInput {
  asrMode: AsrMode
  speechReady: boolean
  fakeReady: boolean
  fakeError: string | null
}

/** Resolve `asrReady`/`asrError` without requiring Nemotron in normal desktop mode. */
export function resolveRuntimeAsrState(input: RuntimeAsrInput): {
  asrReady: boolean
  asrError: string | null
} {
  if (input.asrMode === 'fake') {
    return {
      asrReady: input.fakeReady,
      asrError: input.fakeError
    }
  }
  return {
    asrReady: input.speechReady,
    asrError: null
  }
}

/**
 * Intercept `setWindowOpenHandler` requests by opening validated `http:` /
 * `https:` URLs in the system browser while denying in-app popup windows.
 */
export function handleExternalWindowOpen(
  url: string,
  openExternal: (externalUrl: string) => Promise<void> | void
): { action: 'deny' } {
  let parsed: URL | null = null
  try {
    parsed = new URL(url)
  } catch {
    parsed = null
  }
  if (parsed && (parsed.protocol === 'https:' || parsed.protocol === 'http:')) {
    void Promise.resolve(openExternal(parsed.toString())).catch(() => undefined)
  }
  return { action: 'deny' }
}
