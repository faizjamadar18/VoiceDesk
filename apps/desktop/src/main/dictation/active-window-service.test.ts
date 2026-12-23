import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getAppPath: () => '',
    getFileIcon: vi.fn()
  }
}))

import { app } from 'electron'
import { ActiveWindowService } from './active-window-service'

describe('ActiveWindowService', () => {
  it('preserves raw appName icon cache while allowing browser-hostname appName icon lookup', () => {
    const service = new ActiveWindowService()

    service.handleLine(
      JSON.stringify({
        appName: 'Google Chrome',
        title: 'Pull Request · GitHub',
        url: 'https://github.com/org/repo',
        iconBase64: 'chromeIconBase64',
        processPath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
      })
    )

    const active = service.getActiveWindow()
    expect(active?.appName).toBe('github.com')
    expect(active?.processName).toBe('Google Chrome')
    expect(active?.icon).toBe('data:image/png;base64,chromeIconBase64')

    expect(service.getCachedAppIcon('Google Chrome')).toBe('data:image/png;base64,chromeIconBase64')
    expect(service.getCachedAppIcon('github.com')).toBe('data:image/png;base64,chromeIconBase64')

    // Subsequent browser tab without iconBase64 still resolves icon from raw app cache and exposes it by hostname
    service.handleLine(
      JSON.stringify({
        appName: 'Google Chrome',
        title: 'Inbox',
        url: 'https://mail.google.com/mail/u/0/'
      })
    )

    expect(service.getActiveWindow()?.appName).toBe('mail.google.com')
    expect(service.getActiveWindow()?.icon).toBe('data:image/png;base64,chromeIconBase64')
    expect(service.getCachedAppIcon('mail.google.com')).toBe('data:image/png;base64,chromeIconBase64')
  })

  it('populates both raw and browser-hostname cache entries when extractFileIconFallback completes', async () => {
    const service = new ActiveWindowService()

    service.handleLine(
      JSON.stringify({
        appName: 'Microsoft Edge',
        title: 'Linear',
        url: 'https://linear.app/team'
      })
    )

    const icon = await service.extractFileIconFallback(
      'Microsoft Edge',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      async () => ({ toDataURL: () => 'data:image/png;base64,edgeFallback' }),
      'linear.app'
    )

    expect(icon).toBe('data:image/png;base64,edgeFallback')
    expect(service.getCachedAppIcon('Microsoft Edge')).toBe('data:image/png;base64,edgeFallback')
    expect(service.getCachedAppIcon('linear.app')).toBe('data:image/png;base64,edgeFallback')
    expect(service.getActiveWindow()?.icon).toBe('data:image/png;base64,edgeFallback')
  })

  it('ignores VoiceDesk, Kestrel, Electron, and VoiceOS own windows', () => {
    const service = new ActiveWindowService()

    service.handleLine(JSON.stringify({ appName: 'Slack', iconBase64: 'slackIcon' }))
    service.handleLine(JSON.stringify({ appName: 'VoiceDesk', iconBase64: 'vdIcon' }))
    service.handleLine(JSON.stringify({ appName: 'Kestrel', iconBase64: 'kIcon' }))
    service.handleLine(JSON.stringify({ appName: 'Electron', iconBase64: 'eIcon' }))
    service.handleLine(JSON.stringify({ appName: 'VoiceOS', iconBase64: 'vosIcon' }))
    service.handleLine(JSON.stringify({ appName: 'VoiceOS Dev', iconBase64: 'vosdIcon' }))

    expect(service.getActiveWindow()?.appName).toBe('Slack')
  })

  it('does not overwrite a newer active window icon when an earlier fallback resolves late', async () => {
    const service = new ActiveWindowService()

    service.handleLine(
      JSON.stringify({
        appName: 'Microsoft Edge',
        url: 'https://linear.app/team'
      })
    )
    service.handleLine(
      JSON.stringify({
        appName: 'Slack',
        iconBase64: 'slackIcon'
      })
    )

    const fallbackIcon = await service.extractFileIconFallback(
      'Microsoft Edge',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      async () => ({ toDataURL: () => 'data:image/png;base64,edgeFallback' }),
      'linear.app'
    )

    expect(fallbackIcon).toBe('data:image/png;base64,edgeFallback')
    expect(service.getActiveWindow()?.appName).toBe('Slack')
    expect(service.getActiveWindow()?.icon).toBe('data:image/png;base64,slackIcon')
    expect(service.getCachedAppIcon('linear.app')).toBe('data:image/png;base64,edgeFallback')
  })

  it('copies bundleId onto WindowInfo when present and defaults to null when missing', () => {
    const service = new ActiveWindowService()

    service.handleLine(
      JSON.stringify({
        appName: 'Terminal',
        title: 'zsh',
        bundleId: 'com.apple.Terminal'
      })
    )
    expect(service.getActiveWindow()?.bundleId).toBe('com.apple.Terminal')

    service.handleLine(
      JSON.stringify({
        appName: 'Notepad',
        title: 'Untitled'
      })
    )
    expect(service.getActiveWindow()?.bundleId).toBeNull()
  })

  it('notifies subscribers when extractFileIconFallback resolves for the still-current active window', async () => {
    const service = new ActiveWindowService()
    const subscriber = vi.fn()
    service.subscribe(subscriber)

    service.handleLine(
      JSON.stringify({
        appName: 'Microsoft Edge',
        title: 'Linear',
        url: 'https://linear.app/team'
      })
    )
    expect(subscriber).toHaveBeenCalledTimes(1)
    expect(subscriber.mock.calls[0][0].icon).toBeUndefined()

    const icon = await service.extractFileIconFallback(
      'Microsoft Edge',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      async () => ({ toDataURL: () => 'data:image/png;base64,edgeFallback' }),
      'linear.app'
    )

    expect(icon).toBe('data:image/png;base64,edgeFallback')
    expect(subscriber).toHaveBeenCalledTimes(2)
    expect(subscriber.mock.calls[1][0].appName).toBe('linear.app')
    expect(subscriber.mock.calls[1][0].icon).toBe('data:image/png;base64,edgeFallback')
  })

  it('does not notify subscribers when active window changes before extractFileIconFallback resolves', async () => {
    const service = new ActiveWindowService()
    const subscriber = vi.fn()
    service.subscribe(subscriber)

    service.handleLine(
      JSON.stringify({
        appName: 'Microsoft Edge',
        url: 'https://linear.app/team'
      })
    )
    let resolveIcon!: (img: { toDataURL: () => string }) => void
    const pendingIcon = new Promise<{ toDataURL: () => string }>((resolve) => {
      resolveIcon = resolve
    })
    const fallbackPromise = service.extractFileIconFallback(
      'Microsoft Edge',
      'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
      () => pendingIcon,
      'linear.app'
    )

    service.handleLine(JSON.stringify({ appName: 'Slack', iconBase64: 'slackIcon' }))
    expect(subscriber).toHaveBeenCalledTimes(2)

    resolveIcon({ toDataURL: () => 'data:image/png;base64,edgeLate' })
    await fallbackPromise

    expect(subscriber).toHaveBeenCalledTimes(2)
    expect(service.getActiveWindow()?.appName).toBe('Slack')
    expect(service.getActiveWindow()?.icon).toBe('data:image/png;base64,slackIcon')
  })

  it('queryActiveWindowOnce extracts fallback icon when iconBase64 is absent and processPath is present', async () => {
    const getFileIconMock = vi.mocked(app.getFileIcon)
    getFileIconMock.mockResolvedValueOnce({
      toDataURL: () => 'data:image/png;base64,onceFallback'
    } as Awaited<ReturnType<typeof app.getFileIcon>>)

    const service = new ActiveWindowService({
      findBinary: () => 'C:\\fake\\active-window-listener.exe',
      execFile: ((
        _file: string,
        _options: unknown,
        cb: (err: Error | null, stdout: string, stderr: string) => void
      ) => {
        cb(
          null,
          JSON.stringify({
            appName: 'Notepad',
            title: 'Untitled',
            processPath: 'C:\\Windows\\notepad.exe'
          }),
          ''
        )
        return {} as never
      }) as never
    })
    const subscriber = vi.fn()
    service.subscribe(subscriber)

    const result = await service.queryActiveWindowOnce()
    expect(getFileIconMock).toHaveBeenCalledWith('C:\\Windows\\notepad.exe', { size: 'normal' })
    expect(result?.appName).toBe('Notepad')
    expect(result?.icon).toBe('data:image/png;base64,onceFallback')
    expect(service.getActiveWindow()?.icon).toBe('data:image/png;base64,onceFallback')
    expect(service.getCachedAppIcon('Notepad')).toBe('data:image/png;base64,onceFallback')
    expect(subscriber).toHaveBeenCalledTimes(1)
    expect(subscriber.mock.calls[0][0].icon).toBe('data:image/png;base64,onceFallback')
  })
})
