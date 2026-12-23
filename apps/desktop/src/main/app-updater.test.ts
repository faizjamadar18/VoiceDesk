import { EventEmitter } from 'node:events'
import { expect, it, vi } from 'vitest'
import { AppUpdater } from './app-updater'

function setup() {
  const provider = Object.assign(new EventEmitter(), {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    checkForUpdates: vi.fn(async () => ({})),
    downloadUpdate: vi.fn(async () => []),
    quitAndInstall: vi.fn()
  })
  const beforeInstall = vi.fn()
  const notify = vi.fn()
  const controller = new AppUpdater(provider, notify, beforeInstall)
  return { controller, provider, notify, beforeInstall }
}

it('checks automatically but waits for separate download and restart actions', async () => {
  const { controller, provider, notify, beforeInstall } = setup()
  expect(provider.autoDownload).toBe(false)
  expect(provider.autoInstallOnAppQuit).toBe(false)
  await controller.check()
  provider.emit('update-available')
  expect(controller.state.phase).toBe('available')
  expect(provider.downloadUpdate).not.toHaveBeenCalled()
  await controller.download()
  provider.emit('download-progress', { percent: 42 })
  expect(notify).toHaveBeenLastCalledWith({ phase: 'downloading', percent: 42 })
  controller.install()
  expect(provider.quitAndInstall).not.toHaveBeenCalled()
  provider.emit('update-downloaded')
  expect(controller.state.phase).toBe('ready')
  controller.install()
  expect(beforeInstall).toHaveBeenCalledOnce()
  expect(provider.quitAndInstall).toHaveBeenCalledWith(true, true)
})

it('allows retry after a missing feed and a failed transfer while ignoring duplicate requests', async () => {
  const { controller, provider } = setup()
  provider.checkForUpdates.mockRejectedValueOnce(new Error('latest.yml missing'))
  await controller.check()
  expect(controller.state.phase).toBe('check-error')
  await Promise.all([controller.check(), controller.check()])
  expect(provider.checkForUpdates).toHaveBeenCalledTimes(2)
  provider.emit('update-available')
  await Promise.all([controller.download(), controller.download()])
  expect(provider.downloadUpdate).toHaveBeenCalledOnce()
  provider.emit('error', new Error('transfer failed'))
  expect(controller.state.phase).toBe('download-error')
  await controller.download()
  provider.emit('update-downloaded')
  provider.emit('download-progress', { percent: 98 })
  expect(controller.state.phase).toBe('ready')
  controller.install()
  controller.install()
  expect(provider.quitAndInstall).toHaveBeenCalledOnce()
})
