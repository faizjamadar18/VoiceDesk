/**
 * Scoped encrypted secret storage for Speech and Language model providers.
 *
 * Keys are stored per-slot in `userData/provider-keys.json` using Electron's
 * `safeStorage` with an `enc:` ciphertext prefix. Reading a slot lazily
 * decrypts only that slot, and falls back cleanly when the OS keychain is
 * unavailable or an entry is corrupted.
 */

import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname } from 'node:path'
import {
  type BuiltInLanguageProviderId,
  type LanguageModelProviderId
} from '../shared/types'

export const PROVIDER_KEY_SLOTS = [
  'speech:whisper-large-v3-turbo-groq',
  'speech:whisper-large-v3-groq',
  'speech:nova-2-deepgram',
  'speech:nova-3-deepgram',
  'speech:saaras-v3-sarvam',
  'speech:openai-transcribe',
  'speech:gemini-transcribe',
  'speech:openrouter-transcribe',
  'speech:custom-server',
  'language:openai',
  'language:anthropic',
  'language:groq',
  'language:gemini',
  'language:deepseek',
  'language:openrouter',
  'language:sarvam',
  'language:mistral',
  'language:custom'
] as const

export type StaticProviderKeySlot = (typeof PROVIDER_KEY_SLOTS)[number]
export type BuiltInLanguageKeySlot = `language:${BuiltInLanguageProviderId}`
export type LanguageKeySlot = BuiltInLanguageKeySlot
export type ProviderKeySlot = StaticProviderKeySlot

export const ENCRYPTED_VALUE_PREFIX = 'enc:'
const PLAIN_VALUE_PREFIX = 'plain:'
const FILE_VERSION = 1

export const REUSABLE_KEY_GROUPS = {
  groq: [
    'speech:whisper-large-v3-turbo-groq',
    'speech:whisper-large-v3-groq',
    'language:groq'
  ],
  deepgram: ['speech:nova-2-deepgram', 'speech:nova-3-deepgram'],
  sarvam: ['speech:saaras-v3-sarvam', 'language:sarvam'],
  openai: ['speech:openai-transcribe', 'language:openai'],
  gemini: ['speech:gemini-transcribe', 'language:gemini'],
  openrouter: ['speech:openrouter-transcribe', 'language:openrouter']
} as const satisfies Record<string, readonly ProviderKeySlot[]>

const GROQ_SLOTS = REUSABLE_KEY_GROUPS.groq
const DEEPGRAM_SLOTS = REUSABLE_KEY_GROUPS.deepgram

export interface ProviderKeyStoreOptions {
  /** Injectable encrypter/decrypter so unit tests never load Electron. */
  encrypt?: (plain: string) => string
  decrypt?: (cipher: string) => string
  isEncryptionAvailable?: () => boolean
}

interface StoredProviderKeysFile {
  version: number
  slots: Partial<Record<ProviderKeySlot, string>>
}

/** Build the encrypted key-store slot identifier for a language model provider. */
export function languageProviderKeySlot(provider: LanguageModelProviderId): LanguageKeySlot {
  return `language:${provider}`
}

/** True when `value` is a recognized provider key slot identifier. */
export function isProviderKeySlot(value: unknown): value is ProviderKeySlot {
  return typeof value === 'string' && (PROVIDER_KEY_SLOTS as readonly string[]).includes(value)
}

/** Produce a non-secret display preview without leaking short keys. */
export function maskApiKey(key: string | null | undefined): string | null {
  if (typeof key !== 'string') return null
  const trimmed = key.trim()
  if (!trimmed) return null
  if (trimmed.length <= 8) return '••••'
  return `${trimmed.slice(0, 4)}••••${trimmed.slice(-4)}`
}

export class ProviderKeyStore {
  private readonly filePath: string
  private readonly encrypt: (plain: string) => string
  private readonly decrypt: (cipher: string) => string
  private readonly isEncryptionAvailable: () => boolean
  private readonly mayStorePlain: boolean

  constructor(filePath: string, options: ProviderKeyStoreOptions = {}) {
    this.filePath = filePath
    this.encrypt = options.encrypt ?? defaultEncrypt
    this.decrypt = options.decrypt ?? defaultDecrypt
    this.isEncryptionAvailable = options.isEncryptionAvailable ?? safeStorageAvailable
    this.mayStorePlain = options.encrypt === undefined
  }

  /** Lazily read and decrypt the key stored for `slot`, or `null` if unavailable. */
  getKey(slot: ProviderKeySlot): string | null {
    if (!isProviderKeySlot(slot)) return null
    const slots = this.readRawSlots()
    const encoded = slots[slot]
    if (typeof encoded !== 'string') return null
    return this.decodeValue(slot, encoded)
  }

  /** True when `slot` currently holds a readable non-empty key. */
  hasKey(slot: ProviderKeySlot): boolean {
    return this.getKey(slot) !== null
  }

  /** Masked key preview safe to pass over IPC to the renderer. */
  getMaskedKey(slot: ProviderKeySlot): string | null {
    return maskApiKey(this.getKey(slot))
  }

  /** Encrypt and store `key` under `slot`, leaving other slots untouched. */
  setKey(slot: ProviderKeySlot, key: string): void {
    if (!isProviderKeySlot(slot)) {
      throw new Error(`Invalid provider key slot: ${String(slot)}`)
    }
    const trimmed = typeof key === 'string' ? key.trim() : ''
    if (!trimmed) {
      throw new Error('Enter an API key.')
    }

    const slots = this.readRawSlots()
    slots[slot] = this.encodeValue(trimmed)
    this.writeSlots(slots)
  }

