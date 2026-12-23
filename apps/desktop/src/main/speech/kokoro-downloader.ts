import { statSync } from 'node:fs'
import { mkdir, rename, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import {
  cancelActiveDownload,
  createActiveDownloadState,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_REDIRECTS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  defaultHttpGet,
  discardPartial,
  downloadFileWithResume,
  resolveModelsRoot,
  verifyFileSha256
} from './http-download'

interface KokoroFile {
  path: string
  url: string
  size: number
  sha256: string
}

const SOURCE = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/1939ad2a8e416c0acfeecc08a694d14ef25f2231/'
const FILES: KokoroFile[] = [
  {
    path: 'config.json',
    size: 44,
    sha256: 'df34b4f930b23447cd4dc410fabfb42eb3f24e803e6c3f97d618fb359380a36f'
  },
  {
    path: 'tokenizer.json',
    size: 3497,
    sha256: '77a02c8e164413299b4b4c403b14f8e0e1c1b727db4d46a09d6327b861060a34'
  },
  {
    path: 'tokenizer_config.json',
    size: 113,
    sha256: 'be1cb066d6ef6b074b3f15e6a6dd21ac88ff3cdaedf325f0aaed686c70f75d20'
  },
  {
    path: 'onnx/model_quantized.onnx',
    size: 92361116,
    sha256: 'fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478'
  }
].map(file => ({ ...file, url: SOURCE + file.path }))

export function kokoroModelPath(): string {
  return resolve(resolveModelsRoot(), 'kokoro-q8')
}

interface KokoroDownloadOptions {
  root?: string
  files?: readonly KokoroFile[]
  httpGet?: typeof defaultHttpGet
}

type DownloadState = ReturnType<typeof createActiveDownloadState>

async function verify(path: string, file: KokoroFile): Promise<void> {
  if ((await stat(path)).size !== file.size) {
    throw new Error(`Incorrect size for Kokoro ${file.path}`)
  }
  await verifyFileSha256(path, file.sha256, 'Kokoro ' + file.path)
}

function checkCancelled(state: DownloadState): void {
  if (state.cancelled) throw new Error('Download cancelled')
}

export class KokoroDownloader {
  private readonly root: string
  private readonly files: readonly KokoroFile[]
  private readonly httpGet: typeof defaultHttpGet
  private active?: { state: DownloadState; promise: Promise<string> }

  constructor(options: KokoroDownloadOptions = {}) {
    this.root = resolve(options.root ?? kokoroModelPath())
    this.files = options.files ?? FILES
    this.httpGet = options.httpGet ?? defaultHttpGet
  }

  ensure(): Promise<string> {
    if (this.active) return this.active.promise
    const state = createActiveDownloadState()
    const promise = this.install(state).finally(() => {
      this.active = undefined
    })
    this.active = { state, promise }
    return promise
  }

  cancel(): void {
    if (this.active) cancelActiveDownload(this.active.state)
  }

  /** Lightweight existence/size check without hashing or network access. */
  hasModel(): boolean {
    return this.files.every((file) => {
      try {
        const info = statSync(join(this.root, file.path))
        return info.isFile() && info.size === file.size
      } catch {
        return false
      }
    })
  }

  private async install(state: DownloadState): Promise<string> {
    for (const file of this.files) {
      checkCancelled(state)
      const target = join(this.root, file.path)
      try {
        await verify(target, file)
        continue
      } catch {
        // Replace missing or corrupt files only after their replacements are verified.
      }
      const partPath = target + '.part'
      await mkdir(dirname(target), { recursive: true })
      checkCancelled(state)
      await downloadFileWithResume({
        url: file.url,
        partPath,
        expectedSize: file.size,
        label: 'Kokoro ' + file.path,
        maxRedirects: DEFAULT_MAX_REDIRECTS,
        maxAttempts: DEFAULT_MAX_ATTEMPTS,
        retryDelayMs: attempt => Math.min(1000 * attempt, 5000),
        requestTimeoutMs: DEFAULT_REQUEST_TIMEOUT_MS,
        httpGet: this.httpGet,
        state,
        onProgress: () => {}
      })
      checkCancelled(state)
      try {
        await verify(partPath, file)
      } catch (error) {
        discardPartial(partPath)
        throw error
      }
      checkCancelled(state)
      await rename(partPath, target)
      discardPartial(partPath)
    }
    checkCancelled(state)
    return this.root
  }
}

export interface KokoroStartupDeps {
  onboardingCompleted: boolean
  hasModel: () => boolean
  ensureKokoro: () => Promise<void> | void
  warmup: () => void
  onError?: (error: unknown) => void
}

/**
 * Match VoiceOS startup prewarm: always warm up Kokoro if already on disk,
 * only download/ensure automatically when onboarding is completed.
 */
export function prepareKokoroOnStartup(deps: KokoroStartupDeps): 'ensure' | 'warmup' | 'skip' {
  if (deps.onboardingCompleted) {
    const result = deps.ensureKokoro()
    if (result && typeof (result as Promise<void>).catch === 'function') {
      void (result as Promise<void>).catch((error) => deps.onError?.(error))
    }
    return 'ensure'
  }
  if (deps.hasModel()) {
    deps.warmup()
    return 'warmup'
  }
  return 'skip'
}
