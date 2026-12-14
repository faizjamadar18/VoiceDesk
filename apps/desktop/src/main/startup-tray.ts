import { resolve } from 'node:path'
import type { LoginItemSettingsState } from '../shared/types'

export const WINDOWS_LOGIN_ARG = '--voicedesk-login'

export interface LoginItemArgsOptions {
  isPackaged?: boolean
  entryArg?: string
}

export interface LoginItemContext extends LoginItemArgsOptions {
  platform: NodeJS.Platform
  execPath?: string
}

export interface LoginItemQueryOptions {
  path?: string
  args?: string[]
}

export interface LoginItemSetOptions extends LoginItemQueryOptions {
  openAtLogin: boolean
  openAsHidden: boolean
}

export interface LoginItemAppLike {
  getLoginItemSettings(options?: LoginItemQueryOptions): {
    openAtLogin: boolean
    openAsHidden?: boolean
  }
  setLoginItemSettings(settings: LoginItemSetOptions): void
}

export interface ShouldStartInBackgroundOptions {
  platform: NodeJS.Platform
  launchAtLogin?: boolean
  startInBackground?: boolean
  onboardingCompleted?: boolean
  argv: readonly string[]
  protocolScheme?: string
}

export interface StartupWindowLike {
  isDestroyed(): boolean
  show(): void
  once(event: 'show', listener: () => void): unknown
}

