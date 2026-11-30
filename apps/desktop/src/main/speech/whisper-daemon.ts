import { createRequire } from 'node:module'
import { cpus } from 'node:os'
import { delimiter, join } from 'node:path'

export const WHISPER_VCREDIST_ERROR =
  'whisper-server failed to start (0xC0000135) — Microsoft Visual C++ Redistributable (x64) is missing or a required DLL could not be loaded.'


const JUNK_TRANSCRIPTS = new Set(['.', 'thank you', 'thank you.'])

export interface WhisperBinaryPaths {
  libPath: string
  serverPath: string
  cliPath: string
  vadModelPath: string
}

export interface WhisperPathResolveOptions {
  isPackaged?: boolean
  appPath?: string
  resourcesPath?: string
}


interface ElectronAppLike {
  isPackaged?: boolean
  getAppPath?: () => string
}

function loadElectronApp(): ElectronAppLike | null {
  try {
    const require = createRequire(import.meta.url)
    const electron = require('electron') as { app?: ElectronAppLike }
    return electron.app ?? null
  } catch {
    return null
  }
}

/** Resolve Whisper server, CLI, DLL directory, and Silero VAD model paths. */
export function resolveWhisperBinaryPaths(
  options: WhisperPathResolveOptions = {}
): WhisperBinaryPaths {
  const app = loadElectronApp()
  const isPackaged = options.isPackaged ?? Boolean(app?.isPackaged)
  const resourcesBase = isPackaged
    ? (options.resourcesPath ?? process.resourcesPath ?? process.cwd())
    : join(options.appPath ?? app?.getAppPath?.() ?? process.cwd(), 'resources')

  const libPath = join(resourcesBase, 'binaries', 'whisper')
  const serverExe = process.platform === 'win32' ? 'whisper-server.exe' : 'whisper-server'
  const cliExe = process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli'

  return {
    libPath,
    serverPath: join(libPath, serverExe),
    cliPath: join(libPath, cliExe),
    vadModelPath: join(resourcesBase, 'models', 'ggml-silero-v5.1.2.bin')
  }
}

/** Compute Vowen's thread count: 66% of logical cores, clamped to [4, 8]. */
export function computeWhisperThreadCount(cpuCount = cpus().length): number {
  return Math.min(8, Math.max(4, Math.floor(0.66 * cpuCount)))
}

/** Build spawn environment with Whisper's DLL directory prepended to PATH. */
export function buildWhisperServerEnv(
  libPath: string | null | undefined,
  baseEnv: NodeJS.ProcessEnv = process.env
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...baseEnv }
  if (libPath) {
    env.PATH = `${libPath}${delimiter}${baseEnv.PATH ?? ''}`
  }
  return env
}

/** Strip bracketed Whisper tags, leading `>> `, collapse whitespace, and drop Vowen junk. */
export function cleanWhisperText(rawText: string): string {
  const stripped = rawText
    .replace(/\[.*?\]/g, '')
    .replace(/^\s*>>\s*/gm, '')
    .replace(/\s+/g, ' ')
    .replace(/^\s*>>\s*/, '')
    .trim()

  if (!stripped || JUNK_TRANSCRIPTS.has(stripped.toLowerCase())) {
    return ''
  }
  return stripped
}

/** Detect Whisper decoding repetition loops on short audio clips. */
export function isRepetitiveWhisperOutput(text: string): boolean {
  const words = text
    .toLowerCase()
    .split(/\s+/)
    .map((w) => w.replace(/^[^a-z0-9']+|[^a-z0-9']+$/g, ''))
    .filter(Boolean)

  if (words.length < 6) return false

  let runLength = 1
  const counts = new Map<string, number>()
  counts.set(words[0], 1)

  for (let i = 1; i < words.length; i += 1) {
    counts.set(words[i], (counts.get(words[i]) ?? 0) + 1)
    if (words[i] === words[i - 1]) {
      runLength += 1
      if (runLength >= 4) return true
    } else {
      runLength = 1
    }
  }

  const maxFreq = Math.max(...counts.values())
  if (maxFreq / words.length >= 0.55) return true
  if (words.length >= 10 && counts.size / words.length < 0.35) return true

  for (let n = 2; n <= 4; n += 1) {
    if (words.length < n * 3) continue
    for (let start = 0; start <= words.length - n * 3; start += 1) {
      const phrase = words.slice(start, start + n).join(' ')
      let repeats = 1
      for (let pos = start + n; pos + n <= words.length; pos += n) {
        if (words.slice(pos, pos + n).join(' ') === phrase) {
          repeats += 1
          if (repeats >= 3) return true
        } else {
          break
        }
      }
    }
  }

  return false
}

/** Estimate duration in seconds from a canonical RIFF/WAVE header. */
export function estimateWavDurationSeconds(wavBuffer: Uint8Array): number {
  if (wavBuffer.byteLength < 44) return 0
  const view = new DataView(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength)
  const riff =
    String.fromCharCode(
      view.getUint8(0),
      view.getUint8(1),
      view.getUint8(2),
      view.getUint8(3)
    ) === 'RIFF'
  const wave =
    String.fromCharCode(
      view.getUint8(8),
      view.getUint8(9),
      view.getUint8(10),
      view.getUint8(11)
    ) === 'WAVE'
  if (!riff || !wave) return 0

  const byteRate = view.getUint32(28, true)
  if (byteRate <= 0) return 0

  const headerDataSize = view.getUint32(40, true)
  const availableBytes = wavBuffer.byteLength - 44
  const dataBytes =
    headerDataSize > 0 ? Math.min(headerDataSize, availableBytes) : availableBytes
  return Math.max(0, dataBytes / byteRate)
}
