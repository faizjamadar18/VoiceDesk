import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_HANDS_FREE_HOTKEY, isLanguageModelProviderId } from '../shared/types'
import { DEFAULT_AGENT_MEMORY_SETTINGS, DEFAULT_SETTINGS, SettingsStore } from './settings-store'

const directories: string[] = []
const TEST_ACCOUNT = 'account-a'

function setup() {
  const directory = mkdtempSync(join(tmpdir(), 'kestrel-settings-'))
  directories.push(directory)
  return { directory, file: join(directory, 'settings.json') }
}

/** Account-scoped store used by the persistence tests. */
function createStore(file: string, accountId: string | null = TEST_ACCOUNT): SettingsStore {
  const store = new SettingsStore(file)
  store.setAccountId(accountId)
  return store
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    rmSync(directory, { recursive: true, force: true })
  }
})

describe('SettingsStore', () => {
  it('returns defaults when the file is missing', () => {
    const { file } = setup()
    const store = createStore(file)

    expect(store.exists()).toBe(false)
    expect(store.load()).toEqual(DEFAULT_SETTINGS)
  })

  it('defaults dictationHotkey to Control+Shift', () => {
    const { file } = setup()
    const store = createStore(file)

    expect(store.load().dictationHotkey).toBe('Control+Shift')
    expect(DEFAULT_SETTINGS.dictationHotkey).toBe('Control+Shift')
  })

  it('defaults the agent hotkey to Control+Alt', () => {
    const { file } = setup()
    const store = createStore(file)

    expect(store.load().hotkey).toBe('Control+Alt')
    expect(DEFAULT_SETTINGS.hotkey).toBe('Control+Alt')
  })

  it('migrates a stored Control+Space agent hotkey on load', () => {
    const { file } = setup()
    writeFileSync(file, JSON.stringify({ hotkey: 'Control+Space', asrMode: 'fake' }), 'utf8')

    const settings = createStore(file).load()

    expect(settings.hotkey).toBe('Control+Alt')
    expect(settings.asrMode).toBe('fake')
  })

  it('does not migrate other stored agent hotkeys', () => {
    const { file } = setup()
    writeFileSync(file, JSON.stringify({ hotkey: 'Alt+F8', asrMode: 'fake' }), 'utf8')

    expect(createStore(file).load().hotkey).toBe('Alt+F8')
  })

  it('keeps an explicit non-default agent hotkey across a reload', () => {
    const { file } = setup()
    const store = createStore(file)

    store.save({ hotkey: 'Control+Alt+Space' })

    expect(createStore(file).load().hotkey).toBe('Control+Alt+Space')
  })

  it('saves a modifier-only agent hotkey', () => {
    const { file } = setup()
    const store = createStore(file)

    store.save({ hotkey: 'Alt+Shift' })

    expect(store.load().hotkey).toBe('Alt+Shift')
  })

  it('includes the default dictation settings', () => {
    const { file } = setup()
    const store = createStore(file)

    const settings = store.load()

    expect(settings.dictation).toEqual(DEFAULT_SETTINGS.dictation)
    expect(settings.dictation.polishStyle).toBe('light')
    expect(settings.dictation.writingContexts).toHaveLength(4)
  })

  it('does not share the default dictation objects between loads', () => {
    const { file } = setup()
    const store = createStore(file)

    const first = store.load()
    first.dictation.writingContexts[0].assignedApps.push('Slack')

    expect(store.load().dictation.writingContexts[0].assignedApps).toEqual([])
  })

  it('persists and reloads a valid hotkey and mode', () => {
    const { file } = setup()
    const store = createStore(file)

    const saved = store.save({ hotkey: 'Alt+F8', asrMode: 'fake' })

    expect(saved).toEqual({
      hotkey: 'Alt+F8',
      agentHotkeys: ['Alt+F8'],
      dictationHotkey: 'Control+Shift',
      dictationHotkeys: ['Control+Shift'],
      handsFreeHotkey: DEFAULT_HANDS_FREE_HOTKEY,
      dictationDoubleTapEnabled: true,
      agentDoubleTapEnabled: true,
      asrMode: 'fake',
      appearanceTheme: 'system',
      agentVoiceId: DEFAULT_SETTINGS.agentVoiceId,
      agentVoiceSpeed: DEFAULT_SETTINGS.agentVoiceSpeed,
      agentVoiceEnabled: DEFAULT_SETTINGS.agentVoiceEnabled,
      dictation: DEFAULT_SETTINGS.dictation,
      speech: DEFAULT_SETTINGS.speech,
      languageModel: DEFAULT_SETTINGS.languageModel,
      agentMemory: DEFAULT_SETTINGS.agentMemory
    })
    expect(store.exists()).toBe(true)
    expect(createStore(file).load()).toEqual(saved)
  })

  it('rejects an invalid hotkey without writing it', () => {
    const { file } = setup()
    const store = createStore(file)

    expect(() => store.save({ hotkey: 'Space' })).toThrow(/key combination/i)
    expect(store.load()).toEqual(DEFAULT_SETTINGS)
  })

  it('loads valid JSON preceded by a UTF-8 BOM without falling back to defaults', () => {
    const { file } = setup()
    writeFileSync(
      file,
      `\uFEFF${JSON.stringify({ hotkey: 'Alt+F9', asrMode: 'fake' })}`,
      'utf8'
    )

    const loaded = createStore(file).load()
    expect(loaded.hotkey).toBe('Alt+F9')
    expect(loaded.asrMode).toBe('fake')
  })

  it('falls back to defaults for corrupt JSON and bad fields', () => {
    const { file } = setup()
    writeFileSync(file, '{not json', 'utf8')
    expect(createStore(file).load()).toEqual(DEFAULT_SETTINGS)

    writeFileSync(file, JSON.stringify({ hotkey: 'A', asrMode: 'cloud' }), 'utf8')
    expect(createStore(file).load()).toEqual(DEFAULT_SETTINGS)
  })

  it('loads dictation defaults from a settings file written before dictation existed', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({ hotkey: 'Alt+F8', dictationHotkey: 'Alt+Shift', asrMode: 'fake' }),
      'utf8'
    )

    const settings = createStore(file).load()

    expect(settings.hotkey).toBe('Alt+F8')
    expect(settings.dictationHotkey).toBe('Alt+Shift')
    expect(settings.asrMode).toBe('fake')
    expect(settings.dictation).toEqual(DEFAULT_SETTINGS.dictation)
  })

  it('persists a dictation patch and reloads it', () => {
    const { file } = setup()
    const store = createStore(file)

    store.save({
      dictation: {
        ...DEFAULT_SETTINGS.dictation,
        polishStyle: 'polished',
        activeContextType: 'work_chat',
        spellingEntries: [{ id: 'spell-1', text: 'Kestrel', auto_added: true }],
        showSpellingExamples: false
      }
    })

    const reloaded = createStore(file).load()

    expect(reloaded.dictation.polishStyle).toBe('polished')
    expect(reloaded.dictation.activeContextType).toBe('work_chat')
    expect(reloaded.dictation.spellingEntries).toEqual([
      { id: 'spell-1', text: 'Kestrel', description: undefined, auto_added: true }
    ])
    expect(reloaded.dictation.showSpellingExamples).toBe(false)
    expect(reloaded.hotkey).toBe(DEFAULT_SETTINGS.hotkey)
  })

  it('normalizes a corrupt dictation value without losing other fields', () => {
    const { file } = setup()
    writeFileSync(file, JSON.stringify({ hotkey: 'Alt+F8', asrMode: 'fake', dictation: 'nope' }), 'utf8')

    const settings = createStore(file).load()

    expect(settings.hotkey).toBe('Alt+F8')
    expect(settings.asrMode).toBe('fake')
    expect(settings.dictation).toEqual(DEFAULT_SETTINGS.dictation)

    writeFileSync(
      file,
      JSON.stringify({ hotkey: 'Alt+F8', asrMode: 'fake', dictation: { polishStyle: 'shiny', activeContextType: 'meeting' } }),
      'utf8'
    )

    const partial = createStore(file).load()

    expect(partial.hotkey).toBe('Alt+F8')
    expect(partial.asrMode).toBe('fake')
    expect(partial.dictation.polishStyle).toBe('light')
    expect(partial.dictation.activeContextType).toBe('personal_chat')
  })

  it('keeps existing fields when saving a partial patch', () => {
    const { file } = setup()
    const store = createStore(file)
    store.save({ hotkey: 'Control+Alt+Space', asrMode: 'fake' })

    const saved = store.save({ asrMode: 'nemo' })

    expect(saved.hotkey).toBe('Control+Alt+Space')
    expect(saved.asrMode).toBe('nemo')
  })

  it('migrates the removed whisper mode to the streaming engine', () => {
    const { file } = setup()
    writeFileSync(file, JSON.stringify({ asrMode: 'whisper' }), 'utf8')

    expect(createStore(file).load().asrMode).toBe('nemo')
  })

  it('includes default speech and languageModel metadata', () => {
    const { file } = setup()
    const settings = createStore(file).load()

    expect(settings.speech).toEqual({
      activeModelId: null,
      customServer: {
        baseUrl: '',
        model: '',
        configured: false
      }
    })
    expect(settings.languageModel).toEqual({
      provider: 'groq',
      connected: false,
      model: 'openai/gpt-oss-20b',
      configs: {},
      learnedTextOnlyModels: {}
    })
    expect('customApiEntries' in settings.languageModel).toBe(false)
  })

  it('does not share default speech or languageModel objects between loads', () => {
    const { file } = setup()
    const store = createStore(file)

    const first = store.load()
    first.speech.activeModelId = 'parakeet-tdt-0.6b-v2'
    first.speech.customServer.baseUrl = 'http://localhost:8000'
    first.languageModel.connected = true
    first.languageModel.configs.openai = {
      provider: 'openai',
      connected: true,
      model: 'gpt-5.4-nano'
    }
    first.languageModel.learnedTextOnlyModels['groq::openai/gpt-oss-20b'] = 12345

    const second = store.load()
    expect(second.speech.activeModelId).toBeNull()
    expect(second.speech.customServer.baseUrl).toBe('')
    expect(second.languageModel.connected).toBe(false)
    expect(second.languageModel.configs).toEqual({})
    expect(second.languageModel.learnedTextOnlyModels).toEqual({})
  })

  it('normalizes legacy settings files without speech or languageModel fields', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({ hotkey: 'Alt+F8', dictationHotkey: 'Alt+Shift', asrMode: 'fake' }),
      'utf8'
    )

    const settings = createStore(file).load()

    expect(settings.speech).toEqual(DEFAULT_SETTINGS.speech)
    expect(settings.languageModel).toEqual(DEFAULT_SETTINGS.languageModel)
  })

  it('migrates legacy Groq languageModel settings into configs.groq and strips visionModel', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({
        languageModel: {
          provider: 'groq',
          connected: true,
          model: 'openai/gpt-oss-120b',
          visionModel: 'qwen/qwen3.8-27b'
        }
      }),
      'utf8'
    )

    const loaded = createStore(file).load()
    expect(loaded.languageModel).toEqual({
      provider: 'groq',
      connected: true,
      model: 'openai/gpt-oss-120b',
      configs: {
        groq: {
          provider: 'groq',
          connected: true,
          model: 'openai/gpt-oss-120b'
        }
      },
      learnedTextOnlyModels: {}
    })
    expect('visionModel' in loaded.languageModel).toBe(false)
  })

  it('persists valid speech and multi-provider languageModel fields and strips any stray secrets', () => {
    const { file } = setup()
    const store = createStore(file)

    store.save({
      speech: {
        activeModelId: 'custom-server',
        customServer: {
          baseUrl: '  https://stt.example.com/v1/  ',
          model: '  whisper-1  ',
          configured: true
        }
      },
      languageModel: {
        provider: 'custom',
        connected: true,
        model: 'llama3.2',
        baseUrl: '  http://localhost:11434/v1/  ',
        customApiFormat: 'responses',
        acceptsImages: true,
        configs: {
          groq: {
            provider: 'groq',
            connected: true,
            model: 'openai/gpt-oss-120b'
          },
          custom: {
            provider: 'custom',
            connected: true,
            model: 'llama3.2',
            baseUrl: 'http://localhost:11434/v1/',
            customApiFormat: 'responses',
            acceptsImages: true
          }
        },
        learnedTextOnlyModels: {
          'openai::gpt-5.4-nano': 1700000001000,
          'groq::cleared': 0
        }
      }
    })

    // Simulate stray plaintext API key written directly into the settings JSON.
    const onDisk = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const accountOnDisk = (onDisk.accounts as Record<string, Record<string, unknown>>)[TEST_ACCOUNT]
    ;(accountOnDisk.speech as Record<string, unknown>).apiKey = 'gsk_leak'
    ;((accountOnDisk.speech as Record<string, unknown>).customServer as Record<string, unknown>).apiKey = 'secret'
    ;(accountOnDisk.languageModel as Record<string, unknown>).apiKey = 'gsk_leak_2'
    ;(((accountOnDisk.languageModel as Record<string, unknown>).configs as Record<string, Record<string, unknown>>).groq).apiKey =
      'gsk_leak_3'
    writeFileSync(file, JSON.stringify(onDisk), 'utf8')

    const reloaded = createStore(file).load()
    expect(reloaded.speech).toEqual({
      activeModelId: 'custom-server',
      customServer: {
        baseUrl: 'https://stt.example.com/v1',
        model: 'whisper-1',
        configured: true
      }
    })
    expect(reloaded.languageModel).toEqual({
      provider: 'custom',
      connected: true,
      model: 'llama3.2',
      baseUrl: 'http://localhost:11434/v1',
      customApiFormat: 'responses',
      acceptsImages: true,
      configs: {
        groq: {
          provider: 'groq',
          connected: true,
          model: 'openai/gpt-oss-120b'
        },
        custom: {
          provider: 'custom',
          connected: true,
          model: 'llama3.2',
          baseUrl: 'http://localhost:11434/v1',
          customApiFormat: 'responses',
          acceptsImages: true
        }
      },
      learnedTextOnlyModels: {
        'openai::gpt-5.4-nano': 1700000001000
      }
    })
    expect('apiKey' in reloaded.speech).toBe(false)
    expect('apiKey' in reloaded.speech.customServer).toBe(false)
    expect('apiKey' in reloaded.languageModel).toBe(false)
    expect('apiKey' in reloaded.languageModel.configs.groq).toBe(false)

    // Saving an unrelated patch preserves normalized speech/languageModel without stray keys.
    const resaved = store.save({ hotkey: 'Alt+F9' })
    expect(resaved.speech.activeModelId).toBe('custom-server')
    expect(resaved.languageModel.connected).toBe(true)
    expect(readFileSync(file, 'utf8')).not.toContain('gsk_leak')
  })

  it('normalizes invalid speech model ids, legacy custom_* providers/customApiEntries, and corrupt blocks', () => {
    expect(isLanguageModelProviderId('custom')).toBe(true)
    expect(isLanguageModelProviderId('custom_123')).toBe(false)

    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({
        speech: {
          activeModelId: 'unknown-model',
          customServer: 'bad'
        },
        languageModel: {
          provider: 'custom_1700000000000',
          connected: true,
          model: 'llama3.2',
          baseUrl: 'http://localhost:11434/v1',
          customApiFormat: 'responses',
          acceptsImages: true,
          configs: {
            bedrock: { provider: 'bedrock', connected: true, model: 'bad' },
            custom_1700000000000: {
              provider: 'custom_1700000000000',
              connected: true,
              model: 'llama3.2',
              baseUrl: 'http://localhost:11434/v1'
            },
            anthropic: { provider: 'anthropic', connected: true, model: '  claude-haiku-4-5  ' }
          },
          customApiEntries: [
            { id: 'custom_1700000000000', name: 'Legacy Custom' },
            { id: 'custom_2', name: '  Valid Server  ' }
          ],
          learnedTextOnlyModels: {
            'openai::bad': -5,
            'groq::ok': 1700000000000
          }
        }
      }),
      'utf8'
    )

    const settings = createStore(file).load()
    expect(settings.speech).toEqual(DEFAULT_SETTINGS.speech)
    expect(settings.languageModel).toEqual({
      provider: 'groq',
      connected: false,
      model: 'openai/gpt-oss-20b',
      configs: {
        anthropic: {
          provider: 'anthropic',
          connected: true,
          model: 'claude-haiku-4-5'
        }
      },
      learnedTextOnlyModels: {
        'groq::ok': 1700000000000
      }
    })
    expect('customApiEntries' in settings.languageModel).toBe(false)
  })

  it('allows configured speech custom server without requiring a model name', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'kestrel-settings-'))
    try {
      const file = join(dir, 'settings.json')

      const store = createStore(file)
      const saved = store.save({
        speech: {
          activeModelId: 'custom-server',
          customServer: {
            baseUrl: 'http://127.0.0.1:8080/',
            model: '',
            configured: true
          }
        }
      })

      expect(saved.speech.customServer).toEqual({
        baseUrl: 'http://127.0.0.1:8080',
        model: '',
        configured: true
      })
      expect(createStore(file).load().speech.customServer.configured).toBe(true)
    } finally {
      const { rmSync } = await import('node:fs')
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('preserves and normalizes speech.cloud model overrides while stripping unknown models or stray keys', () => {
    const { file } = setup()
    const store = createStore(file)

    store.save({
      speech: {
        activeModelId: 'openrouter-transcribe',
        customServer: { baseUrl: '', model: '', configured: false },
        cloud: {
          'openrouter-transcribe': { model: '  openai/whisper-large-v3  ' }
        }
      }
    })

    const onDisk = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const accountOnDisk = (onDisk.accounts as Record<string, Record<string, unknown>>)[TEST_ACCOUNT]
    const speechOnDisk = accountOnDisk.speech as Record<string, unknown>
    const cloudOnDisk = speechOnDisk.cloud as Record<string, Record<string, unknown>>
    cloudOnDisk['openrouter-transcribe'].apiKey = 'sk-or-should-strip'
    cloudOnDisk['unknown-cloud-id'] = { model: 'bad' }
    cloudOnDisk['gemini-transcribe'] = { model: '   ' }
    writeFileSync(file, JSON.stringify(onDisk), 'utf8')

    const reloaded = createStore(file).load()
    expect(reloaded.speech.activeModelId).toBe('openrouter-transcribe')
    expect(reloaded.speech.cloud).toEqual({
      'openrouter-transcribe': { model: 'openai/whisper-large-v3' }
    })

    store.save({ hotkey: 'Alt+F9' })
    expect(readFileSync(file, 'utf8')).not.toContain('sk-or-should-strip')
  })

  it('defaults appearanceTheme to system', () => {
    const { file } = setup()
    const store = createStore(file)

    expect(DEFAULT_SETTINGS.appearanceTheme).toBe('system')
    expect(store.load().appearanceTheme).toBe('system')
  })

  it('persists and reloads valid appearanceTheme values', () => {
    const { file } = setup()
    const store = createStore(file)

    for (const appearanceTheme of ['light', 'dark', 'system'] as const) {
      const saved = store.save({ appearanceTheme })
      expect(saved.appearanceTheme).toBe(appearanceTheme)
      expect(createStore(file).load().appearanceTheme).toBe(appearanceTheme)
    }
  })

  it('falls back to system for invalid appearanceTheme values and preserves appearanceTheme across unrelated patches', () => {
    const { file } = setup()
    writeFileSync(file, JSON.stringify({ appearanceTheme: 'sepia' }), 'utf8')
    expect(createStore(file).load().appearanceTheme).toBe('system')

    writeFileSync(file, JSON.stringify({ appearanceTheme: 42 }), 'utf8')
    expect(createStore(file).load().appearanceTheme).toBe('system')

    const store = createStore(file)
    store.save({ appearanceTheme: 'dark' })
    const resaved = store.save({ hotkey: 'Alt+F9' })
    expect(resaved.appearanceTheme).toBe('dark')
    expect(createStore(file).load().appearanceTheme).toBe('dark')
  })

  it('defaults agentVoiceId, agentVoiceSpeed, and agentVoiceEnabled', () => {
    const { file } = setup()
    const store = createStore(file)

    expect(DEFAULT_SETTINGS.agentVoiceId).toBe('gemini-live-zephyr')
    expect(DEFAULT_SETTINGS.agentVoiceSpeed).toBe(1.2)
    expect(DEFAULT_SETTINGS.agentVoiceEnabled).toBe(true)

    expect(store.load()).toMatchObject({
      agentVoiceId: 'gemini-live-zephyr',
      agentVoiceSpeed: 1.2,
      agentVoiceEnabled: true
    })
  })

  it('persists, reloads, and normalizes agentVoiceId (including legacy aliases), agentVoiceSpeed, and agentVoiceEnabled', () => {
    const { file } = setup()
    const store = createStore(file)

    const saved = store.save({
      agentVoiceId: 'fish-jarvis',
      agentVoiceSpeed: 1.8,
      agentVoiceEnabled: false
    })

    expect(saved.agentVoiceId).toBe('xai-leo')
    expect(saved.agentVoiceSpeed).toBe(2.0)
    expect(saved.agentVoiceEnabled).toBe(false)

    const reloaded = createStore(file).load()
    expect(reloaded.agentVoiceId).toBe('xai-leo')
    expect(reloaded.agentVoiceSpeed).toBe(2.0)
    expect(reloaded.agentVoiceEnabled).toBe(false)

    // Unrelated partial save preserves agent voice settings
    const resaved = store.save({ hotkey: 'Alt+F9' })
    expect(resaved.agentVoiceId).toBe('xai-leo')
    expect(resaved.agentVoiceSpeed).toBe(2.0)
    expect(resaved.agentVoiceEnabled).toBe(false)
  })

  it('normalizes legacy aliases and invalid agent voice fields from disk on load', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({
        agentVoiceId: 'openai-echo',
        agentVoiceSpeed: 0.9,
        agentVoiceEnabled: 'yes'
      }),
      'utf8'
    )

    const loaded = createStore(file).load()
    expect(loaded.agentVoiceId).toBe('gemini-live-umbriel')
    expect(loaded.agentVoiceSpeed).toBe(0.85)
    expect(loaded.agentVoiceEnabled).toBe(true)

    writeFileSync(
      file,
      JSON.stringify({
        agentVoiceId: 'unknown-voice-id',
        agentVoiceSpeed: Number.NaN,
        agentVoiceEnabled: false
      }),
      'utf8'
    )

    const fallbackLoaded = createStore(file).load()
    expect(fallbackLoaded.agentVoiceId).toBe('gemini-live-zephyr')
    expect(fallbackLoaded.agentVoiceSpeed).toBe(1.2)
    expect(fallbackLoaded.agentVoiceEnabled).toBe(false)
  })

  it('defaults agentMemory and does not share objects between loads', () => {
    const { file } = setup()
    const store = createStore(file)

    expect(DEFAULT_AGENT_MEMORY_SETTINGS).toEqual({
      firstName: '',
      lastName: '',
      preferencesMd: '',
      previousPreferencesMd: null,
      updatedAt: null
    })
    expect(DEFAULT_SETTINGS.agentMemory).toEqual(DEFAULT_AGENT_MEMORY_SETTINGS)

    const first = store.load()
    expect(first.agentMemory).toEqual(DEFAULT_AGENT_MEMORY_SETTINGS)

    first.agentMemory.firstName = 'Mutated'
    first.agentMemory.preferencesMd = 'Changed'

    const second = store.load()
    expect(second.agentMemory).toEqual(DEFAULT_AGENT_MEMORY_SETTINGS)
  })

  it('persists, reloads, and normalizes agentMemory while preserving empty string previousPreferencesMd', () => {
    const { file } = setup()
    const store = createStore(file)

    const saved = store.save({
      agentMemory: {
        firstName: '  Ada  ',
        lastName: '  Lovelace  ',
        preferencesMd: '## About\r\n- Mathematician',
        previousPreferencesMd: '',
        updatedAt: ' 2026-12-05T10:00:00.000Z '
      }
    })

    expect(saved.agentMemory).toEqual({
      firstName: 'Ada',
      lastName: 'Lovelace',
      preferencesMd: '## About\n- Mathematician',
      previousPreferencesMd: '',
      updatedAt: '2026-12-05T10:00:00.000Z'
    })

    const reloaded = createStore(file).load()
    expect(reloaded.agentMemory).toEqual(saved.agentMemory)

    // Unrelated partial save preserves agentMemory including previousPreferencesMd: ''
    const resaved = store.save({ hotkey: 'Alt+F9' })
    expect(resaved.agentMemory).toEqual(saved.agentMemory)
  })

  it('normalizes corrupt or legacy missing agentMemory fields cleanly', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({
        hotkey: 'Alt+F8',
        agentMemory: {
          firstName: 42,
          lastName: null,
          preferencesMd: ['bad'],
          previousPreferencesMd: 123,
          updatedAt: ''
        }
      }),
      'utf8'
    )

    const loaded = createStore(file).load()
    expect(loaded.hotkey).toBe('Alt+F8')
    expect(loaded.agentMemory).toEqual(DEFAULT_AGENT_MEMORY_SETTINGS)

    writeFileSync(file, JSON.stringify({ hotkey: 'Alt+F9', agentMemory: 'nope' }), 'utf8')
    expect(createStore(file).load().agentMemory).toEqual(DEFAULT_AGENT_MEMORY_SETTINGS)
  })

  it('isolates account fields per account while sharing device fields', () => {
    const { file } = setup()
    const first = createStore(file, 'account-a')

    first.save({
      hotkey: 'Alt+F8',
      asrMode: 'fake',
      agentVoiceId: 'fish-jarvis',
      agentVoiceSpeed: 1.8,
      agentVoiceEnabled: false,
      dictation: {
        ...DEFAULT_SETTINGS.dictation,
        polishStyle: 'polished'
      },
      agentMemory: {
        ...DEFAULT_AGENT_MEMORY_SETTINGS,
        firstName: 'Ada'
      }
    })

    const second = createStore(file, 'account-b')
    expect(second.load().hotkey).toBe('Alt+F8')
    expect(second.load().asrMode).toBe('fake')
    expect(second.load().agentVoiceId).toBe(DEFAULT_SETTINGS.agentVoiceId)
    expect(second.load().agentVoiceSpeed).toBe(DEFAULT_SETTINGS.agentVoiceSpeed)
    expect(second.load().agentVoiceEnabled).toBe(DEFAULT_SETTINGS.agentVoiceEnabled)
    expect(second.load().dictation).toEqual(DEFAULT_SETTINGS.dictation)
    expect(second.load().agentMemory).toEqual(DEFAULT_AGENT_MEMORY_SETTINGS)

    second.save({ agentVoiceId: 'gemini-live-umbriel', asrMode: 'nemo' })

    // Device fields are shared; account B's change wins for everyone.
    expect(createStore(file, 'account-a').load().asrMode).toBe('nemo')
    expect(createStore(file, 'account-a').load().agentVoiceId).toBe('xai-leo')
    expect(createStore(file, 'account-b').load().agentVoiceId).toBe('gemini-live-umbriel')
  })

  it('assigns legacy flat account fields to the first account only', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({
        hotkey: 'Alt+F8',
        asrMode: 'fake',
        agentVoiceId: 'fish-jarvis',
        dictation: { ...DEFAULT_SETTINGS.dictation, polishStyle: 'polished' }
      }),
      'utf8'
    )

    const first = createStore(file, 'account-a').load()
    expect(first.hotkey).toBe('Alt+F8')
    expect(first.asrMode).toBe('fake')
    expect(first.agentVoiceId).toBe('xai-leo')
    expect(first.dictation.polishStyle).toBe('polished')

    const second = createStore(file, 'account-b').load()
    expect(second.hotkey).toBe('Alt+F8')
    expect(second.asrMode).toBe('fake')
    expect(second.agentVoiceId).toBe(DEFAULT_SETTINGS.agentVoiceId)
    expect(second.dictation).toEqual(DEFAULT_SETTINGS.dictation)
  })

  it('returns account defaults when signed out while keeping device fields', () => {
    const { file } = setup()
    createStore(file, 'account-a').save({
      hotkey: 'Alt+F8',
      asrMode: 'fake',
      agentVoiceId: 'fish-jarvis',
      dictation: { ...DEFAULT_SETTINGS.dictation, polishStyle: 'polished' }
    })

    const signedOut = createStore(file, null).load()

    expect(signedOut.hotkey).toBe('Alt+F8')
    expect(signedOut.asrMode).toBe('fake')
    expect(signedOut.agentVoiceId).toBe(DEFAULT_SETTINGS.agentVoiceId)
    expect(signedOut.dictation).toEqual(DEFAULT_SETTINGS.dictation)
  })

  it('does not persist account fields while signed out', () => {
    const { file } = setup()
    const signedOut = createStore(file, null)

    signedOut.save({ agentVoiceId: 'fish-jarvis', hotkey: 'Alt+F8' })

    expect(signedOut.load().agentVoiceId).toBe(DEFAULT_SETTINGS.agentVoiceId)
    expect(createStore(file, 'account-a').load().agentVoiceId).toBe(
      DEFAULT_SETTINGS.agentVoiceId
    )
    expect(createStore(file, 'account-a').load().hotkey).toBe('Alt+F8')
  })
})
