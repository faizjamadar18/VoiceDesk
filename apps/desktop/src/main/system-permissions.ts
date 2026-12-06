import {
  IPC,
  type SystemPermissionRequestResult,
  type SystemPermissionSnapshot,
  type SystemPermissionStatus
} from '../shared/types'

export type SystemPermissionPlatform = NodeJS.Platform

export interface SystemPermissionDeps {
  platform: SystemPermissionPlatform
  getMediaAccessStatus: (kind: 'microphone' | 'screen') => SystemPermissionStatus
  isTrustedAccessibilityClient: (prompt: boolean) => boolean
  askForMediaAccess: (kind: 'microphone') => Promise<boolean>
  openExternal: (url: string) => Promise<void>
  captureScreen: () => Promise<boolean>
  showMicrophoneDeniedDialog: () => Promise<void>
}

export interface SystemPermissionService {
  getStatus: () => Promise<SystemPermissionSnapshot>
  requestMicrophone: () => Promise<SystemPermissionRequestResult>
  requestAccessibility: () => Promise<SystemPermissionRequestResult>
  requestScreen: () => Promise<SystemPermissionRequestResult>
}

export interface IpcMainLike {
  handle(
    channel: string,
    listener: (event: unknown, ...args: unknown[]) => unknown
  ): void
}

const MICROPHONE_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
const ACCESSIBILITY_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility'
const SCREEN_RECORDING_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture'

const MICROPHONE_DENIED_MESSAGE =
  'Microphone access is off. Enable it in Windows Settings, then try again.'
const MICROPHONE_DENIED_MESSAGE_MAC =
  'Microphone access is off. Enable it in System Settings, then try again.'
const ACCESSIBILITY_DENIED_MESSAGE =
  'Accessibility access is off. Enable VoiceDesk in System Settings, then try again.'
const SCREEN_CAPTURE_FAILED_MESSAGE =
  'Screen capture could not start. Check your system permissions, then try again.'

export function createSystemPermissionService(
  deps: SystemPermissionDeps
): SystemPermissionService {
  let lastScreenResult: SystemPermissionStatus | null = null

  const microphoneStatus = (): SystemPermissionStatus => {
    if (deps.platform !== 'darwin' && deps.platform !== 'win32') return 'granted'
    try {
      return deps.getMediaAccessStatus('microphone')
    } catch {
      return 'unknown'
    }
  }

  const accessibilityStatus = (): SystemPermissionStatus => {
    if (deps.platform !== 'darwin') return 'granted'
    try {
      return deps.isTrustedAccessibilityClient(false) ? 'granted' : 'denied'
    } catch {
      return 'unknown'
    }
  }

  const screenStatus = (): SystemPermissionStatus => {
    if (deps.platform === 'darwin') {
      let osStatus: SystemPermissionStatus = 'unknown'
      try {
        osStatus = deps.getMediaAccessStatus('screen')
      } catch {
        osStatus = 'unknown'
      }
      // A successful capture proves access even before macOS reports the change.
      return osStatus === 'granted' ? 'granted' : (lastScreenResult ?? osStatus)
    }
    return lastScreenResult ?? 'unknown'
  }

  const microphoneDeniedMessage = (): string =>
    deps.platform === 'darwin'
      ? MICROPHONE_DENIED_MESSAGE_MAC
      : MICROPHONE_DENIED_MESSAGE

  const getStatus = async (): Promise<SystemPermissionSnapshot> => ({
    microphone: microphoneStatus(),
    accessibility: accessibilityStatus(),
    screen: screenStatus()
  })

  const requestMicrophone = async (): Promise<SystemPermissionRequestResult> => {
    if (deps.platform === 'darwin') {
      const current = microphoneStatus()
      if (current === 'denied') {
        await deps.openExternal(MICROPHONE_SETTINGS_URL)
        return {
          granted: false,
          status: await getStatus(),
          message: microphoneDeniedMessage()
        }
      }
      const granted = await deps.askForMediaAccess('microphone')
      return {
        granted,
        status: await getStatus(),
        ...(granted ? {} : { message: microphoneDeniedMessage() })
      }
    }

    if (deps.platform === 'win32') {
      const granted = microphoneStatus() === 'granted'
      if (!granted) {
        await deps.showMicrophoneDeniedDialog()
      }
      return {
        granted,
        status: await getStatus(),
        ...(granted ? {} : { message: microphoneDeniedMessage() })
      }
    }

    return { granted: true, status: await getStatus() }
  }

  const requestAccessibility = async (): Promise<SystemPermissionRequestResult> => {
    if (deps.platform === 'darwin' && accessibilityStatus() !== 'granted') {
      await deps.openExternal(ACCESSIBILITY_SETTINGS_URL)
      return {
        granted: false,
        status: await getStatus(),
        message: ACCESSIBILITY_DENIED_MESSAGE
      }
    }
    return { granted: true, status: await getStatus() }
  }

  const requestScreen = async (): Promise<SystemPermissionRequestResult> => {
    let granted = false
    try {
      granted = await deps.captureScreen()
    } catch {
      granted = false
    }
    lastScreenResult = granted ? 'granted' : 'denied'

    if (!granted && deps.platform === 'darwin') {
      await deps.openExternal(SCREEN_RECORDING_SETTINGS_URL)
    }

    return {
      granted,
      status: await getStatus(),
      ...(granted ? {} : { message: SCREEN_CAPTURE_FAILED_MESSAGE })
    }
  }

  return {
    getStatus,
    requestMicrophone,
    requestAccessibility,
    requestScreen
  }
}

export function registerSystemPermissionIpc(
  ipcMain: IpcMainLike,
  service: SystemPermissionService
): void {
  ipcMain.handle(IPC.permissionsGetStatus, () => service.getStatus())
  ipcMain.handle(IPC.permissionsRequestMicrophone, () => service.requestMicrophone())
  ipcMain.handle(IPC.permissionsRequestAccessibility, () => service.requestAccessibility())
  ipcMain.handle(IPC.permissionsRequestScreen, () => service.requestScreen())
}
