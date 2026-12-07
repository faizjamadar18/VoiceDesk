import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_DUCK_GRACE_AFTER_TURN_MS,
  AGENT_DUCK_IDLE_AFTER_SPEECH_MS,
  AGENT_DUCK_MAX_HOLD_MS,
  DUCK_LEVEL,
  MAC_OSASCRIPT_TIMEOUT_MS,
  MIN_DUCKED_MS,
  MediaDuckController,
  WIN_DUCK_TIMEOUT_MS,
  findAudioDuckBinary,
  type ExecFileCallback,
  type ExecFileLike,
  type ExecFileOptions
} from './media-duck'

interface RecordedExecCall {
  file: string
  args: string[]
  options: ExecFileOptions
}

function createFakeExecFile(
  handler: (
    file: string,
    args: string[],
    options: ExecFileOptions,
    callback: ExecFileCallback
  ) => void
): { execFile: ExecFileLike; calls: RecordedExecCall[] } {
  const calls: RecordedExecCall[] = []
  const execFile: ExecFileLike = (file, args, options, callback) => {
    const callArgs = [...args]
    calls.push({ file, args: callArgs, options })
    handler(file, callArgs, options, callback)
  }
  return { execFile, calls }
}

async function flushMicrotasks(turns = 6): Promise<void> {
  for (let i = 0; i < turns; i += 1) {
    await Promise.resolve()
  }
}

describe('media-duck constants and binary resolution', () => {
  it('exports the VoiceOS timing and volume constants', () => {
    expect(DUCK_LEVEL).toBe(0.2)
    expect(MIN_DUCKED_MS).toBe(450)
    expect(WIN_DUCK_TIMEOUT_MS).toBe(5000)
    expect(MAC_OSASCRIPT_TIMEOUT_MS).toBe(1000)
    expect(AGENT_DUCK_IDLE_AFTER_SPEECH_MS).toBe(1200)
    expect(AGENT_DUCK_GRACE_AFTER_TURN_MS).toBe(1500)
    expect(AGENT_DUCK_MAX_HOLD_MS).toBe(15_000)
  })

  it('findAudioDuckBinary returns null outside win32 and resolves audio-duck.exe on win32', () => {
    expect(findAudioDuckBinary({ platform: 'darwin' })).toBeNull()
    expect(findAudioDuckBinary({ platform: 'linux' })).toBeNull()

    const expectedFromResources = join('C:\\VoiceDesk\\resources', 'binaries', 'audio-duck.exe')
    expect(
      findAudioDuckBinary({
        platform: 'win32',
        resourcesPath: 'C:\\VoiceDesk\\resources',
        existsSync: (p) => p === expectedFromResources
      })
    ).toBe(expectedFromResources)

    const realPath = findAudioDuckBinary({ platform: 'win32' })
    expect(realPath).not.toBeNull()
    expect(existsSync(realPath!)).toBe(true)
  })
})

