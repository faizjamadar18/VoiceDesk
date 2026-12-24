import {
  app,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  screen,
  session,
  shell,
  systemPreferences,
  Tray
} from 'electron'
import { statSync } from 'node:fs'
import { isAbsolute, join, resolve } from 'node:path'
import {
  IPC,
  DEFAULT_DICTATION_HOTKEY,
  DEFAULT_HANDS_FREE_HOTKEY,
  DEFAULT_MIC_DEVICE_ID,
  DEFAULT_MIC_SELECTED_LABEL,
  DEFAULT_NATIVE_ACTION_TOGGLES,
  MAX_SHORTCUTS_PER_MODE,
  findTriggerContainingChord,
  isIntegrationId,
  normalizeAppearanceTheme,
  normalizeIntegrationActionPermissions,
  normalizeNativeActionToggles,
  normalizeNonEmptyString,
  normalizeSideNotchHiddenUntil,
  shortcutKey,
  shortcutTokens,
  shouldToolRequireConfirmation,
  type AuthState,
  type DeleteAccountResult,
  type EffectiveTheme,
  type IntegrationConnectResult,
  type IntegrationDisconnectResult,
  type KestrelRuntimeState,
  type KestrelSettings,
  type NativeActionToggles,
  type NotchActivity,
  type NotchAudioPayload,
  type NotchBrowseFolderResult,
  type NotchOpenResult,
  type NotchSlackRecentMessage,
  type NotchSlackTargetItem,
  type SaveSettingsResult,
  type SchedulingActionResult,
  type SettingsNavigationTab
} from '../shared/types'
import { normalizeDictationSettings } from '../shared/dictation'
import { getMicNoticeSettingsUrl, isMicNoticeReason } from '../shared/mic-notice'
import { deleteAccount } from './account/delete-account'
import { autoUpdater } from 'electron-updater'
import { AppUpdater } from './app-updater'
import { KokoroDownloader, prepareKokoroOnStartup } from './speech/kokoro-downloader'
import { HttpActionClient } from './action-client'
import { migrateUserData } from './app-data-migration'
import { loadOrCreateUserId } from './assistant/composio/identity'
import {
  ComposioIntegration,
  DEFAULT_CALLBACK_URL
} from './assistant/composio/integration'
import {
  fetchSlackRecentMessages,
  fetchSlackTargets
} from './assistant/composio/slack'
import type { CallTool } from './assistant/composio/support'
import type { McpClient, McpTool } from './assistant/mcp/types'
import { ComposioKeyStore } from './assistant/composio/key'
import { loadEnvFiles } from './assistant/env'
import { AssistantServer, parseApiAddress } from './assistant/server'
import { FileOps } from './assistant/files'
import { AssistantService, defaultFileRoots, emptyIntegrationsStatus } from './assistant/service'
import { WindowsActionExecutor } from './assistant/actions'
import { PromptInsertService } from './assistant/prompt-insert'
import { AuthService } from './auth/auth-service'
import {
  PROD_PROTOCOL_SCHEME,
  getProtocolScheme,
  normalizeProtocolUrl,
  redactUrlForLog
} from './auth/url-parser'
import { refreshSupabaseSession, verifySupabaseUser } from './auth/supabase'
import { getAuthRedirectUrl } from '../shared/auth-config'
import { supabaseConfig } from '../shared/supabase-config'
import { FileAuthStore } from './auth/file-store'
import { closeDatabase, getDatabase, initializeDatabase } from './db'
import { importLegacyHistory } from './history/legacy-import'
import { SqliteHistoryStore } from './history/sqlite-store'
import { hotkeyLabel, isElectronAccelerator, parseHotkey, canonicalizeHotkey } from './hotkey'
import { getInsightsForUser } from './insights/service'
import { normalizeInteractiveRegion } from './interactive-region'
import { startUnifiedKeyHook, type KeyHookHandle } from './key-hook'
import { VoiceOsShortcutEngine } from './voiceos-shortcut-engine'
import {
  FakeLiveTranscriber,
  type LiveTranscriber
} from './live-asr'
import { LanguageModelService, registerLanguageModelIpc } from './language-model-service'
import { AgentMemoryService, registerAgentMemoryIpc } from './agent-memory-service'
import {
  getAgentVoiceOptionById,
  normalizeAgentVoiceSpeed
} from '../shared/agent-voices'
import {
  AccountScopeCoordinator,
  TabNavigationCoordinator,
  applyCrossModeHotkeys,
  applyIntegrationActionPermissionChange,
  broadcastHistoryAndInsightsChanged,
  broadcastToWindows,
  buildMainWindowAppearanceOptions,
  buildNonProviderSettingsPatch,
  extractSpeechSynthesizeOptions,
  forwardCapturedKeyEvent,
  handleExternalWindowOpen,
  listNativeActions,
  openScreenRecordingSettings,
  resolveNativeSystemTheme,
  resolveRuntimeAsrState,
  resolveSpeechSynthesisOptions,
  restoreShortcutsAfterCapture,
  syncNativeThemeSource,
  toggleNativeAction,
  type GlobalShortcutRegistryLike,
  type NativeActionsServiceDeps
} from './main-wiring'
import { NativePasteService } from './native-paste'
import {
  DictationCoordinator,
  NotchAudioCaptureProvider
} from './dictation/coordinator'
import { getActiveWindowService, windowAtPoint } from './dictation/active-window-service'
import { createInstalledAppsLoader, getInstalledApps } from './dictation/installed-apps'
import type { WindowInfo } from './dictation/window-context'
import {
  createPillWindow,
  ElectronPillWindowPresenter,
  PillWindowController
} from './dictation/pill-window'
import { NemoTranscriptionClient } from './dictation/nemo-transcription'
import { GroqTranscriptPolisher, type TranscriptPolisher } from './dictation/llm-polish'
import { MediaDuckController } from './media-duck'
import { NotchController } from './notch-controller'

import { NotchWindowPresenter, createNotchWindow } from './notch-window'
import { OverlayWindowPresenter, createOverlayWindow } from './overlay-window'
import { SidebarWindow, createSidebarWindow } from './sidebar-window'
import { SpotlightController } from './spotlight-controller'
import { createSpotlightWindow } from './spotlight-window'
import {
  WINDOW_PARTITIONS,
  attachWindowZoomShortcuts,
  configureMediaPermissions
} from './window-zoom'
import {
  captureDisplay,
  canCaptureScreen,
  cropDisplayImage,
  cursorScreenPoint,
  displayUnderCursor
} from './screen-capture'
import { OverlayScreenService } from './screen-service'
import { createNativeSelectionCapture, probeTargetEditable } from './selection-capture'
import {
  getSelectedTextString,
  initializeSelectionReader,
  isSelectionReaderAvailable,
  stopSelectionReader
} from './selection-reader'
import { DEFAULT_SETTINGS, SettingsStore, type AsrMode } from './settings-store'
import { ProviderKeyStore } from './provider-key-store'
import { SpeechService, registerSpeechIpc } from './speech/speech-service'
import {
  createSystemPermissionService,
  registerSystemPermissionIpc
} from './system-permissions'
import {
  KokoroSynthesizerEngine,
  SpeechSynthesizer,
  type SpeechChunk
} from './speech-synthesizer'
import { WorkerSpeechEngine } from './speech-worker-engine'
import { SpeechStreamBridge } from './speech-stream'
import { attentionArbiter } from './scheduling/attention-arbiter'
import {
  NotificationPresenter,
  openReminderUrl,
  prepareNotificationSpeech,
  toNotificationPayload
} from './scheduling/notification-presenter'
import {
  SchedulingNotificationWindow,
  normalizeNotificationBoundsRect
} from './scheduling/notification-window'
import {
  SchedulingEngine,
  createReminderHandler,
  createSchedulingEngine,
  createSnoozeReminder
} from './scheduling/scheduling-engine'
import { SchedulingStore } from './scheduling/scheduling-store'
import {
  executeSchedulingTool,
  type SchedulingToolRuntimeDeps
} from './scheduling/scheduling-tools'
import { shouldStartDesktop, watchDesktopParent } from './desktop-session'
import { currentTimezone } from './scheduling/timezone'
import {
  applyLoginItemSettings,
  createStartupWindowPresenter,
  readLoginItemSettings,
  shouldPreventMainWindowClose,
  shouldQuitOnAllWindowsClosed,
  shouldQuitOnMainWindowClosed,
  shouldStartInBackground,
  syncLoginItemWithSettings,
  throttleRendererWhenHidden,
  type LoginItemContext
} from './startup-tray'

const APP_ID = 'app.voicedesk.desktop'
const DEFAULT_API_URL = 'http://127.0.0.1:8765'
const DEFAULT_FAKE_TRANSCRIPT = 'open notepad'

let mainWindow: BrowserWindow | null = null
let showStartupWindow: (() => void) | null = null
let tray: Tray | null = null
let notchWindow: BrowserWindow | null = null
let notchPresenter: NotchWindowPresenter | null = null
let notchController: NotchController | null = null
let overlayPresenter: OverlayWindowPresenter | null = null
let sidebarWindow: SidebarWindow | null = null
let spotlightController: SpotlightController | null = null
let screenService: OverlayScreenService | null = null
let unifiedKeyHook: KeyHookHandle | null = null
let unifiedKeyHookPromise: Promise<boolean> | null = null
let shortcutEngine: VoiceOsShortcutEngine | null = null
let dictationCoordinator: DictationCoordinator | null = null
let dictationAudioCapture: NotchAudioCaptureProvider | null = null
let pillPresenter: ElectronPillWindowPresenter | null = null
let pillController: PillWindowController | null = null
let settingsStore: SettingsStore | null = null
let providerKeyStore: ProviderKeyStore | null = null
let languageModelService: LanguageModelService | null = null
let agentMemoryService: AgentMemoryService | null = null
let speechService: SpeechService | null = null
let mediaDuck: MediaDuckController | null = null
let nativePasteService: NativePasteService | null = null
let promptInsertService: PromptInsertService | null = null
let windowsActionExecutor: WindowsActionExecutor | null = null
let latestTargetEditable: boolean | null = null
let lastExternalWindow: WindowInfo | null = null
let unsubscribeActiveWindowContext: (() => void) | null = null
const selectionCapture = createNativeSelectionCapture()

let settings: KestrelSettings = { ...DEFAULT_SETTINGS }
let isQuitting = false
let speechShutDown = false
let mediaDuckQuitRestored = false
let hotkeyRegistered = false
let hotkeyError: string | null = null
let handsFreeHotkeyRegistered = true
let handsFreeHotkeyError: string | null = null
let hookError: string | null = null
let triggerCount = 0
let lastTriggeredAt: number | null = null
let hotkeyChanging = false
/** True while the settings UI is recording a new shortcut. */
let shortcutCaptureEnabled = false
let asrReady = false
let asrError: string | null = null
let transcriber: LiveTranscriber | null = null
let authService: AuthService | null = null
let assistantService: AssistantService | null = null
let historyStore: SqliteHistoryStore | null = null
let composioIntegration: ComposioIntegration | null = null
let composioKeyStore: ComposioKeyStore | null = null
let assistantServer: AssistantServer | null = null
let speechSynthesizer: SpeechSynthesizer | null = null
let kokoroDownloader: KokoroDownloader
let speechEngine: WorkerSpeechEngine | null = null
let speechStreamBridge: SpeechStreamBridge | null = null
let unregisterSpeechIpc: (() => void) | null = null
let unregisterLanguageModelIpc: (() => void) | null = null
let unregisterSpeechStatusSync: (() => void) | null = null
let unregisterLanguageModelSync: (() => void) | null = null
let schedulingStore: SchedulingStore | null = null
let schedulingEngine: SchedulingEngine | null = null
let notificationWindow: SchedulingNotificationWindow | null = null
let notificationPresenter: NotificationPresenter | null = null
let schedulingRuntimeBuilt = false
let schedulingInitialized = false
let activeSchedulingUserId: string | null = null
let schedulingLifecycleGeneration = 0
let schedulingRecoveryPromise: Promise<void> | null = null
let powerMonitorListenersRegistered = false

const protocolScheme = getProtocolScheme(app.isPackaged)

function loginItemContext(): LoginItemContext {
  return {
    platform: process.platform,
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    entryArg: !app.isPackaged
      ? process.argv.length >= 2
        ? process.argv[1]
        : app.getAppPath()
      : undefined
  }
}

function apiBaseUrl(): string {
  return (process.env.KESTREL_API_URL?.trim() || DEFAULT_API_URL).replace(/\/+$/, '')
}

function resourcesRoot(): string {
  return app.isPackaged ? process.resourcesPath : join(app.getAppPath(), 'resources')
}

function resourcePath(...parts: string[]): string {
  return join(resourcesRoot(), ...parts)
}

function shellErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** A non-array object, or undefined for anything else. */
function plainRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined
  }
  return value as Record<string, unknown>
}

/** Used when a stream request arrives before the synthesizer is ready. */
async function* emptySpeechChunks(): AsyncIterable<SpeechChunk> {}

const notchFileOps = new FileOps()

/**
 * The controller's filesystem seam. Paths stay in this process; the renderer
 * only ever sees row ids.
 */
const notchFileService = {
  isRegularFile(path: string): boolean {
    if (!isAbsolute(path)) return false
    try {
      return statSync(path).isFile()
    } catch {
      return false
    }
  },
  isDirectory(path: string): boolean {
    if (!isAbsolute(path)) return false
    try {
      return statSync(path).isDirectory()
    } catch {
      return false
    }
  },
  async open(path: string): Promise<NotchOpenResult> {
    try {
      const error = await shell.openPath(path)
      return error ? { ok: false, message: error } : { ok: true }
    } catch (error) {
      return { ok: false, message: shellErrorMessage(error) }
    }
  },
  async reveal(path: string): Promise<NotchOpenResult> {
    try {
      shell.showItemInFolder(path)
      return { ok: true }
    } catch (error) {
      return { ok: false, message: shellErrorMessage(error) }
    }
  },
  async listFolder(path: string) {
    return notchFileOps.listFolder(path, { roots: defaultFileRoots() })
  },
  async getThumbnail(path: string, _kind: 'file' | 'folder'): Promise<string | null> {
    if (!isAbsolute(path)) return null
    if (typeof nativeImage.createThumbnailFromPath === 'function') {
      let timer: NodeJS.Timeout | undefined
      try {
        const thumb = await Promise.race([
          nativeImage.createThumbnailFromPath(path, { width: 64, height: 64 }),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), 1500)
          })
        ])
        if (thumb && !thumb.isEmpty()) {
          return thumb.toDataURL()
        }
      } catch {
        // Fall back to app.getFileIcon below.
      } finally {
        if (timer !== undefined) clearTimeout(timer)
      }
    }
    try {
      const icon = await app.getFileIcon(path, { size: 'small' })
      return icon && !icon.isEmpty() ? icon.toDataURL() : null
    } catch {
      return null
    }
  },
  copyPath(path: string): void {
    clipboard.writeText(path)
  },
  showContextMenu(
    path: string,
    _kind: 'file' | 'folder',
    onOpen: () => Promise<void>
  ): void {
    const revealLabel = process.platform === 'darwin' ? 'Show in Finder' : 'Show in Explorer'
    const menu = Menu.buildFromTemplate([
      {
        label: 'Open',
        click: () => {
          void onOpen()
        }
      },
      {
        label: revealLabel,
        click: () => {
          void notchFileService.reveal(path)
        }
      },
      { type: 'separator' },
      {
        label: 'Copy Path',
        click: () => {
          notchFileService.copyPath(path)
        }
      }
    ])
    const popupWindow =
      BrowserWindow.getFocusedWindow() ??
      (notchWindow && !notchWindow.isDestroyed() ? notchWindow : undefined)
    menu.popup(popupWindow ? { window: popupWindow } : undefined)
  }
}

