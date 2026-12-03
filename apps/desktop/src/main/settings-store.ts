import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { DEFAULT_DICTATION_SETTINGS, normalizeDictationSettings } from '../shared/dictation'
import {
  DEFAULT_DICTATION_HOTKEY,
  getDefaultLanguageModel,
  isCustomLanguageProviderId,
  isLanguageModelProviderId,
  isSpeechModelId,
  type AsrMode,
  type CustomApiEntry,
  type CustomApiFormat,
  type KestrelSettings,
  type LanguageModelProviderId,
  type LanguageModelSettings,
  type SavedLanguageProviderConfig,
  type SpeechSettings
} from '../shared/types'
import { DEFAULT_GROQ_MODEL } from './assistant/groq'
import { parseHotkey } from './hotkey'

export type { AsrMode, KestrelSettings }

export const DEFAULT_SPEECH_SETTINGS: SpeechSettings = {
  activeModelId: null,
  customServer: {
    baseUrl: '',
    model: '',
    configured: false
  }
}

export const DEFAULT_LANGUAGE_MODEL_SETTINGS: LanguageModelSettings = {
  provider: 'groq',
  connected: false,
  model: DEFAULT_GROQ_MODEL,
  configs: {},
  customApiEntries: [],
  learnedTextOnlyModels: {}
}

export const DEFAULT_SETTINGS: KestrelSettings = {
  hotkey: 'Control+Alt',
  dictationHotkey: DEFAULT_DICTATION_HOTKEY,
  asrMode: 'nemo',
  dictation: DEFAULT_DICTATION_SETTINGS,
  speech: DEFAULT_SPEECH_SETTINGS,
  languageModel: DEFAULT_LANGUAGE_MODEL_SETTINGS
}

/**
 * Older installs stored `Control+Space`, which the Windows IME owns and which
 * leaks a literal Space into the focused app. Rewrite only that exact value.
 */
function migrateHotkey(hotkey: string): string {
  return hotkey === 'Control+Space' ? 'Control+Alt' : hotkey
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizeSpeechSettings(raw: unknown): SpeechSettings {
  const source = isRecord(raw) ? raw : {}
  const rawCustom = isRecord(source.customServer) ? source.customServer : {}
  const baseUrl =
    typeof rawCustom.baseUrl === 'string'
      ? rawCustom.baseUrl.trim().replace(/\/+$/, '')
      : ''
  const model = typeof rawCustom.model === 'string' ? rawCustom.model.trim() : ''
  const configured = rawCustom.configured === true && baseUrl.length > 0

  return {
    activeModelId: isSpeechModelId(source.activeModelId) ? source.activeModelId : null,
    customServer: {
      baseUrl,
      model,
      configured
    }
  }
}

function normalizeLanguageModelSettings(raw: unknown): LanguageModelSettings {
  const source = isRecord(raw) ? raw : {}
  const model =
    typeof source.model === 'string' && source.model.trim().length > 0
      ? source.model.trim()
      : DEFAULT_GROQ_MODEL
  const visionModel =
    typeof source.visionModel === 'string' && source.visionModel.trim().length > 0
      ? source.visionModel.trim()
      : DEFAULT_VISION_MODEL

  return {
    provider: 'groq',
    connected: source.connected === true,
    model,
    visionModel
  }
}

/**
 * Small JSON settings store. Only non-secret configuration is persisted here;
 * API keys live in ProviderKeyStore, and audio/transcripts stay in memory.
 */
export class SettingsStore {
  private readonly filePath: string

  constructor(filePath: string) {
    this.filePath = filePath
  }

  exists(): boolean {
    return existsSync(this.filePath)
  }

  load(): KestrelSettings {
    if (!this.exists()) return this.normalize({})

    try {
      const text = readFileSync(this.filePath, 'utf8').replace(/^\uFEFF/, '')
      const raw = JSON.parse(text) as Partial<KestrelSettings>
      return this.normalize(raw)
    } catch (error) {
      console.warn(`[settings] could not read ${this.filePath}:`, error)
      return this.normalize({})
    }
  }

  save(patch: Partial<KestrelSettings>): KestrelSettings {
    const next = this.normalize({ ...this.load(), ...patch })

    if (typeof patch.hotkey === 'string' && parseHotkey(patch.hotkey) === null) {
      throw new Error('Use a key combination, for example Control+Alt or Alt+F8.')
    }
    if (typeof patch.dictationHotkey === 'string' && parseHotkey(patch.dictationHotkey) === null) {
      throw new Error('Use a key combination, for example Control+Shift or Alt+Shift.')
    }

    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, `${JSON.stringify(next, null, 2)}\n`, 'utf8')
    return next
  }

  private normalize(raw: Partial<KestrelSettings>): KestrelSettings {
    const storedHotkey = typeof raw.hotkey === 'string' ? migrateHotkey(raw.hotkey) : null
    const hotkey =
      storedHotkey !== null && parseHotkey(storedHotkey) !== null
        ? storedHotkey
        : DEFAULT_SETTINGS.hotkey
    const dictationHotkey =
      typeof raw.dictationHotkey === 'string' && parseHotkey(raw.dictationHotkey) !== null
        ? raw.dictationHotkey
        : DEFAULT_SETTINGS.dictationHotkey
    const asrMode: AsrMode = raw.asrMode === 'fake' ? 'fake' : DEFAULT_SETTINGS.asrMode
    return {
      hotkey,
      ...(dictationHotkey ? { dictationHotkey } : {}),
      asrMode,
      dictation: normalizeDictationSettings(raw.dictation),
      speech: normalizeSpeechSettings(raw.speech),
      languageModel: normalizeLanguageModelSettings(raw.languageModel)
    }
  }
}
