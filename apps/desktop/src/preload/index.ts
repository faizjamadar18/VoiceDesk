import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC,
  type AgentMemorySettings,
  type AgentProfileUpdateInput,
  type ConnectGroqLanguageModelInput,
  type ConnectLanguageModelInput,
  type DisconnectLanguageModelInput,
  type DisconnectSpeechProviderInput,
  type FetchOpenRouterModelsResult,
  type HandsFreeHintPayload,
  type InstalledAppInfo,
  type KestrelApi,
  type KeyEventPayload,
  type KestrelRuntimeState,
  type KestrelSettings,
  type LanguageModelActionResult,
  type LanguageModelProviderId,
  type LanguageModelStatus,
  type LocalSpeechDownloadCompletePayload,
  type LocalSpeechDownloadErrorPayload,
  type LocalSpeechDownloadProgressPayload,
  type LocalSpeechModelId,
  type LoginItemSettingsState,
  type MicNoticeReason,
  type NativeActionsListResult,
  type NativeActionsToggleResult,
  type NotchActivity,
  type NotchAudioPayload,
  type NotchBrowseFolderResult,
  type NotchCancelPayload,
  type NotchOpenResult,
  type NotchPointerPayload,
  type NotchStartPayload,
  type NotchStatePayload,
  type NotchStopPayload,
  type OpenRouterSttModelOption,
  type ParakeetDownloadCompletePayload,
  type ParakeetDownloadErrorPayload,
  type ParakeetDownloadProgressPayload,
  type SaveCloudSpeechKeyInput,
  type SaveCustomSpeechServerInput,
  type SaveDeepgramSpeechKeyInput,
  type SaveGroqSpeechKeyInput,
  type SaveSettingsResult,
  type SettingsNavigationTab,
  type SpaceHandsFreeHintPayload,
  type SpeechActionResult,
  type SpeechChunkPayload,
  type SpeechModelId,
  type SpeechProviderStatus,
  type SpeechStreamDonePayload,
  type SpeechStreamErrorPayload,
  type SpeechSynthesizeOptions,
  type SystemPermissionRequestResult,
  type SystemPermissionSnapshot,
  type TimeLimitWarningPayload,
  type AuthState,
  type DeleteAccountResult,
  type EffectiveTheme,
  type HistoryRecord,
  type HistoryRestorePayload,
  type InsightsPayload,
  type IntegrationConnectResult,
  type IntegrationDisconnectResult,
  type IntegrationId,
  type IntegrationsStatus,
  type NotchSlackRecentMessage,
  type NotchSlackTargetItem,
  type NotificationBacklogPayload,
  type NotificationBoundsRect,
  type NotificationPayload,
  type NotificationResultPayload,
  type NotificationShowPayload,
  type NotificationSpeechPayload,
  type PillMicNoticePayload,
  type PillPointerPayload,
  type PillStatePayload,
  type ScheduledItemSummary,
  type SchedulingActionResult,
  type SidebarForceOpenPayload,
  type SidebarPointerPayload,
  type SpotlightEndedPayload,
  type SpotlightStatePayload
} from '../shared/types'

