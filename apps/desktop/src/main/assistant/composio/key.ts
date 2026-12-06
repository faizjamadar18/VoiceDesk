/**
 * Persist the user's own Composio API key (bring-your-own-key).
 *
 * Kestrel never ships a Composio key and never proxies one through its own
 * backend: the key is the user's, it stays on the user's machine, and any bill
 * Composio charges is theirs. The key is encrypted with Electron's
 * `safeStorage` when the OS keychain is available, and only written as plain
 * text when it is not, so the integration still works on machines without a
 * keychain.
 *
 * Encryption is injected, and the Electron import is lazy, so the unit tests
 * never load Electron or touch the real filesystem beyond a temp file.
 */

import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join } from 'node:path'

export interface ComposioKeySource {
  readonly source: 'stored' | 'env' | null
  readonly key: string | null
}

export interface ComposioKeyStoreOptions {
  /** Injectable so tests never touch Electron. */
  encrypt?: (plain: string) => string
  decrypt?: (cipher: string) => string
  /** Set false to prevent inheriting `.env` / process Composio keys on user accounts. */
  allowEnvFallback?: boolean
}

/** Shape of the on-disk file. `version` selects `cipher` or `plain`. */
interface StoredKeyRecord {
  version: number
  cipher?: string
  plain?: string
}

const FILE_VERSION_ENCRYPTED = 1
const FILE_VERSION_PLAIN = 0
const ENV_VARIABLES = ['KESTREL_COMPOSIO_API_KEY', 'COMPOSIO_API_KEY'] as const

const CONSUMER_KEY_MESSAGE =
  'That looks like a Composio consumer key rather than a Project API key. In Composio Dashboard, open Settings → Project Settings → API Keys and copy your Project API key.'

/** A specific, actionable message when the key is the wrong kind. */
export function keyProblem(key: string): string | null {
  const trimmed = typeof key === 'string' ? key.trim() : ''
  if (trimmed.startsWith('ck_')) return CONSUMER_KEY_MESSAGE
  return null
}

/** Build the per-account key file path from the device-wide base path. */
export function accountScopedFilePath(basePath: string, accountId: string): string {
  const extension = extname(basePath)
  const stem = basename(basePath, extension)
  return join(dirname(basePath), `${stem}.${sanitizeAccountId(accountId)}${extension}`)
}

function sanitizeAccountId(accountId: string): string {
  const sanitized = accountId.trim().replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 120)
  return sanitized.length > 0 ? sanitized : 'account'
}

export class ComposioKeyStore {
  private readonly baseFilePath: string
  private readonly encrypt: (plain: string) => string
  private readonly decrypt: (cipher: string) => string
  /**
   * True when no encrypter was injected, so `save` may fall back to plain text
   * when the OS keychain is unavailable.
   */
  private readonly mayStorePlain: boolean
  private readonly allowEnvFallback: boolean
  private accountId: string | null = null

  constructor(filePath: string, options: ComposioKeyStoreOptions = {}) {
    this.baseFilePath = filePath
    this.encrypt = options.encrypt ?? defaultEncrypt
    this.decrypt = options.decrypt ?? defaultDecrypt
    this.mayStorePlain = options.encrypt === undefined
    this.allowEnvFallback = options.allowEnvFallback ?? true
  }

  /**
   * Scope the key to one account. A legacy device-wide key file is claimed by
   * the first account that signs in after the update and never shown again,
   * unless it is unreadable or fails key validation.
   */
  setAccountId(accountId: string | null): void {
    this.accountId = accountId
    if (accountId === null) return

    const legacyPath = this.baseFilePath
    if (!existsSync(legacyPath)) return

    const target = accountScopedFilePath(legacyPath, accountId)
    try {
      const legacyKey = this.readKeyFile(legacyPath)
      if (legacyKey === null || keyProblem(legacyKey) !== null) {
        rmSync(legacyPath, { force: true })
        return
      }
      if (!existsSync(target)) {
        mkdirSync(dirname(target), { recursive: true })
        renameSync(legacyPath, target)
      } else {
        rmSync(legacyPath, { force: true })
      }
    } catch (error) {
      console.warn('[composio] could not migrate the legacy key file:', error)
    }
  }

  private get filePath(): string | null {
    return this.accountId === null
      ? null
      : accountScopedFilePath(this.baseFilePath, this.accountId)
  }

