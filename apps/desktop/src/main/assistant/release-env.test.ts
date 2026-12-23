import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { loadEnvFiles } from './env'

it('ignores development environment files when running the packaged application', () => {
  const dir = mkdtempSync(join(tmpdir(), 'voicedesk-env-'))
  const path = join(dir, '.env.local')
  const key = 'VOICEDESK_TEST_ENV_' + process.pid
  const previous = process.env[key]
  try {
    delete process.env[key]
    writeFileSync(path, key + '=development-only\n')
    loadEnvFiles([path], true)
    expect(process.env[key]).toBeUndefined()
  } finally {
    if (previous === undefined) delete process.env[key]
    else process.env[key] = previous
    rmSync(dir, { recursive: true, force: true })
  }
})