function sendToMain(channel: string, payload?: unknown): void {
  if (!mainWindow || mainWindow.isDestroyed() || mainWindow.webContents.isDestroyed()) return
  if (payload === undefined) {
    mainWindow.webContents.send(channel)
  } else {
    mainWindow.webContents.send(channel, payload)
  }
}

function liveBrowserWindows(): BrowserWindow[] {
  return [
    mainWindow,
    sidebarWindow?.window ?? null,
    notchWindow,
    pillController?.getWindow() ?? pillPresenter?.getWindow() ?? null,
    notificationWindow?.getWindow() ?? null
  ].filter((win): win is BrowserWindow => win !== null && !win.isDestroyed())
}

function runtimeState(): KestrelRuntimeState {
  const mode = effectiveAsrMode()
  const runtimeAsr = resolveRuntimeAsrState({
    asrMode: mode,
    speechReady: speechService?.isReady() ?? false,
    fakeReady: asrReady,
    fakeError: asrError
  })
  return {
    hotkey: settings.hotkey,
    hotkeyLabel: hotkeyLabel(settings.hotkey),
    hotkeyRegistered,
    hotkeyError,
    handsFreeHotkeyRegistered,
    handsFreeHotkeyError,
    triggerCount,
    lastTriggeredAt,
    windowFocused: mainWindow?.isFocused() ?? false,
    appVersion: app.getVersion(),
    platform: process.platform,
    hookRunning: unifiedKeyHook !== null,
    hookError,
    settings,
    asrMode: mode,
    asrReady: runtimeAsr.asrReady,
    asrError: runtimeAsr.asrError,
    apiUrl: apiBaseUrl(),
    authRedirectUrl: getAuthRedirectUrl(app.isPackaged)
  }
}

function broadcastState(): void {
  sendToMain(IPC.state, runtimeState())
}

function broadcastHistoryAndInsights(): void {
  broadcastHistoryAndInsightsChanged([mainWindow, sidebarWindow?.window ?? null])
}

function broadcastSettings(): void {
  broadcastToWindows(liveBrowserWindows(), IPC.settingsChanged, settings)
}

function broadcastSystemTheme(
  theme: EffectiveTheme = resolveNativeSystemTheme(nativeTheme)
): void {
  broadcastToWindows(liveBrowserWindows(), IPC.systemThemeChanged, theme)
}

function handleNativeThemeUpdated(): void {
  broadcastSystemTheme()
}

function syncSettingsFromStore(): void {
  if (settingsStore) {
    settings = settingsStore.load()
  }
  syncShortcutEngineConfig()
  syncNativeThemeSource(settings.appearanceTheme, nativeTheme)
  if (effectiveAsrMode() !== 'fake') {
    asrReady = speechService?.isReady() ?? false
    asrError = null
  }
  broadcastSettings()
  broadcastSystemTheme()
  broadcastState()
}

/** The signed-in user's id, or null when nobody is signed in. */
function currentUserId(): string | null {
  const state = authService?.getState()
  return state && state.status === 'authenticated' ? state.user.id : null
}

function schedulingToolDeps(): SchedulingToolRuntimeDeps {
  if (!schedulingStore) {
    throw new Error('Scheduling store is not initialized.')
  }
  return {
    store: schedulingStore,
    getCurrentUserId: currentUserId,
    isRemindersEnabled: () => settings.remindersEnabled !== false,
    getTimezone: currentTimezone,
    requestSweep: (reason) => schedulingEngine?.requestSweep(reason),
    getVisibleNotification: () => notificationPresenter?.getAgentVisibleNotification() ?? null,
    noteNotificationResolved: (notificationId) => {
      notificationPresenter?.noteAgentResolved(notificationId)
    }
  }
}

function broadcastSchedulingUpdated(): void {
  try {
    broadcastToWindows(liveBrowserWindows(), IPC.schedulingNotificationsUpdated)
  } catch (err) {
    console.warn('[Scheduling] Failed to broadcast update:', err)
  }
}

function onPowerResume(): void {
  schedulingEngine?.requestSweep('system resumed')
  authService?.handleSystemWake()
}

function onUnlockScreen(): void {
  attentionArbiter.setSignal('screenLocked', false)
  schedulingEngine?.requestSweep('screen unlocked')
  authService?.handleSystemWake()
}

function onLockScreen(): void {
  attentionArbiter.setSignal('screenLocked', true)
}

function buildSchedulingRuntime(): void {
  if (schedulingRuntimeBuilt || !schedulingStore) return
  schedulingRuntimeBuilt = true

  const store = schedulingStore
  const winManager = new SchedulingNotificationWindow({
    onSurfaceUnavailable: () => presenter.handleSurfaceUnavailable()
  })
  const speechDeps = {
    synthesizer: speechSynthesizer,
    getSettings: () => settings
  }

  const presenter = new NotificationPresenter({
    store,
    arbiter: attentionArbiter,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle),
    showCard: (payload) => winManager.show(payload),
    hideCard: (options) => winManager.hide(options),
    prepareSpeech: (text) => prepareNotificationSpeech(text, speechDeps),
    playPreparedSpeech: (notificationId, clip) => {
      winManager.sendSpeech({
        notificationId,
        audioBase64: clip.audioBase64,
        mimeType: clip.mimeType
      })
      return { stop: () => winManager.stopSpeech() }
    },
    speak: async (notificationId, text) => {
      const clip = await prepareNotificationSpeech(text, speechDeps)
      if (!clip) return null
      winManager.sendSpeech({
        notificationId,
        audioBase64: clip.audioBase64,
        mimeType: clip.mimeType
      })
      return { stop: () => winManager.stopSpeech() }
    },
    openUrl: (url) => openReminderUrl(url, (target) => shell.openExternal(target)),
    snoozeReminder: (notification, minutes) => {
      createSnoozeReminder(notification, minutes, {
        db: store,
        getTimezone: currentTimezone,
        requestSweep: (reason) => schedulingEngine?.requestSweep(reason)
      })
    },
    broadcastUpdated: broadcastSchedulingUpdated,
    publishBacklog: (waiting) => winManager.updateBacklog(waiting),
    resizeCard: (height, context) => winManager.resizeCard(height, context)
  })

  const reminderHandler = createReminderHandler({
    db: store,
    enqueueNotification: (input) => presenter.enqueue(input),
    getTimezone: currentTimezone
  })

  const engine = createSchedulingEngine(store, {
    reminder: reminderHandler
  })

  notificationWindow = winManager
  notificationPresenter = presenter
  schedulingEngine = engine

  attentionArbiter.registerBusyCheck(
    'agent-notch',
    () =>
      Boolean(notchController?.isVisible() || notchController?.isBusy()) ||
      Boolean(notchWindow && !notchWindow.isDestroyed() && notchWindow.isFocused())
  )

  if (!powerMonitorListenersRegistered) {
    powerMonitorListenersRegistered = true
    powerMonitor.on('resume', onPowerResume)
    powerMonitor.on('unlock-screen', onUnlockScreen)
    powerMonitor.on('lock-screen', onLockScreen)
  }
}

async function initializeSchedulingForCurrentUser(): Promise<void> {
  buildSchedulingRuntime()
  const userId = currentUserId()
  if (!userId || !schedulingStore || !schedulingEngine || !notificationPresenter) {
    console.log('[Scheduling] No signed-in user; scheduler idle')
    return
  }
  if (schedulingStore.isUserSchedulingTombstoned(userId)) {
    console.log('[Scheduling] User is being deleted; scheduler remains stopped')
    return
  }
  if (schedulingInitialized && activeSchedulingUserId === userId) return
  if (schedulingInitialized && activeSchedulingUserId !== userId) {
    stopSchedulingOnLogout()
  }

  const generation = ++schedulingLifecycleGeneration
  schedulingInitialized = true
  activeSchedulingUserId = userId
  notificationWindow?.ensureWindow()
  notificationPresenter.setUser(userId)

  const recovery = Promise.resolve().then(() => {
    schedulingStore?.recoverInterruptedFires(Date.now(), userId)
  })
  schedulingRecoveryPromise = recovery
  try {
    await recovery
  } catch (err) {
    console.error('[Scheduling] Startup recovery failed:', err)
  } finally {
    if (schedulingRecoveryPromise === recovery) {
      schedulingRecoveryPromise = null
    }
  }

  if (
    generation !== schedulingLifecycleGeneration ||
    !schedulingInitialized ||
    activeSchedulingUserId !== userId ||
    schedulingStore.isUserSchedulingTombstoned(userId) ||
    currentUserId() !== userId
  ) {
    console.log('[Scheduling] Startup cancelled by logout/account deletion')
    return
  }

  schedulingEngine.start(userId)
  schedulingEngine.requestSweep('startup catch-up')
  console.log(`[Scheduling] Started for user ${userId}`)
}

function stopSchedulingOnLogout(): void {
  schedulingLifecycleGeneration++
  schedulingInitialized = false
  activeSchedulingUserId = null
  schedulingEngine?.stop()
  notificationPresenter?.setUser(null)
  console.log('[Scheduling] Stopped (logout)')
}

async function stopSchedulingForDataDeletion(): Promise<void> {
  schedulingLifecycleGeneration++
  schedulingInitialized = false
  activeSchedulingUserId = null
  notificationPresenter?.setUser(null)
  const pendingRecovery = schedulingRecoveryPromise
  await Promise.all([
    schedulingEngine?.stopAndDrain(),
    pendingRecovery?.catch((err) => {
      console.error('[Scheduling] Recovery failed while draining:', err)
    })
  ])
  console.log('[Scheduling] Stopped and drained for account deletion')
}

function shutdownScheduling(): void {
  schedulingLifecycleGeneration++
  schedulingInitialized = false
  activeSchedulingUserId = null
  schedulingRuntimeBuilt = false
  if (powerMonitorListenersRegistered) {
    powerMonitorListenersRegistered = false
    powerMonitor.off('resume', onPowerResume)
    powerMonitor.off('unlock-screen', onUnlockScreen)
    powerMonitor.off('lock-screen', onLockScreen)
  }
  attentionArbiter.unregisterBusyCheck('agent-notch')
  schedulingEngine?.stop()
  schedulingEngine = null
  notificationPresenter?.dispose()
  notificationPresenter = null
  notificationWindow?.dispose()
  notificationWindow = null
  schedulingStore = null
}

/**
 * Point every per-account store at the signed-in account (or at no account
 * when signed out), then broadcast the resulting device + account view.
 * Signing out never deletes stored account data.
 */
function ensureNativePasteService(): NativePasteService {
  if (!nativePasteService) {
    nativePasteService = new NativePasteService()
  }
  return nativePasteService
}

function currentNativeActionToggles(): NativeActionToggles {
  const raw = settingsStore ? settingsStore.load().nativeActionToggles : settings.nativeActionToggles
  return normalizeNativeActionToggles(raw)
}

function isOwnWindowInfo(info: WindowInfo | null | undefined): boolean {
  if (!info) return true
  if (typeof info.processId === 'number' && info.processId === process.pid) return true
  const appName = info.appName?.trim().toLowerCase() ?? ''
  const procName = info.processName?.trim().toLowerCase() ?? ''
  return (
    appName === 'voicedesk' ||
    appName === 'kestrel' ||
    procName === 'voicedesk.exe' ||
    procName === 'kestrel.exe'
  )
}

function applyAccountScope(accountId: string | null): void {
  settingsStore?.setAccountId(accountId)
  providerKeyStore?.setAccountId(accountId)
  composioKeyStore?.setAccountId(accountId)

  latestTargetEditable = null
  notchController?.clearStagedState()
  const activePromptInsert = promptInsertService ?? assistantService?.getPromptInsertService()
  activePromptInsert?.clearStagedDraft()
  activePromptInsert?.clearStagedPrompt()
  activePromptInsert?.clearPromptTurnShots()

  settings = settingsStore ? settingsStore.load() : { ...DEFAULT_SETTINGS }
  syncShortcutEngineConfig()
  notchController?.setRestingEnabled(Boolean(settings.onboardingCompleted))
  if (!notchController) {
    notchPresenter?.setRestingEnabled(Boolean(settings.onboardingCompleted))
  }
  syncNativeThemeSource(settings.appearanceTheme, nativeTheme)
  broadcastSettings()
  broadcastSystemTheme()
  broadcastState()
  if (composioIntegration) {
    void composioIntegration.switchAccount()
  }
  if (schedulingRuntimeBuilt) {
    if (!accountId) {
      stopSchedulingOnLogout()
    } else {
      void initializeSchedulingForCurrentUser()
    }
  }
}

function effectiveAsrMode(): AsrMode {
  const override = process.env.KESTREL_ASR_MODE?.trim().toLowerCase()
  if (override === 'fake') return 'fake'
  if (override === 'nemo' || override === 'whisper') return 'nemo'
  return settings.asrMode
}

function showMainWindow(): void {
  const win = mainWindow
  if (!win || win.isDestroyed()) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  broadcastState()
}

function openMainWindow(): void {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow()
  }
  showMainWindow()
}

const tabNavigator = new TabNavigationCoordinator<BrowserWindow>({
  getMainWindow: () => mainWindow,
  createMainWindow: () => createMainWindow(),
  showMainWindow
})

function openMainWindowToTab(tab: SettingsNavigationTab): void {
  tabNavigator.openToTab(tab)
}

function hideMainWindow(): void {
  mainWindow?.hide()
  broadcastState()
}

function updateTray(): void {
  if (!tray) return
  const label = hotkeyLabel(settings.hotkey).join('+')
  tray.setToolTip(`VoiceDesk — ${label}: hold to talk or circle`)
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: 'Open VoiceDesk', click: openMainWindow },
      { type: 'separator' },
      {
        label: 'Quit VoiceDesk',
        click: () => {
          isQuitting = true
          app.quit()
        }
      }
    ])
  )
}