describe('MediaDuckController win32 backend', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('ducks other sessions on start, parses pid|vol stdout, and restores after 450ms MIN_DUCKED_MS deferral', async () => {
    const { execFile, calls } = createFakeExecFile((_file, args, _opts, cb) => {
      if (args[0] === 'duck') {
        cb(null, '101|0.8\r\ninvalid-line\r\n0|0.5\r\n202|0.5\r\n303|bad\r\n', '')
      } else {
        cb(null, '', '')
      }
    })

    const controller = new MediaDuckController({
      platform: 'win32',
      getEnabled: () => true,
      execFile,
      findBinary: () => 'C:\\bin\\audio-duck.exe',
      ownExePath: 'C:\\app\\VoiceDesk.exe'
    })

    expect(controller.duckIsolatesOwnAudio()).toBe(true)

    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()

    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual({
      file: 'C:\\bin\\audio-duck.exe',
      args: ['duck', '0.2', 'C:\\app\\VoiceDesk.exe'],
      options: { encoding: 'utf8', timeout: 5000, windowsHide: true }
    })
    expect(controller.hasCapturedSessions()).toBe(true)

    vi.advanceTimersByTime(100)
    controller.onRecordingStop({ mode: 'dictation' })
    await flushMicrotasks()

    // Only 100ms elapsed (< 450ms), so restore must be deferred for 350ms.
    expect(calls).toHaveLength(1)
    expect(controller.hasCapturedSessions()).toBe(true)

    vi.advanceTimersByTime(349)
    await flushMicrotasks()
    expect(calls).toHaveLength(1)

    vi.advanceTimersByTime(1)
    await flushMicrotasks()

    expect(calls).toHaveLength(2)
    expect(calls[1]).toEqual({
      file: 'C:\\bin\\audio-duck.exe',
      args: ['restore', '101:0.8,202:0.5'],
      options: { encoding: 'utf8', timeout: 5000, windowsHide: true }
    })
    expect(controller.hasCapturedSessions()).toBe(false)
    expect(controller.isActive()).toBe(false)
  })

  it('restores immediately without timer delay when >= 450ms elapsed', async () => {
    const { execFile, calls } = createFakeExecFile((_file, args, _opts, cb) => {
      cb(null, args[0] === 'duck' ? '42|0.9\n' : '', '')
    })

    const controller = new MediaDuckController({
      platform: 'win32',
      getEnabled: () => true,
      execFile,
      findBinary: () => 'C:\\bin\\audio-duck.exe',
      ownExePath: 'C:\\app\\VoiceDesk.exe'
    })

    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    vi.advanceTimersByTime(450)

    controller.onRecordingStop({ mode: 'dictation' })
    await flushMicrotasks()

    expect(calls).toHaveLength(2)
    expect(calls[1].args).toEqual(['restore', '42:0.9'])
  })

  it('cancels pending restore timer without re-ducking if recording restarts within 450ms', async () => {
    const { execFile, calls } = createFakeExecFile((_file, args, _opts, cb) => {
      cb(null, args[0] === 'duck' ? '77|0.75\n' : '', '')
    })

    const controller = new MediaDuckController({
      platform: 'win32',
      getEnabled: () => true,
      execFile,
      findBinary: () => 'C:\\bin\\audio-duck.exe',
      ownExePath: 'C:\\app\\VoiceDesk.exe'
    })

    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    vi.advanceTimersByTime(100)
    controller.onRecordingStop({ mode: 'dictation' })

    vi.advanceTimersByTime(100)
    controller.onRecordingStart({ mode: 'dictation' })
    vi.advanceTimersByTime(300)
    await flushMicrotasks()

    // Timer was cancelled and duck was NOT called a second time.
    expect(calls).toHaveLength(1)
    expect(controller.hasCapturedSessions()).toBe(true)

    controller.onRecordingStop({ mode: 'dictation' })
    await flushMicrotasks()
    expect(calls).toHaveLength(2)
    expect(calls[1].args).toEqual(['restore', '77:0.75'])
  })

  it('serializes duck and restore via opChain even when restore occurs before duck finishes', async () => {
    const callbacks: Array<ExecFileCallback> = []
    const calls: string[][] = []
    const execFile: ExecFileLike = (_file, args, _opts, cb) => {
      calls.push([...args])
      callbacks.push(cb)
    }

    const controller = new MediaDuckController({
      platform: 'win32',
      getEnabled: () => true,
      execFile,
      findBinary: () => 'C:\\bin\\audio-duck.exe',
      ownExePath: 'C:\\app\\VoiceDesk.exe'
    })

    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    expect(calls).toEqual([['duck', '0.2', 'C:\\app\\VoiceDesk.exe']])

    vi.advanceTimersByTime(500)
    controller.onRecordingStop({ mode: 'dictation' })
    await flushMicrotasks()

    // Restore must wait in opChain until the in-flight duck invokes its callback.
    expect(calls).toHaveLength(1)

    callbacks[0](null, '55|0.6\n', '')
    await flushMicrotasks()

    expect(calls).toEqual([
      ['duck', '0.2', 'C:\\app\\VoiceDesk.exe'],
      ['restore', '55:0.6']
    ])

    callbacks[1](null, '', '')
    await flushMicrotasks()
    expect(controller.hasCapturedSessions()).toBe(false)
  })

  it('still restores on stop and cancel even if muteWhenDictating is toggled off mid-recording', async () => {
    let enabled = true
    const { execFile, calls } = createFakeExecFile((_file, args, _opts, cb) => {
      cb(null, args[0] === 'duck' ? '12|1.0\n' : '', '')
    })

    const controller = new MediaDuckController({
      platform: 'win32',
      getEnabled: () => enabled,
      execFile,
      findBinary: () => 'C:\\bin\\audio-duck.exe',
      ownExePath: 'C:\\app\\VoiceDesk.exe'
    })

    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    enabled = false
    vi.advanceTimersByTime(500)

    controller.onRecordingStop({ mode: 'dictation' })
    await flushMicrotasks()
    expect(calls).toHaveLength(2)
    expect(calls[1].args).toEqual(['restore', '12:1'])

    // Subsequent start when disabled is a no-op.
    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    expect(calls).toHaveLength(2)

    // Re-enable, start, toggle off mid-recording, then cancel -> still restores.
    enabled = true
    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    enabled = false
    vi.advanceTimersByTime(500)
    controller.onRecordingCancel()
    await flushMicrotasks()
    expect(calls).toHaveLength(4)
    expect(calls[3].args).toEqual(['restore', '12:1'])
  })
})

