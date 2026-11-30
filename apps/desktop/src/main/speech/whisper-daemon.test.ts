import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { computeWhisperThreadCount, resolveWhisperBinaryPaths } from './whisper-daemon'

describe('resolveWhisperBinaryPaths & thread calculation', () => {
  it('resolves unpackaged and packaged whisper binary and VAD model paths', () => {
    const serverExe = process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server'
    const cliExe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'

    const dev = resolveWhisperBinaryPaths({
      isPackaged: false,
      appPath: 'C:\\repo\\apps\\desktop',
      resourcesPath: 'C:\\ignored'
    })
    expect(dev).toEqual({
      libPath: join('C:\\repo\\apps\\desktop', 'resources', 'binaries', 'whisper'),
      serverPath: join('C:\\repo\\apps\\desktop', 'resources', 'binaries', 'whisper', serverExe),
      cliPath: join('C:\\repo\\apps\\desktop', 'resources', 'binaries', 'whisper', cliExe),
      vadModelPath: join('C:\\repo\\apps\\desktop', 'resources', 'models', 'ggml-silero-v5.1.2.bin')
    })

    const prod = resolveWhisperBinaryPaths({
      isPackaged: true,
      appPath: 'C:\\ignored',
      resourcesPath: 'C:\\app\\resources'
    })
    expect(prod).toEqual({
      libPath: join('C:\\app\\resources', 'binaries', 'whisper'),
      serverPath: join('C:\\app\\resources', 'binaries', 'whisper', serverExe),
      cliPath: join('C:\\app\\resources', 'binaries', 'whisper', cliExe),
      vadModelPath: join('C:\\app\\resources', 'models', 'ggml-silero-v5.1.2.bin')
    })
  })

  it('computes threads clamped between 4 and 8 at 66% of CPU count', () => {
    expect(computeWhisperThreadCount(2)).toBe(4)
    expect(computeWhisperThreadCount(8)).toBe(5)
    expect(computeWhisperThreadCount(16)).toBe(8)
  })
})
