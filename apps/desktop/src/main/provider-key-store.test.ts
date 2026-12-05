import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  ENCRYPTED_VALUE_PREFIX,
  ProviderKeyStore,
  REUSABLE_KEY_GROUPS,
  accountScopedFilePath,
  isProviderKeySlot,
  type ProviderKeySlot,
  type ProviderKeyStoreOptions
} from './provider-key-store'

const directories: string[] = []
const TEST_ACCOUNT = 'account-a'

function setup(): { directory: string; file: string } {
  const directory = mkdtempSync(join(tmpdir(), 'kestrel-provider-keys-'))
  directories.push(directory)
  return { directory, file: join(directory, 'provider-keys.json') }
}

/** Deterministic stand-in for Electron's safeStorage. */
function createStore(
  filePath: string,
  options: ProviderKeyStoreOptions = {},
  accountId: string | null = TEST_ACCOUNT
): ProviderKeyStore {
  const store = new ProviderKeyStore(filePath, {
    encrypt: (plain) => Buffer.from(`cipher:${plain}`, 'utf8').toString('base64'),
    decrypt: (cipher) => {
      const decoded = Buffer.from(cipher, 'base64').toString('utf8')
      if (!decoded.startsWith('cipher:')) {
        throw new Error('invalid ciphertext')
      }
      return decoded.slice('cipher:'.length)
    },
    ...options
  })
  store.setAccountId(accountId)
  return store
}

function accountFile(basePath: string, accountId: string = TEST_ACCOUNT): string {
  return accountScopedFilePath(basePath, accountId)
}