function createMainWindow(options: { startHidden?: boolean } = {}): BrowserWindow {
  const startHidden = options.startHidden === true
  const win = new BrowserWindow({
    width: 1080,
    height: 710,
    minWidth: 520,
    minHeight: 400,
    show: false,
    title: 'VoiceDesk',
    frame: false,
    ...buildMainWindowAppearanceOptions(),
    icon: resourcePath('icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false
    }
  })

  mainWindow = win
  const presentStartupWindow = createStartupWindowPresenter(win, startHidden)
  showStartupWindow = presentStartupWindow
  throttleRendererWhenHidden(win)

  win.on('focus', broadcastState)
  win.on('blur', broadcastState)
  win.once('ready-to-show', () => {
    if (!startHidden) {
      presentStartupWindow()
    }
  })

  win.on('close', (event) => {
    if (
      shouldPreventMainWindowClose({
        platform: process.platform,
        isQuitting,
        closeToTray: settings.closeToTray
      })
    ) {
      event.preventDefault()
      win.hide()
      broadcastState()
    }
  })

  win.on('closed', () => {
    tabNavigator.clearPendingForWindow(win)
    if (mainWindow === win) {
      mainWindow = null
      showStartupWindow = null
    }
    if (shouldQuitOnMainWindowClosed({ platform: process.platform }) && !isQuitting) {
      app.quit()
    }
  })

  win.webContents.setWindowOpenHandler((details) =>
    handleExternalWindowOpen(details.url, (url) => shell.openExternal(url))
  )
  win.webContents.on('will-navigate', (event) => event.preventDefault())
  attachWindowZoomShortcuts(win.webContents)
  win.webContents.on('did-finish-load', () => {
    if (!startHidden) {
      presentStartupWindow()
    }
    // A reload can drop an open shortcut recorder without running its cleanup.
    if (shortcutCaptureEnabled) setShortcutCapture(false)
    broadcastState()
    if (authService) {
      sendToMain(IPC.authStateChanged, authService.getState())
    }
    sendToMain(IPC.systemThemeChanged, resolveNativeSystemTheme(nativeTheme))
    tabNavigator.handleDidFinishLoad(win)
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(join(__dirname, '../renderer/index.html'))
  }

  return win
}

function createTray(): void {
  try {
    const icon = nativeImage.createFromPath(resourcePath('tray.png'))
    tray = new Tray(icon)
    updateTray()
    if (process.platform !== 'darwin') {
      tray.on('click', openMainWindow)
      tray.on('double-click', openMainWindow)
    }
  } catch (error) {
    console.error('[tray] could not create tray icon', error)
  }
}

function safeUnregisterChord(hotkey: string): void {
  if (!isElectronAccelerator(hotkey)) return
  try {
    if (globalShortcut.isRegistered(hotkey)) {
      globalShortcut.unregister(hotkey)
    }
  } catch {
    // Ignore invalid accelerators
  }
}

function registerChord(hotkey: string): boolean {
  if (!isElectronAccelerator(hotkey)) return false
  try {
    safeUnregisterChord(hotkey)
    // The callback exists only to reserve/consume the chord. Hold detection and
    // release detection come from the low-level keyboard hook.
    return globalShortcut.register(hotkey, () => undefined)
  } catch {
    return false
  }
}

const shortcutRegistry: GlobalShortcutRegistryLike = {
  isRegistered: (hotkey) => {
    try {
      return globalShortcut.isRegistered(hotkey)
    } catch {
      return false
    }
  },
  register: registerChord,
  unregister: safeUnregisterChord
}

/** Every Agent Mode shortcut, falling back to the legacy singular field. */
function resolveAgentHotkeys(
  source: Pick<KestrelSettings, 'hotkey' | 'agentHotkeys'>
): string[] {
  const list = Array.isArray(source.agentHotkeys)
    ? source.agentHotkeys.filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
    : []
  return list.length > 0 ? list : [source.hotkey]
}

/** Every Dictation Mode shortcut, falling back to the legacy singular field. */
function resolveDictationHotkeys(
  source: Pick<KestrelSettings, 'dictationHotkey' | 'dictationHotkeys'>
): string[] {
  const list = Array.isArray(source.dictationHotkeys)
    ? source.dictationHotkeys.filter(
        (value): value is string => typeof value === 'string' && value.trim().length > 0
      )
    : []
  return list.length > 0 ? list : [source.dictationHotkey || DEFAULT_DICTATION_HOTKEY]
}

function resolveHandsFreeHotkey(source: Pick<KestrelSettings, 'handsFreeHotkey'>): string {
  return typeof source.handsFreeHotkey === 'string' && source.handsFreeHotkey.trim().length > 0
    ? source.handsFreeHotkey
    : DEFAULT_HANDS_FREE_HOTKEY
}

const HANDS_FREE_NEEDS_MODIFIER_MESSAGE =
  "Include at least one modifier key (fn, ⌃, ⌥, ⌘, ⇧) or mouse button so normal typing can't trigger hands-free mode."

function syncShortcutEngineConfig(): void {
  shortcutEngine?.updateConfig({
    enabled: !shortcutCaptureEnabled,
    agentHotkeys: resolveAgentHotkeys(settings),
    dictationHotkeys: resolveDictationHotkeys(settings),
    handsFreeHotkey: resolveHandsFreeHotkey(settings),
    dictationDoubleTapEnabled: settings.dictationDoubleTapEnabled !== false,
    agentDoubleTapEnabled: settings.agentDoubleTapEnabled !== false
  })
}

/**
 * Canonicalize and validate a mode's shortcut list. Throws a user-facing
 * message for invalid syntax, duplicates, or an out-of-range count.
 */
function canonicalizeHotkeyList(values: readonly string[], label: string): string[] {
  if (values.length === 0) {
    throw new Error(`${label} needs at least one shortcut.`)
  }
  if (values.length > MAX_SHORTCUTS_PER_MODE) {
    throw new Error(`${label} supports up to ${MAX_SHORTCUTS_PER_MODE} shortcuts.`)
  }

  const result: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const canonical = canonicalizeHotkey(value)
    if (!canonical) {
      throw new Error('Use a key combination, for example Control+Alt or Alt+F8.')
    }
    const key = shortcutKey(canonical)
    if (seen.has(key)) {
      throw new Error('The same shortcut is listed more than once.')
    }
    seen.add(key)
    result.push(canonical)
  }
  return result
}

function stopKeyHook(): void {
  unifiedKeyHook?.stop()
  unifiedKeyHook = null
}

/**
 * Runs on the hotkey press so the capture resolves while the 200ms provisional
 * window is still arming. Our own windows are skipped: text in our UI is not a selection.
 */
async function captureHighlightedText(): Promise<void> {
  latestTargetEditable = null
  if (!notchController) return
  if (BrowserWindow.getFocusedWindow() !== null) return

  const controller = notchController
  // Prefer VoiceOS's native UI Automation reader. The clipboard fallback only
  // runs when that binary is unavailable (non-Windows), because the synthetic
  // copy chord is unreliable while the Agent hotkey is still held.
  const readSelection = (): Promise<string | null> =>
    isSelectionReaderAvailable() ? getSelectedTextString() : selectionCapture.read()
  try {
    const capturePromise = readSelection()
      .then((text) => {
        if (text) controller.attachSelectedText(text)
      })
      .catch(() => undefined)
    const editablePromise = probeTargetEditable()
      .then((editable) => {
        latestTargetEditable = editable
        controller.attachTargetEditable(editable)
      })
      .catch(() => undefined)
    await Promise.all([capturePromise, editablePromise])
  } catch {
    // Best effort: a failed read must never break push-to-talk.
  }
}

async function ensureUnifiedKeyHook(): Promise<boolean> {
  if (unifiedKeyHookPromise !== null) {
    return unifiedKeyHookPromise
  }

  hookError = null
  if (unifiedKeyHook !== null) {
    syncShortcutEngineConfig()
    broadcastState()
    return true
  }

  unifiedKeyHookPromise = (async () => {
    try {
      unifiedKeyHook = await startUnifiedKeyHook(
        {
          onKeyEvent: (event) => {
            if (
              event.type === 'keydown' &&
              (event.key === 'escape' || event.key === 'Escape') &&
              spotlightController?.isActive()
            ) {
              spotlightController.dismiss()
              return
            }
            if (shortcutCaptureEnabled) {
              forwardCapturedKeyEvent(mainWindow, shortcutCaptureEnabled, event)
              return
            }
            shortcutEngine?.handleKeyEvent(event)
          },
          onMouseDown: (event) => {
            if (shortcutCaptureEnabled) return
            const isLeftButton = event.button === undefined || event.button === 1
            if (isLeftButton) {
              screenService?.setPointerDown(true)
            }
            const drawCaptureActive = Boolean(
              screenService?.isActive() || screenService?.hasDrawing()
            )
            if (drawCaptureActive) return
            const cursor = screen.getCursorScreenPoint()
            const insideNotch = notchPresenter?.isPointInside(cursor.x, cursor.y) ?? false
            const insideSidebar = sidebarWindow?.isPointInside(cursor.x, cursor.y) ?? false
            if (!insideNotch && !insideSidebar) {
              if (
                notchController?.isVisible() &&
                !notchController.hasActiveWork() &&
                !notchController.isBusy()
              ) {
                notchController.dismissResults()
              }
              if (sidebarWindow?.isExpanded() && !spotlightController?.isActive()) {
                sidebarWindow.send(IPC.sidebarCollapse)
              }
            }
          },
          onMouseUp: (event) => {
            const isLeftButton = event.button === undefined || event.button === 1
            if (isLeftButton) {
              screenService?.setPointerDown(false)
            }
          },
          onPasteChord: (capturedAtMs) => {
            if (shortcutCaptureEnabled || selectionCapture.isInjecting()) return
            const activePromptInsert =
              promptInsertService ?? assistantService?.getPromptInsertService()
            if (!activePromptInsert) return
            void activePromptInsert
              .followObservedPasteChord(capturedAtMs)
              .then((outcome) => {
                if (outcome) {
                  console.log(
                    `[prompt-insert] follow ok=${outcome.ok} message=${outcome.message}`
                  )
                }
              })
              .catch((error) => {
                console.error('[prompt-insert] followObservedPasteChord failed:', error)
              })
          }
        },
        { isEventSuppressed: () => selectionCapture.isInjecting() }
      )
      hookError = null
      syncShortcutEngineConfig()
      console.log(
        `[hotkey] unified hook started (agent=[${resolveAgentHotkeys(settings).join(', ')}], dictation=[${resolveDictationHotkeys(settings).join(', ')}], handsFree=${resolveHandsFreeHotkey(settings)})`
      )
    } catch (error) {
      unifiedKeyHook = null
      hookError = error instanceof Error ? error.message : String(error)
      console.error('[hotkey] unified hook failed', hookError)
    }

    broadcastState()
    return unifiedKeyHook !== null
  })().finally(() => {
    unifiedKeyHookPromise = null
  })

  return unifiedKeyHookPromise
}

/**
 * Apply Agent Mode, Dictation Mode, and hands-free shortcut changes together as one
 * transaction, rolling back globalShortcut, hooks, and settings on any failure.
 */
async function applyHotkeysTransaction(
  previousAgent: readonly string[],
  previousDictation: readonly string[],
  previousHandsFree: string,
  nextAgent: readonly string[],
  nextDictation: readonly string[],
  nextHandsFree: string
): Promise<{ ok: boolean; error: string | null }> {
  if (hotkeyChanging) {
    return { ok: false, error: 'The shortcut is already being changed.' }
  }

  let canonicalAgent: string[]
  let canonicalDictation: string[]
  let canonicalHandsFree: string
  try {
    canonicalAgent = canonicalizeHotkeyList(nextAgent, 'Agent Mode')
    canonicalDictation = canonicalizeHotkeyList(nextDictation, 'Dictation Mode')
    const parsedHandsFree = canonicalizeHotkey(nextHandsFree)
    if (!parsedHandsFree) {
      throw new Error('Use a key combination, for example Control+Shift+Space.')
    }
    canonicalHandsFree = parsedHandsFree
  } catch (error) {
    return { ok: false, error: shellErrorMessage(error) }
  }

  hotkeyChanging = true

  try {
    const ensureHookResult = async () => {
      const ok = await ensureUnifiedKeyHook()
      syncShortcutEngineConfig()
      return { ok, error: ok ? null : (hookError ?? 'The keyboard hook could not start.') }
    }

    const result = await applyCrossModeHotkeys(
      {
        agentHotkeys: previousAgent,
        dictationHotkeys: previousDictation,
        handsFreeHotkey: previousHandsFree
      },
      {
        agentHotkeys: canonicalAgent,
        dictationHotkeys: canonicalDictation,
        handsFreeHotkey: canonicalHandsFree
      },
      {
        ...shortcutRegistry,
        isCaptureActive: () => shortcutCaptureEnabled,
        applyState: (state) => {
          settings = {
            ...settings,
            hotkey: state.agentHotkeys[0],
            agentHotkeys: state.agentHotkeys,
            dictationHotkey: state.dictationHotkeys[0],
            dictationHotkeys: state.dictationHotkeys,
            ...(state.handsFreeHotkey !== undefined
              ? { handsFreeHotkey: state.handsFreeHotkey }
              : {})
          }
          hotkeyRegistered = state.hotkeyRegistered
          hotkeyError = state.hotkeyError
          if (state.handsFreeHotkeyRegistered !== undefined) {
            handsFreeHotkeyRegistered = state.handsFreeHotkeyRegistered
          }
          if (state.handsFreeHotkeyError !== undefined) {
            handsFreeHotkeyError = state.handsFreeHotkeyError
          }
          syncShortcutEngineConfig()
        },
        restartAgentHook: ensureHookResult,
        restartDictationHook: ensureHookResult,
        restartHandsFreeHook: ensureHookResult
      }
    )

    updateTray()
    broadcastState()
    return result
  } finally {
    hotkeyChanging = false
  }
}

async function retryAgentHotkeys(): Promise<void> {
  if (hotkeyChanging) return
  hotkeyChanging = true
  try {
    const restored = restoreShortcutsAfterCapture(
      {
        agentHotkeys: resolveAgentHotkeys(settings),
        dictationHotkeys: resolveDictationHotkeys(settings),
        handsFreeHotkey: resolveHandsFreeHotkey(settings)
      },
      shortcutRegistry
    )
    hotkeyRegistered = restored.hotkeyRegistered
    hotkeyError = restored.hotkeyError
    handsFreeHotkeyRegistered = restored.handsFreeHotkeyRegistered ?? true
    handsFreeHotkeyError = restored.handsFreeHotkeyError ?? null
    await ensureUnifiedKeyHook()
    updateTray()
    broadcastState()
  } finally {
    hotkeyChanging = false
  }
}

async function restartAsr(): Promise<void> {
  asrReady = false
  asrError = null
  transcriber = null
  broadcastState()

  if (effectiveAsrMode() === 'fake') {
    transcriber = new FakeLiveTranscriber(
      process.env.KESTREL_FAKE_TRANSCRIPT?.trim() || DEFAULT_FAKE_TRANSCRIPT
    )
    asrReady = true
    asrError = null
    console.log('[asr] fake transcriber ready')
    broadcastState()
    return
  }

  if (!speechService) {
    broadcastState()
    return
  }

  transcriber = speechService.createLiveTranscriber()
  asrReady = speechService.isReady()
  asrError = null
  broadcastState()
  void speechService.warmupActiveModel().catch((error) => {
    console.warn('[asr] speech model warmup warning:', shellErrorMessage(error))
  })
}

