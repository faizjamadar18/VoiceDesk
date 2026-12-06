import { describe, expect, it, vi } from 'vitest'
import type { SystemPermissionSnapshot } from '../shared/types'
import type {
  SystemPermissionDeps,
  SystemPermissionPlatform
} from './system-permissions'
import { createSystemPermissionService } from './system-permissions'

type Status = SystemPermissionSnapshot[keyof SystemPermissionSnapshot]

function createDeps(options: {
  platform?: SystemPermissionPlatform
  microphone?: Status
  accessibility?: Status
  screen?: Status
  captureScreen?: boolean
} = {}): {
  deps: SystemPermissionDeps
  openExternal: ReturnType<typeof vi.fn>
  askForMediaAccess: ReturnType<typeof vi.fn>
  showMicrophoneDeniedDialog: ReturnType<typeof vi.fn>
  captureScreen: ReturnType<typeof vi.fn>
} {
  let microphone = options.microphone ?? 'denied'
  const openExternal = vi.fn(async () => undefined)
  const askForMediaAccess = vi.fn(async () => {
    microphone = 'granted'
    return true
  })
  const showMicrophoneDeniedDialog = vi.fn(async () => undefined)
  const captureScreen = vi.fn(async () => options.captureScreen ?? true)

  return {
    deps: {
      platform: options.platform ?? 'win32',
      getMediaAccessStatus: (kind) =>
        kind === 'microphone' ? microphone : (options.screen ?? 'unknown'),
      isTrustedAccessibilityClient: () => (options.accessibility ?? 'granted') === 'granted',
      askForMediaAccess,
      openExternal,
      captureScreen,
      showMicrophoneDeniedDialog
    },
    openExternal,
    askForMediaAccess,
    showMicrophoneDeniedDialog,
    captureScreen
  }
}

describe('system permissions', () => {
  it('reports Windows microphone, accessibility, and unverified screen status', async () => {
    const { deps } = createDeps({ platform: 'win32', microphone: 'denied' })
    const service = createSystemPermissionService(deps)

    await expect(service.getStatus()).resolves.toEqual({
      microphone: 'denied',
      accessibility: 'granted',
      screen: 'unknown'
    })
  })

  it('shows the Windows microphone settings dialog when access is denied', async () => {
    const { deps, showMicrophoneDeniedDialog } = createDeps({
      platform: 'win32',
      microphone: 'denied'
    })
    const service = createSystemPermissionService(deps)

    const result = await service.requestMicrophone()

    expect(result.granted).toBe(false)
    expect(result.message).toContain('Windows Settings')
    expect(showMicrophoneDeniedDialog).toHaveBeenCalledOnce()
  })

  it('asks macOS for microphone access and returns the updated status', async () => {
    const { deps, askForMediaAccess } = createDeps({
      platform: 'darwin',
      microphone: 'not-determined'
    })
    const service = createSystemPermissionService(deps)

    const result = await service.requestMicrophone()

    expect(askForMediaAccess).toHaveBeenCalledWith('microphone')
    expect(result.granted).toBe(true)
    expect(result.status.microphone).toBe('granted')
  })

  it('opens macOS microphone settings instead of asking again after a denial', async () => {
    const { deps, askForMediaAccess, openExternal } = createDeps({
      platform: 'darwin',
      microphone: 'denied'
    })
    const service = createSystemPermissionService(deps)

    const result = await service.requestMicrophone()

    expect(result.granted).toBe(false)
    expect(askForMediaAccess).not.toHaveBeenCalled()
    expect(openExternal).toHaveBeenCalledWith(
      'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
    )
  })

  it('marks the screen permission as granted after a real capture succeeds', async () => {
    const { deps, captureScreen } = createDeps({ captureScreen: true })
    const service = createSystemPermissionService(deps)

    const result = await service.requestScreen()

    expect(captureScreen).toHaveBeenCalledOnce()
    expect(result.granted).toBe(true)
    expect(result.status.screen).toBe('granted')
    await expect(service.getStatus()).resolves.toMatchObject({ screen: 'granted' })
  })

  it('keeps the screen permission denied when capture fails', async () => {
    const { deps } = createDeps({ captureScreen: false })
    const service = createSystemPermissionService(deps)

    const result = await service.requestScreen()

    expect(result.granted).toBe(false)
    expect(result.message).toContain('Screen capture')
    expect(result.status.screen).toBe('denied')
  })
})