afterEach(() => {
  vi.restoreAllMocks()
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('ProviderKeyStore', () => {
  it('encrypts and round-trips keys independently per scoped slot with the enc: prefix', () => {
    const { file } = setup()
    const keys = createStore(file)

    keys.setKey('speech:whisper-large-v3-turbo-groq', '  gsk_turbo_secret  ')
    keys.setKey('speech:whisper-large-v3-groq', 'gsk_v3_secret')
    keys.setKey('speech:custom-server', 'custom_bearer_secret')
    keys.setKey('language:groq', 'gsk_llm_secret')

    expect(keys.getKey('speech:whisper-large-v3-turbo-groq')).toBe('gsk_turbo_secret')
    expect(keys.getKey('speech:whisper-large-v3-groq')).toBe('gsk_v3_secret')
    expect(keys.getKey('speech:custom-server')).toBe('custom_bearer_secret')
    expect(keys.getKey('language:groq')).toBe('gsk_llm_secret')

    const disk = JSON.parse(readFileSync(accountFile(file), 'utf8')) as {
      version: number
      slots: Record<string, string>
    }
    expect(disk.version).toBe(1)
    for (const value of Object.values(disk.slots)) {
      expect(value.startsWith(ENCRYPTED_VALUE_PREFIX)).toBe(true)
    }
    const rawText = readFileSync(accountFile(file), 'utf8')
    expect(rawText).not.toContain('gsk_turbo_secret')
    expect(rawText).not.toContain('gsk_v3_secret')
    expect(rawText).not.toContain('custom_bearer_secret')
    expect(rawText).not.toContain('gsk_llm_secret')
  })

  it('keeps speech Groq keys and language Groq key strictly isolated', () => {
    const { file } = setup()
    const keys = createStore(file)

    keys.setKey('language:groq', 'gsk_llm_only')
    expect(keys.hasKey('language:groq')).toBe(true)
    expect(keys.hasKey('speech:whisper-large-v3-turbo-groq')).toBe(false)
    expect(keys.hasKey('speech:whisper-large-v3-groq')).toBe(false)

    keys.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_speech_turbo')
    keys.clearKey('language:groq')

    expect(keys.getKey('language:groq')).toBeNull()
    expect(keys.getKey('speech:whisper-large-v3-turbo-groq')).toBe('gsk_speech_turbo')
  })

  it('finds a reusable Groq key only from other Groq slots', () => {
    const { file } = setup()
    const keys = createStore(file)

    keys.setKey('speech:custom-server', 'custom_secret_not_groq')
    expect(keys.findReusableGroqKey('language:groq')).toBeNull()
    expect(keys.findReusableGroqKey('speech:custom-server')).toBeNull()

    keys.setKey('language:groq', 'gsk_llm_key')
    expect(keys.findReusableGroqKey('language:groq')).toBeNull()
    expect(keys.findReusableGroqKey('speech:whisper-large-v3-turbo-groq')).toBe('gsk_llm_key')
    expect(keys.findReusableGroqKey('speech:whisper-large-v3-groq')).toBe('gsk_llm_key')

    keys.setKey('speech:whisper-large-v3-turbo-groq', 'gsk_turbo_key')
    expect(keys.findReusableGroqKey('speech:whisper-large-v3-groq')).toBe('gsk_turbo_key')
    expect(keys.findReusableGroqKey('language:groq')).toBe('gsk_turbo_key')

    keys.clearKey('speech:whisper-large-v3-turbo-groq')
    keys.setKey('speech:whisper-large-v3-groq', 'gsk_v3_key')
    expect(keys.findReusableGroqKey('language:groq')).toBe('gsk_v3_key')
    expect(keys.findReusableGroqKey('speech:whisper-large-v3-turbo-groq')).toBe('gsk_v3_key')
  })

  it('handles missing files, corrupt JSON, and single-slot decryption errors gracefully', () => {
    const { file } = setup()
    const keys = createStore(file)

    expect(keys.getKey('language:groq')).toBeNull()
    expect(keys.hasKey('language:groq')).toBe(false)

    writeFileSync(accountFile(file), '{broken', 'utf8')
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(keys.getKey('language:groq')).toBeNull()
    expect(warnSpy).toHaveBeenCalled()

    warnSpy.mockClear()
    writeFileSync(
      accountFile(file),
      JSON.stringify({
        version: 1,
        slots: {
          'language:groq': 'enc:not-valid-base64-cipher',
          'speech:whisper-large-v3-turbo-groq': `enc:${Buffer.from('cipher:gsk_good', 'utf8').toString('base64')}`
        }
      }),
      'utf8'
    )

    expect(keys.getKey('language:groq')).toBeNull()
    expect(keys.getKey('speech:whisper-large-v3-turbo-groq')).toBe('gsk_good')
    expect(warnSpy).toHaveBeenCalled()
  })

  it('clears individual slots and removes the file once empty', () => {
    const { file } = setup()
    const keys = createStore(file)

    expect(() => keys.clearKey('language:groq')).not.toThrow()

    keys.setKey('language:groq', 'gsk_one')
    keys.setKey('speech:custom-server', 'custom_two')
    expect(existsSync(accountFile(file))).toBe(true)

    keys.clearKey('language:groq')
    expect(existsSync(accountFile(file))).toBe(true)
    expect(keys.getKey('language:groq')).toBeNull()
    expect(keys.getKey('speech:custom-server')).toBe('custom_two')

    keys.clearKey('speech:custom-server')
    expect(existsSync(accountFile(file))).toBe(false)
  })

  it('rejects empty keys and returns masked previews without leaking short keys', () => {
    const { file } = setup()
    const keys = createStore(file)

    expect(() => keys.setKey('language:groq', '')).toThrow('Enter an API key.')
    expect(() => keys.setKey('language:groq', '   ')).toThrow('Enter an API key.')
    expect(keys.getMaskedKey('language:groq')).toBeNull()

    keys.setKey('language:groq', 'gsk_123456789xyz')
    expect(keys.getMaskedKey('language:groq')).toBe('gsk_••••9xyz')

    keys.setKey('speech:custom-server', 'abcd')
    expect(keys.getMaskedKey('speech:custom-server')).toBe('••••')
  })

  it('falls back to plain storage when safeStorage is unavailable', () => {
    const { file } = setup()
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const keys = new ProviderKeyStore(file, {
      isEncryptionAvailable: () => false
    })
    keys.setAccountId(TEST_ACCOUNT)

    keys.setKey('language:groq', 'gsk_plain_fallback')

    expect(warnSpy).toHaveBeenCalled()
    expect(keys.getKey('language:groq')).toBe('gsk_plain_fallback')
  })

  it('supports all built-in language provider slots independently and rejects dynamic custom_<id> slots', () => {
    const { file } = setup()
    const keys = createStore(file)

    const builtInSlots: ProviderKeySlot[] = [
      'language:openai',
      'language:anthropic',
      'language:groq',
      'language:gemini',
      'language:deepseek',
      'language:openrouter',
      'language:sarvam',
      'language:mistral',
      'language:custom'
    ]

    for (const slot of builtInSlots) {
      expect(isProviderKeySlot(slot)).toBe(true)
      keys.setKey(slot, `secret_for_${slot}`)
    }

    for (const slot of builtInSlots) {
      expect(keys.getKey(slot)).toBe(`secret_for_${slot}`)
    }

    // Reloading from disk preserves built-in slots including language:custom and language:sarvam.
    const reloaded = createStore(file)
    expect(reloaded.getKey('language:custom')).toBe('secret_for_language:custom')
    expect(reloaded.getKey('language:anthropic')).toBe('secret_for_language:anthropic')
    expect(reloaded.getKey('language:sarvam')).toBe('secret_for_language:sarvam')

    // Non-Groq language slots never reuse speech Groq keys.
    expect(reloaded.findReusableGroqKey('language:openai')).toBeNull()
    expect(reloaded.findReusableGroqKey('language:sarvam')).toBeNull()
    expect(reloaded.findReusableGroqKey('language:custom')).toBeNull()

    reloaded.clearKey('language:sarvam')
    expect(reloaded.getKey('language:sarvam')).toBeNull()

    // Invalid and removed dynamic custom_<id> slots are rejected by isProviderKeySlot.
    expect(isProviderKeySlot('language:azure')).toBe(false)
    expect(isProviderKeySlot('language:custom_123')).toBe(false)
    expect(isProviderKeySlot('language:custom_17123456789')).toBe(false)
    expect(isProviderKeySlot('language:custom_')).toBe(false)
    expect(isProviderKeySlot('language:custom_bad space')).toBe(false)
    expect(isProviderKeySlot('other:openai')).toBe(false)
  })

  it('rejects invalid slots on setKey without writing them and safely ignores them on getKey/clearKey', () => {
    const { file } = setup()
    const keys = createStore(file)

    expect(() => keys.setKey('speech:bogus' as ProviderKeySlot, 'secret')).toThrow(
      /invalid provider key slot/i
    )
    expect(() => keys.setKey('language:custom_123' as ProviderKeySlot, 'secret')).toThrow(
      /invalid provider key slot/i
    )
    expect(() => keys.setKey('__proto__' as ProviderKeySlot, 'secret')).toThrow(
      /invalid provider key slot/i
    )
    expect(existsSync(accountFile(file))).toBe(false)

    keys.setKey('language:groq', 'gsk_valid')
    expect(keys.getKey('speech:bogus' as ProviderKeySlot)).toBeNull()
    expect(() => keys.clearKey('speech:bogus' as ProviderKeySlot)).not.toThrow()
    expect(keys.getKey('language:groq')).toBe('gsk_valid')
  })

  it('supports new BYOK cloud speech slots and generalized REUSABLE_KEY_GROUPS reuse', () => {
    const { file } = setup()
    const keys = createStore(file)

    expect(Object.keys(REUSABLE_KEY_GROUPS).sort()).toEqual([
      'deepgram',
      'gemini',
      'groq',
      'openai',
      'openrouter',
      'sarvam'
    ])

    const pairs: Array<[ProviderKeySlot, ProviderKeySlot, string]> = [
      ['speech:saaras-v3-sarvam', 'language:sarvam', 'sarvam_shared_key'],
      ['speech:openai-transcribe', 'language:openai', 'sk-openai-shared'],
      ['speech:gemini-transcribe', 'language:gemini', 'AIzaSharedGeminiKey'],
      ['speech:openrouter-transcribe', 'language:openrouter', 'sk-or-shared']
    ]

    for (const [speechSlot, langSlot, secret] of pairs) {
      expect(isProviderKeySlot(speechSlot)).toBe(true)
      expect(keys.hasReusableKeyForSlot(speechSlot)).toBe(false)
      expect(keys.findReusableKeyForSlot(speechSlot)).toBeNull()

      keys.setKey(langSlot, secret)
      expect(keys.hasReusableKeyForSlot(speechSlot)).toBe(true)
      expect(keys.findReusableKeyForSlot(speechSlot)).toBe(secret)
      expect(keys.hasReusableKeyForSlot(langSlot)).toBe(false)

      keys.setKey(speechSlot, `${secret}_speech`)
      expect(keys.findReusableKeyForSlot(langSlot)).toBe(`${secret}_speech`)
    }

    expect(keys.hasReusableKeyForSlot('speech:custom-server')).toBe(false)
    expect(keys.findReusableKeyForSlot('speech:custom-server')).toBeNull()
  })

  it('isolates keys by account and never reveals one account to another', () => {
    const { file } = setup()
    const first = createStore(file, {}, 'account-a')
    first.setKey('language:groq', 'gsk_account_a')

    const second = createStore(file, {}, 'account-b')
    expect(second.getKey('language:groq')).toBeNull()
    expect(second.hasKey('language:groq')).toBe(false)
    expect(second.findReusableGroqKey('speech:whisper-large-v3-turbo-groq')).toBeNull()

    second.setKey('language:groq', 'gsk_account_b')
    expect(second.getKey('language:groq')).toBe('gsk_account_b')
    expect(first.getKey('language:groq')).toBe('gsk_account_a')

    // Switching accounts on the same instance switches the file scope.
    second.setAccountId('account-a')
    expect(second.getKey('language:groq')).toBe('gsk_account_a')
  })

  it('returns no keys and ignores writes while signed out', () => {
    const { file } = setup()
    const signedOut = createStore(file, {}, null)

    expect(signedOut.getKey('language:groq')).toBeNull()
    expect(signedOut.hasKey('language:groq')).toBe(false)
    expect(signedOut.getMaskedKey('language:groq')).toBeNull()
    expect(() => signedOut.setKey('language:groq', 'gsk_signed_out')).not.toThrow()
    expect(() => signedOut.clearKey('language:groq')).not.toThrow()
    expect(existsSync(accountFile(file))).toBe(false)
    expect(existsSync(file)).toBe(false)
  })

  it('migrates the legacy device-wide key file to the first account only', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        slots: { 'language:groq': 'plain:gsk_legacy_device_key' }
      }),
      'utf8'
    )

    const first = createStore(file, {}, 'account-a')
    expect(first.getKey('language:groq')).toBe('gsk_legacy_device_key')

    const second = createStore(file, {}, 'account-b')
    expect(second.getKey('language:groq')).toBeNull()
    expect(second.hasKey('language:groq')).toBe(false)

    // The legacy base file is claimed exactly once.
    expect(existsSync(file)).toBe(false)
  })
})
