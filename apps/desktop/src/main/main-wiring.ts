import { IPC, type AsrMode, type DictationSettings, type KestrelSettings, type SettingsNavigationTab } from '../shared/types'

export interface NavigableWindowLike {
  isDestroyed(): boolean
  webContents: {
    isDestroyed(): boolean
    isLoading(): boolean
    send(channel: string, ...args: unknown[]): void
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
  dictationHotkey?: string
  asrMode: AsrMode
  dictation: DictationSettings
}

/**
 * Build a settings patch restricted to general/dictation fields so `saveSettings`
 * never clobbers `speech` or `languageModel` state owned by their services.
 */
export function buildNonProviderSettingsPatch(
  input: NonProviderSettingsInput
): Partial<KestrelSettings> {
  return {
    hotkey: input.hotkey,
    ...(input.dictationHotkey !== undefined ? { dictationHotkey: input.dictationHotkey } : {}),
    asrMode: input.asrMode,
    dictation: input.dictation
  }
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