function subscribe<T>(channel: string, callback: (payload: T) => void): () => void {
  const listener = (_event: Electron.IpcRendererEvent, payload: T): void => {
    callback(payload)
  }
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

function subscribeEvent(channel: string, callback: () => void): () => void {
  const listener = (): void => callback()
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const api: KestrelApi = {
  getState: () => ipcRenderer.invoke(IPC.getState) as Promise<KestrelRuntimeState>,
  retryHotkey: () => ipcRenderer.invoke(IPC.retryHotkey) as Promise<KestrelRuntimeState>,
  getSettings: () => ipcRenderer.invoke(IPC.getSettings) as Promise<KestrelSettings>,
  getSettingsSync: () =>
    ipcRenderer.sendSync(IPC.getSettingsSync) as KestrelSettings | null,
  saveSettings: (settings) =>
    ipcRenderer.invoke(IPC.saveSettings, settings) as Promise<SaveSettingsResult>,
  setShortcutCapture: (enabled) => ipcRenderer.send(IPC.shortcutCapture, enabled),
  onKeyEvent: (callback) => subscribe<KeyEventPayload>(IPC.keyEvent, callback),
  hideWindow: () => ipcRenderer.send(IPC.hideWindow),
  quitApp: () => ipcRenderer.send(IPC.quit),
  minimizeWindow: () => ipcRenderer.send(IPC.windowMinimize),
  toggleMaximizeWindow: () => ipcRenderer.send(IPC.windowMaximizeToggle),
  closeWindow: () => ipcRenderer.send(IPC.windowClose),
  onState: (callback) => subscribe(IPC.state, callback),
  onSettingsChanged: (callback) => subscribe(IPC.settingsChanged, callback),
  notifyAudioDevicesChanged: () => ipcRenderer.send(IPC.audioDevicesChanged),
  onForceAudioDeviceReload: (callback) => subscribeEvent(IPC.forceAudioDeviceReload, callback),
  getSystemTheme: () => ipcRenderer.invoke(IPC.getSystemTheme) as Promise<EffectiveTheme>,
  getLoginItemSettings: () =>
    ipcRenderer.invoke(IPC.getLoginItemSettings) as Promise<LoginItemSettingsState>,
  setLoginItemSettings: (enabled: boolean) =>
    ipcRenderer.invoke(IPC.setLoginItemSettings, enabled) as Promise<void>,
  getSystemPermissions: () =>
    ipcRenderer.invoke(IPC.permissionsGetStatus) as Promise<SystemPermissionSnapshot>,
  requestMicrophonePermission: () =>
    ipcRenderer.invoke(IPC.permissionsRequestMicrophone) as Promise<SystemPermissionRequestResult>,
  requestAccessibilityPermission: () =>
    ipcRenderer.invoke(IPC.permissionsRequestAccessibility) as Promise<SystemPermissionRequestResult>,
  requestScreenPermission: () =>
    ipcRenderer.invoke(IPC.permissionsRequestScreen) as Promise<SystemPermissionRequestResult>,
  onSystemThemeChanged: (callback) => subscribe<EffectiveTheme>(IPC.systemThemeChanged, callback),
  onNotchShow: (callback) => subscribeEvent(IPC.notchShow, callback),
  onNotchHide: (callback) => subscribeEvent(IPC.notchHide, callback),
  onNotchDismiss: (callback) => subscribeEvent(IPC.notchDismiss, callback),
  onNotchCollapse: (callback) => subscribeEvent(IPC.notchCollapse, callback),
  onNotchStart: (callback) => subscribe<NotchStartPayload>(IPC.notchStart, callback),
  onNotchStop: (callback) => subscribe<NotchStopPayload | undefined>(IPC.notchStop, callback),
  onNotchCancel: (callback) => subscribe<NotchCancelPayload | undefined>(IPC.notchCancel, callback),
  onNotchState: (callback) => subscribe<NotchStatePayload>(IPC.notchState, callback),
  onNotchActivity: (callback) => subscribe<NotchActivity>(IPC.notchActivity, callback),
  onNotchFocusInput: (callback) => subscribeEvent(IPC.notchFocusInput, callback),
  onNotchTimeLimitWarning: (callback) =>
    subscribe<TimeLimitWarningPayload>(IPC.notchTimeLimitWarning, callback),
  onNotchAutoEnded: (callback) => subscribeEvent(IPC.notchAutoEnded, callback),
  sendNotchAudio: (samples, sampleRate) => {
    const payload: NotchAudioPayload = { samples, sampleRate }
    ipcRenderer.send(IPC.notchAudio, payload)
  },
  sendNotchAudioEnd: () => ipcRenderer.send(IPC.notchAudioEnd),
  sendNotchAudioError: (message) => ipcRenderer.send(IPC.notchAudioError, { message }),
  notifyNotchSpeech: (speaking) => ipcRenderer.send(IPC.notchSpeech, speaking),
  notifyNotchReady: () => ipcRenderer.send(IPC.notchReady),
  openNotchResult: (id) =>
    ipcRenderer.invoke(IPC.openNotchResult, id) as Promise<NotchOpenResult>,
  browseNotchFolder: (id) =>
    ipcRenderer.invoke(IPC.browseNotchFolder, id) as Promise<NotchBrowseFolderResult>,
  openNotchFolder: (folderId) =>
    ipcRenderer.invoke(IPC.openNotchFolder, folderId) as Promise<NotchOpenResult>,
  showNotchResultContextMenu: (id) =>
    ipcRenderer.send(IPC.notchResultContextMenu, id),
  dismissNotchResult: () => ipcRenderer.send(IPC.dismissNotchResult),
  cancelNotchActive: () => ipcRenderer.send(IPC.notchCancelActive),
  decideNotch: (action, edits) => ipcRenderer.send(IPC.notchDecide, { action, edits }),
  submitNotchText: (text) => ipcRenderer.send(IPC.notchSubmitText, text),
  removeNotchSelectedText: (index) => ipcRenderer.send(IPC.notchRemoveSelectedText, index),
  setNotchFocusable: (focusable) => ipcRenderer.send(IPC.notchSetFocusable, focusable),
  startNotchTyping: () => ipcRenderer.send(IPC.notchStartTyping),
  copyToClipboard: (text) => ipcRenderer.send(IPC.copyToClipboard, text),
  copyNotchDraft: (draftId, text) =>
    ipcRenderer.send(IPC.notchCopyDraft, { draftId, text }),
  dismissNotchDraft: (draftId) =>
    ipcRenderer.send(IPC.notchDismissDraft, { draftId }),
  copyNotchPrompt: (promptId, text) =>
    ipcRenderer.send(IPC.notchCopyPrompt, { promptId, text }),
  dismissNotchPrompt: (promptId) =>
    ipcRenderer.send(IPC.notchDismissPrompt, { promptId }),
  setNotchRegion: (region) => ipcRenderer.send(IPC.notchRegion, region),
  onNotchPointer: (callback) => subscribe<NotchPointerPayload>(IPC.notchPointer, callback),
  collapseNotch: () => ipcRenderer.send(IPC.notchCollapse),
  getAuthState: () => ipcRenderer.invoke(IPC.authGetState) as Promise<AuthState>,
  onAuthStateChanged: (callback) => subscribe<AuthState>(IPC.authStateChanged, callback),
  signOut: () => ipcRenderer.invoke(IPC.authSignOut) as Promise<void>,
  openOAuthUrl: (url) => ipcRenderer.invoke(IPC.authOpenOAuthUrl, url) as Promise<void>,
  getIntegrationsStatus: () =>
    ipcRenderer.invoke(IPC.integrationsGetStatus) as Promise<IntegrationsStatus>,
  setIntegrationsKey: (key) =>
    ipcRenderer.invoke(IPC.integrationsSetKey, key) as Promise<IntegrationsStatus>,
  clearIntegrationsKey: () =>
    ipcRenderer.invoke(IPC.integrationsClearKey) as Promise<IntegrationsStatus>,
  connectIntegration: (id: IntegrationId) =>
    ipcRenderer.invoke(IPC.integrationsConnect, id) as Promise<IntegrationConnectResult>,
  disconnectIntegration: (id: IntegrationId) =>
    ipcRenderer.invoke(IPC.integrationsDisconnect, id) as Promise<IntegrationDisconnectResult>,
  refreshIntegrations: () =>
    ipcRenderer.invoke(IPC.integrationsRefresh) as Promise<IntegrationsStatus>,
  onIntegrationsChanged: (callback) =>
    subscribe<IntegrationsStatus>(IPC.integrationsChanged, callback),
  getIntegrationActionPermissions: () =>
    ipcRenderer.invoke(IPC.integrationsGetActionPermissions) as Promise<Record<string, boolean>>,
  setIntegrationActionPermission: (
    appId: IntegrationId,
    actionId: string,
    asksFirst: boolean
  ) =>
    ipcRenderer.invoke(
      IPC.integrationsSetActionPermission,
      appId,
      actionId,
      asksFirst
    ) as Promise<Record<string, boolean>>,
  listHistory: () => ipcRenderer.invoke(IPC.historyList) as Promise<HistoryRecord[]>,
  deleteHistory: (id) => ipcRenderer.invoke(IPC.historyDelete, id) as Promise<HistoryRecord[]>,
  onHistoryChanged: (callback) => subscribeEvent(IPC.historyChanged, callback),
  getInsights: () => ipcRenderer.invoke(IPC.insightsGet) as Promise<InsightsPayload>,
  onInsightsChanged: (callback) => subscribeEvent(IPC.insightsChanged, callback),
  deleteAccount: () => ipcRenderer.invoke(IPC.accountDelete) as Promise<DeleteAccountResult>,
  restoreHistoryInNotch: (payload) => ipcRenderer.send(IPC.sidebarRestoreHistory, payload),
  sidebarRestoreHistory: (prompt: string, reply: string) =>
    ipcRenderer.send(IPC.sidebarRestoreHistory, { prompt, reply }),
  onNotchRestoreHistory: (callback) =>
    subscribe<HistoryRestorePayload>(IPC.notchRestoreHistory, callback),
  setSidebarInteractive: (interactive) =>
    ipcRenderer.send(IPC.sidebarSetInteractive, interactive),
  setSidebarFocusable: (focusable) =>
    ipcRenderer.invoke(IPC.sidebarSetFocusable, focusable) as Promise<void>,
  setSidebarRegion: (region) => ipcRenderer.send(IPC.sidebarRegion, region),
  onSidebarCollapse: (callback) => subscribeEvent(IPC.sidebarCollapse, callback),
  onSidebarPointer: (callback) =>
    subscribe<SidebarPointerPayload>(IPC.sidebarPointer, callback),
  onSidebarForceOpen: (callback) =>
    subscribe<SidebarForceOpenPayload>(IPC.sidebarForceOpen, callback),
  notifySidebarExpandedChanged: (expanded) =>
    ipcRenderer.send(IPC.sidebarExpandedChanged, expanded),
  prepareHistorySpotlight: () =>
    ipcRenderer.invoke(IPC.spotlightPrepareHistory) as Promise<boolean>,
  startHistorySpotlight: () =>
    ipcRenderer.invoke(IPC.spotlightStartHistory) as Promise<boolean>,
  spotlightReady: () => ipcRenderer.send(IPC.spotlightReady),
  spotlightOpenHistory: () => ipcRenderer.send(IPC.spotlightOpenHistory),
  spotlightFinish: () => ipcRenderer.send(IPC.spotlightFinish),
  spotlightDismiss: () => ipcRenderer.send(IPC.spotlightDismiss),
  onSpotlightState: (callback) =>
    subscribe<SpotlightStatePayload>(IPC.spotlightState, callback),
  onSpotlightEnded: (callback) =>
    subscribe<SpotlightEndedPayload>(IPC.spotlightEnded, callback),
  synthesizeSpeech: (text: string, options?: SpeechSynthesizeOptions) =>
    ipcRenderer.invoke(IPC.speechSynthesize, text, options) as Promise<Uint8Array | null>,
  startSpeechStream: (requestId, text, options?: SpeechSynthesizeOptions) =>
    ipcRenderer.send(IPC.speechStreamStart, {
      requestId,
      text,
      ...(options?.voice !== undefined ? { voice: options.voice } : {}),
      ...(options?.speed !== undefined ? { speed: options.speed } : {})
    }),
  cancelSpeechStream: (requestId) => ipcRenderer.send(IPC.speechStreamCancel, requestId),
  onSpeechChunk: (callback) => subscribe<SpeechChunkPayload>(IPC.speechChunk, callback),
  onSpeechStreamDone: (callback) =>
    subscribe<SpeechStreamDonePayload>(IPC.speechStreamDone, callback),
  onSpeechStreamError: (callback) =>
    subscribe<SpeechStreamErrorPayload>(IPC.speechStreamError, callback),
  onPillShow: (callback) => subscribeEvent(IPC.pillShow, callback),
  onPillHide: (callback) => subscribeEvent(IPC.pillHide, callback),
  onPillState: (callback) => subscribe<PillStatePayload>(IPC.pillState, callback),
  onPillAudioWave: (callback) => subscribe<number>(IPC.pillAudioWave, callback),
  notifyPillReady: () => ipcRenderer.send(IPC.pillReady),
  stopPillHandsFree: () => ipcRenderer.send(IPC.pillStopHandsFree),
  cancelPillHandsFree: () => ipcRenderer.send(IPC.pillCancelHandsFree),
  setPillRegion: (region) => ipcRenderer.send(IPC.pillRegion, region),
  onPillPointer: (callback) => subscribe<PillPointerPayload>(IPC.pillPointer, callback),
  onPillHandsFreeHint: (callback) =>
    subscribe<HandsFreeHintPayload>(IPC.pillHandsFreeHint, callback),
  onPillSpaceHandsFreeHint: (callback) =>
    subscribe<SpaceHandsFreeHintPayload>(IPC.pillSpaceHandsFreeHint, callback),
  onPillTimeLimitWarning: (callback) =>
    subscribe<TimeLimitWarningPayload>(IPC.pillTimeLimitWarning, callback),
  onPillAutoEnded: (callback) => subscribeEvent(IPC.pillAutoEnded, callback),
  onPillMicNotice: (callback) =>
    subscribe<PillMicNoticePayload | null>(IPC.pillMicNotice, callback),
  sendMicNoticeAction: (reason: MicNoticeReason) =>
    ipcRenderer.send(IPC.micNoticeAction, { reason }),
  dismissPillMicNotice: () => ipcRenderer.send(IPC.pillMicNoticeDismiss),
  startDictationFromPill: () => ipcRenderer.send(IPC.pillStartDictation),
  slackFetchMessages: (channelId: string, threadTs?: string) =>
    ipcRenderer.invoke(IPC.slackFetchMessages, channelId, threadTs) as Promise<{
      success: boolean
      messages: NotchSlackRecentMessage[]
      users: Record<string, { name: string; avatar?: string }>
    }>,
  slackListChannels: () =>
    ipcRenderer.invoke(IPC.slackListChannels) as Promise<{
      success: boolean
      targets: NotchSlackTargetItem[]
    }>,
  getSpeechStatus: () =>
    ipcRenderer.invoke(IPC.speechGetStatus) as Promise<SpeechProviderStatus>,
  saveCloudSpeechKey: (input: SaveCloudSpeechKeyInput) =>
    ipcRenderer.invoke(IPC.speechSaveCloudKey, input) as Promise<SpeechActionResult>,
  fetchOpenRouterSpeechModels: (forceRefresh?: boolean) =>
    ipcRenderer.invoke(
      IPC.speechFetchOpenRouterModels,
      forceRefresh
    ) as Promise<OpenRouterSttModelOption[]>,
  saveGroqSpeechKey: (input: SaveGroqSpeechKeyInput) =>
    ipcRenderer.invoke(IPC.speechSaveGroqKey, input) as Promise<SpeechActionResult>,
  saveDeepgramSpeechKey: (input: SaveDeepgramSpeechKeyInput) =>
    ipcRenderer.invoke(IPC.speechSaveDeepgramKey, input) as Promise<SpeechActionResult>,
  testAndSaveCustomSpeechServer: (input: SaveCustomSpeechServerInput) =>
    ipcRenderer.invoke(
      IPC.speechTestAndSaveCustomServer,
      input
    ) as Promise<SpeechActionResult>,
  selectSpeechModel: (modelId: SpeechModelId) =>
    ipcRenderer.invoke(IPC.speechSelectModel, modelId) as Promise<SpeechActionResult>,
  disconnectSpeechProvider: (input: DisconnectSpeechProviderInput) =>
    ipcRenderer.invoke(
      IPC.speechDisconnectProvider,
      input
    ) as Promise<SpeechActionResult>,
  onSpeechStatusChanged: (callback) =>
    subscribe<SpeechProviderStatus>(IPC.speechStatusChanged, callback),
  startParakeetDownload: () =>
    ipcRenderer.invoke(IPC.parakeetStartDownload) as Promise<SpeechActionResult>,
  cancelParakeetDownload: () =>
    ipcRenderer.invoke(IPC.parakeetCancelDownload) as Promise<SpeechActionResult>,
  deleteParakeetModel: () =>
    ipcRenderer.invoke(IPC.parakeetDeleteModel) as Promise<SpeechActionResult>,
  onParakeetDownloadProgress: (callback) =>
    subscribe<ParakeetDownloadProgressPayload>(IPC.parakeetDownloadProgress, callback),
  onParakeetDownloadComplete: (callback) =>
    subscribe<ParakeetDownloadCompletePayload>(IPC.parakeetDownloadComplete, callback),
  onParakeetDownloadError: (callback) =>
    subscribe<ParakeetDownloadErrorPayload>(IPC.parakeetDownloadError, callback),
  appUpdates: {
    getState: () => ipcRenderer.invoke(IPC.updateGetState) as Promise<import('../shared/update').UpdateState>,
    onState: (cb) => subscribe<import('../shared/update').UpdateState>(IPC.updateState, cb),
    check: () => ipcRenderer.invoke(IPC.updateCheck) as Promise<void>,
    download: () => ipcRenderer.invoke(IPC.updateDownload) as Promise<void>,
    install: () => ipcRenderer.invoke(IPC.updateInstall) as Promise<void>
  },
  ensureKokoro: () => ipcRenderer.invoke(IPC.ensureKokoro) as Promise<void>,
  cancelKokoro: () => ipcRenderer.invoke(IPC.cancelKokoro) as Promise<void>,
  startLocalSpeechDownload: (modelId: LocalSpeechModelId) =>
    ipcRenderer.invoke(IPC.speechLocalStartDownload, modelId) as Promise<SpeechActionResult>,
  cancelLocalSpeechDownload: (modelId: LocalSpeechModelId) =>
    ipcRenderer.invoke(IPC.speechLocalCancelDownload, modelId) as Promise<SpeechActionResult>,
  deleteLocalSpeechModel: (modelId: LocalSpeechModelId) =>
    ipcRenderer.invoke(IPC.speechLocalDeleteModel, modelId) as Promise<SpeechActionResult>,
  onLocalSpeechDownloadProgress: (callback) =>
    subscribe<LocalSpeechDownloadProgressPayload>(IPC.speechLocalDownloadProgress, callback),
  onLocalSpeechDownloadComplete: (callback) =>
    subscribe<LocalSpeechDownloadCompletePayload>(IPC.speechLocalDownloadComplete, callback),
  onLocalSpeechDownloadError: (callback) =>
    subscribe<LocalSpeechDownloadErrorPayload>(IPC.speechLocalDownloadError, callback),
  getLanguageModelStatus: () =>
    ipcRenderer.invoke(IPC.languageModelGetStatus) as Promise<LanguageModelStatus>,
  connectLanguageModel: (input: ConnectLanguageModelInput) =>
    ipcRenderer.invoke(IPC.languageModelConnect, input) as Promise<LanguageModelActionResult>,
  switchLanguageModel: (provider: LanguageModelProviderId) =>
    ipcRenderer.invoke(IPC.languageModelSwitch, provider) as Promise<LanguageModelActionResult>,
  disconnectLanguageModel: (input: DisconnectLanguageModelInput) =>
    ipcRenderer.invoke(IPC.languageModelDisconnect, input) as Promise<LanguageModelActionResult>,
  fetchOpenRouterModels: (forceRefresh?: boolean) =>
    ipcRenderer.invoke(
      IPC.languageModelFetchOpenRouterModels,
      forceRefresh
    ) as Promise<FetchOpenRouterModelsResult>,
  connectGroqLanguageModel: (input: ConnectGroqLanguageModelInput) =>
    ipcRenderer.invoke(
      IPC.languageModelConnectGroq,
      input
    ) as Promise<LanguageModelActionResult>,
  disconnectGroqLanguageModel: () =>
    ipcRenderer.invoke(IPC.languageModelDisconnectGroq) as Promise<LanguageModelActionResult>,
  onLanguageModelChanged: (callback) =>
    subscribe<LanguageModelStatus>(IPC.languageModelChanged, callback),
  getAgentMemory: () => ipcRenderer.invoke(IPC.agentMemoryGet) as Promise<AgentMemorySettings>,
  updateAgentProfile: (input: AgentProfileUpdateInput) =>
    ipcRenderer.invoke(IPC.agentMemoryUpdateProfile, input) as Promise<AgentMemorySettings>,
  saveAgentMemory: (preferencesMd: string) =>
    ipcRenderer.invoke(IPC.agentMemorySavePreferences, preferencesMd) as Promise<AgentMemorySettings>,
  undoAgentMemory: () =>
    ipcRenderer.invoke(IPC.agentMemoryUndoPreferences) as Promise<AgentMemorySettings>,
  getUsedApps: () => ipcRenderer.invoke(IPC.dictationUsedApps) as Promise<string[]>,
  getInstalledApps: () =>
    ipcRenderer.invoke(IPC.dictationInstalledApps) as Promise<InstalledAppInfo[]>,
  getAppIcons: () => ipcRenderer.invoke(IPC.dictationAppIcons) as Promise<Record<string, string>>,
  onNavigateTab: (callback) => subscribe<SettingsNavigationTab>(IPC.navigateTab, callback),
  onSchedulingNotificationShow: (callback) =>
    subscribe<NotificationShowPayload>(IPC.schedulingNotificationShow, callback),
  onSchedulingNotificationHide: (callback) =>
    subscribe<{ preserveSpeechFor?: string } | undefined>(
      IPC.schedulingNotificationHide,
      callback
    ),
  onSchedulingNotificationSpeech: (callback) =>
    subscribe<NotificationSpeechPayload>(IPC.schedulingNotificationSpeech, callback),
  onSchedulingNotificationSpeechStop: (callback) =>
    subscribeEvent(IPC.schedulingNotificationSpeechStop, callback),
  onSchedulingNotificationBacklog: (callback) =>
    subscribe<NotificationBacklogPayload>(IPC.schedulingNotificationBacklog, callback),
  notifySchedulingNotificationReady: () =>
    ipcRenderer.send(IPC.schedulingNotificationReady),
  notifySchedulingNotificationShown: (notificationId) =>
    ipcRenderer.send(IPC.schedulingNotificationShown, { notificationId }),
  notifySchedulingNotificationSpeechFinished: (notificationId) =>
    ipcRenderer.send(IPC.schedulingNotificationSpeechFinished, { notificationId }),
  setSchedulingNotificationMouseEvents: (ignore, bounds) =>
    ipcRenderer.send(IPC.schedulingNotificationMouseEvents, { ignore, bounds }),
  setSchedulingNotificationHoverRect: (rect: NotificationBoundsRect) =>
    ipcRenderer.send(IPC.schedulingNotificationHoverRect, rect),
  sendSchedulingNotificationResult: (payload: NotificationResultPayload) =>
    ipcRenderer.send(IPC.schedulingNotificationResult, payload),
  setSchedulingNotificationExpanded: (expanded: boolean) =>
    ipcRenderer.send(IPC.schedulingNotificationExpand, { expanded }),
  listScheduledItems: () =>
    ipcRenderer.invoke(IPC.schedulingListItems) as Promise<{ items: ScheduledItemSummary[] }>,
  cancelScheduledItem: (id: string) =>
    ipcRenderer.invoke(IPC.schedulingCancelItem, id) as Promise<SchedulingActionResult>,
  pauseScheduledItem: (id: string) =>
    ipcRenderer.invoke(IPC.schedulingPauseItem, id) as Promise<SchedulingActionResult>,
  resumeScheduledItem: (id: string) =>
    ipcRenderer.invoke(IPC.schedulingResumeItem, id) as Promise<SchedulingActionResult>,
  listNotifications: () =>
    ipcRenderer.invoke(IPC.schedulingListNotifications) as Promise<{
      notifications: NotificationPayload[]
      unread: number
    }>,
  markNotificationRead: (id: string) =>
    ipcRenderer.invoke(IPC.schedulingMarkNotificationRead, id) as Promise<boolean>,
  markAllNotificationsRead: () =>
    ipcRenderer.invoke(IPC.schedulingMarkAllNotificationsRead) as Promise<boolean>,
  getUnreadNotificationCount: () =>
    ipcRenderer.invoke(IPC.schedulingUnreadCount) as Promise<number>,
  onSchedulingNotificationsUpdated: (callback) =>
    subscribeEvent(IPC.schedulingNotificationsUpdated, callback),
  nativeActions: {
    list: () => ipcRenderer.invoke(IPC.nativeActionsList) as Promise<NativeActionsListResult>,
    toggle: (id, enabled, options) =>
      ipcRenderer.invoke(IPC.nativeActionsToggle, {
        id,
        enabled,
        ...options
      }) as Promise<NativeActionsToggleResult>
  },
  openScreenRecordingSettings: () =>
    ipcRenderer.invoke(IPC.openScreenRecordingSettings) as Promise<void>
}

contextBridge.exposeInMainWorld('kestrel', api)
contextBridge.exposeInMainWorld('api', {
  synthesizeSpeech: api.synthesizeSpeech,
  startSpeechStream: api.startSpeechStream,
  cancelSpeechStream: api.cancelSpeechStream,
  onSpeechChunk: api.onSpeechChunk,
  onSpeechStreamDone: api.onSpeechStreamDone,
  onSpeechStreamError: api.onSpeechStreamError
})