async function saveSettings(patch: Partial<KestrelSettings>): Promise<SaveSettingsResult> {
  if (!settingsStore) throw new Error('Settings are not ready yet.')
  if (patch.hotkey !== undefined && typeof patch.hotkey !== 'string') {
    throw new Error('The shortcut must be a string.')
  }
  if (patch.asrMode !== undefined && patch.asrMode !== 'nemo' && patch.asrMode !== 'fake') {
    throw new Error('Unknown speech recognition mode.')
  }

  const current = settingsStore.load()
  settings = current
  if (patch.dictationHotkey !== undefined && typeof patch.dictationHotkey !== 'string') {
    throw new Error('The dictation shortcut must be a string.')
  }
  if (patch.agentHotkeys !== undefined && !Array.isArray(patch.agentHotkeys)) {
    throw new Error('Agent Mode shortcuts must be a list.')
  }
  if (patch.dictationHotkeys !== undefined && !Array.isArray(patch.dictationHotkeys)) {
    throw new Error('Dictation Mode shortcuts must be a list.')
  }

  let nextDictation = current.dictation
  if (patch.dictation !== undefined) {
    if (typeof patch.dictation !== 'object' || patch.dictation === null || Array.isArray(patch.dictation)) {
      throw new Error('Invalid dictation settings.')
    }
    nextDictation = normalizeDictationSettings(patch.dictation)
  }

  const currentAgentHotkeys = resolveAgentHotkeys(current)
  const currentDictationHotkeys = resolveDictationHotkeys(current)
  const currentHandsFreeHotkey = resolveHandsFreeHotkey(current)
  const nextAgentHotkeys =
    patch.agentHotkeys !== undefined
      ? patch.agentHotkeys
      : patch.hotkey !== undefined
        ? [patch.hotkey.trim()].filter(Boolean)
        : currentAgentHotkeys
  const nextDictationHotkeys =
    patch.dictationHotkeys !== undefined
      ? patch.dictationHotkeys
      : patch.dictationHotkey !== undefined
        ? [patch.dictationHotkey.trim()].filter(Boolean)
        : currentDictationHotkeys

  let nextHandsFreeHotkey = currentHandsFreeHotkey
  if (patch.handsFreeHotkey !== undefined) {
    if (typeof patch.handsFreeHotkey !== 'string' || !patch.handsFreeHotkey.trim()) {
      throw new Error(HANDS_FREE_NEEDS_MODIFIER_MESSAGE)
    }
    const parsedHandsFree = parseHotkey(patch.handsFreeHotkey)
    const hasModifier =
      parsedHandsFree !== null &&
      (parsedHandsFree.ctrl || parsedHandsFree.alt || parsedHandsFree.shift || parsedHandsFree.meta)
    if (!parsedHandsFree || !hasModifier) {
      if (
        !parsedHandsFree &&
        (patch.handsFreeHotkey.includes('+') ||
          parseHotkey(`Control+${patch.handsFreeHotkey}`) === null)
      ) {
        throw new Error('Use a key combination, for example Control+Shift+Space.')
      }
      throw new Error(HANDS_FREE_NEEDS_MODIFIER_MESSAGE)
    }
    nextHandsFreeHotkey = canonicalizeHotkey(patch.handsFreeHotkey) ?? currentHandsFreeHotkey
  }

  if (
    patch.dictationDoubleTapEnabled !== undefined &&
    typeof patch.dictationDoubleTapEnabled !== 'boolean'
  ) {
    throw new Error('Invalid dictation double-tap setting.')
  }
  if (
    patch.agentDoubleTapEnabled !== undefined &&
    typeof patch.agentDoubleTapEnabled !== 'boolean'
  ) {
    throw new Error('Invalid agent double-tap setting.')
  }
  const nextDictationDoubleTapEnabled =
    patch.dictationDoubleTapEnabled !== undefined
      ? patch.dictationDoubleTapEnabled
      : current.dictationDoubleTapEnabled !== false
  const nextAgentDoubleTapEnabled =
    patch.agentDoubleTapEnabled !== undefined
      ? patch.agentDoubleTapEnabled
      : current.agentDoubleTapEnabled !== false

  const nextAsrMode = patch.asrMode ?? current.asrMode
  const nextAppearanceTheme =
    patch.appearanceTheme !== undefined
      ? normalizeAppearanceTheme(patch.appearanceTheme)
      : current.appearanceTheme

  const booleanFields: ReadonlyArray<[keyof KestrelSettings, string]> = [
    ['launchAtLogin', 'Invalid launch-at-login setting.'],
    ['startInBackground', 'Invalid start-in-background setting.'],
    ['closeToTray', 'Invalid close-to-tray setting.'],
    ['onboardingCompleted', 'Invalid onboarding setting.'],
    ['skippedDictation', 'Invalid skipped dictation setting.'],
    ['toggleSounds', 'Invalid interaction sounds setting.'],
    ['muteWhenDictating', 'Invalid lower-media-volume setting.'],
    ['micExplicitlySet', 'Invalid microphone explicit-selection setting.'],
    ['showBarAlways', 'Invalid dictation pill visibility setting.'],
    ['hideSideNotchWhenMinimized', 'Invalid side notch visibility setting.'],
    ['hideTopNotch', 'Invalid top notch visibility setting.'],
    ['remindersEnabled', 'Invalid reminders setting.']
  ]
  for (const [key, message] of booleanFields) {
    if (patch[key] !== undefined && typeof patch[key] !== 'boolean') {
      throw new Error(message)
    }
  }
  const stringFields: ReadonlyArray<[keyof KestrelSettings, string]> = [
    ['micDeviceId', 'Invalid microphone device id.'],
    ['micSelected', 'Invalid microphone selection.'],
    ['preferredMicDeviceId', 'Invalid preferred microphone device id.'],
    ['preferredMicSelected', 'Invalid preferred microphone selection.']
  ]
  for (const [key, message] of stringFields) {
    if (patch[key] !== undefined && typeof patch[key] !== 'string') {
      throw new Error(message)
    }
  }
  if (
    patch.sideNotchHiddenUntil !== undefined &&
    (typeof patch.sideNotchHiddenUntil !== 'number' ||
      !Number.isFinite(patch.sideNotchHiddenUntil))
  ) {
    throw new Error('Invalid side notch hidden-until timestamp.')
  }
  if (
    patch.onboardingStep !== undefined &&
    (typeof patch.onboardingStep !== 'number' ||
      !Number.isFinite(patch.onboardingStep) ||
      patch.onboardingStep < 1)
  ) {
    throw new Error('Invalid onboarding step setting.')
  }

  const nextLaunchAtLogin =
    patch.launchAtLogin !== undefined ? patch.launchAtLogin : current.launchAtLogin !== false
  const nextStartInBackground =
    patch.startInBackground !== undefined
      ? patch.startInBackground
      : current.startInBackground === true
  const nextCloseToTray =
    patch.closeToTray !== undefined ? patch.closeToTray : current.closeToTray !== false
  const nextOnboardingCompleted =
    patch.onboardingCompleted !== undefined
      ? patch.onboardingCompleted
      : current.onboardingCompleted === true
  const nextOnboardingStep =
    patch.onboardingStep !== undefined ? Math.floor(patch.onboardingStep) : current.onboardingStep
  const nextSkippedDictation =
    patch.skippedDictation !== undefined ? patch.skippedDictation : current.skippedDictation
  const nextToggleSounds =
    patch.toggleSounds !== undefined ? patch.toggleSounds : current.toggleSounds !== false
  const nextMuteWhenDictating =
    patch.muteWhenDictating !== undefined
      ? patch.muteWhenDictating
      : current.muteWhenDictating !== false
  const nextMicDeviceId =
    patch.micDeviceId !== undefined
      ? normalizeNonEmptyString(patch.micDeviceId, DEFAULT_MIC_DEVICE_ID)
      : normalizeNonEmptyString(current.micDeviceId, DEFAULT_MIC_DEVICE_ID)
  const nextMicSelected =
    patch.micSelected !== undefined
      ? normalizeNonEmptyString(patch.micSelected, DEFAULT_MIC_SELECTED_LABEL)
      : normalizeNonEmptyString(current.micSelected, DEFAULT_MIC_SELECTED_LABEL)
  const nextPreferredMicDeviceId =
    patch.preferredMicDeviceId !== undefined
      ? normalizeNonEmptyString(patch.preferredMicDeviceId, nextMicDeviceId)
      : normalizeNonEmptyString(current.preferredMicDeviceId, nextMicDeviceId)
  const nextPreferredMicSelected =
    patch.preferredMicSelected !== undefined
      ? normalizeNonEmptyString(patch.preferredMicSelected, nextMicSelected)
      : normalizeNonEmptyString(current.preferredMicSelected, nextMicSelected)
  const nextMicExplicitlySet =
    patch.micExplicitlySet !== undefined
      ? patch.micExplicitlySet
      : current.micExplicitlySet === true
  const nextShowBarAlways =
    patch.showBarAlways !== undefined ? patch.showBarAlways : current.showBarAlways === true
  const nextHideSideNotchWhenMinimized =
    patch.hideSideNotchWhenMinimized !== undefined
      ? patch.hideSideNotchWhenMinimized
      : current.hideSideNotchWhenMinimized === true
  const nextSideNotchHiddenUntil =
    patch.sideNotchHiddenUntil !== undefined
      ? Math.max(0, patch.sideNotchHiddenUntil)
      : normalizeSideNotchHiddenUntil(current.sideNotchHiddenUntil)
  const nextHideTopNotch =
    patch.hideTopNotch !== undefined ? patch.hideTopNotch : current.hideTopNotch === true
  const nextRemindersEnabled =
    patch.remindersEnabled !== undefined
      ? patch.remindersEnabled !== false
      : current.remindersEnabled !== false

  // Validate both modes before touching any registration so a bad dictation
  // key cannot leave the agent shortcuts half-applied.
  let canonicalAgent: string[]
  let canonicalDictation: string[]
  let currentCanonicalAgent: string[]
  let currentCanonicalDictation: string[]
  try {
    canonicalAgent = canonicalizeHotkeyList(nextAgentHotkeys, 'Agent Mode')
    canonicalDictation = canonicalizeHotkeyList(nextDictationHotkeys, 'Dictation Mode')
    currentCanonicalAgent = canonicalizeHotkeyList(currentAgentHotkeys, 'Agent Mode')
    currentCanonicalDictation = canonicalizeHotkeyList(
      currentDictationHotkeys,
      'Dictation Mode'
    )
  } catch (error) {
    throw new Error(shellErrorMessage(error))
  }

  const agentKeys = new Set(canonicalAgent.map(shortcutKey))
  for (const hotkey of canonicalDictation) {
    if (agentKeys.has(shortcutKey(hotkey))) {
      throw new Error('Agent Mode and Dictation Mode cannot use the same shortcut.')
    }
  }

  const touchesHotkeys =
    patch.handsFreeHotkey !== undefined ||
    patch.hotkey !== undefined ||
    patch.agentHotkeys !== undefined ||
    patch.dictationHotkey !== undefined ||
    patch.dictationHotkeys !== undefined
  if (touchesHotkeys) {
    const containingTrigger = findTriggerContainingChord(nextHandsFreeHotkey, [
      ...canonicalAgent,
      ...canonicalDictation
    ])
    if (containingTrigger) {
      if (patch.handsFreeHotkey !== undefined) {
        throw new Error(
          `Add another key: pressing the ${containingTrigger} trigger would always activate this shortcut.`
        )
      }
      throw new Error(
        `This trigger (${containingTrigger}) contains your hands-free shortcut (${nextHandsFreeHotkey}) and would always activate it.`
      )
    }
  }

  const hotkeysChanged =
    canonicalAgent.join('|') !== currentCanonicalAgent.join('|') ||
    canonicalDictation.join('|') !== currentCanonicalDictation.join('|') ||
    nextHandsFreeHotkey !== currentHandsFreeHotkey
  if (hotkeysChanged) {
    const result = await applyHotkeysTransaction(
      currentCanonicalAgent,
      currentCanonicalDictation,
      currentHandsFreeHotkey,
      canonicalAgent,
      canonicalDictation,
      nextHandsFreeHotkey
    )
    if (!result.ok) throw new Error(result.error ?? 'The shortcut could not be changed.')
  }

  if (nextAsrMode !== current.asrMode) {
    settings = { ...settings, asrMode: nextAsrMode }
    await restartAsr()
  }

  const nextAgentVoiceId =
    patch.agentVoiceId !== undefined
      ? getAgentVoiceOptionById(
          typeof patch.agentVoiceId === 'string' ? patch.agentVoiceId : undefined
        ).id
      : current.agentVoiceId
  const nextAgentVoiceSpeed =
    patch.agentVoiceSpeed !== undefined
      ? normalizeAgentVoiceSpeed(patch.agentVoiceSpeed)
      : current.agentVoiceSpeed
  const nextAgentVoiceEnabled =
    patch.agentVoiceEnabled !== undefined
      ? patch.agentVoiceEnabled !== false
      : current.agentVoiceEnabled

  let nextIntegrationActionPermissions: Record<string, boolean> | undefined
  if (patch.integrationActionPermissions !== undefined) {
    if (
      typeof patch.integrationActionPermissions !== 'object' ||
      patch.integrationActionPermissions === null ||
      Array.isArray(patch.integrationActionPermissions)
    ) {
      throw new Error('Invalid integration action permissions.')
    }
    nextIntegrationActionPermissions = normalizeIntegrationActionPermissions(
      patch.integrationActionPermissions
    )
  }

  let nextNativeActionToggles: NativeActionToggles | undefined
  if (patch.nativeActionToggles !== undefined) {
    if (
      typeof patch.nativeActionToggles !== 'object' ||
      patch.nativeActionToggles === null ||
      Array.isArray(patch.nativeActionToggles)
    ) {
      throw new Error('Invalid native action toggles.')
    }
    nextNativeActionToggles = normalizeNativeActionToggles({
      ...(current.nativeActionToggles ?? DEFAULT_NATIVE_ACTION_TOGGLES),
      ...(patch.nativeActionToggles as Record<string, unknown>)
    })
  }

  settings = settingsStore.save(
    buildNonProviderSettingsPatch({
      hotkey: canonicalAgent[0],
      agentHotkeys: canonicalAgent,
      dictationHotkey: canonicalDictation[0],
      dictationHotkeys: canonicalDictation,
      handsFreeHotkey: nextHandsFreeHotkey,
      dictationDoubleTapEnabled: nextDictationDoubleTapEnabled,
      agentDoubleTapEnabled: nextAgentDoubleTapEnabled,
      asrMode: nextAsrMode,
      appearanceTheme: nextAppearanceTheme,
      launchAtLogin: nextLaunchAtLogin,
      startInBackground: nextStartInBackground,
      closeToTray: nextCloseToTray,
      onboardingCompleted: nextOnboardingCompleted,
      ...(nextOnboardingStep !== undefined ? { onboardingStep: nextOnboardingStep } : {}),
      ...(nextSkippedDictation !== undefined ? { skippedDictation: nextSkippedDictation } : {}),
      toggleSounds: nextToggleSounds,
      muteWhenDictating: nextMuteWhenDictating,
      micDeviceId: nextMicDeviceId,
      micSelected: nextMicSelected,
      preferredMicDeviceId: nextPreferredMicDeviceId,
      preferredMicSelected: nextPreferredMicSelected,
      micExplicitlySet: nextMicExplicitlySet,
      showBarAlways: nextShowBarAlways,
      hideSideNotchWhenMinimized: nextHideSideNotchWhenMinimized,
      sideNotchHiddenUntil: nextSideNotchHiddenUntil,
      hideTopNotch: nextHideTopNotch,
      agentVoiceId: nextAgentVoiceId,
      agentVoiceSpeed: nextAgentVoiceSpeed,
      agentVoiceEnabled: nextAgentVoiceEnabled,
      remindersEnabled: nextRemindersEnabled,
      ...(nextIntegrationActionPermissions !== undefined
        ? { integrationActionPermissions: nextIntegrationActionPermissions }
        : {}),
      ...(nextNativeActionToggles !== undefined
        ? { nativeActionToggles: nextNativeActionToggles }
        : {}),
      dictation: nextDictation
    })
  )
  if (patch.launchAtLogin !== undefined) {
    applyLoginItemSettings(app, settings.launchAtLogin !== false, loginItemContext())
  }
  if (patch.muteWhenDictating === true && settings.muteWhenDictating !== false) {
    void mediaDuck?.snapshotVolume()
  }
  syncShortcutEngineConfig()
  const wasRestingEnabled = Boolean(current.onboardingCompleted)
  const isRestingEnabled = Boolean(settings.onboardingCompleted)
  if (isRestingEnabled !== wasRestingEnabled) {
    notchController?.setRestingEnabled(isRestingEnabled)
    if (!notchController) {
      notchPresenter?.setRestingEnabled(isRestingEnabled)
    }
  }
  const resolvedSystemTheme = syncNativeThemeSource(settings.appearanceTheme, nativeTheme)
  updateTray()
  broadcastSettings()
  broadcastSystemTheme(resolvedSystemTheme)
  broadcastState()
  return { state: runtimeState(), settings }
}

