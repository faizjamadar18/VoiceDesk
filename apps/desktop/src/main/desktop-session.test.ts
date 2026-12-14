import { afterEach, describe, expect, it, vi } from 'vitest'
import { shouldStartDesktop, watchDesktopParent } from './desktop-session'

describe('desktop command lifetime', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
  })

  it('requires the dev server for an unpackaged app and leaves packaged launches alone', () => {
    expect(shouldStartDesktop(false, undefined)).toBe(false)
    expect(shouldStartDesktop(false, '')).toBe(false)
    expect(shouldStartDesktop(false, 'http://localhost:5173')).toBe(true)
    expect(shouldStartDesktop(true, undefined)).toBe(true)
  })

  it('keeps running with the desktop command and quits once when the command disappears', () => {
    vi.useFakeTimers()
    const probe = vi.spyOn(process, 'kill').mockReturnValue(true)
    const quit = vi.fn()
    const stop = watchDesktopParent(12345, quit)
    vi.advanceTimersByTime(5000)
    expect(probe).toHaveBeenCalledWith(12345, 0)
    expect(quit).not.toHaveBeenCalled()
    probe.mockImplementation(() => {
      throw Object.assign(new Error('Parent exited'), { code: 'ESRCH' })
    })
    vi.advanceTimersByTime(10000)
    expect(quit).toHaveBeenCalledTimes(1)
    stop()
  })

  it('stops checking the parent when the app closes normally', () => {
    vi.useFakeTimers()
    const probe = vi.spyOn(process, 'kill').mockReturnValue(true)
    const stop = watchDesktopParent(12345, vi.fn())
    stop()
    probe.mockClear()
    vi.advanceTimersByTime(5000)
    expect(probe).not.toHaveBeenCalled()
  })
})
