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
      launchAtLogin: true,
      startInBackground: false,
      closeToTray: true,
      onboardingCompleted: false,
      toggleSounds: true,
      muteWhenDictating: true,
      micDeviceId: 'default',
      micSelected: 'Auto select',
      preferredMicDeviceId: 'default',
      preferredMicSelected: 'Auto select',
      micExplicitlySet: false,
      agentVoiceId: DEFAULT_SETTINGS.agentVoiceId,
      agentVoiceSpeed: DEFAULT_SETTINGS.agentVoiceSpeed,
      agentVoiceEnabled: DEFAULT_SETTINGS.agentVoiceEnabled,
      remindersEnabled: DEFAULT_SETTINGS.remindersEnabled,
      showBarAlways: DEFAULT_SETTINGS.showBarAlways,
      hideSideNotchWhenMinimized: DEFAULT_SETTINGS.hideSideNotchWhenMinimized,
      sideNotchHiddenUntil: DEFAULT_SETTINGS.sideNotchHiddenUntil,
      hideTopNotch: DEFAULT_SETTINGS.hideTopNotch,
      dictation: DEFAULT_SETTINGS.dictation,
      speech: DEFAULT_SETTINGS.speech,
      languageModel: DEFAULT_SETTINGS.languageModel,
      agentMemory: DEFAULT_SETTINGS.agentMemory,
      integrationActionPermissions: DEFAULT_SETTINGS.integrationActionPermissions,
      nativeActionToggles: DEFAULT_SETTINGS.nativeActionToggles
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
      model: 'qwen/qwen3.8-27b',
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
      model: 'qwen/qwen3.8-27b',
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

  it('preserves explicit persisted openai/gpt-oss-20b selection without overwriting it', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({
        languageModel: {
          provider: 'groq',
          connected: true,
          model: 'openai/gpt-oss-20b',
          configs: {
            groq: {
              provider: 'groq',
              connected: true,
              model: 'openai/gpt-oss-20b'
            }
          },
          learnedTextOnlyModels: {}
        }
      }),
      'utf8'
    )

    const loaded = createStore(file).load()
    expect(loaded.languageModel).toEqual({
      provider: 'groq',
      connected: true,
      model: 'openai/gpt-oss-20b',
      configs: {
        groq: {
          provider: 'groq',
          connected: true,
          model: 'openai/gpt-oss-20b'
        }
      },
      learnedTextOnlyModels: {}
    })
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

  it('persists and reloads up to 5 agentHotkeys and dictationHotkeys and keeps singular fields in sync', () => {
    const { file } = setup()
    const store = createStore(file)

    const agentList = ['Ctrl+Alt', 'Alt+F8', 'Alt+F9', 'Control+Space', 'Meta+J']
    const dictationList = ['Ctrl+Shift', 'Alt+F10', 'Alt+F11', 'Shift+F12', 'Meta+K']

    const saved = store.save({
      agentHotkeys: agentList,
      dictationHotkeys: dictationList
    })

    expect(saved.agentHotkeys).toEqual([
      'Control+Alt',
      'Alt+F8',
      'Alt+F9',
      'Control+Space',
      'Meta+J'
    ])
    expect(saved.hotkey).toBe('Control+Alt')
    expect(saved.dictationHotkeys).toEqual([
      'Control+Shift',
      'Alt+F10',
      'Alt+F11',
      'Shift+F12',
      'Meta+K'
    ])
    expect(saved.dictationHotkey).toBe('Control+Shift')

    const reloaded = createStore(file).load()
    expect(reloaded.agentHotkeys).toEqual(saved.agentHotkeys)
    expect(reloaded.hotkey).toBe('Control+Alt')
    expect(reloaded.dictationHotkeys).toEqual(saved.dictationHotkeys)
    expect(reloaded.dictationHotkey).toBe('Control+Shift')
  })

  it('normalizes, deduplicates equivalent shortcuts, and caps at 5 on load', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({
        agentHotkeys: [
          'Ctrl+Alt',
          'Control+Alt',
          'Alt+Ctrl',
          'bad-key',
          'Alt+F8',
          'Alt+F9',
          'Alt+F10',
          'Alt+F11',
          'Alt+F12'
        ],
        dictationHotkeys: ['Shift+Ctrl', 'Control+Shift', 'Alt+Shift']
      }),
      'utf8'
    )

    const loaded = createStore(file).load()
    expect(loaded.agentHotkeys).toEqual([
      'Control+Alt',
      'Alt+F8',
      'Alt+F9',
      'Alt+F10',
      'Alt+F11'
    ])
    expect(loaded.hotkey).toBe('Control+Alt')
    expect(loaded.dictationHotkeys).toEqual(['Control+Shift', 'Alt+Shift'])
    expect(loaded.dictationHotkey).toBe('Control+Shift')
  })

  it('rejects duplicate equivalent shortcuts, empty lists, and lists exceeding 5 shortcuts without writing', () => {
    const { file } = setup()
    const store = createStore(file)
    store.save({ agentHotkeys: ['Alt+F8'], dictationHotkeys: ['Alt+F9'] })

    expect(() => store.save({ agentHotkeys: ['Ctrl+Alt', 'Control+Alt'] })).toThrow(/more than once/i)
    expect(() => store.save({ agentHotkeys: [] })).toThrow(/at least one/i)
    expect(() => store.save({ dictationHotkeys: [] })).toThrow(/at least one/i)
    expect(() =>
      store.save({
        agentHotkeys: ['Alt+F1', 'Alt+F2', 'Alt+F3', 'Alt+F4', 'Alt+F5', 'Alt+F6']
      })
    ).toThrow(/up to 5/i)
    expect(() =>
      store.save({
        dictationHotkeys: ['Alt+F1', 'Alt+F2', 'Alt+F3', 'Alt+F4', 'Alt+F5', 'Alt+F6']
      })
    ).toThrow(/up to 5/i)

    const loaded = createStore(file).load()
    expect(loaded.agentHotkeys).toEqual(['Alt+F8'])
    expect(loaded.dictationHotkeys).toEqual(['Alt+F9'])
  })

  it('rejects cross-mode shortcut collisions across lists, aliases, and legacy singular values', () => {
    const { file } = setup()
    const store = createStore(file)
    store.save({ agentHotkeys: ['Control+Alt', 'Alt+F8'], dictationHotkeys: ['Alt+F9'] })

    expect(() => store.save({ dictationHotkeys: ['Ctrl+Alt'] })).toThrow(
      /cannot use the same shortcut/i
    )
    expect(() => store.save({ dictationHotkeys: ['Alt+F10', 'Alt+F8'] })).toThrow(
      /cannot use the same shortcut/i
    )
    expect(() => store.save({ hotkey: 'Alt+F9' })).toThrow(/cannot use the same shortcut/i)

    // Legacy JSON containing non-canonical singular hotkey still prevents collision
    const legacySetup = setup()
    writeFileSync(
      legacySetup.file,
      JSON.stringify({ hotkey: 'Ctrl+Alt', dictationHotkey: 'Ctrl+Shift' }),
      'utf8'
    )
    const legacyStore = createStore(legacySetup.file)
    expect(() => legacyStore.save({ dictationHotkeys: ['Control+Alt'] })).toThrow(
      /cannot use the same shortcut/i
    )

    // Swapping shortcuts across modes in a single save succeeds
    const swapped = store.save({ agentHotkeys: ['Alt+F9'], dictationHotkeys: ['Alt+F8'] })
    expect(swapped.agentHotkeys).toEqual(['Alt+F9'])
    expect(swapped.dictationHotkeys).toEqual(['Alt+F8'])
  })

  it('maintains backward compatibility for legacy singular hotkey and dictationHotkey', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({ hotkey: 'Ctrl+Alt', dictationHotkey: 'Ctrl+Shift' }),
      'utf8'
    )

    const legacyLoaded = createStore(file).load()
    expect(legacyLoaded.hotkey).toBe('Control+Alt')
    expect(legacyLoaded.agentHotkeys).toEqual(['Control+Alt'])
    expect(legacyLoaded.dictationHotkey).toBe('Control+Shift')
    expect(legacyLoaded.dictationHotkeys).toEqual(['Control+Shift'])

    const store = createStore(file)
    store.save({ agentHotkeys: ['Alt+F8', 'Alt+F9'], dictationHotkeys: ['Alt+F10', 'Alt+F11'] })

    const updatedSingularAgent = store.save({ hotkey: 'Alt+F12' })
    expect(updatedSingularAgent.hotkey).toBe('Alt+F12')
    expect(updatedSingularAgent.agentHotkeys).toEqual(['Alt+F12'])

    const updatedSingularDictation = store.save({ dictationHotkey: 'Alt+F7' })
    expect(updatedSingularDictation.dictationHotkey).toBe('Alt+F7')
    expect(updatedSingularDictation.dictationHotkeys).toEqual(['Alt+F7'])
  })

  it('defaults handsFreeHotkey, dictationDoubleTapEnabled, and agentDoubleTapEnabled and shares them per device', () => {
    const { file } = setup()
    const accountA = createStore(file, 'account-a')

    expect(DEFAULT_SETTINGS.handsFreeHotkey).toBe(DEFAULT_HANDS_FREE_HOTKEY)
    expect(DEFAULT_SETTINGS.dictationDoubleTapEnabled).toBe(true)
    expect(DEFAULT_SETTINGS.agentDoubleTapEnabled).toBe(true)
    expect(accountA.load().handsFreeHotkey).toBe('Control+Shift+Space')
    expect(accountA.load().dictationDoubleTapEnabled).toBe(true)
    expect(accountA.load().agentDoubleTapEnabled).toBe(true)

    const saved = accountA.save({
      handsFreeHotkey: 'Shift+Ctrl+F9',
      dictationDoubleTapEnabled: false,
      agentDoubleTapEnabled: false
    })
    expect(saved.handsFreeHotkey).toBe('Control+Shift+F9')
    expect(saved.dictationDoubleTapEnabled).toBe(false)
    expect(saved.agentDoubleTapEnabled).toBe(false)

    // Device-level settings are shared with other accounts and when signed out
    const accountB = createStore(file, 'account-b').load()
    expect(accountB.handsFreeHotkey).toBe('Control+Shift+F9')
    expect(accountB.dictationDoubleTapEnabled).toBe(false)
    expect(accountB.agentDoubleTapEnabled).toBe(false)

    const signedOut = createStore(file, null).load()
    expect(signedOut.handsFreeHotkey).toBe('Control+Shift+F9')
    expect(signedOut.dictationDoubleTapEnabled).toBe(false)
    expect(signedOut.agentDoubleTapEnabled).toBe(false)
  })

  it('normalizes invalid or modifier-less handsFreeHotkey and non-boolean double-tap flags on load', () => {
    const { file } = setup()
    writeFileSync(
      file,
      JSON.stringify({
        handsFreeHotkey: 'F8',
        dictationDoubleTapEnabled: 'no',
        agentDoubleTapEnabled: 0
      }),
      'utf8'
    )

    const fromFuncKey = createStore(file).load()
    expect(fromFuncKey.handsFreeHotkey).toBe(DEFAULT_HANDS_FREE_HOTKEY)
    expect(fromFuncKey.dictationDoubleTapEnabled).toBe(true)
    expect(fromFuncKey.agentDoubleTapEnabled).toBe(true)

    writeFileSync(
      file,
      JSON.stringify({
        handsFreeHotkey: 'not-a-key',
        dictationDoubleTapEnabled: false,
        agentDoubleTapEnabled: false
      }),
      'utf8'
    )

    const fromBadKey = createStore(file).load()
    expect(fromBadKey.handsFreeHotkey).toBe(DEFAULT_HANDS_FREE_HOTKEY)
    expect(fromBadKey.dictationDoubleTapEnabled).toBe(false)
    expect(fromBadKey.agentDoubleTapEnabled).toBe(false)
  })

  it('rejects handsFreeHotkey without a modifier or invalid syntax without writing', () => {
    const { file } = setup()
    const store = createStore(file)
    store.save({ handsFreeHotkey: 'Alt+Shift+Space' })

    expect(() => store.save({ handsFreeHotkey: 'F8' })).toThrow(/at least one modifier key/i)
    expect(() => store.save({ handsFreeHotkey: 'Space' })).toThrow(/at least one modifier key/i)
    expect(() => store.save({ handsFreeHotkey: '' })).toThrow(/at least one modifier key/i)
    expect(() => store.save({ handsFreeHotkey: 'Control' })).toThrow()
    expect(() => store.save({ handsFreeHotkey: 'bad-key' })).toThrow()

    expect(createStore(file).load().handsFreeHotkey).toBe('Alt+Shift+Space')
  })

  it('enforces hands-free containment in both save directions while allowing unrelated patches', () => {
    const { file } = setup()
    const store = createStore(file)
    store.save({
      agentHotkeys: ['Control+Alt', 'Control+Alt+Space'],
      dictationHotkeys: ['Control+Shift'],
      handsFreeHotkey: 'Control+Shift+Space'
    })

    // Updating handsFreeHotkey to a chord contained in a trigger is rejected
    expect(() => store.save({ handsFreeHotkey: 'Ctrl+Alt' })).toThrow(/trigger/i)
    expect(() => store.save({ handsFreeHotkey: 'Control+Space' })).toThrow(/trigger/i)
    expect(() => store.save({ handsFreeHotkey: 'Control+Shift' })).toThrow(/trigger/i)

    // Updating a trigger (list or legacy singular) to contain handsFreeHotkey is rejected
    expect(() => store.save({ agentHotkeys: ['Control+Shift+Space'] })).toThrow(/hands-free/i)
    expect(() => store.save({ hotkey: 'Control+Shift+Space' })).toThrow(/hands-free/i)
    expect(() => store.save({ dictationHotkeys: ['Shift+Control+Space'] })).toThrow(/hands-free/i)
    expect(() => store.save({ dictationHotkey: 'Control+Shift+Space' })).toThrow(/hands-free/i)

    // Changing both in the same save resolves the conflict cleanly
    const resolved = store.save({
      handsFreeHotkey: 'Control+Alt',
      agentHotkeys: ['Alt+F8']
    })
    expect(resolved.handsFreeHotkey).toBe('Control+Alt')
    expect(resolved.agentHotkeys).toEqual(['Alt+F8'])

    // Legacy on-disk containment conflict does not block unrelated patches
    const legacySetup = setup()
    writeFileSync(
      legacySetup.file,
      JSON.stringify({
        agentHotkeys: ['Control+Alt'],
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Alt'
      }),
      'utf8'
    )
    const legacyStore = createStore(legacySetup.file)
    expect(legacyStore.save({ asrMode: 'fake' }).asrMode).toBe('fake')
  })

  it('persists spaceHandsFreeHintCount without polluting KestrelSettings or losing it on save', () => {
    const { file } = setup()
    const store = createStore(file, 'account-a')

    expect(store.getSpaceHandsFreeHintCount()).toBe(0)
    store.setSpaceHandsFreeHintCount(2)
    expect(store.getSpaceHandsFreeHintCount()).toBe(2)

    // KestrelSettings does not contain spaceHandsFreeHintCount
    const loaded = store.load()
    expect('spaceHandsFreeHintCount' in loaded).toBe(false)

    // Saving settings preserves spaceHandsFreeHintCount across reloads and account switches
    store.save({ hotkey: 'Alt+F8' })
    expect(createStore(file, 'account-a').getSpaceHandsFreeHintCount()).toBe(2)
  })

  it('defaults integrationActionPermissions to an independent empty map and persists per-account overrides safely', () => {
    const { file } = setup()
    const accountA = createStore(file, 'account-a')

    expect(DEFAULT_SETTINGS.integrationActionPermissions).toEqual({})
    const first = accountA.load()
    expect(first.integrationActionPermissions).toEqual({})
    first.integrationActionPermissions!['gmail:send'] = false
    expect(accountA.load().integrationActionPermissions).toEqual({})

    const saved = accountA.save({
      integrationActionPermissions: {
        'gmail:send': false,
        'slack:send': true,
        'googlecalendar:delete': false,
        'googlesuper:drive-delete': false,
        'gmail:read': false,
        'gmail:reply': false,
        'unknown:action': false
      }
    })
    expect(saved.integrationActionPermissions).toEqual({
      'gmail:send': false,
      'slack:send': true
    })
    expect(createStore(file, 'account-a').load().integrationActionPermissions).toEqual({
      'gmail:send': false,
      'slack:send': true
    })

    // Unrelated save preserves per-account permissions
    const resaved = accountA.save({ hotkey: 'Alt+F9' })
    expect(resaved.integrationActionPermissions).toEqual({
      'gmail:send': false,
      'slack:send': true
    })

    // Different account & signed-out view stay isolated
    const accountB = createStore(file, 'account-b')
    expect(accountB.load().integrationActionPermissions).toEqual({})
    accountB.save({ integrationActionPermissions: { 'notion:page-create': false } })
    expect(createStore(file, 'account-a').load().integrationActionPermissions).toEqual({
      'gmail:send': false,
      'slack:send': true
    })
    expect(createStore(file, null).load().integrationActionPermissions).toEqual({})

    // Sanitizes corrupt/pinned overrides read directly from disk
    const onDisk = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    const accountsOnDisk = onDisk.accounts as Record<string, Record<string, unknown>>
    accountsOnDisk['account-a'].integrationActionPermissions = {
      'gmail:draft': false,
      'googlecalendar:delete': false,
      'gmail:send': 'nope'
    }
    writeFileSync(file, JSON.stringify(onDisk), 'utf8')
    expect(createStore(file, 'account-a').load().integrationActionPermissions).toEqual({
      'gmail:draft': false
    })
  })

  it('defaults, scopes, normalizes, and persists launchAtLogin, startInBackground, closeToTray, and onboardingCompleted', () => {
    const { file } = setup()
    const accountA = createStore(file, 'account-a')

    expect(DEFAULT_SETTINGS.launchAtLogin).toBe(true)
    expect(DEFAULT_SETTINGS.startInBackground).toBe(false)
    expect(DEFAULT_SETTINGS.closeToTray).toBe(true)
    expect(DEFAULT_SETTINGS.onboardingCompleted).toBe(false)

    expect(accountA.load()).toMatchObject({
      launchAtLogin: true,
      startInBackground: false,
      closeToTray: true,
      onboardingCompleted: false
    })

    const saved = accountA.save({
      launchAtLogin: false,
      startInBackground: true,
      closeToTray: false,
      onboardingCompleted: true
    })
    expect(saved).toMatchObject({
      launchAtLogin: false,
      startInBackground: true,
      closeToTray: false,
      onboardingCompleted: true
    })

    // Unrelated partial save and explicit undefined properties preserve persisted values.
    const preserved = accountA.save({
      hotkey: 'Alt+F9',
      launchAtLogin: undefined,
      startInBackground: undefined,
      closeToTray: undefined,
      onboardingCompleted: undefined
    })
    expect(preserved).toMatchObject({
      launchAtLogin: false,
      startInBackground: true,
      closeToTray: false,
      onboardingCompleted: true
    })

    // launchAtLogin, startInBackground, closeToTray are device-scoped; onboardingCompleted is account-scoped.
    const accountB = createStore(file, 'account-b')
    expect(accountB.load()).toMatchObject({
      launchAtLogin: false,
      startInBackground: true,
      closeToTray: false,
      onboardingCompleted: false
    })
    expect(createStore(file, null).load()).toMatchObject({
      launchAtLogin: false,
      startInBackground: true,
      closeToTray: false,
      onboardingCompleted: false
    })

    // Corrupt values normalize cleanly to defaults.
    const corruptSetup = setup()
    writeFileSync(
      corruptSetup.file,
      JSON.stringify({
        launchAtLogin: 'no',
        startInBackground: 'yes',
        closeToTray: 0,
        onboardingCompleted: 1
      }),
      'utf8'
    )
    expect(createStore(corruptSetup.file).load()).toMatchObject({
      launchAtLogin: true,
      startInBackground: false,
      closeToTray: true,
      onboardingCompleted: false
    })

    // Legacy flat file assigns onboardingCompleted only to the first signed-in account.
    const legacySetup = setup()
    writeFileSync(
      legacySetup.file,
      JSON.stringify({
        launchAtLogin: false,
        startInBackground: true,
        closeToTray: false,
        onboardingCompleted: true
      }),
      'utf8'
    )
    expect(createStore(legacySetup.file, 'account-a').load()).toMatchObject({
      launchAtLogin: false,
      startInBackground: true,
      closeToTray: false,
      onboardingCompleted: true
    })
    expect(createStore(legacySetup.file, 'account-b').load()).toMatchObject({
      launchAtLogin: false,
      startInBackground: true,
      closeToTray: false,
      onboardingCompleted: false
    })
  })

  it('defaults, device-scopes, normalizes, and preserves toggleSounds, muteWhenDictating, and mic settings', () => {
    const { file } = setup()
    const accountA = createStore(file, 'account-a')

    expect(DEFAULT_SETTINGS.toggleSounds).toBe(true)
    expect(DEFAULT_SETTINGS.muteWhenDictating).toBe(true)
    expect(DEFAULT_SETTINGS.micDeviceId).toBe('default')
    expect(DEFAULT_SETTINGS.micSelected).toBe('Auto select')
    expect(DEFAULT_SETTINGS.preferredMicDeviceId).toBe('default')
    expect(DEFAULT_SETTINGS.preferredMicSelected).toBe('Auto select')
    expect(DEFAULT_SETTINGS.micExplicitlySet).toBe(false)

    expect(accountA.load()).toMatchObject({
      toggleSounds: true,
      muteWhenDictating: true,
      micDeviceId: 'default',
      micSelected: 'Auto select',
      preferredMicDeviceId: 'default',
      preferredMicSelected: 'Auto select',
      micExplicitlySet: false
    })

    const saved = accountA.save({
      toggleSounds: false,
      muteWhenDictating: false,
      micDeviceId: '  usb-mic-1  ',
      micSelected: '  Blue Yeti  ',
      preferredMicDeviceId: '  usb-mic-1  ',
      preferredMicSelected: '  Blue Yeti  ',
      micExplicitlySet: true
    })
    expect(saved).toMatchObject({
      toggleSounds: false,
      muteWhenDictating: false,
      micDeviceId: 'usb-mic-1',
      micSelected: 'Blue Yeti',
      preferredMicDeviceId: 'usb-mic-1',
      preferredMicSelected: 'Blue Yeti',
      micExplicitlySet: true
    })

    // Unrelated save and explicit undefined properties preserve existing values.
    const preserved = accountA.save({
      hotkey: 'Alt+F9',
      toggleSounds: undefined,
      muteWhenDictating: undefined,
      micDeviceId: undefined,
      micSelected: undefined,
      preferredMicDeviceId: undefined,
      preferredMicSelected: undefined,
      micExplicitlySet: undefined
    })
    expect(preserved).toMatchObject({
      toggleSounds: false,
      muteWhenDictating: false,
      micDeviceId: 'usb-mic-1',
      micSelected: 'Blue Yeti',
      preferredMicDeviceId: 'usb-mic-1',
      preferredMicSelected: 'Blue Yeti',
      micExplicitlySet: true
    })

    // Fallback to Auto select preserves preferredMicDeviceId and preferredMicSelected.
    const fallbackSaved = accountA.save({
      micDeviceId: 'default',
      micSelected: 'Auto select'
    })
    expect(fallbackSaved).toMatchObject({
      micDeviceId: 'default',
      micSelected: 'Auto select',
      preferredMicDeviceId: 'usb-mic-1',
      preferredMicSelected: 'Blue Yeti',
      micExplicitlySet: true
    })

    // Device-scoped: shared across accounts and signed-out state.
    const accountB = createStore(file, 'account-b')
    expect(accountB.load()).toMatchObject({
      toggleSounds: false,
      muteWhenDictating: false,
      micDeviceId: 'default',
      micSelected: 'Auto select',
      preferredMicDeviceId: 'usb-mic-1',
      preferredMicSelected: 'Blue Yeti',
      micExplicitlySet: true
    })
    expect(createStore(file, null).load()).toMatchObject({
      toggleSounds: false,
      muteWhenDictating: false,
      micDeviceId: 'default',
      micSelected: 'Auto select',
      preferredMicDeviceId: 'usb-mic-1',
      preferredMicSelected: 'Blue Yeti',
      micExplicitlySet: true
    })

    // Corrupt values normalize cleanly to defaults.
    const corruptSetup = setup()
    writeFileSync(
      corruptSetup.file,
      JSON.stringify({
        toggleSounds: 'no',
        muteWhenDictating: 0,
        micDeviceId: '   ',
        micSelected: 42,
        preferredMicDeviceId: '',
        preferredMicSelected: null,
        micExplicitlySet: 'yes'
      }),
      'utf8'
    )
    expect(createStore(corruptSetup.file).load()).toMatchObject({
      toggleSounds: true,
      muteWhenDictating: true,
      micDeviceId: 'default',
      micSelected: 'Auto select',
      preferredMicDeviceId: 'default',
      preferredMicSelected: 'Auto select',
      micExplicitlySet: false
    })

    // Legacy file with micDeviceId/micSelected but no preferred fields initializes preferred from mic.
    const legacyMicSetup = setup()
    writeFileSync(
      legacyMicSetup.file,
      JSON.stringify({
        micDeviceId: '  built-in-mic  ',
        micSelected: '  Built-in Mic  ',
        onboardingCompleted: true
      }),
      'utf8'
    )
    expect(createStore(legacyMicSetup.file, 'account-a').load()).toMatchObject({
      micDeviceId: 'built-in-mic',
      micSelected: 'Built-in Mic',
      preferredMicDeviceId: 'built-in-mic',
      preferredMicSelected: 'Built-in Mic',
      micExplicitlySet: false
    })
    expect(createStore(legacyMicSetup.file, 'account-b').load()).toMatchObject({
      micDeviceId: 'built-in-mic',
      micSelected: 'Built-in Mic',
      preferredMicDeviceId: 'built-in-mic',
      preferredMicSelected: 'Built-in Mic',
      micExplicitlySet: false
    })
  })

  it('defaults, account-scopes, normalizes, and persists remindersEnabled', () => {
    const { file } = setup()
    const accountA = createStore(file, 'account-a')

    expect(DEFAULT_SETTINGS.remindersEnabled).toBe(true)
    expect(accountA.load().remindersEnabled).toBe(true)

    const disabled = accountA.save({ remindersEnabled: false })
    expect(disabled.remindersEnabled).toBe(false)
    expect(createStore(file, 'account-a').load().remindersEnabled).toBe(false)

    // Unrelated save and explicit undefined preserve remindersEnabled
    const preserved = accountA.save({ hotkey: 'Alt+F9', remindersEnabled: undefined })
    expect(preserved.remindersEnabled).toBe(false)

    // Account-scoped: other accounts and signed-out view stay on default (true)
    expect(createStore(file, 'account-b').load().remindersEnabled).toBe(true)
    expect(createStore(file, null).load().remindersEnabled).toBe(true)

    // Non-boolean values on disk normalize to true (!== false)
    const corruptSetup = setup()
    writeFileSync(corruptSetup.file, JSON.stringify({ remindersEnabled: 'no' }), 'utf8')
    expect(createStore(corruptSetup.file).load().remindersEnabled).toBe(true)

    // Legacy flat file assigns remindersEnabled only to the first signed-in account
    const legacySetup = setup()
    writeFileSync(legacySetup.file, JSON.stringify({ remindersEnabled: false }), 'utf8')
    expect(createStore(legacySetup.file, 'account-a').load().remindersEnabled).toBe(false)
    expect(createStore(legacySetup.file, 'account-b').load().remindersEnabled).toBe(true)
  })

  it('defaults, device-scopes, normalizes, and persists VoiceOS visibility settings', () => {
    const { file } = setup()
    const accountA = createStore(file, 'account-a')

    expect(DEFAULT_SETTINGS.showBarAlways).toBe(false)
    expect(DEFAULT_SETTINGS.hideSideNotchWhenMinimized).toBe(false)
    expect(DEFAULT_SETTINGS.sideNotchHiddenUntil).toBe(0)
    expect(DEFAULT_SETTINGS.hideTopNotch).toBe(false)

    expect(accountA.load()).toMatchObject({
      showBarAlways: false,
      hideSideNotchWhenMinimized: false,
      sideNotchHiddenUntil: 0,
      hideTopNotch: false
    })

    const hiddenUntil = 1_800_000_600_000
    const saved = accountA.save({
      showBarAlways: true,
      hideSideNotchWhenMinimized: true,
      sideNotchHiddenUntil: hiddenUntil,
      hideTopNotch: true
    })
    expect(saved).toMatchObject({
      showBarAlways: true,
      hideSideNotchWhenMinimized: true,
      sideNotchHiddenUntil: hiddenUntil,
      hideTopNotch: true
    })

    // Unrelated partial save and explicit undefined properties preserve persisted values.
    const preserved = accountA.save({
      hotkey: 'Alt+F9',
      showBarAlways: undefined,
      hideSideNotchWhenMinimized: undefined,
      sideNotchHiddenUntil: undefined,
      hideTopNotch: undefined
    })
    expect(preserved).toMatchObject({
      showBarAlways: true,
      hideSideNotchWhenMinimized: true,
      sideNotchHiddenUntil: hiddenUntil,
      hideTopNotch: true
    })

    // Saving sideNotchHiddenUntil: 0 explicitly clears a temporary hide.
    const cleared = accountA.save({ sideNotchHiddenUntil: 0 })
    expect(cleared.sideNotchHiddenUntil).toBe(0)
    expect(createStore(file, 'account-a').load().sideNotchHiddenUntil).toBe(0)

    // Device-scoped: shared across accounts and signed-out state.
    const nextHiddenUntil = 1_800_003_600_000
    accountA.save({ sideNotchHiddenUntil: nextHiddenUntil })
    expect(createStore(file, 'account-b').load()).toMatchObject({
      showBarAlways: true,
      hideSideNotchWhenMinimized: true,
      sideNotchHiddenUntil: nextHiddenUntil,
      hideTopNotch: true
    })
    expect(createStore(file, null).load()).toMatchObject({
      showBarAlways: true,
      hideSideNotchWhenMinimized: true,
      sideNotchHiddenUntil: nextHiddenUntil,
      hideTopNotch: true
    })

    // Corrupt / invalid values normalize cleanly to defaults.
    const corruptSetup = setup()
    writeFileSync(
      corruptSetup.file,
      JSON.stringify({
        showBarAlways: 'yes',
        hideSideNotchWhenMinimized: 1,
        sideNotchHiddenUntil: -500,
        hideTopNotch: 'true'
      }),
      'utf8'
    )
    expect(createStore(corruptSetup.file).load()).toMatchObject({
      showBarAlways: false,
      hideSideNotchWhenMinimized: false,
      sideNotchHiddenUntil: 0,
      hideTopNotch: false
    })

    const corruptStringSetup = setup()
    writeFileSync(
      corruptStringSetup.file,
      JSON.stringify({ sideNotchHiddenUntil: 'not-a-number' }),
      'utf8'
    )
    expect(createStore(corruptStringSetup.file).load().sideNotchHiddenUntil).toBe(0)

    // Non-finite and negative values passed to save() normalize to 0.
    const normStore = createStore(setup().file)
    expect(normStore.save({ sideNotchHiddenUntil: Number.NaN }).sideNotchHiddenUntil).toBe(0)
    expect(normStore.save({ sideNotchHiddenUntil: Number.POSITIVE_INFINITY }).sideNotchHiddenUntil).toBe(0)
    expect(normStore.save({ sideNotchHiddenUntil: -12345 }).sideNotchHiddenUntil).toBe(0)
  })

  it('defaults, account-scopes, normalizes, ignores reminders, migrates viewScreen, and persists nativeActionToggles', () => {
    const { file } = setup()
    const accountA = createStore(file, 'account-a')

    expect(DEFAULT_SETTINGS.nativeActionToggles).toEqual({
      insertText: true,
      createPrompt: true,
      editText: true,
      openApp: true
    })

    const initial = accountA.load()
    expect(initial.nativeActionToggles).toEqual({
      insertText: true,
      createPrompt: true,
      editText: true,
      openApp: true
    })

    // Returned object is independent from DEFAULT_SETTINGS
    initial.nativeActionToggles!.insertText = false
    expect(DEFAULT_SETTINGS.nativeActionToggles?.insertText).toBe(true)

    const saved = accountA.save({
      nativeActionToggles: {
        insertText: false,
        createPrompt: true,
        editText: false,
        openApp: true
      }
    })
    expect(saved.nativeActionToggles).toEqual({
      insertText: false,
      createPrompt: true,
      editText: false,
      openApp: true
    })
    expect(createStore(file, 'account-a').load().nativeActionToggles).toEqual({
      insertText: false,
      createPrompt: true,
      editText: false,
      openApp: true
    })

    // Unrelated save and explicit undefined preserve nativeActionToggles
    const preserved = accountA.save({ hotkey: 'Alt+F9', nativeActionToggles: undefined })
    expect(preserved.nativeActionToggles).toEqual({
      insertText: false,
      createPrompt: true,
      editText: false,
      openApp: true
    })

    // Account-scoped: other account and signed-out stay on defaults
    expect(createStore(file, 'account-b').load().nativeActionToggles).toEqual({
      insertText: true,
      createPrompt: true,
      editText: true,
      openApp: true
    })
    expect(createStore(file, null).load().nativeActionToggles).toEqual({
      insertText: true,
      createPrompt: true,
      editText: true,
      openApp: true
    })

    // Partial/corrupt values normalize cleanly and strip reminders/legacy keys
    const legacySetup = setup()
    writeFileSync(
      legacySetup.file,
      JSON.stringify({
        nativeActionToggles: {
          openApp: false,
          editText: 'invalid',
          reminders: false,
          viewScreen: false
        }
      }),
      'utf8'
    )
    const migrated = createStore(legacySetup.file, 'account-a').load().nativeActionToggles
    expect(migrated).toEqual({
      insertText: false,
      createPrompt: true,
      editText: true,
      openApp: false
    })
    expect('reminders' in (migrated as Record<string, unknown>)).toBe(false)
    expect('viewScreen' in (migrated as Record<string, unknown>)).toBe(false)
  })

  it('account-scopes, normalizes, preserves, and persists onboardingStep and skippedDictation', () => {
    const { file } = setup()
    const accountA = createStore(file, 'account-a')

    const initial = accountA.load()
    expect('onboardingStep' in initial).toBe(false)
    expect('skippedDictation' in initial).toBe(false)

    const saved = accountA.save({ onboardingStep: 3, skippedDictation: true })
    expect(saved.onboardingStep).toBe(3)
    expect(saved.skippedDictation).toBe(true)
    expect(createStore(file, 'account-a').load().onboardingStep).toBe(3)
    expect(createStore(file, 'account-a').load().skippedDictation).toBe(true)

    // Unrelated save and explicit undefined preserve onboardingStep and skippedDictation
    const preserved = accountA.save({
      hotkey: 'Alt+F9',
      onboardingStep: undefined,
      skippedDictation: undefined
    })
    expect(preserved.onboardingStep).toBe(3)
    expect(preserved.skippedDictation).toBe(true)

    // Account-scoped: other account and signed-out view do not inherit them
    const accountB = createStore(file, 'account-b').load()
    expect('onboardingStep' in accountB).toBe(false)
    expect('skippedDictation' in accountB).toBe(false)
    const signedOut = createStore(file, null).load()
    expect('onboardingStep' in signedOut).toBe(false)
    expect('skippedDictation' in signedOut).toBe(false)

    // Normalizes onboardingStep as finite positive integer if present, skippedDictation as boolean if present
    const corruptSetup = setup()
    writeFileSync(
      corruptSetup.file,
      JSON.stringify({
        accounts: {
          'account-a': {
            onboardingStep: 0,
            skippedDictation: 'yes'
          }
        }
      }),
      'utf8'
    )
    const normalizedZero = createStore(corruptSetup.file, 'account-a').load()
    expect('onboardingStep' in normalizedZero).toBe(false)
    expect('skippedDictation' in normalizedZero).toBe(false)

    writeFileSync(
      corruptSetup.file,
      JSON.stringify({
        accounts: {
          'account-a': {
            onboardingStep: 4.8,
            skippedDictation: false
          }
        }
      }),
      'utf8'
    )
    const normalizedValid = createStore(corruptSetup.file, 'account-a').load()
    expect(normalizedValid.onboardingStep).toBe(4)
    expect(normalizedValid.skippedDictation).toBe(false)
  })
})