  /** Remove the key stored for `slot`; deletes the file once no slots remain. */
  clearKey(slot: ProviderKeySlot): void {
    if (!isProviderKeySlot(slot)) return
    if (!existsSync(this.filePath)) return
    const slots = this.readRawSlots()
    if (!(slot in slots)) return

    delete slots[slot]
    if (Object.keys(slots).length === 0) {
      rmSync(this.filePath, { force: true })
      return
    }
    this.writeSlots(slots)
  }

  /** Delete all stored provider keys. Missing files are ignored. */
  clearAll(): void {
    rmSync(this.filePath, { force: true })
  }

  /**
   * Return an already-saved key from another slot sharing the same provider group
   * (`REUSABLE_KEY_GROUPS`), excluding `targetSlot` itself.
   */
  findReusableKeyForSlot(targetSlot: ProviderKeySlot): string | null {
    const group = reusableGroupForSlot(targetSlot)
    if (!group) return null

    for (const candidate of group) {
      if (candidate === targetSlot) continue
      const key = this.getKey(candidate)
      if (key !== null) return key
    }
    return null
  }

  /** True when another slot in the same provider group holds a readable saved key. */
  hasReusableKeyForSlot(targetSlot: ProviderKeySlot): boolean {
    return this.findReusableKeyForSlot(targetSlot) !== null
  }

  /**
   * Return an already-saved Groq key from another Groq slot (checking speech
   * Groq slots and the language Groq slot, never custom-server).
   */
  findReusableGroqKey(targetSlot: ProviderKeySlot): string | null {
    if (!isGroqSlot(targetSlot)) return null
    return this.findReusableKeyForSlot(targetSlot)
  }

  /** True when another Groq slot has a readable saved key to reuse. */
  hasReusableGroqKey(targetSlot: ProviderKeySlot): boolean {
    return this.findReusableGroqKey(targetSlot) !== null
  }

  /**
   * Return an already-saved Deepgram key from another Deepgram speech slot
   * (or from any Deepgram slot when `preferredSlot` is omitted).
   */
  findReusableDeepgramKey(preferredSlot?: ProviderKeySlot): string | null {
    if (preferredSlot !== undefined) {
      if (!isDeepgramSlot(preferredSlot)) return null
      return this.findReusableKeyForSlot(preferredSlot)
    }

    for (const candidate of DEEPGRAM_SLOTS) {
      const key = this.getKey(candidate)
      if (key !== null) return key
    }
    return null
  }

  /** True when a Deepgram speech slot has a readable saved key to reuse. */
  hasReusableDeepgramKey(preferredSlot?: ProviderKeySlot): boolean {
    return this.findReusableDeepgramKey(preferredSlot) !== null
  }

  private encodeValue(plain: string): string {
    if (this.mayStorePlain && !this.isEncryptionAvailable()) {
      console.warn(
        '[provider-keys] Electron safeStorage is unavailable; storing provider key without OS encryption.'
      )
      return `${PLAIN_VALUE_PREFIX}${plain}`
    }
    return `${ENCRYPTED_VALUE_PREFIX}${this.encrypt(plain)}`
  }

  private decodeValue(slot: ProviderKeySlot, encoded: string): string | null {
    if (encoded.startsWith(ENCRYPTED_VALUE_PREFIX)) {
      const cipher = encoded.slice(ENCRYPTED_VALUE_PREFIX.length)
      try {
        return nonEmpty(this.decrypt(cipher))
      } catch (error) {
        console.warn(`[provider-keys] could not decrypt slot "${slot}":`, error)
        return null
      }
    }
    if (encoded.startsWith(PLAIN_VALUE_PREFIX)) {
      return nonEmpty(encoded.slice(PLAIN_VALUE_PREFIX.length))
    }
    return nonEmpty(encoded)
  }

  private readRawSlots(): Partial<Record<ProviderKeySlot, string>> {
    let text: string
    try {
      text = readFileSync(this.filePath, 'utf8')
    } catch (error) {
      if (!isNotFound(error)) {
        console.warn(`[provider-keys] could not read ${this.filePath}:`, error)
      }
      return {}
    }

    let data: unknown
    try {
      data = JSON.parse(text)
    } catch {
      console.warn(`[provider-keys] ignoring unreadable key file at ${this.filePath}.`)
      return {}
    }

    if (!isRecord(data) || data.version !== FILE_VERSION || !isRecord(data.slots)) {
      console.warn(`[provider-keys] ignoring unrecognized key file at ${this.filePath}.`)
      return {}
    }

    const result: Partial<Record<ProviderKeySlot, string>> = {}
    for (const [slot, value] of Object.entries(data.slots)) {
      if (isProviderKeySlot(slot) && typeof value === 'string') {
        result[slot] = value
      }
    }
    return result
  }

  private writeSlots(slots: Partial<Record<ProviderKeySlot, string>>): void {
    const payload: StoredProviderKeysFile = {
      version: FILE_VERSION,
      slots
    }
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8')
  }
}

function reusableGroupForSlot(slot: ProviderKeySlot): readonly ProviderKeySlot[] | null {
  for (const group of Object.values(REUSABLE_KEY_GROUPS)) {
    if ((group as readonly string[]).includes(slot)) {
      return group
    }
  }
  return null
}

function isGroqSlot(slot: ProviderKeySlot): boolean {
  return (GROQ_SLOTS as readonly string[]).includes(slot)
}

function isDeepgramSlot(slot: ProviderKeySlot): boolean {
  return (DEEPGRAM_SLOTS as readonly string[]).includes(slot)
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

function defaultEncrypt(plain: string): string {
  const safeStorage = loadSafeStorage()
  if (safeStorage === null || !safeStorage.isEncryptionAvailable()) {
    throw new Error('safeStorage is unavailable.')
  }
  return safeStorage.encryptString(plain).toString('base64')
}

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
