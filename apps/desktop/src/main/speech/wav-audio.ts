import { encodeWav } from '../pcm'

export const MIN_WAV_CHUNK_BYTES = 10 * 1024 // 10 KB minimum chunk threshold

export interface TrimTrailingSilenceOptions {
  leadOutMs?: number
  minTrimMs?: number
}

export interface SplitWavOptions {
  maxBytes?: number
  maxSeconds?: number
  minChunkBytes?: number
}

interface WavLayout {
  audioFormat: number
  bitsPerSample: number
  sampleRate: number
  channels: number
  blockAlign: number
  byteRate: number
  dataOffset: number
  dataLength: number
}

function asciiAt(buf: Uint8Array, start: number, len: number): string {
  let out = ''
  for (let i = 0; i < len && start + i < buf.byteLength; i += 1) {
    out += String.fromCharCode(buf[start + i])
  }
  return out
}

function parseWavLayout(wav: Uint8Array): WavLayout | null {
  if (wav.byteLength < 44) return null
  if (asciiAt(wav, 0, 4) !== 'RIFF' || asciiAt(wav, 8, 4) !== 'WAVE') return null

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  let audioFormat = 1
  let bitsPerSample = 16
  let sampleRate = 16_000
  let channels = 1
  let blockAlign = 2
  let byteRate = 0
  let offset = 12

  while (offset + 8 <= wav.byteLength) {
    const chunkId = asciiAt(wav, offset, 4)
    const chunkSize = view.getUint32(offset + 4, true)
    if (chunkId === 'fmt ') {
      if (offset + 24 <= wav.byteLength) {
        audioFormat = view.getUint16(offset + 8, true)
        channels = view.getUint16(offset + 10, true) || 1
        sampleRate = view.getUint32(offset + 12, true) || 16_000
        byteRate = view.getUint32(offset + 16, true)
        blockAlign = view.getUint16(offset + 20, true) || channels * 2
        bitsPerSample = view.getUint16(offset + 22, true) || 16
      }
    } else if (chunkId === 'data') {
      const available = wav.byteLength - (offset + 8)
      const dataLength =
        chunkSize === 0 || chunkSize === 0xffffffff || offset + 8 + chunkSize > wav.byteLength
          ? available
          : chunkSize
      return {
        audioFormat,
        bitsPerSample,
        sampleRate,
        channels,
        blockAlign,
        byteRate,
        dataOffset: offset + 8,
        dataLength
      }
    }
    offset += 8 + chunkSize + (chunkSize % 2)
  }

  return null
}

/** Copy a Uint8Array view into an exact-length standalone ArrayBuffer for Fetch/Blob. */
export function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
}

/** Encode WAV bytes as unpadded/standard base64 without allocating an extra copy. */
export function wavToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')
}

/** Compute WAV duration in seconds from `fmt ` byteRate and `data` size. */
export function getWavDurationSec(wav: Uint8Array): number {
  const layout = parseWavLayout(wav)
  if (!layout || layout.byteRate <= 0) return 0
  return layout.dataLength / layout.byteRate
}

/**
 * Trim trailing silence from 16-bit PCM WAV buffers using 20 ms RMS frames
 * with an adaptive noise floor (`min(max(120, 1.5 * p10), 0.05 * peak)`),
 * matching Vowen 0.6.4 (`leadOutMs=250`, `minTrimMs=200`).
 */
export function trimTrailingSilence(
  wavBuffer: Uint8Array,
  options: TrimTrailingSilenceOptions = {}
): Uint8Array {
  const leadOutMs = options.leadOutMs ?? 250
  const minTrimMs = options.minTrimMs ?? 200
  const layout = parseWavLayout(wavBuffer)
  if (!layout || layout.audioFormat !== 1 || layout.bitsPerSample !== 16) {
    return wavBuffer
  }

  const totalFrames = Math.floor(layout.dataLength / layout.blockAlign)
  if (totalFrames === 0) return wavBuffer

  const frameStep = Math.max(1, Math.floor((layout.sampleRate * 20) / 1000))
  const view = new DataView(wavBuffer.buffer, wavBuffer.byteOffset, wavBuffer.byteLength)
  const frameRms: number[] = []
  let peak = 0

  for (let start = 0; start < totalFrames; start += frameStep) {
    const end = Math.min(start + frameStep, totalFrames)
    let sumSquares = 0
    let counted = 0
    for (let frame = start; frame < end; frame += 1) {
      for (let ch = 0; ch < layout.channels; ch += 1) {
        const sample = view.getInt16(
          layout.dataOffset + frame * layout.blockAlign + ch * 2,
          true
        )
        sumSquares += sample * sample
        counted += 1
      }
    }
    const rms = counted > 0 ? Math.sqrt(sumSquares / counted) : 0
    frameRms.push(rms)
    if (rms > peak) peak = rms
  }

  if (peak < 120) return wavBuffer

  const sorted = [...frameRms].sort((a, b) => a - b)
  const p10 = sorted[Math.floor(0.1 * (sorted.length - 1))]
  const threshold = Math.min(Math.max(120, 1.5 * p10), 0.05 * peak)

  let lastVoiceFrame = -1
  for (let i = frameRms.length - 1; i >= 0; i -= 1) {
    if (frameRms[i] >= threshold) {
      lastVoiceFrame = i
      break
    }
  }
  if (lastVoiceFrame < 0) return wavBuffer

  const leadOutFrames = Math.floor((layout.sampleRate * leadOutMs) / 1000)
  const keepFrames = Math.min(totalFrames, (lastVoiceFrame + 1) * frameStep + leadOutFrames)
  if (((totalFrames - keepFrames) / layout.sampleRate) * 1000 < minTrimMs) {
    return wavBuffer
  }

  const keptPcm = wavBuffer.subarray(
    layout.dataOffset,
    layout.dataOffset + keepFrames * layout.blockAlign
  )
  return encodeWav(keptPcm, layout.sampleRate, layout.channels)
}