function getSlackCallTool(): CallTool | null {
  if (!composioIntegration) return null
  const slackProvider = composioIntegration
    .status()
    .providers.find((p) => p.id === 'slack')
  if (!slackProvider?.connected) return null

  const internal = composioIntegration as unknown as {
    mcpClient?: McpClient | null
    advertised?: McpTool[] | null
  }
  const mcpClient = internal.mcpClient
  if (!mcpClient) return null

  const advertised = internal.advertised ?? []
  const advertisedNames = advertised.map((t) => t.name)

  return async (slug: string, args: Record<string, unknown>) => {
    let name = slug
    if (advertisedNames.includes(slug)) {
      name = slug
    } else {
      const lower = slug.toLowerCase()
      const matched = advertisedNames.find((c) => c.toLowerCase() === lower)
      if (matched !== undefined) {
        name = matched
      } else {
        const prefix = 'slack_'
        const suffix = lower.startsWith(prefix) ? lower.slice(prefix.length) : lower
        const suffixMatched = advertisedNames.find(
          (c) => c.toLowerCase() === suffix
        )
        if (suffixMatched !== undefined) name = suffixMatched
      }
    }
    const result = await mcpClient.callTool(name, args)
    return { text: result.text, isError: result.isError }
  }
}

async function showMicrophoneAccessDeniedDialog(): Promise<void> {
  const windows = BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed())
  const parent = windows.find((win) => win.isVisible()) ?? windows[0]
  const options = {
    type: 'warning' as const,
    title: 'Microphone access is off',
    message: "VoiceDesk can't access your microphone",
    detail:
      'Turn on "Let desktop apps access your microphone" in Windows Settings, then try again.',
    buttons: ['Open Microphone Settings', 'Cancel'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  }
  const { response } = parent
    ? await dialog.showMessageBox(parent, options)
    : await dialog.showMessageBox(options)
  if (response === 0) {
    await shell.openExternal('ms-settings:privacy-microphone')
  }
}

/**
 * Pause or resume the global shortcut layer while the settings recorder is
 * open. Electron's `globalShortcut` consumes its chords before the focused
 * window sees them, so they are released during capture and restored after.
 */
function setShortcutCapture(enabled: boolean): void {
  if (shortcutCaptureEnabled === enabled) return
  shortcutCaptureEnabled = enabled

  if (enabled) {
    for (const hotkey of resolveAgentHotkeys(settings)) safeUnregisterChord(hotkey)
    for (const hotkey of resolveDictationHotkeys(settings)) safeUnregisterChord(hotkey)
    const handsFreeHotkey = resolveHandsFreeHotkey(settings)
    if (handsFreeHotkey) safeUnregisterChord(handsFreeHotkey)
    // Drop any in-flight trigger state so releasing the keys in the recorder cannot
    // finish a dictation or agent turn that started before the editor opened.
    shortcutEngine?.setEnabled(false)
    if (unifiedKeyHook === null) {
      void ensureUnifiedKeyHook()
    }
    return
  }

  const restored = restoreShortcutsAfterCapture(
    {
      agentHotkeys: resolveAgentHotkeys(settings),
      dictationHotkeys: resolveDictationHotkeys(settings),
      handsFreeHotkey: resolveHandsFreeHotkey(settings)
    },
    shortcutRegistry
  )
  hotkeyRegistered = restored.hotkeyRegistered
  hotkeyError = restored.hotkeyError
  handsFreeHotkeyRegistered = restored.handsFreeHotkeyRegistered ?? false
  handsFreeHotkeyError = restored.handsFreeHotkeyError ?? null
  if (restored.failedDictationHotkeys.length > 0) {
    console.warn(
      `[dictation-hotkey] could not restore ${restored.failedDictationHotkeys.join(', ')} after shortcut capture`
    )
  }

  shortcutEngine?.setEnabled(true)
  syncShortcutEngineConfig()
  broadcastState()
}

const loadInstalledApps = createInstalledAppsLoader(() => getInstalledApps())

function resolveActiveAppContext(targetWindow: WindowInfo | null | undefined): {
  appName: string
  appIcon: string | null
} {
  const appName = targetWindow?.appName || 'VoiceDesk'
  const appIcon =
    targetWindow?.icon ||
    (targetWindow?.appName ? getActiveWindowService().getCachedAppIcon(targetWindow.appName) : null)
  return { appName, appIcon }
}

async function ensureKokoro(): Promise<void> {
  await kokoroDownloader.ensure()
  speechSynthesizer?.warmup()
}