describe('MediaDuckController darwin backend', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('snapshots baseline, ducks to rounded 0.2 volume, and restores after MIN_DUCKED_MS', async () => {
    let currentVol = 63
    let currentMuted = false
    const { execFile, calls } = createFakeExecFile((file, args, opts, cb) => {
      expect(file).toBe('osascript')
      expect(opts.timeout).toBe(1000)
      const script = args[1] ?? ''
      if (script.startsWith('output volume')) {
        cb(null, `${currentVol}\n`, '')
      } else if (script.startsWith('output muted')) {
        cb(null, `${currentMuted}\n`, '')
      } else if (script.startsWith('set volume output volume ')) {
        currentVol = Number(script.replace('set volume output volume ', ''))
        cb(null, '', '')
      } else {
        cb(new Error(`Unexpected script: ${script}`), '', '')
      }
    })

    const controller = new MediaDuckController({
      platform: 'darwin',
      getEnabled: () => true,
      execFile
    })

    expect(controller.duckIsolatesOwnAudio()).toBe(false)

    await controller.snapshotVolume()
    expect(calls.length).toBe(2)

    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    expect(currentVol).toBe(Math.round(63 * 0.2))

    vi.advanceTimersByTime(100)
    controller.onRecordingStop({ mode: 'dictation' })
    await flushMicrotasks()
    expect(currentVol).toBe(13)

    vi.advanceTimersByTime(350)
    await flushMicrotasks()
    expect(currentVol).toBe(63)
  })

  it('aborts duck and restore when macOS audio is muted or volume is 0', async () => {
    let currentVol = 50
    let currentMuted = true
    const setCalls: number[] = []
    const { execFile } = createFakeExecFile((_file, args, _opts, cb) => {
      const script = args[1] ?? ''
      if (script.startsWith('output volume')) {
        cb(null, `${currentVol}\n`, '')
      } else if (script.startsWith('output muted')) {
        cb(null, `${currentMuted}\n`, '')
      } else if (script.startsWith('set volume output volume ')) {
        setCalls.push(Number(script.replace('set volume output volume ', '')))
        cb(null, '', '')
      }
    })

    const controller = new MediaDuckController({
      platform: 'darwin',
      getEnabled: () => true,
      execFile
    })

    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    vi.advanceTimersByTime(500)
    controller.onRecordingStop({ mode: 'dictation' })
    await flushMicrotasks()
    expect(setCalls).toEqual([])

    currentMuted = false
    currentVol = 0
    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    vi.advanceTimersByTime(500)
    controller.onRecordingStop({ mode: 'dictation' })
    await flushMicrotasks()
    expect(setCalls).toEqual([])
  })

  it('retries macOS setVolumeAsync up to 3 times on restore failure', async () => {
    let setRestoreAttempts = 0
    const { execFile } = createFakeExecFile((_file, args, _opts, cb) => {
      const script = args[1] ?? ''
      if (script.startsWith('output volume')) {
        cb(null, '80\n', '')
      } else if (script.startsWith('output muted')) {
        cb(null, 'false\n', '')
      } else if (script === 'set volume output volume 16') {
        cb(null, '', '')
      } else if (script === 'set volume output volume 80') {
        setRestoreAttempts += 1
        if (setRestoreAttempts < 3) {
          cb(new Error('transient osascript error'), '', '')
        } else {
          cb(null, '', '')
        }
      }
    })

    const controller = new MediaDuckController({
      platform: 'darwin',
      getEnabled: () => true,
      execFile
    })

    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    vi.advanceTimersByTime(500)
    controller.onRecordingStop({ mode: 'dictation' })
    await flushMicrotasks()

    expect(setRestoreAttempts).toBe(3)
    expect(controller.isActive()).toBe(false)
  })
})

