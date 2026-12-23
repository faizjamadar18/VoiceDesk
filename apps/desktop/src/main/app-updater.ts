import type { UpdateState } from '../shared/update'

interface UpdateProvider {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(silent: boolean, forceRunAfter: boolean): void
  on(event: 'update-available', listener: () => void): unknown
  on(event: 'update-not-available', listener: () => void): unknown
  on(event: 'update-downloaded', listener: () => void): unknown
  on(event: 'error', listener: () => void): unknown
  on(event: 'download-progress', listener: (progress: { percent: number }) => void): unknown
}

export class AppUpdater {
  state: UpdateState = { phase: 'idle' }
  private installing = false

  constructor(
    private readonly provider: UpdateProvider,
    private readonly notify: (state: UpdateState) => void,
    private readonly beforeInstall: () => void
  ) {
    provider.autoDownload = false
    provider.autoInstallOnAppQuit = false
    provider.on('update-available', () => {
      if (this.state.phase === 'checking') this.set({ phase: 'available' })
    })
    provider.on('update-not-available', () => {
      if (this.state.phase === 'checking') this.set({ phase: 'current' })
    })
    provider.on('download-progress', ({ percent }) => {
      if (this.state.phase !== 'downloading' || !Number.isFinite(percent)) return
      this.set({ phase: 'downloading', percent: Math.max(0, Math.min(100, Math.floor(percent))) })
    })
    provider.on('update-downloaded', () => {
      if (this.state.phase === 'downloading') this.set({ phase: 'ready' })
    })
    provider.on('error', () => {
      if (this.state.phase === 'checking') this.set({ phase: 'check-error' })
      else if (this.state.phase === 'downloading') this.set({ phase: 'download-error' })
      else if (this.installing) this.installing = false
    })
  }

  private set(state: UpdateState): void {
    this.state = state
    this.notify(state)
  }

  async check(): Promise<void> {
    if (!['idle', 'current', 'check-error'].includes(this.state.phase)) return
    this.set({ phase: 'checking' })
    try {
      await this.provider.checkForUpdates()
    } catch {
      // A provider can both emit an error and reject the same operation.
      if (this.state.phase === 'checking') this.set({ phase: 'check-error' })
    }
  }

  async download(): Promise<void> {
    if (!['available', 'download-error'].includes(this.state.phase)) return
    this.set({ phase: 'downloading' })
    try {
      await this.provider.downloadUpdate()
    } catch {
      if (this.state.phase === 'downloading') this.set({ phase: 'download-error' })
    }
  }

  install(): void {
    if (this.state.phase !== 'ready' || this.installing) return
    this.installing = true
    try {
      this.beforeInstall()
      this.provider.quitAndInstall(true, true)
    } catch (error) {
      this.installing = false
      throw error
    }
  }
}