function registerIpc(): void {
  const updater = app.isPackaged && process.platform === 'win32'
    ? new AppUpdater(
        autoUpdater,
        (state) => sendToMain(IPC.updateState, state),
        () => { isQuitting = true }
      )
    : null

  const requireMainFrame = (event: Electron.IpcMainInvokeEvent): void => {
    if (mainWindow?.webContents !== event.sender || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('Updates are only available in the main window.')
    }
  }
  ipcMain.handle(IPC.updateGetState, (event) => {
    requireMainFrame(event)
    return updater?.state ?? { phase: 'unavailable' }
  })
  ipcMain.handle(IPC.updateCheck, (event) => {
    requireMainFrame(event)
    if (!updater) {
      sendToMain(IPC.updateState, { phase: 'unavailable' })
      return
    }
    return updater.check()
  })
  ipcMain.handle(IPC.updateDownload, (event) => {
    requireMainFrame(event)
    return updater?.download()
  })
  ipcMain.handle(IPC.updateInstall, (event) => {
    requireMainFrame(event)
    updater?.install()
  })
  if (updater) {
    void updater.check()
    const updateTimer = setInterval(() => void updater.check(), 10 * 60 * 1000)
    updateTimer.unref()
    app.once('will-quit', () => clearInterval(updateTimer))
  }

  ipcMain.handle(IPC.ensureKokoro, ensureKokoro)
  ipcMain.handle(IPC.cancelKokoro, () => kokoroDownloader.cancel())
  const permissionService = createSystemPermissionService({
    platform: process.platform,
    getMediaAccessStatus: (kind) => systemPreferences.getMediaAccessStatus(kind),
    isTrustedAccessibilityClient: (prompt) =>
      systemPreferences.isTrustedAccessibilityClient(prompt),
    askForMediaAccess: (kind) => systemPreferences.askForMediaAccess(kind),
    openExternal: (url) => shell.openExternal(url),
    captureScreen: canCaptureScreen,
    showMicrophoneDeniedDialog: showMicrophoneAccessDeniedDialog
  })
  registerSystemPermissionIpc(ipcMain, permissionService)

  const nativeActionsDeps: NativeActionsServiceDeps = {
    platform: process.platform,
    getToggles: () =>
      settingsStore ? settingsStore.load().nativeActionToggles : settings.nativeActionToggles,
    saveToggles: (nextToggles) => {
      if (!settingsStore) {
        throw new Error('Settings are not ready yet.')
      }
      settings = settingsStore.save({ nativeActionToggles: nextToggles })
      return settings
    },
    broadcastSettings: () => {
      broadcastSettings()
      broadcastState()
    },
    getScreenPermissionStatus: async () => (await permissionService.getStatus()).screen,
    requestScreenPermission: () => permissionService.requestScreen(),
    openExternal: (url) => shell.openExternal(url)
  }
  ipcMain.handle(IPC.nativeActionsList, () => listNativeActions(nativeActionsDeps))
  ipcMain.handle(IPC.nativeActionsToggle, (_event, payload: unknown) =>
    toggleNativeAction(nativeActionsDeps, payload)
  )
  ipcMain.handle(IPC.openScreenRecordingSettings, () =>
    openScreenRecordingSettings(nativeActionsDeps)
  )

  ipcMain.handle(IPC.getState, () => runtimeState())
  ipcMain.handle(IPC.getSettings, () => (settingsStore ? settingsStore.load() : settings))
  // VoiceOS reads settings synchronously from the renderer store on startup
  // (`electron-store-get` sendSync). Mirror that so a window can paint its
  // first frame from the real stored values instead of defaults.
  ipcMain.on(IPC.getSettingsSync, (event) => {
    try {
      event.returnValue = settingsStore ? settingsStore.load() : settings
    } catch {
      event.returnValue = null
    }
  })
  ipcMain.handle(IPC.saveSettings, (_event, patch: Partial<KestrelSettings>) =>
    saveSettings(patch ?? {})
  )
  ipcMain.on(IPC.shortcutCapture, (_event, enabled: unknown) => {
    setShortcutCapture(enabled === true)
  })
  ipcMain.on(IPC.audioDevicesChanged, () => {
    broadcastToWindows(liveBrowserWindows(), IPC.forceAudioDeviceReload)
  })
  ipcMain.handle(IPC.getSystemTheme, () => resolveNativeSystemTheme(nativeTheme))
  ipcMain.handle(IPC.getLoginItemSettings, () =>
    readLoginItemSettings(app, loginItemContext())
  )
  ipcMain.handle(IPC.setLoginItemSettings, (_event, enabled: unknown) => {
    applyLoginItemSettings(app, enabled === true, loginItemContext())
  })
  ipcMain.handle(IPC.retryHotkey, async () => {
    await retryAgentHotkeys()
    return runtimeState()
  })

  ipcMain.on(IPC.hideWindow, hideMainWindow)
  ipcMain.on(IPC.quit, () => {
    isQuitting = true
    app.quit()
  })
  ipcMain.on(IPC.windowMinimize, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.minimize()
  })
  ipcMain.on(IPC.windowMaximizeToggle, (event) => {
    const win = BrowserWindow.fromWebContents(event.sender)
    if (!win) return
    if (win.isMaximized()) {
      win.unmaximize()
    } else {
      win.maximize()
    }
  })
  ipcMain.on(IPC.windowClose, (event) => {
    BrowserWindow.fromWebContents(event.sender)?.close()
  })

  ipcMain.on(IPC.notchReady, () => {
    notchPresenter?.handleReady()
  })
  ipcMain.on(IPC.pillReady, () => {
    pillPresenter?.handleReady()
  })
  ipcMain.on(IPC.pillStartDictation, () => {
    if (!settings.onboardingCompleted) return
    if (shortcutCaptureEnabled) return
    if (notchController?.active) return
    if (dictationCoordinator && dictationCoordinator.getState() !== 'idle') return
    if (shortcutEngine) {
      shortcutEngine.startDictationFromUi()
      return
    }
    const startPromise = notchController
      ? notchController.startDictation({ handsFree: true })
      : dictationCoordinator?.start({ handsFree: true })
    startPromise?.catch((err) => {
      console.error('[dictation-ui] pill start error:', err)
    })
  })
  ipcMain.on(IPC.pillStopHandsFree, () => {
    if (shortcutEngine?.active && shortcutEngine.currentMode === 'dictation') {
      shortcutEngine.stopFromUi()
      return
    }
    if (dictationCoordinator?.getState() === 'recording') {
      const stopPromise = notchController
        ? notchController.stopDictation()
        : dictationCoordinator.stop()
      stopPromise.catch((err) => {
        console.error('[dictation-ui] stop error:', err)
      })
    }
  })
  ipcMain.on(IPC.pillCancelHandsFree, () => {
    if (shortcutEngine?.active && shortcutEngine.currentMode === 'dictation') {
      shortcutEngine.cancelFromUi()
      return
    }
    if (dictationCoordinator && dictationCoordinator.getState() !== 'idle') {
      const cancelPromise = notchController
        ? notchController.cancelDictation({ skipSound: true })
        : dictationCoordinator.cancel({ skipSound: true })
      cancelPromise.catch((err) => {
        console.error('[dictation-ui] cancel error:', err)
      })
    }
  })
  ipcMain.on(IPC.pillRegion, (_event, region: unknown) => {
    const normalized = normalizeInteractiveRegion(region)
    if (pillController) {
      pillController.setRegion(normalized)
    } else {
      pillPresenter?.setRegion(normalized)
    }
  })
  ipcMain.on(IPC.pillMicNoticeDismiss, () => {
    pillController?.clearMicNotice()
  })
  ipcMain.on(IPC.micNoticeAction, (_event, payload: { reason?: unknown }) => {
    if (!isMicNoticeReason(payload?.reason)) return
    const url = getMicNoticeSettingsUrl(payload.reason)
    if (url) {
      void shell.openExternal(url)
    }
  })
  ipcMain.on(IPC.notchAudio, (_event, payload: NotchAudioPayload) => {
    if (!payload || !(payload.samples instanceof Float32Array)) return
    notchController?.pushAudio(payload.samples, payload.sampleRate)
  })
  ipcMain.on(IPC.notchAudioEnd, () => {
    notchController?.audioEnded()
  })
  ipcMain.on(IPC.notchAudioError, (_event, payload: { message?: unknown }) => {
    const message =
      typeof payload?.message === 'string' && payload.message.trim()
        ? payload.message
        : 'Microphone capture failed.'
    notchController?.audioError(message)
  })
  ipcMain.on(IPC.notchSpeech, (_event, speaking: unknown) => {
    const isSpeaking = speaking === true
    notchController?.setSpeechActive(isSpeaking)
    attentionArbiter.setSignal('agentVoiceSpeaking', isSpeaking)
    attentionArbiter.evaluate()
  })
  ipcMain.handle(IPC.openNotchResult, (_event, id: unknown) => {
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
      return { ok: false, message: 'That file is no longer available.' } satisfies NotchOpenResult
    }
    return (
      notchController?.openResult(id) ??
      ({ ok: false, message: 'That file is no longer available.' } satisfies NotchOpenResult)
    )
  })
  ipcMain.handle(IPC.browseNotchFolder, (_event, id: unknown) => {
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) {
      return {
        ok: false,
        message: 'That folder is no longer available.'
      } satisfies NotchBrowseFolderResult
    }
    return (
      notchController?.browseFolder(id) ??
      ({
        ok: false,
        message: 'That folder is no longer available.'
      } satisfies NotchBrowseFolderResult)
    )
  })
  ipcMain.handle(IPC.openNotchFolder, (_event, folderId: unknown) => {
    if (
      folderId !== undefined &&
      folderId !== null &&
      (typeof folderId !== 'number' || !Number.isInteger(folderId) || folderId <= 0)
    ) {
      return {
        ok: false,
        message: 'That folder is no longer available.'
      } satisfies NotchOpenResult
    }
    return (
      notchController?.openFolder(folderId as number | null | undefined) ??
      ({
        ok: false,
        message: 'That folder is no longer available.'
      } satisfies NotchOpenResult)
    )
  })
  ipcMain.on(IPC.notchResultContextMenu, (_event, id: unknown) => {
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) return
    notchController?.showContextMenu(id)
  })
  ipcMain.on(IPC.dismissNotchResult, () => {
    notchController?.dismissResults()
    attentionArbiter.setSignal('agentVoiceSpeaking', false)
    attentionArbiter.evaluate()
  })
  ipcMain.on(IPC.notchCollapse, () => {
    notchController?.dismissResults()
    attentionArbiter.setSignal('agentVoiceSpeaking', false)
    attentionArbiter.evaluate()
  })
  ipcMain.on(IPC.notchCancelActive, () => {
    shortcutEngine?.clearActiveState('agent')
    notchController?.cancelActiveWork()
    attentionArbiter.setSignal('agentVoiceSpeaking', false)
    attentionArbiter.evaluate()
  })
  ipcMain.on(IPC.notchDecide, (_event, payload: unknown) => {
    const message = plainRecord(payload)
    if (message === undefined) return
    const action = message['action']
    if (action !== 'confirm' && action !== 'cancel' && action !== 'undo') return
    const edits = plainRecord(message['edits'])
    void notchController?.decide(action, edits)
  })
  ipcMain.on(IPC.notchSubmitText, (_event, text: unknown) => {
    if (typeof text !== 'string') return
    shortcutEngine?.clearActiveState('agent')
    void notchController?.submitText(text)
  })
  ipcMain.on(IPC.notchRemoveSelectedText, (_event, index: unknown) => {
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) return
    notchController?.removeSelectedText(index)
  })
  ipcMain.on(IPC.notchStartTyping, () => {
    shortcutEngine?.clearActiveState('agent')
    notchController?.startTyping()
  })
  ipcMain.on(IPC.notchSetFocusable, (_event, focusable: unknown) => {
    notchPresenter?.setKeyboardFocusable(focusable === true)
  })
  ipcMain.on(IPC.copyToClipboard, (_event, text: unknown) => {
    if (typeof text !== 'string') return
    clipboard.writeText(text)
  })
  ipcMain.on(IPC.notchCopyDraft, (_event, payload: unknown) => {
    const msg = plainRecord(payload)
    const text = msg?.['text']
    if (typeof text !== 'string') return
    clipboard.writeText(text)
  })
  ipcMain.on(IPC.notchDismissDraft, (_event, payload: unknown) => {
    const msg = plainRecord(payload)
    const draftId = typeof msg?.['draftId'] === 'string' ? msg['draftId'] : undefined
    notchController?.dismissStagedDraft(draftId)
  })
  ipcMain.on(IPC.notchCopyPrompt, (_event, payload: unknown) => {
    const msg = plainRecord(payload)
    const promptId = msg?.['promptId']
    const text = msg?.['text']
    if (typeof text !== 'string') return
    clipboard.writeText(text)
    if (typeof promptId === 'string' && promptId.trim()) {
      ;(promptInsertService ?? assistantService?.getPromptInsertService())?.armPromptFollow(
        promptId,
        text
      )
    }
  })
  ipcMain.on(IPC.notchDismissPrompt, (_event, payload: unknown) => {
    const msg = plainRecord(payload)
    const promptId = typeof msg?.['promptId'] === 'string' ? msg['promptId'] : undefined
    notchController?.dismissStagedPrompt(promptId)
  })
  ipcMain.on(IPC.notchRegion, (_event, region: unknown) => {
    notchPresenter?.setRegion(normalizeInteractiveRegion(region))
  })
  ipcMain.handle(IPC.authGetState, () => authService?.getState() ?? { status: 'unauthenticated' })
  ipcMain.handle(IPC.authSignOut, async () => {
    await authService?.signOut()
  })
  ipcMain.handle(IPC.authOpenOAuthUrl, async (_event, url: unknown) => {
    if (typeof url === 'string') {
      authService?.startLogin()
      await shell.openExternal(url)
    }
  })
  ipcMain.handle(IPC.integrationsGetStatus, () =>
    assistantService?.integrationsStatus() ?? emptyIntegrationsStatus()
  )
  ipcMain.handle(IPC.integrationsRefresh, () =>
    assistantService?.refreshIntegrations() ?? Promise.resolve(emptyIntegrationsStatus())
  )
  ipcMain.handle(IPC.integrationsSetKey, (_event, key: unknown) => {
    if (typeof key !== 'string') return emptyIntegrationsStatus()
    return assistantService?.setIntegrationsKey(key) ?? Promise.resolve(emptyIntegrationsStatus())
  })
  ipcMain.handle(IPC.integrationsClearKey, () =>
    assistantService?.clearIntegrationsKey() ?? Promise.resolve(emptyIntegrationsStatus())
  )
  ipcMain.handle(IPC.integrationsConnect, async (_event, id: unknown) => {
    if (!isIntegrationId(id)) {
      return { ok: false, url: null, message: 'That app is not supported yet.' } satisfies IntegrationConnectResult
    }
    const result =
      (await assistantService?.connectIntegration(id)) ??
      ({ ok: false, url: null, message: 'Integrations are not available.' } satisfies IntegrationConnectResult)
    if (result.ok && result.url) {
      // Open the provider's consent page in the system browser, then wait in the
      // background for the connection to appear so the UI updates by itself.
      await shell.openExternal(result.url)
      void assistantService?.awaitIntegration(id)
    }
    return result
  })
  ipcMain.handle(IPC.integrationsDisconnect, async (_event, id: unknown) => {
    if (!isIntegrationId(id)) {
      return { ok: false, message: 'That app is not supported yet.' } satisfies IntegrationDisconnectResult
    }
    return (
      (await assistantService?.disconnectIntegration(id)) ??
      ({ ok: false, message: 'Integrations are not available.' } satisfies IntegrationDisconnectResult)
    )
  })
  ipcMain.handle(IPC.integrationsGetActionPermissions, () =>
    normalizeIntegrationActionPermissions(
      settingsStore
        ? settingsStore.load().integrationActionPermissions
        : settings.integrationActionPermissions
    )
  )
  ipcMain.handle(
    IPC.integrationsSetActionPermission,
    (_event, appId: unknown, actionId: unknown, asksFirst: unknown) => {
      if (!settingsStore) {
        throw new Error('Settings are not ready yet.')
      }
      const nextPermissions = applyIntegrationActionPermissionChange(
        settingsStore.load().integrationActionPermissions,
        appId,
        actionId,
        asksFirst
      )
      settingsStore.save({ integrationActionPermissions: nextPermissions })
      settings = settingsStore.load()
      broadcastSettings()
      broadcastState()
      return settings.integrationActionPermissions ?? {}
    }
  )
  ipcMain.handle(
    IPC.slackFetchMessages,
    async (
      _event,
      channelId: unknown,
      threadTs?: unknown
    ): Promise<{
      success: boolean
      messages: NotchSlackRecentMessage[]
      users: Record<string, { name: string; avatar?: string }>
    }> => {
      if (typeof channelId !== 'string' || !channelId.trim()) {
        return { success: false, messages: [], users: {} }
      }
      const callTool = getSlackCallTool()
      if (!callTool) {
        return { success: false, messages: [], users: {} }
      }
      const thread = typeof threadTs === 'string' ? threadTs : null
      try {
        return await fetchSlackRecentMessages(callTool, channelId.trim(), thread)
      } catch (error) {
        console.error('[slack] fetch messages failed', error)
        return { success: false, messages: [], users: {} }
      }
    }
  )
  ipcMain.handle(
    IPC.slackListChannels,
    async (): Promise<{
      success: boolean
      targets: NotchSlackTargetItem[]
    }> => {
      const callTool = getSlackCallTool()
      if (!callTool) {
        return { success: false, targets: [] }
      }
      try {
        return await fetchSlackTargets(callTool)
      } catch (error) {
        console.error('[slack] list channels failed', error)
        return { success: false, targets: [] }
      }
    }
  )
  ipcMain.handle(IPC.insightsGet, () => getInsightsForUser(currentUserId()))
  ipcMain.handle(IPC.accountDelete, async (): Promise<DeleteAccountResult> => {
    const userId = currentUserId()
    if (userId === null || authService === null) {
      return { ok: false, error: 'You are not signed in.' }
    }
    const auth = authService
    const result = await deleteAccount({
      userId,
      auth,
      supabase: supabaseConfig,
      beforeLocalDelete: async () => {
        schedulingStore?.tombstoneUserScheduling(userId)
        await stopSchedulingForDataDeletion()
      }
    })
    if (result.ok) {
      sendToMain(IPC.authStateChanged, auth.getState())
      broadcastHistoryAndInsights()
      broadcastSchedulingUpdated()
    }
    return result
  })
  ipcMain.handle(IPC.historyList, () => historyStore?.list() ?? [])
  ipcMain.handle(IPC.historyDelete, (_event, id: unknown) => {
    if (typeof id === 'string') historyStore?.delete(id)
    broadcastHistoryAndInsights()
    return historyStore?.list() ?? []
  })
  ipcMain.handle(IPC.dictationUsedApps, () => historyStore?.listUsedApps() ?? [])
  ipcMain.handle(IPC.dictationInstalledApps, () => loadInstalledApps())
  ipcMain.handle(IPC.dictationAppIcons, () => historyStore?.listAppIcons() ?? {})
  ipcMain.on(IPC.sidebarRestoreHistory, (_event, payload: unknown) => {
    if (payload && typeof payload === 'object') {
      const { prompt, reply } = payload as { prompt?: unknown; reply?: unknown }
      const promptStr = typeof prompt === 'string' ? prompt : ''
      const replyStr = typeof reply === 'string' ? reply : ''
      if (notchWindow && !notchWindow.isDestroyed() && !notchWindow.webContents.isDestroyed()) {
        notchWindow.webContents.send(IPC.notchRestoreHistory, { prompt: promptStr, reply: replyStr })
      }
      notchController?.restoreHistory(promptStr, replyStr)
    }
  })
  ipcMain.on(IPC.sidebarSetInteractive, (_event, interactive: unknown) => {
    sidebarWindow?.setIgnoreMouseEvents(interactive !== true, { forward: true })
  })
  ipcMain.handle(IPC.sidebarSetFocusable, (_event, focusable: unknown) => {
    sidebarWindow?.setKeyboardFocusable(focusable === true)
  })
  ipcMain.on(IPC.sidebarRegion, (_event, region: unknown) => {
    const normalized = normalizeInteractiveRegion(region)
    sidebarWindow?.setRegion(normalized)
    spotlightController?.updateSidebarRegion(normalized)
  })
  ipcMain.on(IPC.sidebarExpandedChanged, (_event, expanded: unknown) => {
    spotlightController?.setHistoryExpanded(Boolean(expanded))
  })
  ipcMain.on(IPC.spotlightReady, () => {
    spotlightController?.handleRendererReady()
  })
  ipcMain.handle(IPC.spotlightPrepareHistory, () => {
    return spotlightController?.prepareHistoryFollowUp() ?? false
  })
  ipcMain.handle(IPC.spotlightStartHistory, () => {
    return spotlightController?.startHistoryFollowUp() ?? false
  })
  ipcMain.on(IPC.spotlightOpenHistory, () => {
    spotlightController?.openHistory()
  })
  ipcMain.on(IPC.spotlightFinish, () => {
    spotlightController?.finish()
  })
  ipcMain.on(IPC.spotlightDismiss, () => {
    spotlightController?.dismiss()
  })
  ipcMain.handle(IPC.speechSynthesize, async (_event, text: unknown, options?: unknown) => {
    if (typeof text !== 'string') return null
    const synthOptions = resolveSpeechSynthesisOptions(
      extractSpeechSynthesizeOptions(options),
      settings
    )
    return speechSynthesizer?.synthesize(text, synthOptions) ?? null
  })

  speechStreamBridge = new SpeechStreamBridge({
    synthesizeStream: (text, options) =>
      speechSynthesizer?.synthesizeStream(text, options) ?? emptySpeechChunks(),
    send: (channel, payload) => notchPresenter?.sendToRenderer(channel, payload)
  })

  ipcMain.on(IPC.speechStreamStart, (_event, payload: unknown) => {
    if (typeof payload !== 'object' || payload === null) return
    const { requestId, text, voice, speed } = payload as {
      requestId?: unknown
      text?: unknown
      voice?: unknown
      speed?: unknown
    }
    if (typeof requestId !== 'string' || typeof text !== 'string') return
    const synthOptions = resolveSpeechSynthesisOptions(
      extractSpeechSynthesizeOptions({ voice, speed }),
      settings
    )
    speechStreamBridge?.start(requestId, text, synthOptions)
  })
  ipcMain.on(IPC.speechStreamCancel, (_event, requestId: unknown) => {
    if (typeof requestId !== 'string') return
    speechStreamBridge?.cancel(requestId)
  })

  if (speechService) {
    unregisterSpeechIpc?.()
    unregisterSpeechIpc = registerSpeechIpc(ipcMain, speechService, liveBrowserWindows)
  }
  if (languageModelService) {
    unregisterLanguageModelIpc?.()
    unregisterLanguageModelIpc = registerLanguageModelIpc(
      ipcMain,
      languageModelService,
      liveBrowserWindows
    )
  }
  if (agentMemoryService) {
    registerAgentMemoryIpc(ipcMain, agentMemoryService)
  }
  registerSchedulingIpc()
}