export interface ThrottledWindowLike {
  isDestroyed(): boolean
  isVisible(): boolean
  on(event: 'show' | 'hide' | 'minimize' | 'restore', listener: () => void): unknown
  webContents: {
    isDestroyed?: () => boolean
    setBackgroundThrottling(allowed: boolean): void
  }
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function buildWin32LoginTarget(context: LoginItemContext): { path?: string; args: string[] } {
  const args = loginItemArguments(context.platform, {
    isPackaged: context.isPackaged,
    entryArg: context.entryArg
  })
  const execPath =
    context.isPackaged === false &&
    typeof context.execPath === 'string' &&
    context.execPath.trim().length > 0
      ? context.execPath
      : undefined
  return execPath ? { path: execPath, args } : { args }
}

/** Command-line arguments registered for Windows auto-launch login items. */
export function loginItemArguments(
  platform: NodeJS.Platform,
  options: LoginItemArgsOptions = {}
): string[] {
  if (platform !== 'win32') return []
  if (options.isPackaged !== false) {
    return [WINDOWS_LOGIN_ARG]
  }
  const entryArg = typeof options.entryArg === 'string' ? options.entryArg.trim() : ''
  return entryArg ? [resolve(entryArg), WINDOWS_LOGIN_ARG] : [WINDOWS_LOGIN_ARG]
}

/** Build the options object passed to `app.getLoginItemSettings(...)`. */
export function buildLoginItemQueryOptions(
  context: LoginItemContext
): LoginItemQueryOptions | undefined {
  if (context.platform !== 'win32') return undefined
  return buildWin32LoginTarget(context)
}

/** Build the options object passed to `app.setLoginItemSettings(...)`. */
export function buildLoginItemSetOptions(
  enabled: boolean,
  context: LoginItemContext
): LoginItemSetOptions {
  const base: LoginItemSetOptions = {
    openAtLogin: enabled,
    openAsHidden: false
  }
  if (context.platform !== 'win32') return base
  return {
    ...base,
    ...buildWin32LoginTarget(context)
  }
}

/** Read OS login item status safely, matching VoiceOS fallback behavior on failure. */
export function readLoginItemSettings(
  appLike: LoginItemAppLike,
  context: LoginItemContext
): LoginItemSettingsState {
  try {
    const query = buildLoginItemQueryOptions(context)
    const result = query ? appLike.getLoginItemSettings(query) : appLike.getLoginItemSettings()
    return {
      openAtLogin: result.openAtLogin === true,
      openAsHidden: result.openAsHidden === true
    }
  } catch (error) {
    console.error('[login-item] failed to read login item settings:', error)
    return { openAtLogin: false, openAsHidden: false }
  }
}

/** Apply OS login item registration safely without throwing on platform failures. */
export function applyLoginItemSettings(
  appLike: LoginItemAppLike,
  enabled: boolean,
  context: LoginItemContext
): boolean {
  if (context.isPackaged === false) {
    return syncLoginItemWithSettings(appLike, false, context)
  }
  try {
    appLike.setLoginItemSettings(buildLoginItemSetOptions(enabled, context))
    return true
  } catch (error) {
    console.error('[login-item] failed to set login item settings:', error)
    return false
  }
}

/**
 * Reconcile OS login-item registration with persisted `launchAtLogin`, updating
 * the OS setting only when `current.openAtLogin !== enabled`.
 */
export function syncLoginItemWithSettings(
  appLike: LoginItemAppLike,
  launchAtLogin: boolean,
  context: LoginItemContext
): boolean {
  // Only Windows can query the specific Electron executable and project arguments.
  if (context.isPackaged === false && context.platform !== 'win32') return false
  try {
    const enabled = context.isPackaged !== false && launchAtLogin !== false
    const query = buildLoginItemQueryOptions(context)
    const current = query ? appLike.getLoginItemSettings(query) : appLike.getLoginItemSettings()
    if (current.openAtLogin === enabled) {
      return false
    }
    appLike.setLoginItemSettings(buildLoginItemSetOptions(enabled, context))
    return true
  } catch (error) {
    console.error('[login-item] failed to sync login item settings:', error)
    return false
  }
}

/**
 * VoiceOS predicate controlling whether Windows auto-launch should start hidden
 * in the system tray rather than surfacing the main window.
 */
export function shouldStartInBackground(options: ShouldStartInBackgroundOptions): boolean {
  const scheme = typeof options.protocolScheme === 'string' ? options.protocolScheme.trim() : ''
  const customSchemeRegex = scheme
    ? new RegExp(`${escapeRegExp(scheme)}(?:-dev)?:\\/\\/`, 'i')
    : null
  const isDeepLink = (arg: string): boolean =>
    /(?:voiceos|voicedesk)(?:-dev)?:\/\//i.test(arg) ||
    (customSchemeRegex !== null && customSchemeRegex.test(arg))

  return (
    options.platform === 'win32' &&
    options.launchAtLogin !== false &&
    options.startInBackground === true &&
    options.onboardingCompleted === true &&
    options.argv.includes(WINDOWS_LOGIN_ARG) &&
    !options.argv.some(isDeepLink)
  )
}

/**
 * Guard startup window presentation so background-launched Windows sessions
 * stay hidden and visible launches call `window.show()` at most once.
 */
export function createStartupWindowPresenter(
  window: StartupWindowLike,
  startHidden: boolean
): () => void {
  let presented = startHidden
  window.once('show', () => {
    presented = true
  })
  return () => {
    if (presented || window.isDestroyed()) return
    presented = true
    window.show()
  }
}

/** Throttle the main renderer whenever the window is hidden or minimized. */
export function throttleRendererWhenHidden(win: ThrottledWindowLike): void {
  const apply = (): void => {
    if (win.isDestroyed() || win.webContents.isDestroyed?.()) return
    win.webContents.setBackgroundThrottling(!win.isVisible())
  }
  win.on('show', apply)
  win.on('hide', apply)
  win.on('minimize', apply)
  win.on('restore', apply)
  apply()
}

/** Hide main window to tray instead of closing on Windows when `closeToTray` is enabled. */
export function shouldPreventMainWindowClose(options: {
  platform: NodeJS.Platform
  isQuitting: boolean
  closeToTray?: boolean
}): boolean {
  return options.platform === 'win32' && !options.isQuitting && options.closeToTray !== false
}

/** Quit the app when the main window actually closes on Windows. */
export function shouldQuitOnMainWindowClosed(options: { platform: NodeJS.Platform }): boolean {
  return options.platform === 'win32'
}

/** Quit when all windows close unless running on macOS or Windows with `closeToTray` enabled. */
export function shouldQuitOnAllWindowsClosed(options: {
  platform: NodeJS.Platform
  closeToTray?: boolean
}): boolean {
  if (options.platform === 'darwin') return false
  if (options.platform === 'win32' && options.closeToTray !== false) return false
  return true
}