/**
 * Check 16-bit PCM WAV RMS energy to skip silent recordings cleanly before
 * making a cloud API request.
 */
export function isWavAudioSilent(wav: Uint8Array, thresholdMultiplier = 2): boolean {
  const layout = parseWavLayout(wav)
  if (!layout) return false

  const sampleCount = Math.floor(layout.dataLength / 2)
  if (sampleCount === 0) return true

  const view = new DataView(wav.buffer, wav.byteOffset, wav.byteLength)
  const step = Math.max(1, Math.floor(sampleCount / 8_192))
  let sumSquares = 0
  let counted = 0

  for (let i = 0; i < sampleCount; i += step) {
    const sample = view.getInt16(layout.dataOffset + i * 2, true)
    sumSquares += sample * sample
    counted += 1
  }

  if (counted === 0) return true
  const rms = Math.sqrt(sumSquares / counted)
  return rms < 30 * thresholdMultiplier
}

/**
 * Split a 16-bit PCM WAV buffer into valid WAV chunks capped by `maxBytes`
 * and/or `maxSeconds`, dropping tiny trailing sub-10 KB slivers.
 */
export function splitWavIntoChunks(
  wav: Uint8Array,
  maxBytesOrOptions: number | SplitWavOptions,
  maxSecondsArg?: number
): Uint8Array[] {
  const layout = parseWavLayout(wav)
  if (!layout) return [wav]

  const opts: SplitWavOptions =
    typeof maxBytesOrOptions === 'number'
      ? { maxBytes: maxBytesOrOptions, maxSeconds: maxSecondsArg }
      : maxBytesOrOptions

  const headerSize = 44
  const minChunkBytes = opts.minChunkBytes ?? MIN_WAV_CHUNK_BYTES

  const candidates: number[] = []
  if (typeof opts.maxBytes === 'number' && Number.isFinite(opts.maxBytes)) {
    candidates.push(Math.max(layout.blockAlign, opts.maxBytes - headerSize))
  }
  if (
    typeof opts.maxSeconds === 'number' &&
    Number.isFinite(opts.maxSeconds) &&
    opts.maxSeconds > 0 &&
    layout.byteRate > 0
  ) {
    candidates.push(Math.max(layout.blockAlign, Math.floor(opts.maxSeconds * layout.byteRate)))
  }
  if (candidates.length === 0) return [wav]

  const maxPcmBytes = Math.min(...candidates)
  const alignedMaxPcm = Math.max(
    layout.blockAlign,
    Math.floor(maxPcmBytes / layout.blockAlign) * layout.blockAlign
  )
  const pcmData = wav.subarray(layout.dataOffset, layout.dataOffset + layout.dataLength)
  if (
    pcmData.byteLength <= alignedMaxPcm &&
    (opts.maxBytes === undefined || wav.byteLength <= opts.maxBytes)
  ) {
    return [wav]
  }

  const chunks: Uint8Array[] = []
  for (let offset = 0; offset < pcmData.byteLength; offset += alignedMaxPcm) {
    const slice = pcmData.subarray(offset, Math.min(pcmData.byteLength, offset + alignedMaxPcm))
    const chunkWav = encodeWav(slice, layout.sampleRate, layout.channels)
    if (chunkWav.byteLength > minChunkBytes || chunks.length === 0) {
      chunks.push(chunkWav)
    }
  }
  return chunks
}

/** Run `transcribeOne` sequentially over WAV chunks with cancellation support. */
export async function transcribeWavChunks(
  chunks: readonly Uint8Array[],
  transcribeOne: (chunk: Uint8Array) => Promise<string>,
  signal?: AbortSignal
): Promise<string> {
  const parts: string[] = []
  for (const chunk of chunks) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    const text = await transcribeOne(chunk)
    const trimmed = text.trim()
    if (trimmed) parts.push(trimmed)
  }
  return parts.join(' ')
}

/** Scale request timeout from 120s min up to 1200s max based on payload byte length. */
export function timeoutMsForBytes(byteLength: number): number {
  const safeBytes = Number.isFinite(byteLength) && byteLength > 0 ? byteLength : 0
  return Math.min(1_200_000, Math.max(120_000, 1_000 * Math.ceil(safeBytes / 20_000)))
}
