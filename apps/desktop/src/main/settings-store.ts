import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import {
  DEFAULT_AGENT_VOICE_ID,
  DEFAULT_AGENT_VOICE_SPEED,
  getAgentVoiceOptionById,
  normalizeAgentVoiceSpeed
} from '../shared/agent-voices'
import { DEFAULT_DICTATION_SETTINGS, normalizeDictationSettings } from '../shared/dictation'
import {
  DEFAULT_AGENT_MEMORY_SETTINGS,
  DEFAULT_DICTATION_HOTKEY,
  DEFAULT_HANDS_FREE_HOTKEY,
  DEFAULT_MIC_DEVICE_ID,
  DEFAULT_MIC_SELECTED_LABEL,
  DEFAULT_NATIVE_ACTION_TOGGLES,
  MAX_SHORTCUTS_PER_MODE,
  findTriggerContainingChord,
  getDefaultLanguageModel,
  isCloudByokSpeechModelId,
  isLanguageModelProviderId,
  isSpeechModelId,
  normalizeAgentMemorySettings,
  normalizeAppearanceTheme,
  normalizeIntegrationActionPermissions,
  normalizeNativeActionToggles,
  normalizeNonEmptyString,
  normalizeSideNotchHiddenUntil,
  shortcutKey,
  type AgentMemorySettings,
  type AppearanceTheme,
  type AsrMode,
  type CloudByokSpeechModelId,
  type CloudSpeechModelConfig,
  type CustomApiFormat,
  type KestrelSettings,
  type LanguageModelProviderId,
  type LanguageModelSettings,
  type SavedLanguageProviderConfig,
  type SpeechSettings
} from '../shared/types'
import { DEFAULT_GROQ_MODEL } from './assistant/groq'
import { canonicalizeHotkey, parseHotkey, type HotkeyChord } from './hotkey'

export { DEFAULT_AGENT_MEMORY_SETTINGS }
export type { AgentMemorySettings, AppearanceTheme, AsrMode, KestrelSettings }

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
  learnedTextOnlyModels: {}
}

export const DEFAULT_SETTINGS: KestrelSettings = {
  hotkey: 'Control+Alt',
  agentHotkeys: ['Control+Alt'],
  dictationHotkey: DEFAULT_DICTATION_HOTKEY,
  dictationHotkeys: [DEFAULT_DICTATION_HOTKEY],
  handsFreeHotkey: DEFAULT_HANDS_FREE_HOTKEY,
  dictationDoubleTapEnabled: true,
  agentDoubleTapEnabled: true,
  asrMode: 'nemo',
  appearanceTheme: 'system',
  launchAtLogin: true,
  startInBackground: false,
  closeToTray: true,
  onboardingCompleted: false,
  toggleSounds: true,
  muteWhenDictating: true,
  micDeviceId: DEFAULT_MIC_DEVICE_ID,
  micSelected: DEFAULT_MIC_SELECTED_LABEL,
  preferredMicDeviceId: DEFAULT_MIC_DEVICE_ID,
  preferredMicSelected: DEFAULT_MIC_SELECTED_LABEL,
  micExplicitlySet: false,
  agentVoiceId: DEFAULT_AGENT_VOICE_ID,
  agentVoiceSpeed: DEFAULT_AGENT_VOICE_SPEED,
  agentVoiceEnabled: true,
  remindersEnabled: true,
  showBarAlways: false,
  hideSideNotchWhenMinimized: false,
  sideNotchHiddenUntil: 0,
  hideTopNotch: false,
  dictation: DEFAULT_DICTATION_SETTINGS,
  speech: DEFAULT_SPEECH_SETTINGS,
  languageModel: DEFAULT_LANGUAGE_MODEL_SETTINGS,
  agentMemory: DEFAULT_AGENT_MEMORY_SETTINGS,
  integrationActionPermissions: {},
  nativeActionToggles: { ...DEFAULT_NATIVE_ACTION_TOGGLES }
}

/**
 * Older installs stored `Control+Space`, which the Windows IME owns and which
 * leaks a literal Space into the focused app. Rewrite only that exact value.
 */
function migrateHotkey(hotkey: string): string {
  return hotkey === 'Control+Space' ? 'Control+Alt' : hotkey
}

/**
 * Normalize an array of accelerators: valid, canonical, unique, max 5.
 * Invalid entries are dropped; an empty result means "use the fallback".
 */
