import { expect, it, vi } from 'vitest'
import { LocalSetup } from './local-setup'

it('starts Kokoro immediately and waits for it after speech recognition is ready', async () => {
  const setup = new LocalSetup()
  let finishKokoro!: () => void
  const kokoro = new Promise<void>((resolve) => {
    finishKokoro = resolve
  })
  const ensureKokoro = vi.fn(() => kokoro)
  const ready = vi.fn()
  const error = vi.fn()

  const pending = setup.start(ensureKokoro, ready, error)
  expect(ensureKokoro).toHaveBeenCalledOnce()
  setup.speechReady()
  expect(ready).not.toHaveBeenCalled()
  finishKokoro()
  await pending
  expect(ready).toHaveBeenCalledOnce()
  expect(error).not.toHaveBeenCalled()
})

it('waits for speech when Kokoro finishes first and advances only once', async () => {
  const setup = new LocalSetup()
  const ready = vi.fn()
  setup.speechReady()
  await setup.start(() => Promise.resolve(), ready, vi.fn())
  expect(ready).not.toHaveBeenCalled()
  setup.speechReady()
  setup.speechReady()
  expect(ready).toHaveBeenCalledOnce()
})

it('ignores completion after cancelling and late errors from a superseded attempt', async () => {
  const setup = new LocalSetup()
  const ready = vi.fn()
  const error = vi.fn()
  const cancelled = setup.start(() => Promise.resolve(), ready, error)
  setup.speechReady()
  setup.cancel()
  await cancelled
  expect(ready).not.toHaveBeenCalled()

  const stale = setup.start(() => Promise.reject(new Error('Stale failure')), ready, error)
  const retry = setup.start(() => Promise.resolve(), ready, error)
  setup.speechReady()
  await Promise.all([stale, retry])
  expect(error).not.toHaveBeenCalled()
  expect(ready).toHaveBeenCalledOnce()
})

it('reports a Kokoro failure, ignores late speech completion and allows retry', async () => {
  const setup = new LocalSetup()
  const ready = vi.fn()
  const error = vi.fn()
  const failure = new Error('Download failed')
  await setup.start(() => Promise.reject(failure), ready, error)
  setup.speechReady()
  expect(error).toHaveBeenCalledWith(failure)
  expect(ready).not.toHaveBeenCalled()
  await setup.start(() => Promise.resolve(), ready, error)
  expect(ready).not.toHaveBeenCalled()
  setup.speechReady()
  expect(ready).toHaveBeenCalledOnce()
})