function registerSchedulingIpc(): void {
  ipcMain.on(IPC.schedulingNotificationReady, (event) => {
    if (notificationWindow?.handleReady(event.sender.id)) {
      notificationPresenter?.handleSurfaceReady()
    }
  })
  ipcMain.on(IPC.schedulingNotificationShown, (event, payload: unknown) => {
    if (!notificationWindow?.isSender(event.sender.id)) return
    const notificationId = plainRecord(payload)?.notificationId
    if (typeof notificationId !== 'string' || !notificationId) return
    void notificationPresenter?.handleCardShown(notificationId)
  })
  ipcMain.on(IPC.schedulingNotificationSpeechFinished, (event, payload: unknown) => {
    if (!notificationWindow?.isSender(event.sender.id)) return
    const notificationId = plainRecord(payload)?.notificationId
    if (
      typeof notificationId !== 'string' ||
      notificationId.length === 0 ||
      notificationId.length > 128
    ) {
      return
    }
    notificationPresenter?.handleSpeechFinished(notificationId)
  })
  ipcMain.on(IPC.schedulingNotificationMouseEvents, (event, payload: unknown) => {
    if (!notificationWindow?.isSender(event.sender.id)) return
    const record = plainRecord(payload)
    const ignore = record?.ignore !== false
    const bounds = normalizeNotificationBoundsRect(record?.bounds)
    notificationWindow.setMouseEvents(ignore, bounds ?? undefined)
  })
  ipcMain.on(IPC.schedulingNotificationHoverRect, (event, rect: unknown) => {
    if (!notificationWindow?.isSender(event.sender.id)) return
    notificationWindow.setHoverRect(normalizeNotificationBoundsRect(rect))
  })
  ipcMain.on(IPC.schedulingNotificationExpand, (event, payload: unknown) => {
    if (!notificationWindow?.isSender(event.sender.id)) return
    const expanded = plainRecord(payload)?.expanded === true
    notificationWindow.setExpandedState(expanded)
    notificationPresenter?.handleExpand(expanded)
  })
  ipcMain.on(IPC.schedulingNotificationResult, (event, payload: unknown) => {
    if (!notificationWindow?.isSender(event.sender.id)) return
    const record = plainRecord(payload)
    const notificationId = record?.notificationId
    const outcome = record?.outcome
    if (
      typeof notificationId !== 'string' ||
      !notificationId ||
      (outcome !== 'done' &&
        outcome !== 'snooze' &&
        outcome !== 'opened' &&
        outcome !== 'dismissed')
    ) {
      return
    }
    const clickedUrl = typeof record?.url === 'string' ? record.url : undefined
    void notificationPresenter?.handleOutcome(notificationId, outcome, clickedUrl)
  })

  ipcMain.handle(IPC.schedulingListNotifications, () => {
    const userId = currentUserId()
    if (!userId || !schedulingStore) return { notifications: [], unread: 0 }
    const notifications = schedulingStore.listNotifications(userId, 100)
    const unread = schedulingStore.countUnreadNotifications(userId)
    return {
      notifications: notifications.map(toNotificationPayload),
      unread
    }
  })
  ipcMain.handle(IPC.schedulingMarkNotificationRead, (_event, id: unknown) => {
    if (typeof id !== 'string' || !id || !schedulingStore) return false
    const userId = currentUserId()
    if (!userId) return false
    schedulingStore.markNotificationRead(id, userId, Date.now())
    if (notificationPresenter) {
      notificationPresenter.noteAgentResolved(id)
    } else {
      broadcastSchedulingUpdated()
    }
    return true
  })
  ipcMain.handle(IPC.schedulingMarkAllNotificationsRead, () => {
    const userId = currentUserId()
    if (!userId || !schedulingStore) return false
    schedulingStore.markAllNotificationsRead(userId, Date.now())
    if (notificationPresenter) {
      notificationPresenter.noteAllRead()
    } else {
      broadcastSchedulingUpdated()
    }
    return true
  })
  ipcMain.handle(IPC.schedulingUnreadCount, () => {
    const userId = currentUserId()
    if (!userId || !schedulingStore) return 0
    return schedulingStore.countUnreadNotifications(userId)
  })
  ipcMain.handle(IPC.schedulingListItems, () => {
    const userId = currentUserId()
    if (!userId || !schedulingStore) return { items: [] }
    const items = schedulingStore.listItemsForUser(userId, ['active', 'executing', 'paused'])
    return {
      items: items.map((item) => ({
        id: item.id,
        kind: item.kind,
        title: item.title,
        status: item.status,
        nextFireAtMs: item.nextFireAtMs,
        timezone: item.timezone
      }))
    }
  })

  const runSchedulingItemAction = async (
    toolName: 'cancel_scheduled' | 'pause_scheduled' | 'resume_scheduled',
    id: unknown
  ): Promise<SchedulingActionResult> => {
    if (typeof id !== 'string' || !id) return { ok: false, error: 'Bad id' }
    if (!schedulingStore) return { ok: false, error: 'Scheduling is not ready yet.' }
    try {
      await executeSchedulingTool(toolName, { id }, schedulingToolDeps())
      broadcastSchedulingUpdated()
      return { ok: true }
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err)
      }
    }
  }
  ipcMain.handle(IPC.schedulingCancelItem, (_event, id: unknown) =>
    runSchedulingItemAction('cancel_scheduled', id)
  )
  ipcMain.handle(IPC.schedulingPauseItem, (_event, id: unknown) =>
    runSchedulingItemAction('pause_scheduled', id)
  )
  ipcMain.handle(IPC.schedulingResumeItem, (_event, id: unknown) =>
    runSchedulingItemAction('resume_scheduled', id)
  )
}

function createShortcutEngine(): void {
  shortcutEngine = new VoiceOsShortcutEngine(
    {
      enabled: !shortcutCaptureEnabled,
      agentHotkeys: resolveAgentHotkeys(settings),
      dictationHotkeys: resolveDictationHotkeys(settings),
      handsFreeHotkey: resolveHandsFreeHotkey(settings),
      dictationDoubleTapEnabled: settings.dictationDoubleTapEnabled !== false,
      agentDoubleTapEnabled: settings.agentDoubleTapEnabled !== false,
      spaceHandsFreeHintCount: settingsStore?.getSpaceHandsFreeHintCount() ?? 0
    },
    {
      canStartDictation: () => Boolean(notchController || dictationCoordinator),
      onDictationStart: ({ handsFree }) => {
        console.log(`[dictation-ptt] listening handsFree=${handsFree}`)
        const startPromise = notchController
          ? notchController.startDictation({ handsFree }).then((started) => {
              if (!started) {
                shortcutEngine?.clearActiveState('dictation')
              }
            })
          : dictationCoordinator?.start({ handsFree })
        startPromise?.catch((err) => {
          console.error('[dictation-ptt] start error:', err)
          shortcutEngine?.clearActiveState('dictation')
        })
      },
      onDictationEnterHandsFree: () => {
        console.log('[dictation-ptt] enter hands-free')
        if (notchController) {
          notchController.enterDictationHandsFree()
        } else {
          dictationCoordinator?.enterHandsFree()
        }
      },
      onDictationStop: () => {
        console.log('[dictation-ptt] stop')
        const stopPromise = notchController
          ? notchController.stopDictation()
          : dictationCoordinator?.stop()
        stopPromise?.catch((err) => {
          console.error('[dictation-ptt] stop error:', err)
        })
      },
      onDictationCancel: ({ skipSound }) => {
        console.log(`[dictation-ptt] cancel skipSound=${skipSound}`)
        const cancelPromise = notchController
          ? notchController.cancelDictation({ skipSound })
          : dictationCoordinator?.cancel({ skipSound })
        cancelPromise?.catch((err) => {
          console.error('[dictation-ptt] cancel error:', err)
        })
      },
      onAgentCaptureSelection: () => {
        void captureHighlightedText()
      },
      onAgentStart: ({ handsFree }) => {
        triggerCount += 1
        lastTriggeredAt = Date.now()
        broadcastState()
        console.log(`[ptt] listening handsFree=${handsFree}`)
        notchController?.start({ handsFree })
        if (notchController && !notchController.active) {
          shortcutEngine?.clearActiveState('agent')
        }
      },
      onAgentEnterHandsFree: () => {
        console.log('[ptt] enter hands-free')
        notchController?.enterHandsFree()
      },
      onAgentStop: () => {
        console.log('[ptt] stop')
        notchController?.stop()
      },
      onAgentCancel: ({ skipSound, preserveSelectedText }) => {
        console.log(
          `[ptt] cancel skipSound=${skipSound} preserveSelectedText=${preserveSelectedText}`
        )
        notchController?.cancel({ skipSound, preserveSelectedText })
      },
      onAgentOpenComposer: () => {
        console.log('[ptt] open composer from tap')
        notchController?.openTextComposerFromTap()
      },
      onEscapeIdle: () => {
        notchController?.requestEscapeDismiss()
      },
      onHandsFreeHint: ({ currentShortcutTokens, handsFreeShortcutTokens }) => {
        pillController?.showHandsFreeHint({
          currentShortcutKeys: currentShortcutTokens,
          handsFreeShortcutKeys: handsFreeShortcutTokens
        })
      },
      onSpaceHandsFreeHint: (newCount) => {
        settingsStore?.setSpaceHandsFreeHintCount(newCount)
        const trigger = resolveDictationHotkeys(settings)[0]
        if (trigger) {
          pillController?.showSpaceHandsFreeHint({
            triggerKeys: shortcutTokens(trigger)
          })
        }
      },
      onTimeLimitWarning: (remainingSeconds, mode) => {
        if (mode === 'agent') {
          notchController?.notifyTimeLimitWarning(remainingSeconds)
        } else {
          pillController?.showTimeLimitWarning(remainingSeconds)
        }
      },
      onAutoEnded: (mode) => {
        if (mode === 'agent') {
          notchController?.notifyAutoEnded()
        } else {
          pillController?.showAutoEnded()
        }
      }
    }
  )
  syncShortcutEngineConfig()
}

function createDictationPill(): void {
  const win = createPillWindow()
  pillPresenter = new ElectronPillWindowPresenter(win)
  pillController = new PillWindowController(pillPresenter)
}

/**
 * Build the language-model cleanup client backed dynamically by LanguageModelService,
 * so missing or disconnected credentials degrade to rule-only polish cleanly.
 */
function createTranscriptPolisher(): TranscriptPolisher {
  return new GroqTranscriptPolisher({
    getConfig: () => languageModelService?.getActiveConfig() ?? null
  })
}

function createNotch(): void {
  const win = createNotchWindow()
  notchWindow = win
  notchPresenter = new NotchWindowPresenter(win)

  // The overlay is warm from startup: its renderer is loaded and ready before
  // the first hold, so the blue trail appears without a load delay.
  overlayPresenter = new OverlayWindowPresenter(createOverlayWindow())
  screenService = new OverlayScreenService({
    overlay: overlayPresenter,
    cursorPoint: cursorScreenPoint,
    displayUnderCursor,
    captureDisplay,
    getActionToggles: () => {
      const toggles = currentNativeActionToggles()
      return {
        insertText: toggles.insertText,
        createPrompt: toggles.createPrompt
      }
    },
    windowAtPoint: (x, y) => windowAtPoint(x, y, process.pid),
    cropDisplayImage
  })

  const nativePaste = ensureNativePasteService()
  dictationAudioCapture = new NotchAudioCaptureProvider()
  const transcriptPolisher = createTranscriptPolisher()
  mediaDuck = new MediaDuckController({
    getEnabled: () => settings.muteWhenDictating !== false
  })
  getActiveWindowService().start()
  unsubscribeActiveWindowContext?.()
  const initialActiveWindow = getActiveWindowService().getActiveWindow()
  if (initialActiveWindow && !isOwnWindowInfo(initialActiveWindow)) {
    lastExternalWindow = initialActiveWindow
  }
  unsubscribeActiveWindowContext = getActiveWindowService().subscribe((win) => {
    if (win && !isOwnWindowInfo(win)) {
      lastExternalWindow = win
    }
    screenService?.notifyWindowContextChanged()
  })

  dictationCoordinator = new DictationCoordinator({
    audioCapture: dictationAudioCapture,
    transcriptionClient: new NemoTranscriptionClient({ getTranscriber: () => transcriber }),
    pasteService: nativePaste,
    getDictationSettings: () => settings.dictation,
    polishLlm: transcriptPolisher,
    pillController: pillController ?? undefined,
    mediaDuck,
    onStateChange: (state) => {
      attentionArbiter.setSignal('recording', state === 'recording')
      attentionArbiter.setSignal(
        'transcriptionProcessing',
        state === 'transcribing' || state === 'pasting'
      )
      attentionArbiter.setSignal(
        'handsFreeBusy',
        state !== 'idle' && Boolean(dictationCoordinator?.isHandsFree())
      )
    },
    onTranscript: (raw, polished, meta) => {
      console.log(
        `[dictation] context=${meta.contextType} style=${meta.style} polish=${meta.polishedBy} raw: "${raw}" -> polished: "${polished}"`
      )
      const targetWindow = meta.windowContext ?? getActiveWindowService().getActiveWindow()
      const { appName, appIcon } = resolveActiveAppContext(targetWindow)
      historyStore?.record({
        prompt: polished,
        reply: '',
        tool: null,
        mode: 'dictate',
        appName,
        appIcon
      })
      broadcastHistoryAndInsights()
    },
    onError: (err) => {
      console.error('[dictation] error:', err)
    }
  })

  notchController = new NotchController({
    presenter: notchPresenter,
    getTranscriber: () => transcriber,
    actionClient: new HttpActionClient({ baseUrl: apiBaseUrl() }),
    paste: nativePaste,
    fileService: notchFileService,
    screen: screenService,
    dictationCoordinator,
    dictationCapture: dictationAudioCapture,
    ensureSpeechReady: () =>
      effectiveAsrMode() === 'fake' || Boolean(speechService?.ensureReadyOrPrompt()),
    polishLlm: transcriptPolisher,
    getDictationSettings: () => settings.dictation,
    mediaDuck,
    startSpeechStream: (requestId, text) => {
      if (settings.agentVoiceEnabled === false) return false
      if (!speechSynthesizer || !speechStreamBridge) return false
      const synthOptions = resolveSpeechSynthesisOptions(
        {
          voice: settings.agentVoiceId,
          speed: settings.agentVoiceSpeed
        },
        settings
      )
      speechStreamBridge.start(requestId, text, synthOptions)
      return true
    },
    cancelSpeechStream: (requestId) => {
      speechStreamBridge?.cancel(requestId)
    },
    restingEnabled: Boolean(settings.onboardingCompleted),
    getActionToggles: () => currentNativeActionToggles(),
    getTargetEditable: () => latestTargetEditable,
    onClearStagedPrompt: () => {
      ;(promptInsertService ?? assistantService?.getPromptInsertService())?.clearStagedPrompt()
    },
    onClearStagedDraft: () => {
      ;(promptInsertService ?? assistantService?.getPromptInsertService())?.clearStagedDraft()
    },
    onActivity: (activity: NotchActivity) => {
      sendToMain(IPC.notchActivity, activity)
      attentionArbiter.setSignal(
        'agentModeBusy',
        activity.phase === 'listening' ||
          activity.phase === 'processing' ||
          activity.phase === 'acting'
      )
      attentionArbiter.evaluate()
    },
    onTurnComplete: () => {
      // A finished turn is not "busy". If this leaves agentModeBusy set, the
      // attention arbiter defers reminder cards for its full 15-minute
      // staleness window. Ongoing listening/processing/acting re-arms it via
      // onActivity, so release it here.
      attentionArbiter.setSignal('agentModeBusy', false)
      attentionArbiter.evaluate()
    }
  })


  // The main window should also learn about turns even while hidden; the log is
  // replayed the next time it opens.
  win.webContents.on('did-finish-load', () => {
    console.log('[notch] renderer loaded')
  })
}

function handleDeepLink(url: string): void {
  const normalizedUrl = normalizeProtocolUrl(url, !app.isPackaged)
  console.log(`[protocol] deep link received: ${redactUrlForLog(url)}`)
  if (normalizedUrl.startsWith(`${PROD_PROTOCOL_SCHEME}://composio`)) {
    showMainWindow()
    // The browser flow just finished; re-check the connections now instead of
    // waiting for the poll. `refreshIntegrations` never rejects.
    void assistantService?.refreshIntegrations()
    return
  }
  void authService?.handleDeepLink(normalizedUrl)
}

function registerProtocolClient(): void {
  try {
    if (!app.isPackaged) {
      if (process.argv.length >= 2) {
        app.setAsDefaultProtocolClient(protocolScheme, process.execPath, [
          resolve(process.argv[1])
        ])
      }
    } else {
      app.setAsDefaultProtocolClient(protocolScheme)
    }
  } catch (error) {
    console.error('[protocol] failed to set as default protocol client', error)
  }
}