function normalizeHotkeyList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const result: string[] = []
  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') continue
    const canonical = canonicalizeHotkey(item)
    if (!canonical) continue
    const key = shortcutKey(canonical)
    if (seen.has(key)) continue
    seen.add(key)
    result.push(canonical)
    if (result.length >= MAX_SHORTCUTS_PER_MODE) break
  }
  return result
}

/** Validate a caller-supplied shortcut list, throwing a user-facing error. */
function validateHotkeyList(value: unknown, label: string): string[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} must be a list of shortcuts.`)
  }
  if (value.length === 0) {
    throw new Error(`${label} needs at least one shortcut.`)
  }
  if (value.length > MAX_SHORTCUTS_PER_MODE) {
    throw new Error(`${label} supports up to ${MAX_SHORTCUTS_PER_MODE} shortcuts.`)
  }

  const seen = new Set<string>()
  for (const item of value) {
    if (typeof item !== 'string') {
      throw new Error('Each shortcut must be a string.')
    }
    const canonical = canonicalizeHotkey(item)
    if (!canonical) {
      throw new Error('Use a key combination, for example Control+Alt or Alt+F8.')
    }
    const key = shortcutKey(canonical)
    if (seen.has(key)) {
      throw new Error('The same shortcut is listed more than once.')
    }
    seen.add(key)
  }
  return value as string[]
}

const HANDS_FREE_NEEDS_MODIFIER_MESSAGE =
  "Include at least one modifier key (fn, ⌃, ⌥, ⌘, ⇧) or mouse button so normal typing can't trigger hands-free mode."

function hasModifierKey(chord: HotkeyChord): boolean {
  return chord.ctrl || chord.alt || chord.shift || chord.meta
}

function normalizeHandsFreeHotkey(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_HANDS_FREE_HOTKEY
  const parsed = parseHotkey(value)
  if (!parsed || !hasModifierKey(parsed)) return DEFAULT_HANDS_FREE_HOTKEY
  return canonicalizeHotkey(value) ?? DEFAULT_HANDS_FREE_HOTKEY
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Settings shared by every account signed in to this PC. */
const DEVICE_SETTING_KEYS = [
  'hotkey',
  'agentHotkeys',
  'dictationHotkey',
  'dictationHotkeys',
  'handsFreeHotkey',
  'dictationDoubleTapEnabled',
  'agentDoubleTapEnabled',
  'asrMode',
  'appearanceTheme',
  'launchAtLogin',
  'startInBackground',
  'closeToTray',
  'toggleSounds',
  'muteWhenDictating',
  'micDeviceId',
  'micSelected',
  'preferredMicDeviceId',
  'preferredMicSelected',
  'micExplicitlySet',
  'showBarAlways',
  'hideSideNotchWhenMinimized',
  'sideNotchHiddenUntil',
  'hideTopNotch'
] as const

/** Settings that belong to one signed-in account. */
const ACCOUNT_SETTING_KEYS = [
  'onboardingCompleted',
  'onboardingStep',
  'skippedDictation',
  'agentVoiceId',
  'agentVoiceSpeed',
  'agentVoiceEnabled',
  'remindersEnabled',
  'dictation',
  'speech',
  'languageModel',
  'agentMemory',
  'integrationActionPermissions',
  'nativeActionToggles'
] as const

function pickSettings(
  raw: Record<string, unknown>,
  keys: readonly string[]
): Record<string, unknown> {
  const result: Record<string, unknown> = {}
  for (const key of keys) {
    if (key in raw) result[key] = raw[key]
  }
  return result
}

function normalizeSpeechCloud(
  raw: unknown
): Partial<Record<CloudByokSpeechModelId, CloudSpeechModelConfig>> {
  if (!isRecord(raw)) return {}
  const cloud: Partial<Record<CloudByokSpeechModelId, CloudSpeechModelConfig>> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!isCloudByokSpeechModelId(key) || !isRecord(value)) continue
    const model = typeof value.model === 'string' ? value.model.trim() : ''
    if (model.length > 0) {
      cloud[key] = { model }
    }
  }
  return cloud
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
  const cloud = normalizeSpeechCloud(source.cloud)

  return {
    activeModelId: isSpeechModelId(source.activeModelId) ? source.activeModelId : null,
    customServer: {
      baseUrl,
      model,
      configured
    },
    ...(Object.keys(cloud).length > 0 ? { cloud } : {})
  }
}

function normalizeOptionalBaseUrl(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined
  const trimmed = value.trim().replace(/\/+$/, '')
  return trimmed.length > 0 ? trimmed : undefined
}

function normalizeCustomApiFormat(value: unknown): CustomApiFormat | undefined {
  return value === 'completions' || value === 'responses' ? value : undefined
}

function normalizeSavedProviderConfig(
  provider: LanguageModelProviderId,
  raw: Record<string, unknown>
): SavedLanguageProviderConfig {
  const model =
    typeof raw.model === 'string' && raw.model.trim().length > 0
      ? raw.model.trim()
      : getDefaultLanguageModel(provider)
  const baseUrl = normalizeOptionalBaseUrl(raw.baseUrl)
  const customApiFormat = normalizeCustomApiFormat(raw.customApiFormat)
  const acceptsImages = typeof raw.acceptsImages === 'boolean' ? raw.acceptsImages : undefined

  return {
    provider,
    connected: raw.connected === true,
    model,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(customApiFormat !== undefined ? { customApiFormat } : {}),
    ...(acceptsImages !== undefined ? { acceptsImages } : {})
  }
}

function normalizeLearnedTextOnlyModels(raw: unknown): Record<string, number> {
  if (!isRecord(raw)) return {}
  const result: Record<string, number> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (!key.trim()) continue
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
      result[key] = value
    }
  }
  return result
}

function normalizeLanguageModelSettings(raw: unknown): LanguageModelSettings {
  const source = isRecord(raw) ? raw : {}
  const configs: Record<string, SavedLanguageProviderConfig> = {}
  if (isRecord(source.configs)) {
    for (const [key, value] of Object.entries(source.configs)) {
      if (!isLanguageModelProviderId(key) || !isRecord(value)) continue
      configs[key] = normalizeSavedProviderConfig(key, value)
    }
  }

  const learnedTextOnlyModels = normalizeLearnedTextOnlyModels(source.learnedTextOnlyModels)

  // Unknown or removed legacy providers (e.g., custom_*) reset cleanly to Groq
  // without leaking the discarded provider's model/baseUrl into Groq.
  if (source.provider !== undefined && !isLanguageModelProviderId(source.provider)) {
    const fallbackGroq = configs.groq
    return {
      provider: 'groq',
      connected: fallbackGroq?.connected ?? false,
      model: fallbackGroq?.model || getDefaultLanguageModel('groq'),
      configs,
      learnedTextOnlyModels
    }
  }

  const provider: LanguageModelProviderId = isLanguageModelProviderId(source.provider)
    ? source.provider
    : 'groq'
  const connected = source.connected === true
  const rawModel = typeof source.model === 'string' ? source.model.trim() : ''
  const model = rawModel || getDefaultLanguageModel(provider)
  const baseUrl = normalizeOptionalBaseUrl(source.baseUrl)
  const customApiFormat = normalizeCustomApiFormat(source.customApiFormat)
  const acceptsImages = typeof source.acceptsImages === 'boolean' ? source.acceptsImages : undefined

  // Migrate legacy single-provider settings (or top-level active state) into configs[provider].
  const hasExplicitActiveState =
    connected ||
    baseUrl !== undefined ||
    customApiFormat !== undefined ||
    acceptsImages !== undefined ||
    (rawModel.length > 0 && rawModel !== getDefaultLanguageModel(provider))
  if (!(provider in configs) && hasExplicitActiveState) {
    configs[provider] = {
      provider,
      connected,
      model,
      ...(baseUrl !== undefined ? { baseUrl } : {}),
      ...(customApiFormat !== undefined ? { customApiFormat } : {}),
      ...(acceptsImages !== undefined ? { acceptsImages } : {})
    }
  }

  return {
    provider,
    connected,
    model,
    ...(baseUrl !== undefined ? { baseUrl } : {}),
    ...(customApiFormat !== undefined ? { customApiFormat } : {}),
    ...(acceptsImages !== undefined ? { acceptsImages } : {}),
    configs,
    learnedTextOnlyModels
  }
}

/**
 * Small JSON settings store. Only non-secret configuration is persisted here;
 * API keys live in ProviderKeyStore, and audio/transcripts stay in memory.
 */
export class SettingsStore {
  private readonly filePath: string
  private accountId: string | null = null

  constructor(filePath: string) {
    this.filePath = filePath
  }

  exists(): boolean {
    return existsSync(this.filePath)
  }

  /**
   * Choose which account's settings are exposed by `load`/`save`. Passing null
   * keeps the device settings but shows account defaults, which is the signed
   * out view.
   */
  setAccountId(accountId: string | null): void {
    this.accountId = accountId
    if (accountId === null) return

    const raw = this.readRaw()
    if (Object.keys(raw).length === 0) return
    // Already in the account-scoped shape: never redistribute another account's
    // fields to this one.
    if (isRecord(raw.accounts)) return

    // A legacy flat file belonged to this device, not to a particular account.
    // Assign its account-level fields to the first account that signs in.
    const account = pickSettings(raw, ACCOUNT_SETTING_KEYS)
    if (Object.keys(account).length === 0) return
    const device = pickSettings(raw, DEVICE_SETTING_KEYS)
    const spaceHandsFreeHintCount = this.readSpaceHintCount(raw)
    this.writeRaw({
      ...device,
      ...(spaceHandsFreeHintCount > 0 ? { spaceHandsFreeHintCount } : {}),
      accounts: { [accountId]: account }
    })
  }

  getSpaceHandsFreeHintCount(): number {
    return this.readSpaceHintCount(this.readRaw())
  }

  setSpaceHandsFreeHintCount(count: number): void {
    const raw = this.readRaw()
    const normalized = Math.max(0, Math.floor(count))
    this.writeRaw({
      ...raw,
      spaceHandsFreeHintCount: normalized
    })
  }

  private readSpaceHintCount(raw: Record<string, unknown>): number {
    const value = raw.spaceHandsFreeHintCount
    return typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? Math.floor(value)
      : 0
  }

  load(): KestrelSettings {
    const raw = this.readRaw()
    return this.normalize(this.mergedSettings(raw))
  }

  save(patch: Partial<KestrelSettings>): KestrelSettings {
    if (patch.agentHotkeys !== undefined) {
      validateHotkeyList(patch.agentHotkeys, 'Agent Mode')
    }
    if (patch.dictationHotkeys !== undefined) {
      validateHotkeyList(patch.dictationHotkeys, 'Dictation Mode')
    }
    if (typeof patch.hotkey === 'string' && parseHotkey(patch.hotkey) === null) {
      throw new Error('Use a key combination, for example Control+Alt or Alt+F8.')
    }
    if (typeof patch.dictationHotkey === 'string' && parseHotkey(patch.dictationHotkey) === null) {
      throw new Error('Use a key combination, for example Control+Shift or Alt+Shift.')
    }
    if (patch.handsFreeHotkey !== undefined) {
      if (typeof patch.handsFreeHotkey !== 'string' || !patch.handsFreeHotkey.trim()) {
        throw new Error(HANDS_FREE_NEEDS_MODIFIER_MESSAGE)
      }
      const parsedHandsFree = parseHotkey(patch.handsFreeHotkey)
      if (!parsedHandsFree || !hasModifierKey(parsedHandsFree)) {
        if (
          !parsedHandsFree &&
          (patch.handsFreeHotkey.includes('+') ||
            parseHotkey(`Control+${patch.handsFreeHotkey}`) === null)
        ) {
          throw new Error('Use a key combination, for example Control+Shift+Space.')
        }
        throw new Error(HANDS_FREE_NEEDS_MODIFIER_MESSAGE)
      }
    }

    // Keep the legacy singular fields in step with their list form.
    const effectivePatch: Partial<KestrelSettings> = { ...patch }
    for (const key of [
      'launchAtLogin',
      'startInBackground',
      'closeToTray',
      'onboardingCompleted',
      'onboardingStep',
      'skippedDictation',
      'toggleSounds',
      'muteWhenDictating',
      'micDeviceId',
      'micSelected',
      'preferredMicDeviceId',
      'preferredMicSelected',
      'micExplicitlySet',
      'remindersEnabled',
      'nativeActionToggles',
      'showBarAlways',
      'hideSideNotchWhenMinimized',
      'sideNotchHiddenUntil',
      'hideTopNotch'
    ] as const) {
      if (effectivePatch[key] === undefined) {
        delete effectivePatch[key]
      }
    }
    if (patch.hotkey !== undefined && patch.agentHotkeys === undefined) {
      effectivePatch.agentHotkeys = [patch.hotkey]
    }
    if (patch.dictationHotkey !== undefined && patch.dictationHotkeys === undefined) {
      effectivePatch.dictationHotkeys = [patch.dictationHotkey]
    }

    const next = this.normalize({ ...this.load(), ...effectivePatch })

    if (
      patch.hotkey !== undefined ||
      patch.agentHotkeys !== undefined ||
      patch.dictationHotkey !== undefined ||
      patch.dictationHotkeys !== undefined
    ) {
      const agentKeys = new Set((next.agentHotkeys ?? [next.hotkey]).map(shortcutKey))
      for (const dictation of next.dictationHotkeys ?? [next.dictationHotkey ?? '']) {
        if (dictation && agentKeys.has(shortcutKey(dictation))) {
          throw new Error('Agent Mode and Dictation Mode cannot use the same shortcut.')
        }
      }
    }

    const touchesHotkeys =
      patch.handsFreeHotkey !== undefined ||
      patch.hotkey !== undefined ||
      patch.agentHotkeys !== undefined ||
      patch.dictationHotkey !== undefined ||
      patch.dictationHotkeys !== undefined

    if (touchesHotkeys && next.handsFreeHotkey) {
      const allTriggers = [
        ...(next.agentHotkeys ?? [next.hotkey]),
        ...(next.dictationHotkeys ?? (next.dictationHotkey ? [next.dictationHotkey] : []))
      ]
      const containingTrigger = findTriggerContainingChord(next.handsFreeHotkey, allTriggers)
      if (containingTrigger) {
        if (patch.handsFreeHotkey !== undefined) {
          throw new Error(
            `Add another key: pressing the ${containingTrigger} trigger would always activate this shortcut.`
          )
        }
        throw new Error(
          `This trigger (${containingTrigger}) contains your hands-free shortcut (${next.handsFreeHotkey}) and would always activate it.`
        )
      }
    }

    const raw = this.readRaw()
    const accounts = isRecord(raw.accounts) ? { ...raw.accounts } : {}
    const device = pickSettings(next as unknown as Record<string, unknown>, DEVICE_SETTING_KEYS)
    const spaceHandsFreeHintCount = this.readSpaceHintCount(raw)
    const payload: Record<string, unknown> = {
      ...device,
      ...(spaceHandsFreeHintCount > 0 ? { spaceHandsFreeHintCount } : {})
    }

    if (this.accountId !== null) {
      accounts[this.accountId] = pickSettings(
        next as unknown as Record<string, unknown>,
        ACCOUNT_SETTING_KEYS
      )
    }
    if (Object.keys(accounts).length > 0) {
      payload.accounts = accounts
    }

    this.writeRaw(payload)
    return next
  }

  private mergedSettings(raw: Record<string, unknown>): Partial<KestrelSettings> {
    const device = pickSettings(raw, DEVICE_SETTING_KEYS)
    const scoped =
      this.accountId !== null && isRecord(raw.accounts) && isRecord(raw.accounts[this.accountId])
        ? pickSettings(raw.accounts[this.accountId] as Record<string, unknown>, ACCOUNT_SETTING_KEYS)
        : {}
    return { ...device, ...scoped } as Partial<KestrelSettings>
  }

  private readRaw(): Record<string, unknown> {
    if (!this.exists()) return {}

    try {
      const text = readFileSync(this.filePath, 'utf8').replace(/^\uFEFF/, '')
      const raw: unknown = JSON.parse(text)
      return isRecord(raw) ? raw : {}
    } catch (error) {
      console.warn(`[settings] could not read ${this.filePath}:`, error)
      return {}
    }
  }

  private writeRaw(raw: Record<string, unknown>): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    writeFileSync(this.filePath, `${JSON.stringify(raw, null, 2)}\n`, 'utf8')
  }

  private normalize(raw: Partial<KestrelSettings>): KestrelSettings {
    const storedAgentList = normalizeHotkeyList(raw.agentHotkeys)
    const storedHotkey =
      typeof raw.hotkey === 'string' ? canonicalizeHotkey(migrateHotkey(raw.hotkey)) : null
    const fallbackAgentHotkey = storedHotkey ?? DEFAULT_SETTINGS.hotkey
    const agentHotkeys = storedAgentList.length > 0 ? storedAgentList : [fallbackAgentHotkey]
    const hotkey = agentHotkeys[0]

    const storedDictationList = normalizeHotkeyList(raw.dictationHotkeys)
    const storedDictationHotkey =
      typeof raw.dictationHotkey === 'string' ? canonicalizeHotkey(raw.dictationHotkey) : null
    const fallbackDictationHotkey = storedDictationHotkey ?? DEFAULT_DICTATION_HOTKEY
    const dictationHotkeys =
      storedDictationList.length > 0 ? storedDictationList : [fallbackDictationHotkey]
    const dictationHotkey = dictationHotkeys[0]

    const handsFreeHotkey = normalizeHandsFreeHotkey(raw.handsFreeHotkey)
    const dictationDoubleTapEnabled = raw.dictationDoubleTapEnabled !== false
    const agentDoubleTapEnabled = raw.agentDoubleTapEnabled !== false

    const asrMode: AsrMode = raw.asrMode === 'fake' ? 'fake' : DEFAULT_SETTINGS.asrMode
    const appearanceTheme = normalizeAppearanceTheme(raw.appearanceTheme)
    const launchAtLogin = raw.launchAtLogin !== false
    const startInBackground = raw.startInBackground === true
    const closeToTray = raw.closeToTray !== false
    const onboardingCompleted = raw.onboardingCompleted === true
    const onboardingStep =
      typeof raw.onboardingStep === 'number' &&
      Number.isFinite(raw.onboardingStep) &&
      raw.onboardingStep >= 1
        ? Math.floor(raw.onboardingStep)
        : undefined
    const skippedDictation =
      typeof raw.skippedDictation === 'boolean' ? raw.skippedDictation : undefined
    const toggleSounds = raw.toggleSounds !== false
    const muteWhenDictating = raw.muteWhenDictating !== false
    const micDeviceId = normalizeNonEmptyString(raw.micDeviceId, DEFAULT_MIC_DEVICE_ID)
    const micSelected = normalizeNonEmptyString(raw.micSelected, DEFAULT_MIC_SELECTED_LABEL)
    const preferredMicDeviceId = normalizeNonEmptyString(raw.preferredMicDeviceId, micDeviceId)
    const preferredMicSelected = normalizeNonEmptyString(raw.preferredMicSelected, micSelected)
    const micExplicitlySet = raw.micExplicitlySet === true
    const agentVoiceId = getAgentVoiceOptionById(
      typeof raw.agentVoiceId === 'string' ? raw.agentVoiceId : undefined
    ).id
    const agentVoiceSpeed = normalizeAgentVoiceSpeed(raw.agentVoiceSpeed)
    const agentVoiceEnabled = raw.agentVoiceEnabled !== false
    const remindersEnabled = raw.remindersEnabled !== false
    const showBarAlways = raw.showBarAlways === true
    const hideSideNotchWhenMinimized = raw.hideSideNotchWhenMinimized === true
    const sideNotchHiddenUntil = normalizeSideNotchHiddenUntil(raw.sideNotchHiddenUntil)
    const hideTopNotch = raw.hideTopNotch === true
    return {
      hotkey,
      agentHotkeys,
      ...(dictationHotkey ? { dictationHotkey } : {}),
      dictationHotkeys,
      handsFreeHotkey,
      dictationDoubleTapEnabled,
      agentDoubleTapEnabled,
      asrMode,
      appearanceTheme,
      launchAtLogin,
      startInBackground,
      closeToTray,
      onboardingCompleted,
      ...(onboardingStep !== undefined ? { onboardingStep } : {}),
      ...(skippedDictation !== undefined ? { skippedDictation } : {}),
      toggleSounds,
      muteWhenDictating,
      micDeviceId,
      micSelected,
      preferredMicDeviceId,
      preferredMicSelected,
      micExplicitlySet,
      agentVoiceId,
      agentVoiceSpeed,
      agentVoiceEnabled,
      remindersEnabled,
      showBarAlways,
      hideSideNotchWhenMinimized,
      sideNotchHiddenUntil,
      hideTopNotch,
      dictation: normalizeDictationSettings(raw.dictation),
      speech: normalizeSpeechSettings(raw.speech),
      languageModel: normalizeLanguageModelSettings(raw.languageModel),
      agentMemory: normalizeAgentMemorySettings(raw.agentMemory),
      integrationActionPermissions: normalizeIntegrationActionPermissions(
        raw.integrationActionPermissions
      ),
      nativeActionToggles: normalizeNativeActionToggles(raw.nativeActionToggles)
    }
  }
}
