import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { defaultKestrelHome } from './nemo-server'
import { resolveDefaultKokoroModelId } from './speech-synthesizer'

const config = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))

describe('Windows desktop package', () => {
  it('loads Kokoro from the local downloaded model directory', () => {
    expect(resolveDefaultKokoroModelId()).toBe(join(defaultKestrelHome(), 'models', 'kokoro-q8'))
  })

  it('excludes cached models and keeps only the five supported Kokoro voices', () => {
    expect(config).toContain('!node_modules/@huggingface/transformers/.cache/**/*')
    expect(config).not.toMatch(/from:\s*[^\n]*\.cache|models\/kokoro|check-kokoro\.cjs/)
    expect(config).toContain(
      '!node_modules/kokoro-js/voices/!(af_heart|af_bella|af_nicole|am_michael|bm_george).bin'
    )
  })

  it.each([
    'vgpu',
    'react',
    'react-dom',
    'orb-ui',
    '@radix-ui/react-slot',
    'class-variance-authority',
    'clsx',
    'framer-motion',
    'tailwind-merge'
  ])('keeps bundled renderer dependency %s out of production dependencies', (name) => {
    expect(manifest.devDependencies[name]).toBeTruthy()
    expect(manifest.dependencies[name]).toBeUndefined()
  })
})