async function initialize(): Promise<void> {
  // The app's userData folder is derived from its name, so copy the previous
  // folder before anything reads settings, auth, history, or integration files.
  const dataMigration = migrateUserData({
    legacyDirs: [
      join(app.getPath('appData'), 'VoiceOS'),
      join(app.getPath('appData'), 'voiceos')
    ],
    currentDir: app.getPath('userData')
  })
  if (dataMigration.outcome === 'failed') {
    console.error('[app-data] could not copy data from the previous app folder', dataMigration.error)
  } else if (dataMigration.migrated) {
    console.log('[app-data] copied data from the previous app folder')
  }

  Menu.setApplicationMenu(null)

  // The main process does not use Vite's env loading, so load the app's env
  // files (`apps/desktop/.env.local`, then `.env`) before any code reads
  // `process.env`.
  loadEnvFiles([
    join(app.getAppPath(), '.env.local'),
    join(app.getAppPath(), '.env')
  ], app.isPackaged)

  // Warm the native selection reader so an Agent capture is not delayed by a
  // process spawn (VoiceOS starts it alongside its accessibility services).
  initializeSelectionReader()

  initializeDatabase({
    filePath: process.env.KESTREL_DB_PATH ?? join(app.getPath('userData'), 'kestrel.db')
  })
  schedulingStore = new SchedulingStore(getDatabase())

  const settingsPath =
    process.env.KESTREL_SETTINGS_PATH?.trim() ||
    join(app.getPath('userData'), 'kestrel-settings.json')
  settingsStore = new SettingsStore(settingsPath)
  settings = settingsStore.load()
  syncLoginItemWithSettings(app, settings.launchAtLogin !== false, loginItemContext())
  syncNativeThemeSource(settings.appearanceTheme, nativeTheme)
  nativeTheme.off('updated', handleNativeThemeUpdated)
  nativeTheme.on('updated', handleNativeThemeUpdated)

  providerKeyStore = new ProviderKeyStore(join(app.getPath('userData'), 'provider-keys.json'))
  languageModelService = new LanguageModelService({
    keyStore: providerKeyStore,
    settingsStore
  })
  agentMemoryService = new AgentMemoryService({
    settingsStore,
    getActiveLanguageModelConfig: () => languageModelService?.getActiveConfig() ?? null,
    onChanged: (agentMemory) => {
      settings = settingsStore ? settingsStore.load() : { ...settings, agentMemory }
      broadcastSettings()
      broadcastState()
    }
  })
  speechService = new SpeechService({
    settingsStore,
    keyStore: providerKeyStore,
    onRequireSpeechSetup: () => openMainWindowToTab('speech-models')
  })
  unregisterSpeechStatusSync?.()
  unregisterSpeechStatusSync = speechService.onStatusChange(syncSettingsFromStore)
  unregisterLanguageModelSync?.()
  unregisterLanguageModelSync = languageModelService.onChange(syncSettingsFromStore)

  // The assistant runs in-process, but the Supabase OAuth redirect and the
  // notch both need a real localhost URL, so host the same HTTP surface the
  // Python backend provided.
  // The Composio API key is bring-your-own-key: it stays on this machine, and
  // the user id is generated once and kept stable for this install.
  const composioKeyPath =
    process.env.KESTREL_COMPOSIO_KEY_PATH?.trim() ||
    join(app.getPath('userData'), 'kestrel-composio.json')
  const composioUserIdPath = join(app.getPath('userData'), 'kestrel-composio-user.json')
  composioKeyStore = new ComposioKeyStore(composioKeyPath, { allowEnvFallback: false })
  composioIntegration = new ComposioIntegration({
    keyStore: composioKeyStore,
    userId: loadOrCreateUserId(composioUserIdPath),
    callbackUrl: DEFAULT_CALLBACK_URL,
    onStatus: (status) => sendToMain(IPC.integrationsChanged, status)
  })

  const legacyHistoryPath =
    process.env.KESTREL_HISTORY_PATH?.trim() ||
    join(app.getPath('userData'), 'kestrel-history.json')
  historyStore = new SqliteHistoryStore(getDatabase(), currentUserId)

  const pasteService = ensureNativePasteService()
  promptInsertService = new PromptInsertService({
    pressPasteKey: () => pasteService.pressPasteKey(),
    userDataDir: () => app.getPath('userData'),
    getLastExternalWindow: () => lastExternalWindow ?? getActiveWindowService().getActiveWindow(),
    isOwnAppFocused: () => BrowserWindow.getFocusedWindow() !== null
  })
  windowsActionExecutor = new WindowsActionExecutor()

  assistantService = new AssistantService({
    mcpConfigPath: join(app.getAppPath(), 'mcp_servers.json'),
    integrations: composioIntegration,
    history: historyStore,
    executor: windowsActionExecutor,
    getNativeActionToggles: () => currentNativeActionToggles(),
    promptInsert: promptInsertService,
    getInstalledAppNames: () => windowsActionExecutor?.getCachedAppNames() ?? [],
    getTargetEditable: () => latestTargetEditable,
    shouldConfirmTool: (toolName, defaultRequiresConfirmation) =>
      shouldToolRequireConfirmation(
        toolName,
        defaultRequiresConfirmation,
        settingsStore?.load().integrationActionPermissions ??
          settings.integrationActionPermissions
      ),
    getLanguageModelConfig: () => languageModelService?.getActiveConfig() ?? null,
    getMemoryContext: () => agentMemoryService?.getPromptContext() ?? null,
    getDictionary: () =>
      settingsStore?.load().dictation?.spellingEntries ??
      settings.dictation?.spellingEntries ??
      [],
    onAgentTurnCompleted: (turn) => {
      void agentMemoryService?.learnFromInteraction(turn)
    },
    onLearnedTextOnly: (provider, model) => {
      languageModelService?.learnTextOnlyModel(provider, model)
    },
    allowEnvFallback: false,
    getActiveAppContext: () => resolveActiveAppContext(getActiveWindowService().getActiveWindow()),
    onHistoryRecorded: () => {
      broadcastHistoryAndInsights()
    },
    onTurnStage: (stage) => {
      notchController?.applyTurnStage(stage)
    },
    scheduling: schedulingToolDeps()
  })
  await assistantService.initialize()

  const bind = parseApiAddress(process.env.KESTREL_API_URL)
  assistantServer = new AssistantServer({
    service: assistantService,
    host: bind.host,
    port: bind.port,
    protocolScheme
  })
  try {
    await assistantServer.listen()
    console.log(`[assistant] local API listening on ${assistantServer.url()}`)
  } catch (error) {
    console.error('[assistant] failed to start the local API', error)
  }

  const authStorePath =
    process.env.KESTREL_AUTH_PATH?.trim() ||
    join(app.getPath('userData'), 'kestrel-auth.json')
  const accountScope = new AccountScopeCoordinator({
    applyScope: applyAccountScope,
    sendAuthStateChanged: (state) => sendToMain(IPC.authStateChanged, state),
    broadcastHistoryAndInsights
  })
  authService = new AuthService({
    store: new FileAuthStore(authStorePath),
    tokenVerifier: verifySupabaseUser,
    tokenRefresher: refreshSupabaseSession,
    onStateChanged: (state: AuthState) => {
      accountScope.handleAuthStateChanged(state)
    }
  })

  // AuthService reads the stored session in its constructor without calling
  // onStateChanged, so apply the loaded account explicitly.
  accountScope.initialize(currentUserId())
  void authService.initializeSession()

  registerProtocolClient()

  try {
    const { imported } = importLegacyHistory(getDatabase(), legacyHistoryPath, currentUserId())
    if (imported > 0) console.log(`[history] imported ${imported} legacy records into SQLite`)
  } catch (error) {
    console.error('[history] legacy import failed', error)
  }

  // Resolve KESTREL_HOME after local environment settings have loaded, just like the worker.
  kokoroDownloader = new KokoroDownloader()
  speechEngine = new WorkerSpeechEngine({ fallback: new KokoroSynthesizerEngine() })
  speechSynthesizer = new SpeechSynthesizer({ engine: speechEngine })
  prepareKokoroOnStartup({
    onboardingCompleted: Boolean(settings.onboardingCompleted),
    hasModel: () => kokoroDownloader.hasModel(),
    ensureKokoro,
    warmup: () => speechSynthesizer?.warmup(),
    onError: (error) => console.warn('[kokoro] Could not prepare speech synthesis', error)
  })

  configureMediaPermissions(session.defaultSession)
  configureMediaPermissions(session.fromPartition(WINDOW_PARTITIONS.notch))
  configureMediaPermissions(session.fromPartition(WINDOW_PARTITIONS.pill))

  registerIpc()
  const startHidden = shouldStartInBackground({
    platform: process.platform,
    launchAtLogin: settings.launchAtLogin,
    startInBackground: settings.startInBackground,
    onboardingCompleted: settings.onboardingCompleted,
    argv: process.argv,
    protocolScheme
  })
  createMainWindow({ startHidden })
  createTray()
  createDictationPill()
  createNotch()
  if (settings.muteWhenDictating !== false) {
    void mediaDuck?.snapshotVolume()
  }
  createShortcutEngine()
  sidebarWindow = createSidebarWindow()
  sidebarWindow.show()
  spotlightController = new SpotlightController({
    createWindow: () => createSpotlightWindow(),
    getViewportHeight: () => screen.getPrimaryDisplay().bounds.height,
    getSidebarRegion: () => sidebarWindow?.getRegion() ?? null,
    sendSidebarForceOpen: (payload) => sidebarWindow?.sendForceOpen(payload),
    setSidebarSpotlightActive: (active) => sidebarWindow?.setSpotlightActive(active),
    sendEnded: (payload) => sendToMain(IPC.spotlightEnded, payload),
    raiseZOrder: ({ spotlight }) => {
      spotlight.raiseAbove?.()
      sidebarWindow?.raiseAboveSpotlight()
    }
  })

  const initialDeepLink = process.argv.find((arg) => arg.startsWith(`${protocolScheme}://`))
  if (initialDeepLink) {
    handleDeepLink(initialDeepLink)
  }

  const agentHotkeys = resolveAgentHotkeys(settings)
  const restored = restoreShortcutsAfterCapture(
    {
      agentHotkeys,
      dictationHotkeys: resolveDictationHotkeys(settings),
      handsFreeHotkey: resolveHandsFreeHotkey(settings)
    },
    shortcutRegistry
  )
  hotkeyRegistered = restored.hotkeyRegistered
  hotkeyError = restored.hotkeyError
  handsFreeHotkeyRegistered = restored.handsFreeHotkeyRegistered ?? false
  handsFreeHotkeyError = restored.handsFreeHotkeyError ?? null
  if (restored.failedDictationHotkeys.length > 0) {
    console.warn(
      `[dictation-hotkey] could not register ${restored.failedDictationHotkeys.join(', ')}`
    )
  }
  if (!handsFreeHotkeyRegistered && handsFreeHotkeyError) {
    console.warn(`[hands-free-hotkey] ${handsFreeHotkeyError}`)
  }

  console.log(
    `[hotkey] ${agentHotkeys.join(', ')} registered=${hotkeyRegistered}${hotkeyRegistered ? '' : ` (${hotkeyError ?? 'unknown error'})`}`
  )

  await ensureUnifiedKeyHook()
  void restartAsr()
  void initializeSchedulingForCurrentUser()


  updateTray()
  broadcastState()
  if (!startHidden) {
    showStartupWindow?.()
  }

  app.on('activate', openMainWindow)
}

if (!app.requestSingleInstanceLock() || !shouldStartDesktop(app.isPackaged, process.env.ELECTRON_RENDERER_URL)) {
  app.quit()
} else {
  if (!app.isPackaged) {
    const stopWatching = watchDesktopParent(process.ppid, () => app.quit())
    app.once('will-quit', stopWatching)
  }
  app.setAppUserModelId(APP_ID)
  // The notch captures after a global keyboard event, not a page click, so the
  // AudioContext must be allowed to start without a user gesture.
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required')
  app.commandLine.appendSwitch('enable-unsafe-webgpu')
  if (process.platform === 'win32') {
    app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
  }

  app.on('second-instance', (_event, commandLine) => {
    if (
      shouldStartInBackground({
        platform: process.platform,
        launchAtLogin: settings.launchAtLogin,
        startInBackground: settings.startInBackground,
        onboardingCompleted: settings.onboardingCompleted,
        argv: commandLine,
        protocolScheme
      })
    ) {
      return
    }
    openMainWindow()
    const deepLink = commandLine.find((arg) => arg.startsWith(`${protocolScheme}://`))
    if (deepLink) {
      handleDeepLink(deepLink)
    }
  })

  app.on('open-url', (event, url) => {
    event.preventDefault()
    showMainWindow()
    handleDeepLink(url)
  })

  app.on('before-quit', (event) => {
    kokoroDownloader.cancel()
    spotlightController?.dispose()
    isQuitting = true
    const pendingCleanup: Array<Promise<void>> = []

    if (!speechShutDown && speechService) {
      speechShutDown = true
      pendingCleanup.push(
        speechService.shutdown().catch((error) => {
          console.warn('[speech] shutdown failed:', shellErrorMessage(error))
        })
      )
    }

    if (!mediaDuckQuitRestored && mediaDuck?.isActive()) {
      mediaDuckQuitRestored = true
      pendingCleanup.push(
        mediaDuck.restoreIfActive('app quit').catch((error) => {
          console.warn('[media-duck] restore failed:', shellErrorMessage(error))
        })
      )
    }

    if (pendingCleanup.length > 0) {
      event.preventDefault()
      void Promise.allSettled(pendingCleanup).finally(() => {
        app.quit()
      })
    }
  })

  app.on('will-quit', () => {
    if (mediaDuck?.isActive()) {
      void mediaDuck.restoreIfActive('will-quit')
    }
    stopSelectionReader()
    mediaDuck = null
    unsubscribeActiveWindowContext?.()
    unsubscribeActiveWindowContext = null
    getActiveWindowService().stop()
    stopKeyHook()
    shortcutEngine?.reset()
    shortcutEngine = null
    globalShortcut.unregisterAll()

    notchController?.dispose()
    notchController = null
    screenService?.dispose()
    screenService = null
    overlayPresenter?.dispose()
    overlayPresenter = null
    notchPresenter?.dispose()
    notchPresenter = null
    notchWindow = null
    pillController?.dispose()
    pillController = null
    pillPresenter?.dispose()
    pillPresenter = null
    spotlightController?.dispose()
    spotlightController = null
    sidebarWindow?.dispose()
    sidebarWindow = null
    promptInsertService = null
    windowsActionExecutor = null
    nativePasteService = null
    latestTargetEditable = null
    lastExternalWindow = null
    void assistantServer?.close()
    assistantServer = null
    void assistantService?.close()
    assistantService = null
    void composioIntegration?.close()
    composioIntegration = null
    composioKeyStore = null
    unregisterSpeechIpc?.()
    unregisterSpeechIpc = null
    unregisterLanguageModelIpc?.()
    unregisterLanguageModelIpc = null
    unregisterSpeechStatusSync?.()
    unregisterSpeechStatusSync = null
    unregisterLanguageModelSync?.()
    unregisterLanguageModelSync = null
    nativeTheme.off('updated', handleNativeThemeUpdated)
    if (!speechShutDown && speechService) {
      speechShutDown = true
      void speechService.shutdown()
    }
    speechService = null
    agentMemoryService = null
    languageModelService = null
    providerKeyStore = null
    speechStreamBridge?.cancelAll()
    speechStreamBridge = null
    void speechEngine?.terminate()
    speechEngine = null
    speechSynthesizer = null
    authService?.dispose()
    authService = null
    shutdownScheduling()
    closeDatabase()
    tray?.destroy()
    tray = null
  })

  app.on('window-all-closed', () => {
    if (
      shouldQuitOnAllWindowsClosed({
        platform: process.platform,
        closeToTray: settings.closeToTray
      })
    ) {
      app.quit()
    }
  })

  void app.whenReady().then(initialize).catch((error: unknown) => {
    console.error('[main] failed to initialize', error)
    showMainWindow()
  })
}
