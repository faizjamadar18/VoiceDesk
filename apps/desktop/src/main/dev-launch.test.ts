import { describe, expect, it, vi } from 'vitest'
import {
  applyLoginItemSettings,
  syncLoginItemWithSettings,
  type LoginItemContext,
  type LoginItemSetOptions
} from './startup-tray'

const development: LoginItemContext = {
  platform: 'win32',
  isPackaged: false,
  execPath: 'C:/workspace/apps/desktop/node_modules/electron/dist/electron.exe',
  entryArg: 'C:/workspace/apps/desktop'
}

function loginAdapter(openAtLogin: boolean) {
  return {
    getLoginItemSettings: vi.fn(() => ({ openAtLogin })),
    setLoginItemSettings: vi.fn<(options: LoginItemSetOptions) => void>()
  }
}

describe('desktop launch at login', () => {
  it('ignores saved launch preferences during development', () => {
    const app = loginAdapter(false)
    syncLoginItemWithSettings(app, true, development)
    expect(app.setLoginItemSettings).not.toHaveBeenCalled()
  })

  it('does not register the development executable on a direct enable request', () => {
    const app = loginAdapter(false)
    applyLoginItemSettings(app, true, development)
    expect(app.setLoginItemSettings).not.toHaveBeenCalled()
  })

  it('removes a matching old development login entry on startup', () => {
    const app = loginAdapter(true)
    syncLoginItemWithSettings(app, true, development)
    expect(app.setLoginItemSettings).toHaveBeenCalledWith(
      expect.objectContaining({ openAtLogin: false, path: development.execPath })
    )
  })

  it('still registers a packaged app when enabled', () => {
    const app = loginAdapter(false)
    syncLoginItemWithSettings(app, true, {
      platform: 'win32',
      isPackaged: true,
      execPath: 'C:/Apps/VoiceDesk.exe'
    })
    expect(app.setLoginItemSettings).toHaveBeenCalledWith(
      expect.objectContaining({ openAtLogin: true })
    )
  })
})