describe('AgentMediaDuck lifecycle', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('holds on win32 after agent stop, extends while speaking, and restores 1200ms after speech ends', async () => {
    const { execFile, calls } = createFakeExecFile((_file, args, _opts, cb) => {
      cb(null, args[0] === 'duck' ? '88|0.7\n' : '', '')
    })

    const controller = new MediaDuckController({
      platform: 'win32',
      getEnabled: () => true,
      execFile,
      findBinary: () => 'C:\\bin\\audio-duck.exe',
      ownExePath: 'C:\\app\\VoiceDesk.exe'
    })

    controller.onRecordingStart({ mode: 'agent' })
    await flushMicrotasks()
    vi.advanceTimersByTime(600)

    controller.onRecordingStop({ mode: 'agent' })
    await flushMicrotasks()
    // Should NOT restore yet because win32 isolates own audio and arms AgentMediaDuck hold.
    expect(calls).toHaveLength(1)
    expect(controller.isHoldActive()).toBe(true)

    controller.onAgentTurnSettled()
    vi.advanceTimersByTime(500)
    // Agent begins speaking before 1500ms grace expires -> grace timer cancelled.
    controller.onAgentSpeakingChanged(true)
    vi.advanceTimersByTime(20_000)
    await flushMicrotasks()
    // Safety timer re-arms while speaking === true, so still held past 15s.
    expect(calls).toHaveLength(1)

    controller.onAgentSpeakingChanged(false)
    vi.advanceTimersByTime(1199)
    await flushMicrotasks()
    expect(calls).toHaveLength(1)

    vi.advanceTimersByTime(1)
    await flushMicrotasks()
    expect(calls).toHaveLength(2)
    expect(calls[1].args).toEqual(['restore', '88:0.7'])
    expect(controller.isHoldActive()).toBe(false)
  })

  it('restores 1500ms after turn settles when agent never speaks', async () => {
    const { execFile, calls } = createFakeExecFile((_file, args, _opts, cb) => {
      cb(null, args[0] === 'duck' ? '91|0.5\n' : '', '')
    })

    const controller = new MediaDuckController({
      platform: 'win32',
      getEnabled: () => true,
      execFile,
      findBinary: () => 'C:\\bin\\audio-duck.exe',
      ownExePath: 'C:\\app\\VoiceDesk.exe'
    })

    controller.onTypedAgentTurnStart()
    await flushMicrotasks()
    expect(calls).toHaveLength(1)

    vi.advanceTimersByTime(600)
    controller.onAgentTurnSettled()

    vi.advanceTimersByTime(1499)
    await flushMicrotasks()
    expect(calls).toHaveLength(1)

    vi.advanceTimersByTime(1)
    await flushMicrotasks()
    expect(calls).toHaveLength(2)
    expect(calls[1].args).toEqual(['restore', '91:0.5'])
    expect(controller.isActive()).toBe(false)
  })

  it('restores after 15000ms safety hold if turn neither settles nor speaks', async () => {
    const { execFile, calls } = createFakeExecFile((_file, args, _opts, cb) => {
      cb(null, args[0] === 'duck' ? '15|0.4\n' : '', '')
    })

    const controller = new MediaDuckController({
      platform: 'win32',
      getEnabled: () => true,
      execFile,
      findBinary: () => 'C:\\bin\\audio-duck.exe',
      ownExePath: 'C:\\app\\VoiceDesk.exe'
    })

    controller.onTypedAgentTurnStart()
    await flushMicrotasks()

    vi.advanceTimersByTime(14_999)
    await flushMicrotasks()
    expect(calls).toHaveLength(1)

    vi.advanceTimersByTime(1)
    await flushMicrotasks()
    expect(calls).toHaveLength(2)
    expect(calls[1].args).toEqual(['restore', '15:0.4'])
  })

  it('does not hold on darwin after agent recording stops or on typed agent turn', async () => {
    let currentVol = 50
    const { execFile } = createFakeExecFile((_file, args, _opts, cb) => {
      const script = args[1] ?? ''
      if (script.startsWith('output volume')) cb(null, `${currentVol}\n`, '')
      else if (script.startsWith('output muted')) cb(null, 'false\n', '')
      else if (script.startsWith('set volume output volume ')) {
        currentVol = Number(script.replace('set volume output volume ', ''))
        cb(null, '', '')
      }
    })

    const controller = new MediaDuckController({
      platform: 'darwin',
      getEnabled: () => true,
      execFile
    })

    controller.onRecordingStart({ mode: 'agent' })
    await flushMicrotasks()
    expect(currentVol).toBe(10)

    vi.advanceTimersByTime(500)
    controller.onRecordingStop({ mode: 'agent' })
    await flushMicrotasks()
    expect(currentVol).toBe(50)
    expect(controller.isHoldActive()).toBe(false)

    controller.onTypedAgentTurnStart()
    await flushMicrotasks()
    expect(currentVol).toBe(50)
    expect(controller.isHoldActive()).toBe(false)
  })

  it('restoreIfActive immediately cancels hold/deferral timers and returns a Promise that awaits restore', async () => {
    let resolveRestore!: () => void
    const { execFile, calls } = createFakeExecFile((_file, args, _opts, cb) => {
      if (args[0] === 'duck') {
        cb(null, '66|0.8\n', '')
      } else {
        resolveRestore = () => cb(null, '', '')
      }
    })

    const controller = new MediaDuckController({
      platform: 'win32',
      getEnabled: () => true,
      execFile,
      findBinary: () => 'C:\\bin\\audio-duck.exe',
      ownExePath: 'C:\\app\\VoiceDesk.exe'
    })

    controller.onRecordingStart({ mode: 'agent' })
    await flushMicrotasks()
    // Only 50ms elapsed (< 450ms MIN_DUCKED_MS), and stop arms 15s hold.
    vi.advanceTimersByTime(50)
    controller.onRecordingStop({ mode: 'agent' })
    await flushMicrotasks()

    let resolved = false
    const promise = controller.restoreIfActive('app quit').then(() => {
      resolved = true
    })
    await flushMicrotasks()

    expect(calls).toHaveLength(2)
    expect(calls[1].args).toEqual(['restore', '66:0.8'])
    expect(resolved).toBe(false)

    resolveRestore()
    await promise
    expect(resolved).toBe(true)
    expect(controller.isActive()).toBe(false)
    expect(controller.isHoldActive()).toBe(false)
    expect(controller.hasCapturedSessions()).toBe(false)
  })

  it('keeps isActive() true while an async restore is in flight and restoreIfActive awaits it', async () => {
    let finishRestore!: () => void
    const { execFile } = createFakeExecFile((_file, args, _opts, cb) => {
      if (args[0] === 'duck') {
        cb(null, '77|0.8\n', '')
      } else {
        finishRestore = () => cb(null, '', '')
      }
    })

    const controller = new MediaDuckController({
      platform: 'win32',
      getEnabled: () => true,
      execFile,
      findBinary: () => 'C:\\bin\\audio-duck.exe',
      ownExePath: 'C:\\app\\VoiceDesk.exe'
    })

    controller.onRecordingStart({ mode: 'dictation' })
    await flushMicrotasks()
    vi.advanceTimersByTime(500)
    controller.onRecordingStop({ mode: 'dictation' })
    await flushMicrotasks()

    // capturedSessions is already cleared, yet audio-duck.exe restore hasn't finished.
    expect(controller.hasCapturedSessions()).toBe(false)
    expect(controller.isActive()).toBe(true)

    let quitReady = false
    const quitPromise = controller.restoreIfActive('app quit').then(() => {
      quitReady = true
    })
    await flushMicrotasks()
    expect(quitReady).toBe(false)

    finishRestore()
    await quitPromise
    expect(quitReady).toBe(true)
    expect(controller.isActive()).toBe(false)
  })
})
