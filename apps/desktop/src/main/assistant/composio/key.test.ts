import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ComposioKeyStore, accountScopedFilePath } from './key'

const directories: string[] = []
const TEST_ACCOUNT = 'account-a'

function setup(): { directory: string; file: string } {
  const directory = mkdtempSync(join(tmpdir(), 'kestrel-composio-key-'))
  directories.push(directory)
  return { directory, file: join(directory, 'kestrel-composio.json') }
}

function createStore(
  filePath: string,
  accountId: string | null = TEST_ACCOUNT,
  options: { allowEnvFallback?: boolean } = {}
): ComposioKeyStore {
  const store = new ComposioKeyStore(filePath, {
    encrypt: (plain) => Buffer.from(`cipher:${plain}`, 'utf8').toString('base64'),
    decrypt: (cipher) =>
      Buffer.from(cipher, 'base64').toString('utf8').replace(/^cipher:/, ''),
    ...options
  })
  store.setAccountId(accountId)
  return store
}

function accountFile(basePath: string, accountId: string = TEST_ACCOUNT): string {
  return accountScopedFilePath(basePath, accountId)
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('ComposioKeyStore account scoping', () => {
  it('isolates stored keys by account', () => {
    const { file } = setup()
    const first = createStore(file, 'account-a')
    first.save('composio-secret-a')

    expect(first.hasStored()).toBe(true)
    expect(first.read()).toEqual({ source: 'stored', key: 'composio-secret-a' })

    const second = createStore(file, 'account-b')
    expect(second.hasStored()).toBe(false)
    expect(second.read()).toEqual({ source: null, key: null })

    second.save('composio-secret-b')
    expect(second.read()).toEqual({ source: 'stored', key: 'composio-secret-b' })
    expect(first.read()).toEqual({ source: 'stored', key: 'composio-secret-a' })

    first.clear()
    expect(first.hasStored()).toBe(false)
    expect(second.hasStored()).toBe(true)
  })

  it('reports no key and ignores writes while signed out', () => {
    const { file } = setup()
    const signedOut = createStore(file, null)

    signedOut.save('composio-secret')
    expect(signedOut.hasStored()).toBe(false)
    expect(signedOut.read()).toEqual({ source: null, key: null })
    expect(() => signedOut.clear()).not.toThrow()
    expect(existsSync(accountFile(file))).toBe(false)
    expect(existsSync(file)).toBe(false)
  })

  it('migrates the legacy device-wide key file to the first account only', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({ version: 0, plain: 'legacy-composio-secret' }),
      'utf8'
    )

    const first = createStore(file, 'account-a')
    expect(first.read()).toEqual({ source: 'stored', key: 'legacy-composio-secret' })

    const second = createStore(file, 'account-b')
    expect(second.hasStored()).toBe(false)
    expect(second.read()).toEqual({ source: null, key: null })

    expect(existsSync(file)).toBe(false)
  })
})
