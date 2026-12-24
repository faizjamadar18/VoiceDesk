import {
  getAgentVoiceOptionById,
  normalizeAgentVoiceSpeed,
  resolveKokoroVoiceId
} from '../shared/agent-voices'
import {
  DEFAULT_MIC_DEVICE_ID,
  DEFAULT_MIC_SELECTED_LABEL,
  IPC,
  WIRED_NATIVE_ACTION_IDS,
  findIntegrationAction,
  hotkeyLabel,
  integrationActionPermissionKey,
  isIntegrationId,
  isWiredNativeActionId,
  normalizeAgentMemorySettings,
  normalizeAppearanceTheme,
  normalizeIntegrationActionPermissions,
  normalizeNativeActionToggles,
  normalizeNonEmptyString,
  normalizeSideNotchHiddenUntil,
  shortcutKey,
  type AgentMemorySettings,
  type AppearanceTheme,
  type AsrMode,
  type AuthState,
  type DictationSettings,
  type EffectiveTheme,
  type KestrelSettings,
  type KeyEventPayload,
  type NativeActionStatus,
  type NativeActionToggles,
  type NativeActionsListResult,
  type NativeActionsToggleResult,
  type SettingsNavigationTab,
  type SpeechSynthesizeOptions,
  type SystemPermissionRequestResult,
  type SystemPermissionStatus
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

export interface KeyEventForwardWindowLike extends BroadcastWindowLike {
  isVisible(): boolean
}

/**
 * Forward a raw native key event to `win` only while shortcut capture is active
 * and the settings/onboarding window is alive and visible.
 */
export function forwardCapturedKeyEvent(
  win: KeyEventForwardWindowLike | null | undefined,
  captureEnabled: boolean,
  event: KeyEventPayload
): boolean {
  if (!captureEnabled) return false
  if (!win || win.isDestroyed() || win.webContents.isDestroyed() || !win.isVisible()) {
    return false
  }
  win.webContents.send(IPC.keyEvent, event)
  return true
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

/**
 * Notify all live target windows that history and derived insights data have changed.
 */
export function broadcastHistoryAndInsightsChanged(
  windows: Iterable<BroadcastWindowLike | null | undefined>
): void {
  const targets = Array.from(windows)
  broadcastToWindows(targets, IPC.historyChanged)
  broadcastToWindows(targets, IPC.insightsChanged)
}

/** Resolve the active account identifier from an auth state snapshot. */
export function resolveAuthAccountId(state: AuthState): string | null {
  return state.status === 'authenticated' ? state.user.id : null
}

export interface AccountScopeWiringDeps {
  applyScope: (accountId: string | null) => void
  sendAuthStateChanged: (state: AuthState) => void
  broadcastHistoryAndInsights: () => void
}

/**
 * Coordinates startup hydration and auth state transitions so account-scoped
 * stores update and history/insights listeners are notified once per active
 * account change (sign-in, switch, sign-out).
 */
export class AccountScopeCoordinator {
  private activeAccountId: string | null = null
  private initialized = false
  private readonly deps: AccountScopeWiringDeps

  constructor(deps: AccountScopeWiringDeps) {
    this.deps = deps
  }

  initialize(accountId: string | null): void {
    this.activeAccountId = accountId
    this.initialized = true
    this.deps.applyScope(accountId)
  }

  handleAuthStateChanged(state: AuthState): void {
    const nextAccountId = resolveAuthAccountId(state)
    const accountChanged = !this.initialized || nextAccountId !== this.activeAccountId
    this.activeAccountId = nextAccountId
    this.initialized = true
    if (accountChanged) {
      this.deps.applyScope(nextAccountId)
    }
    this.deps.sendAuthStateChanged(state)
    if (accountChanged) {
      this.deps.broadcastHistoryAndInsights()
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
  launchAtLogin?: boolean
  startInBackground?: boolean
  closeToTray?: boolean
  onboardingCompleted?: boolean
  onboardingStep?: number
  skippedDictation?: boolean
  toggleSounds?: boolean
  muteWhenDictating?: boolean
  micDeviceId?: string
  micSelected?: string
  preferredMicDeviceId?: string
  preferredMicSelected?: string
  micExplicitlySet?: boolean
  agentVoiceId?: string
  agentVoiceSpeed?: number
  agentVoiceEnabled?: boolean
  remindersEnabled?: boolean
  showBarAlways?: boolean
  hideSideNotchWhenMinimized?: boolean
  sideNotchHiddenUntil?: number
  hideTopNotch?: boolean
  agentMemory?: AgentMemorySettings
  integrationActionPermissions?: Record<string, boolean>
  nativeActionToggles?: NativeActionToggles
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
  const hasNativeActionTogglesObject =
    typeof input.nativeActionToggles === 'object' &&
    input.nativeActionToggles !== null &&
    !Array.isArray(input.nativeActionToggles)
  const micDeviceId =
    input.micDeviceId !== undefined
      ? normalizeNonEmptyString(input.micDeviceId, DEFAULT_MIC_DEVICE_ID)
      : undefined
  const micSelected =
    input.micSelected !== undefined
      ? normalizeNonEmptyString(input.micSelected, DEFAULT_MIC_SELECTED_LABEL)
      : undefined
  const onboardingStep =
    typeof input.onboardingStep === 'number' &&
    Number.isFinite(input.onboardingStep) &&
    input.onboardingStep >= 1
      ? Math.floor(input.onboardingStep)
      : undefined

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
    ...(input.launchAtLogin !== undefined
      ? { launchAtLogin: input.launchAtLogin !== false }
      : {}),
    ...(input.startInBackground !== undefined
      ? { startInBackground: input.startInBackground === true }
      : {}),
    ...(input.closeToTray !== undefined ? { closeToTray: input.closeToTray !== false } : {}),
    ...(input.onboardingCompleted !== undefined
      ? { onboardingCompleted: input.onboardingCompleted === true }
      : {}),
    ...(onboardingStep !== undefined ? { onboardingStep } : {}),
    ...(input.skippedDictation !== undefined
      ? { skippedDictation: input.skippedDictation === true }
      : {}),
    ...(input.toggleSounds !== undefined ? { toggleSounds: input.toggleSounds !== false } : {}),
    ...(input.muteWhenDictating !== undefined
      ? { muteWhenDictating: input.muteWhenDictating !== false }
      : {}),
    ...(micDeviceId !== undefined ? { micDeviceId } : {}),
    ...(micSelected !== undefined ? { micSelected } : {}),
    ...(input.preferredMicDeviceId !== undefined
      ? {
          preferredMicDeviceId: normalizeNonEmptyString(
            input.preferredMicDeviceId,
            micDeviceId ?? DEFAULT_MIC_DEVICE_ID
          )
        }
      : {}),
    ...(input.preferredMicSelected !== undefined
      ? {
          preferredMicSelected: normalizeNonEmptyString(
            input.preferredMicSelected,
            micSelected ?? DEFAULT_MIC_SELECTED_LABEL
          )
        }
      : {}),
    ...(input.micExplicitlySet !== undefined
      ? { micExplicitlySet: input.micExplicitlySet === true }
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
    ...(input.remindersEnabled !== undefined
      ? { remindersEnabled: input.remindersEnabled !== false }
      : {}),
    ...(input.showBarAlways !== undefined
      ? { showBarAlways: input.showBarAlways === true }
      : {}),
    ...(input.hideSideNotchWhenMinimized !== undefined
      ? { hideSideNotchWhenMinimized: input.hideSideNotchWhenMinimized === true }
      : {}),
    ...(input.sideNotchHiddenUntil !== undefined
      ? { sideNotchHiddenUntil: normalizeSideNotchHiddenUntil(input.sideNotchHiddenUntil) }
      : {}),
    ...(input.hideTopNotch !== undefined
      ? { hideTopNotch: input.hideTopNotch === true }
      : {}),
    ...(hasAgentMemoryObject
      ? { agentMemory: normalizeAgentMemorySettings(input.agentMemory) }
      : {}),
    ...(hasIntegrationActionPermissionsObject
      ? {
          integrationActionPermissions: normalizeIntegrationActionPermissions(
            input.integrationActionPermissions
          )
        }
      : {}),
    ...(hasNativeActionTogglesObject
      ? {
          nativeActionToggles: normalizeNativeActionToggles(input.nativeActionToggles)
        }
      : {}),
    dictation: input.dictation
  }
}

/**
 * Validate and apply a single integration action permission toggle while keeping
 * non-confirmable and pinned destructive actions locked.
 */
export function applyIntegrationActionPermissionChange(
  currentPermissions: Record<string, boolean> | undefined,
  appId: unknown,
  actionId: unknown,
  asksFirst: unknown
): Record<string, boolean> {
  if (
    !isIntegrationId(appId) ||
    typeof actionId !== 'string' ||
    !actionId.trim() ||
    typeof asksFirst !== 'boolean'
  ) {
    throw new Error('Invalid integration action permission payload.')
  }
  const normalizedCurrent = normalizeIntegrationActionPermissions(currentPermissions)
  const action = findIntegrationAction(appId, actionId)
  if (!action || !action.confirmable || action.pinned) {
    return normalizedCurrent
  }
  const key = integrationActionPermissionKey(appId, actionId)
  return normalizeIntegrationActionPermissions({
    ...normalizedCurrent,
    [key]: asksFirst
  })
}

export const MACOS_SCREEN_RECORDING_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'

export interface NativeActionsServiceDeps {
  platform: NodeJS.Platform
  getToggles: () => NativeActionToggles | undefined
  saveToggles: (next: NativeActionToggles) => KestrelSettings
  broadcastSettings: (settings: KestrelSettings) => void
  getScreenPermissionStatus: () => Promise<SystemPermissionStatus> | SystemPermissionStatus
  requestScreenPermission: () => Promise<SystemPermissionRequestResult>
  openExternal: (url: string) => Promise<void>
}

function isNativeActionsPlatformSupported(platform: NodeJS.Platform): boolean {
  return platform === 'win32' || platform === 'darwin'
}

function mapWiredNativeActionStatuses(
  toggles: NativeActionToggles,
  platformSupported: boolean
): NativeActionStatus[] {
  return WIRED_NATIVE_ACTION_IDS.map((id) => ({
    id,
    enabled: Boolean(toggles[id]) && platformSupported,
    available: platformSupported
  }))
}

/**
 * List availability and toggle status for the 4 wired native actions
 * (`insertText`, `createPrompt`, `editText`, `openApp`), plus macOS Screen Recording state.
 */
export async function listNativeActions(
  deps: Pick<NativeActionsServiceDeps, 'platform' | 'getToggles' | 'getScreenPermissionStatus'>
): Promise<NativeActionsListResult> {
  const platformSupported = isNativeActionsPlatformSupported(deps.platform)
  try {
    const toggles = normalizeNativeActionToggles(deps.getToggles())
    const actions = mapWiredNativeActionStatuses(toggles, platformSupported)
    const screenRecordingPermission =
      deps.platform === 'darwin' ? await deps.getScreenPermissionStatus() : 'granted'
    return {
      success: true,
      platformSupported,
      actions,
      screenRecordingPermission
    }
  } catch (error) {
    return {
      success: false,
      platformSupported,
      error: error instanceof Error ? error.message : 'Failed to list native actions'
    }
  }
}

/**
 * Validate and toggle one of the 4 wired native actions, persist to SettingsStore,
 * broadcast `settingsChanged`, and prompt Screen Recording permission on macOS when
 * enabling `insertText`.
 */
export async function toggleNativeAction(
  deps: Pick<
    NativeActionsServiceDeps,
    | 'platform'
    | 'getToggles'
    | 'saveToggles'
    | 'broadcastSettings'
    | 'getScreenPermissionStatus'
    | 'requestScreenPermission'
  >,
  rawPayload: unknown
): Promise<NativeActionsToggleResult> {
  if (typeof rawPayload !== 'object' || rawPayload === null || Array.isArray(rawPayload)) {
    return {
      success: false,
      error: 'Invalid native action toggle payload'
    }
  }
  const payload = rawPayload as {
    id?: unknown
    enabled?: unknown
    screenPermissionFlow?: unknown
  }
  if (typeof payload.id !== 'string' || typeof payload.enabled !== 'boolean') {
    return {
      success: false,
      error: 'Invalid native action toggle payload'
    }
  }
  if (!isWiredNativeActionId(payload.id)) {
    return {
      success: false,
      error: `Unknown native action: ${payload.id}`
    }
  }

  const platformSupported = isNativeActionsPlatformSupported(deps.platform)
  try {
    const current = normalizeNativeActionToggles(deps.getToggles())
    const nextToggles: NativeActionToggles = {
      ...current,
      [payload.id]: payload.enabled
    }
    const savedSettings = deps.saveToggles(nextToggles)
    deps.broadcastSettings(savedSettings)

    let screenRecordingPermission: SystemPermissionStatus | undefined
    if (payload.id === 'insertText' && payload.enabled && deps.platform === 'darwin') {
      const currentStatus = await deps.getScreenPermissionStatus()
      if (currentStatus !== 'granted' && payload.screenPermissionFlow !== 'drag-panel') {
        const permissionResult = await deps.requestScreenPermission()
        screenRecordingPermission = permissionResult.status.screen
      } else {
        screenRecordingPermission = currentStatus
      }
    }

    const persistedToggles = normalizeNativeActionToggles(savedSettings.nativeActionToggles)
    return {
      success: true,
      actions: mapWiredNativeActionStatuses(persistedToggles, platformSupported),
      ...(screenRecordingPermission !== undefined ? { screenRecordingPermission } : {})
    }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Failed to toggle native action'
    }
  }
}

/**
 * Trigger Screen Recording permission prompt and open macOS System Settings -> Screen Recording.
 */
export async function openScreenRecordingSettings(
  deps: Pick<NativeActionsServiceDeps, 'platform' | 'requestScreenPermission' | 'openExternal'>
): Promise<void> {
  if (deps.platform !== 'darwin') return
  const result = await deps.requestScreenPermission()
  if (result.granted) {
    await deps.openExternal(MACOS_SCREEN_RECORDING_SETTINGS_URL)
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

export interface CrossModeHotkeyState {
  agentHotkeys: readonly string[]
  dictationHotkeys: readonly string[]
  handsFreeHotkey?: string
}

export interface CrossModeHotkeyPlan {
  agentChanged: boolean
  dictationChanged: boolean
  handsFreeChanged?: boolean
  /** Electron accelerators leaving both modes — release these before acquiring new ones. */
  acceleratorsToRelease: string[]
  /** Electron accelerators newly entering the combined active set across both modes. */
  acceleratorsToAcquire: string[]
  /** Deduplicated Electron accelerators present in `previous`. */
  previousAccelerators: string[]
  /** Deduplicated Electron accelerators present in `next`. */
  targetAccelerators: string[]
}

export interface GlobalShortcutRegistryLike {
  isRegistered: (hotkey: string) => boolean
  register: (hotkey: string) => boolean
  unregister: (hotkey: string) => void
}

export interface HotkeyRegistrationBackend extends GlobalShortcutRegistryLike {
  isCaptureActive: () => boolean
  applyState: (state: {
    agentHotkeys: string[]
    dictationHotkeys: string[]
    handsFreeHotkey?: string
    hotkeyRegistered: boolean
    hotkeyError: string | null
    handsFreeHotkeyRegistered?: boolean
    handsFreeHotkeyError?: string | null
  }) => void
  restartAgentHook: () => Promise<{ ok: boolean; error: string | null }>
  restartDictationHook: () => Promise<{ ok: boolean; error: string | null }>
  restartHandsFreeHook?: () => Promise<{ ok: boolean; error: string | null }>
}

function uniqueAccelerators(lists: readonly (readonly string[])[]): string[] {
  const result: string[] = []
  const seen = new Set<string>()
  for (const list of lists) {
    for (const hotkey of list) {
      if (!isElectronAccelerator(hotkey)) continue
      const key = shortcutKey(hotkey)
      if (seen.has(key)) continue
      seen.add(key)
      result.push(hotkey)
    }
  }
  return result
}

function sameHotkeySequence(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((hotkey, index) => hotkey === b[index])
}

function computeAgentRegistrationState(
  agentHotkeys: readonly string[],
  isRegistered: (hotkey: string) => boolean,
  captureActive = false
): { hotkeyRegistered: boolean; hotkeyError: string | null } {
  if (captureActive) {
    return { hotkeyRegistered: true, hotkeyError: null }
  }
  const unregistered = agentHotkeys
    .filter(isElectronAccelerator)
    .find((hotkey) => !isRegistered(hotkey))
  return {
    hotkeyRegistered: unregistered === undefined,
    hotkeyError:
      unregistered === undefined
        ? null
        : `Windows would not reserve ${hotkeyLabel(unregistered).join('+')}. Another app may be using it. Choose a different shortcut.`
  }
}

function computeHandsFreeRegistrationState(
  handsFreeHotkey: string | undefined,
  isRegistered: (hotkey: string) => boolean,
  captureActive = false
): { handsFreeHotkeyRegistered: boolean; handsFreeHotkeyError: string | null } {
  if (captureActive || !handsFreeHotkey || !isElectronAccelerator(handsFreeHotkey)) {
    return { handsFreeHotkeyRegistered: true, handsFreeHotkeyError: null }
  }
  if (isRegistered(handsFreeHotkey)) {
    return { handsFreeHotkeyRegistered: true, handsFreeHotkeyError: null }
  }
  return {
    handsFreeHotkeyRegistered: false,
    handsFreeHotkeyError: `Windows would not reserve ${hotkeyLabel(handsFreeHotkey).join('+')}. Another app may be using it. Choose a different shortcut.`
  }
}

function buildAppliedHotkeyState(
  state: CrossModeHotkeyState,
  includeHandsFree: boolean,
  isRegistered: (hotkey: string) => boolean,
  captureActive: boolean
) {
  const agentReg = computeAgentRegistrationState(state.agentHotkeys, isRegistered, captureActive)
  if (!includeHandsFree) {
    return {
      agentHotkeys: [...state.agentHotkeys],
      dictationHotkeys: [...state.dictationHotkeys],
      hotkeyRegistered: agentReg.hotkeyRegistered,
      hotkeyError: agentReg.hotkeyError
    }
  }
  const handsFreeReg = computeHandsFreeRegistrationState(
    state.handsFreeHotkey,
    isRegistered,
    captureActive
  )
  return {
    agentHotkeys: [...state.agentHotkeys],
    dictationHotkeys: [...state.dictationHotkeys],
    handsFreeHotkey: state.handsFreeHotkey,
    hotkeyRegistered: agentReg.hotkeyRegistered,
    hotkeyError: agentReg.hotkeyError,
    handsFreeHotkeyRegistered: handsFreeReg.handsFreeHotkeyRegistered,
    handsFreeHotkeyError: handsFreeReg.handsFreeHotkeyError
  }
}

/**
 * Plan globalShortcut transitions across Agent Mode, Dictation Mode, and the
 * optional hands-free shortcut together so moved chords stay registered and
 * only chords leaving the combined active set are released first.
 */
export function planCrossModeHotkeyChanges(
  previous: CrossModeHotkeyState,
  next: CrossModeHotkeyState
): CrossModeHotkeyPlan {
  const agentChanged = !sameHotkeySequence(previous.agentHotkeys, next.agentHotkeys)
  const dictationChanged = !sameHotkeySequence(previous.dictationHotkeys, next.dictationHotkeys)
  const hasHandsFree =
    previous.handsFreeHotkey !== undefined || next.handsFreeHotkey !== undefined
  const handsFreeChanged = (previous.handsFreeHotkey ?? '') !== (next.handsFreeHotkey ?? '')
  const previousAccelerators = uniqueAccelerators([
    previous.agentHotkeys,
    previous.dictationHotkeys,
    ...(previous.handsFreeHotkey ? [[previous.handsFreeHotkey]] : [])
  ])
  const targetAccelerators = uniqueAccelerators([
    next.agentHotkeys,
    next.dictationHotkeys,
    ...(next.handsFreeHotkey ? [[next.handsFreeHotkey]] : [])
  ])

  const prevKeys = new Set(previousAccelerators.map(shortcutKey))
  const targetKeys = new Set(targetAccelerators.map(shortcutKey))

  return {
    agentChanged,
    dictationChanged,
    ...(hasHandsFree ? { handsFreeChanged } : {}),
    acceleratorsToRelease: previousAccelerators.filter(
      (hotkey) => !targetKeys.has(shortcutKey(hotkey))
    ),
    acceleratorsToAcquire: targetAccelerators.filter(
      (hotkey) => !prevKeys.has(shortcutKey(hotkey))
    ),
    previousAccelerators,
    targetAccelerators
  }
}

/**
 * Apply Agent Mode, Dictation Mode, and hands-free hotkey changes as one
 * transaction. Mode failures roll back globalShortcut, settings state, and
 * hooks; a hands-free globalShortcut reservation failure degrades gracefully
 * into `handsFreeHotkeyRegistered: false` + `handsFreeHotkeyError` without
 * blocking Agent Mode or Dictation Mode.
 */
export async function applyCrossModeHotkeys(
  previous: CrossModeHotkeyState,
  next: CrossModeHotkeyState,
  backend: HotkeyRegistrationBackend
): Promise<{ ok: boolean; error: string | null }> {
  const plan = planCrossModeHotkeyChanges(previous, next)
  if (!plan.agentChanged && !plan.dictationChanged && !plan.handsFreeChanged) {
    return { ok: true, error: null }
  }

  const hasHandsFree =
    previous.handsFreeHotkey !== undefined || next.handsFreeHotkey !== undefined
  const releasedFromGlobal: string[] = []
  const newlyRegistered: string[] = []
  let agentHookUpdated = false
  let dictationHookUpdated = false
  let handsFreeHookUpdated = false

  const rollback = async (errorMessage: string): Promise<{ ok: false; error: string }> => {
    for (const hotkey of newlyRegistered) backend.unregister(hotkey)
    if (!backend.isCaptureActive()) {
      for (const hotkey of releasedFromGlobal) {
        if (!backend.isRegistered(hotkey)) {
          backend.register(hotkey)
        }
      }
    }

    backend.applyState(
      buildAppliedHotkeyState(
        previous,
        hasHandsFree,
        backend.isRegistered,
        backend.isCaptureActive()
      )
    )

    if (agentHookUpdated) await backend.restartAgentHook()
    if (dictationHookUpdated) await backend.restartDictationHook()
    if (handsFreeHookUpdated && backend.restartHandsFreeHook) {
      await backend.restartHandsFreeHook()
    }
    return { ok: false, error: errorMessage }
  }

  for (const hotkey of plan.acceleratorsToRelease) {
    if (backend.isRegistered(hotkey)) {
      releasedFromGlobal.push(hotkey)
    }
    backend.unregister(hotkey)
  }

  const modeTargetKeys = new Set(
    uniqueAccelerators([next.agentHotkeys, next.dictationHotkeys]).map(shortcutKey)
  )
  const modeChordsToEnsure = uniqueAccelerators([
    ...(plan.agentChanged ? [next.agentHotkeys] : []),
    ...(plan.dictationChanged ? [next.dictationHotkeys] : []),
    plan.acceleratorsToAcquire
  ]).filter((hotkey) => modeTargetKeys.has(shortcutKey(hotkey)))

  for (const hotkey of modeChordsToEnsure) {
    if (backend.isRegistered(hotkey)) continue
    if (!backend.register(hotkey)) {
      backend.unregister(hotkey)
      return rollback(
        `Windows would not reserve ${hotkeyLabel(hotkey).join('+')}. Another app may be using it. Choose a different shortcut.`
      )
    }
    newlyRegistered.push(hotkey)
  }

  const nextHandsFree = next.handsFreeHotkey
  if (
    nextHandsFree &&
    isElectronAccelerator(nextHandsFree) &&
    !modeTargetKeys.has(shortcutKey(nextHandsFree)) &&
    (plan.handsFreeChanged ||
      plan.acceleratorsToAcquire.some((hotkey) => shortcutKey(hotkey) === shortcutKey(nextHandsFree)))
  ) {
    if (!backend.isRegistered(nextHandsFree)) {
      if (backend.register(nextHandsFree)) {
        newlyRegistered.push(nextHandsFree)
      } else {
        backend.unregister(nextHandsFree)
      }
    }
  }

  backend.applyState(
    buildAppliedHotkeyState(next, hasHandsFree, backend.isRegistered, backend.isCaptureActive())
  )

  if (plan.agentChanged) {
    agentHookUpdated = true
    const agentHook = await backend.restartAgentHook()
    if (!agentHook.ok) {
      return rollback(agentHook.error ?? 'The keyboard hook could not start.')
    }
  }

  if (plan.dictationChanged) {
    dictationHookUpdated = true
    const dictationHook = await backend.restartDictationHook()
    if (!dictationHook.ok) {
      return rollback(
        dictationHook.error ?? 'The keyboard hook could not start for this shortcut.'
      )
    }
  }

  if (plan.handsFreeChanged && backend.restartHandsFreeHook) {
    handsFreeHookUpdated = true
    const handsFreeHook = await backend.restartHandsFreeHook()
    if (!handsFreeHook.ok) {
      return rollback(
        handsFreeHook.error ?? 'The keyboard hook could not start for this shortcut.'
      )
    }
  }

  return { ok: true, error: null }
}

/**
 * Re-register active modes' and hands-free global accelerators after shortcut
 * capture finishes and report any reservation failures independently.
 */
export function restoreShortcutsAfterCapture(
  state: CrossModeHotkeyState,
  registry: GlobalShortcutRegistryLike
): {
  hotkeyRegistered: boolean
  hotkeyError: string | null
  failedDictationHotkeys: string[]
  handsFreeHotkeyRegistered?: boolean
  handsFreeHotkeyError?: string | null
} {
  for (const hotkey of state.agentHotkeys) {
    if (!isElectronAccelerator(hotkey) || registry.isRegistered(hotkey)) continue
    if (!registry.register(hotkey)) {
      registry.unregister(hotkey)
    }
  }

  const unregisteredAgent = state.agentHotkeys
    .filter(isElectronAccelerator)
    .find((hotkey) => !registry.isRegistered(hotkey))
  const hotkeyRegistered = unregisteredAgent === undefined
  const hotkeyError =
    unregisteredAgent === undefined
      ? null
      : `Windows would not reserve ${hotkeyLabel(unregisteredAgent).join('+')}. Another app may be using it.`

  const failedDictationHotkeys: string[] = []
  for (const hotkey of state.dictationHotkeys) {
    if (!isElectronAccelerator(hotkey)) continue
    if (registry.isRegistered(hotkey)) continue
    if (!registry.register(hotkey)) {
      registry.unregister(hotkey)
      failedDictationHotkeys.push(hotkey)
    }
  }

  if (state.handsFreeHotkey === undefined) {
    return {
      hotkeyRegistered,
      hotkeyError,
      failedDictationHotkeys
    }
  }

  const hf = state.handsFreeHotkey
  if (isElectronAccelerator(hf) && !registry.isRegistered(hf)) {
    if (!registry.register(hf)) {
      registry.unregister(hf)
    }
  }

  const handsFreeReg = computeHandsFreeRegistrationState(hf, registry.isRegistered, false)
  return {
    hotkeyRegistered,
    hotkeyError,
    failedDictationHotkeys,
    handsFreeHotkeyRegistered: handsFreeReg.handsFreeHotkeyRegistered,
    handsFreeHotkeyError: handsFreeReg.handsFreeHotkeyError
  }
}