  /** Prefer the stored key, then the environment. Signed out has no key. */
  read(): ComposioKeySource {
    if (this.accountId === null) return { source: null, key: null }

    const stored = this.readStored()
    if (stored !== null) return { source: 'stored', key: stored }

    if (this.allowEnvFallback) {
      const fromEnv = envKey()
      if (fromEnv !== null) return { source: 'env', key: fromEnv }
    }

    return { source: null, key: null }
  }

  /** Encrypt and persist `key`. */
  save(key: string): void {
    const filePath = this.filePath
    if (filePath === null) return

    const trimmed = typeof key === 'string' ? key.trim() : ''
    if (!trimmed) throw new Error('Enter a Composio API key.')

    const problem = keyProblem(trimmed)
    if (problem !== null) throw new Error(problem)

    const record = this.buildRecord(trimmed)
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, `${JSON.stringify(record)}\n`, 'utf8')
  }

  /** Remove this account's stored key. A missing file is not an error. */
  clear(): void {
    const filePath = this.filePath
    if (filePath === null) return
    rmSync(filePath, { force: true })
  }

  /** True when a readable key is stored on disk. */
  hasStored(): boolean {
    return this.accountId !== null && this.readStored() !== null
  }

  private buildRecord(plain: string): StoredKeyRecord {
    if (this.mayStorePlain && !safeStorageAvailable()) {
      console.warn(
        '[composio] Electron safeStorage is unavailable; storing the ' +
          'Composio API key as plain text.'
      )
      return { version: FILE_VERSION_PLAIN, plain }
    }
    return { version: FILE_VERSION_ENCRYPTED, cipher: this.encrypt(plain) }
  }

  /**
   * Read and decode the stored key, or `null` when it is missing, malformed,
   * or cannot be decrypted. A corrupt file never throws: it warns and lets the
   * caller fall through to the environment.
   */
  private readStored(): string | null {
    const filePath = this.filePath
    if (filePath === null) return null
    return this.readKeyFile(filePath)
  }

  private readKeyFile(filePath: string): string | null {
    let text: string
    try {
      text = readFileSync(filePath, 'utf8')
    } catch (error) {
      if (!isNotFound(error)) {
        console.warn(`[composio] could not read ${filePath}:`, error)
      }
      return null
    }

    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      console.warn(
        `[composio] ignoring unreadable Composio key file at ${filePath}.`
      )
      return null
    }
    if (!isRecord(data)) {
      console.warn(
        `[composio] ignoring unreadable Composio key file at ${filePath}.`
      )
      return null
    }

    if (data.version === FILE_VERSION_PLAIN && typeof data.plain === 'string') {
      return nonEmpty(data.plain)
    }
    if (
      data.version === FILE_VERSION_ENCRYPTED &&
      typeof data.cipher === 'string'
    ) {
      try {
        return nonEmpty(this.decrypt(data.cipher))
      } catch (error) {
        console.warn('[composio] could not decrypt the stored key:', error)
        return null
      }
    }

    console.warn(
      `[composio] ignoring unrecognized Composio key file at ${filePath}.`
    )
    return null
  }
}

/** First set key among the supported environment variables. */
function envKey(): string | null {
  for (const variable of ENV_VARIABLES) {
    const value = nonEmpty(process.env[variable])
    if (value !== null) return value
  }
  return null
}

function nonEmpty(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : null
}

interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(cipher: Buffer): string
}

/**
 * Load Electron's `safeStorage` lazily, via `createRequire`, so importing this
 * module in a unit test never loads Electron.
 */
function loadSafeStorage(): SafeStorageLike | null {
  try {
    const require = createRequire(import.meta.url)
    const electron = require('electron') as { safeStorage?: SafeStorageLike }
    return electron.safeStorage ?? null
  } catch {
    return null
  }
}

function safeStorageAvailable(): boolean {
  const safeStorage = loadSafeStorage()
  return safeStorage !== null && safeStorage.isEncryptionAvailable()
}

/** Default encrypter: Electron `safeStorage`, base64-encoded. */
function defaultEncrypt(plain: string): string {
  const safeStorage = loadSafeStorage()
  if (safeStorage === null || !safeStorage.isEncryptionAvailable()) {
    throw new Error('safeStorage is unavailable.')
  }
  return safeStorage.encryptString(plain).toString('base64')
}

/** Default decrypter: reverse of `defaultEncrypt`. */
function defaultDecrypt(cipher: string): string {
  const safeStorage = loadSafeStorage()
  if (safeStorage === null) throw new Error('safeStorage is unavailable.')
  return safeStorage.decryptString(Buffer.from(cipher, 'base64'))
}

function isNotFound(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: unknown }).code === 'ENOENT'
  )
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
