import type { DictationSettings } from './dictation'
import type { MicNoticeReason } from './mic-notice'

export type { DictationSettings } from './dictation'
export type { MicNoticeReason } from './mic-notice'
export {
  INTEGRATION_ACTIONS,
  findIntegrationAction,
  getAllIntegrationToolNames,
  getIntegrationActions,
  getIntegrationToolMapping,
  integrationActionPermissionKey,
  normalizeIntegrationActionPermissions,
  resolveIntegrationActionAsksFirst,
  shouldToolRequireConfirmation,
  type IntegrationActionDefinition,
  type IntegrationToolMapping
} from './integration-actions'

export const DEFAULT_HOTKEY = 'Control+Alt'
export const HOTKEY = DEFAULT_HOTKEY
export const DEFAULT_DICTATION_HOTKEY = 'Control+Shift'
export const DEFAULT_HANDS_FREE_HOTKEY = 'Control+Shift+Space'
export const DEFAULT_MIC_DEVICE_ID = 'default'
export const DEFAULT_MIC_SELECTED_LABEL = 'Auto select'
export const MAX_SHORTCUTS_PER_MODE = 5
export const TAP_THRESHOLD_MS = 300

/** Return trimmed non-empty string, or `fallback` when blank or non-string. */
export function normalizeNonEmptyString(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : fallback
}

export function hotkeyLabel(hotkey: string): string[] {
  return hotkey.split('+').map((key) => (key === 'Control' ? 'Ctrl' : key))
}

const SHORTCUT_KEY_ALIASES: Record<string, string> = {
  ctrl: 'control',
  'control-left': 'control',
  'control-right': 'control',
  'ctrl-left': 'control',
  'ctrl-right': 'control',
  commandorcontrol: 'control',
  cmdorctrl: 'control',
  option: 'alt',
  'alt-left': 'alt',
  'alt-right': 'alt',
  'option-left': 'alt',
  'option-right': 'alt',
  'shift-left': 'shift',
  'shift-right': 'shift',
  super: 'meta',
  win: 'meta',
  windows: 'meta',
  command: 'meta',
  cmd: 'meta',
  'meta-left': 'meta',
  'meta-right': 'meta',
  'command-left': 'meta',
  'command-right': 'meta',
  'cmd-left': 'meta',
  'cmd-right': 'meta',
  'win-left': 'meta',
  'win-right': 'meta',
  esc: 'escape',
  return: 'enter',
  del: 'delete',
  arrowup: 'up',
  arrowdown: 'down',
  arrowleft: 'left',
  arrowright: 'right',
  semicolon: ';',
  equal: '=',
  comma: ',',
  minus: '-',
  period: '.',
  slash: '/',
  backquote: '`',
  bracketleft: '[',
  backslash: '\\',
  bracketright: ']',
  quote: "'",
  caps: 'capslock'
}

export function shortcutTokens(hotkey: string): string[] {
  return hotkey
    .split('+')
    .map((part) => {
      const lower = part.trim().toLowerCase()
      return SHORTCUT_KEY_ALIASES[lower] ?? lower
    })
    .filter(Boolean)
}

/** Stable key used to compare shortcuts regardless of alias or modifier order. */
export function shortcutKey(hotkey: string): string {
  return shortcutTokens(hotkey).sort().join('+')
}

/**
 * Return the first trigger in `triggerHotkeys` whose normalized token set
 * contains every token of `chord`, or `null` if none matches.
 */
export function findTriggerContainingChord(
  chord: string,
  triggerHotkeys: readonly string[]
): string | null {
  const chordTokens = shortcutTokens(chord)
  if (chordTokens.length === 0) return null
  for (const trigger of triggerHotkeys) {
    const triggerTokens = shortcutTokens(trigger)
    if (triggerTokens.length === 0) continue
    const triggerSet = new Set(triggerTokens)
    if (chordTokens.every((token) => triggerSet.has(token))) {
      return trigger
    }
  }
  return null
}

export const HOTKEY_LABEL = hotkeyLabel(HOTKEY)

export type AsrMode = 'nemo' | 'fake'

export type AppearanceTheme = 'system' | 'light' | 'dark'
export type EffectiveTheme = 'light' | 'dark'

/** Normalize any stored or caller-supplied appearance theme to `'system' | 'light' | 'dark'`. */
export function normalizeAppearanceTheme(value: unknown): AppearanceTheme {
  return value === 'light' || value === 'dark' ? value : 'system'
}

/** Normalize a temporary side-notch hide deadline (epoch ms) to a finite non-negative number. */
export function normalizeSideNotchHiddenUntil(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : 0
}

export const WHISPER_LOCAL_SPEECH_MODEL_IDS = [
  'tiny.en',
  'base.en',
  'small.en',
  'medium.en'
] as const

export type WhisperLocalSpeechModelId = (typeof WHISPER_LOCAL_SPEECH_MODEL_IDS)[number]

/** True when `value` is one of the supported local Whisper English model ids. */
export function isWhisperLocalSpeechModelId(value: unknown): value is WhisperLocalSpeechModelId {
  return (
    typeof value === 'string' &&
    (WHISPER_LOCAL_SPEECH_MODEL_IDS as readonly string[]).includes(value)
  )
}

export const LOCAL_SPEECH_MODEL_IDS = [
  'parakeet-tdt-0.6b-v2',
  'nemotron-streaming-en',
  'medium.en',
  'small.en',
  'base.en',
  'tiny.en'
] as const

export type LocalSpeechModelId = (typeof LOCAL_SPEECH_MODEL_IDS)[number]

export function isLocalSpeechModelId(value: unknown): value is LocalSpeechModelId {
  return (
    typeof value === 'string' &&
    (LOCAL_SPEECH_MODEL_IDS as readonly string[]).includes(value)
  )
}

export const CLOUD_BYOK_SPEECH_MODEL_IDS = [
  'whisper-large-v3-turbo-groq',
  'whisper-large-v3-groq',
  'nova-2-deepgram',
  'nova-3-deepgram',
  'saaras-v3-sarvam',
  'openai-transcribe',
  'gemini-transcribe',
  'openrouter-transcribe'
] as const

export type CloudByokSpeechModelId = (typeof CLOUD_BYOK_SPEECH_MODEL_IDS)[number]

/** True when `value` is one of the supported BYOK cloud speech model ids. */
export function isCloudByokSpeechModelId(value: unknown): value is CloudByokSpeechModelId {
  return (
    typeof value === 'string' &&
    (CLOUD_BYOK_SPEECH_MODEL_IDS as readonly string[]).includes(value)
  )
}

export const SPEECH_MODEL_IDS = [
  'parakeet-tdt-0.6b-v2',
  'nemotron-streaming-en',
  'medium.en',
  'small.en',
  'base.en',
  'tiny.en',
  ...CLOUD_BYOK_SPEECH_MODEL_IDS,
  'custom-server'
] as const

export type SpeechModelId = (typeof SPEECH_MODEL_IDS)[number]

/** True when `value` is one of the supported speech model ids. */
export function isSpeechModelId(value: unknown): value is SpeechModelId {
  return (
    typeof value === 'string' &&
    (SPEECH_MODEL_IDS as readonly string[]).includes(value)
  )
}

export type GroqSpeechModelId =
  | 'whisper-large-v3-turbo-groq'
  | 'whisper-large-v3-groq'

export type DeepgramSpeechModelId = 'nova-2-deepgram' | 'nova-3-deepgram'

export type CloudSpeechReusableGroup =
  | 'groq'
  | 'deepgram'
  | 'sarvam'
  | 'openai'
  | 'gemini'
  | 'openrouter'

export interface CloudSpeechProviderDetail {
  label: string
  value: string
}

export interface CloudSpeechProviderMeta {
  id: CloudByokSpeechModelId
  provider: string
  subtitle: string
  modalTitle: string
  description: string
  languages: 'English-only'
  logoProvider: string
  apiKeyUrl: string
  helpLinkLabel: string
  reusableGroup: CloudSpeechReusableGroup
  inputIdPrefix: string
  keyPlaceholder: string
  disconnectTitle: string
  disconnectMessage: string
  details: readonly CloudSpeechProviderDetail[]
  defaultModel?: string
  allowModelSelection?: boolean
}

export const CLOUD_SPEECH_PROVIDER_CATALOG: Record<
  CloudByokSpeechModelId,
  CloudSpeechProviderMeta
> = {
  'whisper-large-v3-turbo-groq': {
    id: 'whisper-large-v3-turbo-groq',
    provider: 'Groq',
    subtitle: 'Whisper Large v3 Turbo',
    modalTitle: 'Groq — Whisper Large v3 Turbo',
    description: "Whisper Large v3 Turbo model with Groq's lightning-speed inference",
    languages: 'English-only',
    logoProvider: 'groq',
    apiKeyUrl: 'https://console.groq.com/keys',
    helpLinkLabel: 'Get your Groq API key',
    reusableGroup: 'groq',
    inputIdPrefix: 'groq-speech-key-',
    keyPlaceholder: 'Enter your Groq API key',
    disconnectTitle: 'Disconnect Groq',
    disconnectMessage: 'Your Groq API key will be cleared. Are you sure you want to proceed?',
    details: [{ label: 'Languages', value: 'English-only' }]
  },
  'whisper-large-v3-groq': {
    id: 'whisper-large-v3-groq',
    provider: 'Groq',
    subtitle: 'Whisper Large v3',
    modalTitle: 'Groq — Whisper Large v3',
    description: 'Full Whisper Large v3 model on Groq — higher accuracy',
    languages: 'English-only',
    logoProvider: 'groq',
    apiKeyUrl: 'https://console.groq.com/keys',
    helpLinkLabel: 'Get your Groq API key',
    reusableGroup: 'groq',
    inputIdPrefix: 'groq-speech-key-',
    keyPlaceholder: 'Enter your Groq API key',
    disconnectTitle: 'Disconnect Groq',
    disconnectMessage: 'Your Groq API key will be cleared. Are you sure you want to proceed?',
    details: [{ label: 'Languages', value: 'English-only' }]
  },
  'nova-2-deepgram': {
    id: 'nova-2-deepgram',
    provider: 'Deepgram',
    subtitle: 'Nova 2',
    modalTitle: 'Nova 2 (Deepgram)',
    description: "Deepgram's Nova 2 model for fast, accurate, and cost-effective transcription",
    languages: 'English-only',
    logoProvider: 'deepgram',
    apiKeyUrl: 'https://console.deepgram.com/project',
    helpLinkLabel: 'Get your Deepgram API key here',
    reusableGroup: 'deepgram',
    inputIdPrefix: 'api-key-',
    keyPlaceholder: 'Enter your API key',
    disconnectTitle: 'Disconnect Deepgram',
    disconnectMessage: 'Your Deepgram API key will be cleared. Are you sure you want to proceed?',
    details: [
      { label: 'Languages', value: 'English-only' },
      { label: 'Provider', value: 'Deepgram' },
      { label: 'Model', value: 'Nova 2' }
    ]
  },
  'nova-3-deepgram': {
    id: 'nova-3-deepgram',
    provider: 'Deepgram',
    subtitle: 'Nova 3',
    modalTitle: 'Nova 3 (Deepgram)',
    description: "Deepgram's most advanced Nova 3 model with enhanced accuracy and performance",
    languages: 'English-only',
    logoProvider: 'deepgram',
    apiKeyUrl: 'https://console.deepgram.com/project',
    helpLinkLabel: 'Get your Deepgram API key here',
    reusableGroup: 'deepgram',
    inputIdPrefix: 'api-key-',
    keyPlaceholder: 'Enter your API key',
    disconnectTitle: 'Disconnect Deepgram',
    disconnectMessage: 'Your Deepgram API key will be cleared. Are you sure you want to proceed?',
    details: [
      { label: 'Languages', value: 'English-only' },
      { label: 'Provider', value: 'Deepgram' },
      { label: 'Model', value: 'Nova 3' }
    ]
  },
  'saaras-v3-sarvam': {
    id: 'saaras-v3-sarvam',
    provider: 'Sarvam AI',
    subtitle: 'Saaras v4',
    modalTitle: 'Saaras v4 (Sarvam AI)',
    description: "Sarvam AI's Saaras v4 model for fast, accurate English transcription",
    languages: 'English-only',
    logoProvider: 'sarvam',
    apiKeyUrl: 'https://dashboard.sarvam.ai',
    helpLinkLabel: 'Get your Sarvam AI API key here',
    reusableGroup: 'sarvam',
    inputIdPrefix: 'api-key-',
    keyPlaceholder: 'Enter your API key',
    disconnectTitle: 'Disconnect Sarvam AI',
    disconnectMessage: 'Your Sarvam AI API key will be cleared. Are you sure you want to proceed?',
    defaultModel: 'saaras:v4',
    details: [
      { label: 'Languages', value: 'English-only' },
      { label: 'Provider', value: 'Sarvam AI' },
      { label: 'Model', value: 'Saaras v4' }
    ]
  },
  'openai-transcribe': {
    id: 'openai-transcribe',
    provider: 'OpenAI',
    subtitle: 'OpenAI',
    modalTitle: 'OpenAI (gpt-transcribe)',
    description: 'OpenAI transcription using gpt-transcribe.',
    languages: 'English-only',
    logoProvider: 'openai',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
    helpLinkLabel: 'Get your OpenAI API key here',
    reusableGroup: 'openai',
    inputIdPrefix: 'api-key-',
    keyPlaceholder: 'Enter your API key',
    disconnectTitle: 'Disconnect OpenAI',
    disconnectMessage: 'Your OpenAI API key will be cleared. Are you sure you want to proceed?',
    defaultModel: 'gpt-transcribe',
    details: [
      { label: 'Languages', value: 'English-only' },
      { label: 'Provider', value: 'OpenAI' },
      { label: 'Model', value: 'gpt-transcribe' }
    ]
  },
  'gemini-transcribe': {
    id: 'gemini-transcribe',
    provider: 'Google',
    subtitle: 'Gemini',
    modalTitle: 'Gemini (gemini-3.5-transcribe)',
    description: 'Google Gemini transcription using gemini-3.5-transcribe.',
    languages: 'English-only',
    logoProvider: 'google',
    apiKeyUrl: 'https://aistudio.google.com/app/apikey',
    helpLinkLabel: 'Get your Google Gemini API key here',
    reusableGroup: 'gemini',
    inputIdPrefix: 'api-key-',
    keyPlaceholder: 'Enter your API key',
    disconnectTitle: 'Disconnect Google Gemini',
    disconnectMessage: 'Your Google Gemini API key will be cleared. Are you sure you want to proceed?',
    defaultModel: 'gemini-3.5-transcribe',
    details: [
      { label: 'Languages', value: 'English-only' },
      { label: 'Provider', value: 'Google' },
      { label: 'Model', value: 'gemini-3.5-transcribe' }
    ]
  },
  'openrouter-transcribe': {
    id: 'openrouter-transcribe',
    provider: 'OpenRouter',
    subtitle: 'OpenRouter',
    modalTitle: 'OpenRouter',
    description:
      'Any OpenRouter speech-to-text model through one API key — defaults to Microsoft MAI-Transcribe 2.',
    languages: 'English-only',
    logoProvider: 'openrouter',
    apiKeyUrl: 'https://openrouter.ai/keys',
    helpLinkLabel: 'Get your OpenRouter API key here',
    reusableGroup: 'openrouter',
    inputIdPrefix: 'api-key-',
    keyPlaceholder: 'Enter your API key',
    disconnectTitle: 'Disconnect OpenRouter',
    disconnectMessage: 'Your OpenRouter API key will be cleared. Are you sure you want to proceed?',
    defaultModel: 'microsoft/mai-transcribe-2',
    allowModelSelection: true,
    details: [
      { label: 'Languages', value: 'English-only' },
      { label: 'Provider', value: 'OpenRouter' }
    ]
  }
}

export interface CustomSpeechServerConfig {
  baseUrl: string
  model: string
  configured: boolean
}

export interface CloudSpeechModelConfig {
  model?: string
}

export interface SpeechSettings {
  activeModelId: SpeechModelId | null
  customServer: CustomSpeechServerConfig
  cloud?: Partial<Record<CloudByokSpeechModelId, CloudSpeechModelConfig>>
}

export const BUILT_IN_LANGUAGE_PROVIDER_IDS = [
  'openai',
  'anthropic',
  'groq',
  'gemini',
  'deepseek',
  'openrouter',
  'sarvam',
  'mistral',
  'custom'
] as const

export type BuiltInLanguageProviderId = (typeof BUILT_IN_LANGUAGE_PROVIDER_IDS)[number]
export type LanguageModelProviderId = BuiltInLanguageProviderId
export type CustomApiFormat = 'completions' | 'responses'

/** True when `value` is one of the 9 built-in language model providers. */
export function isBuiltInLanguageProviderId(value: unknown): value is BuiltInLanguageProviderId {
  return (
    typeof value === 'string' &&
    (BUILT_IN_LANGUAGE_PROVIDER_IDS as readonly string[]).includes(value)
  )
}

/** True when `value` is a supported language provider identifier. */
export function isLanguageModelProviderId(value: unknown): value is LanguageModelProviderId {
  return isBuiltInLanguageProviderId(value)
}

export interface LanguageModelOption {
  id: string
  label: string
  description?: string
  images?: boolean
}

export interface LanguageProviderMeta {
  id: BuiltInLanguageProviderId
  name: string
  sublabel: string
  apiKeyUrl: string | null
  defaultModel: string
  apiUrl: string | null
}

export const GROQ_LANGUAGE_MODELS: readonly LanguageModelOption[] = [
  {
    id: 'qwen/qwen3.8-27b',
    label: 'Qwen 3.8 27B (Recommended)',
    description: 'Vision-capable Groq model'
  },
  {
    id: 'openai/gpt-oss-20b',
    label: 'GPT-OSS 20B (Text only)',
    description: 'Fast text-only Groq model'
  },
  {
    id: 'openai/gpt-oss-120b',
    label: 'GPT-OSS 120B (Text only)',
    description: 'Higher capability text-only Groq model'
  }
] as const

export const OPENROUTER_FALLBACK_MODELS: readonly LanguageModelOption[] = [
  { id: 'google/gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (Recommended)' },
  { id: 'amazon/nova-lite-v1', label: 'Amazon Nova Lite v1' },
  { id: 'amazon/nova-micro-v1', label: 'Amazon Nova Micro v1', images: false },
  { id: 'amazon/nova-pro-v1', label: 'Amazon Nova Pro v1' },
  { id: 'anthropic/claude-sonnet-4', label: 'Claude Sonnet 4' },
  { id: 'anthropic/claude-sonnet-4.5', label: 'Claude Sonnet 4.5' },
  { id: 'deepseek/deepseek-chat', label: 'DeepSeek Chat', images: false },
  { id: 'google/gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'openai/gpt-4.1', label: 'GPT-4.1' },
  { id: 'openai/gpt-4.1-mini', label: 'GPT-4.1 Mini' }
] as const

export const LANGUAGE_MODEL_CATALOGS: Record<
  BuiltInLanguageProviderId,
  readonly LanguageModelOption[]
> = {
  openai: [
    { id: 'gpt-5.4-nano', label: 'GPT-5.4 Nano (Recommended)' },
    { id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini' },
    { id: 'gpt-5.4', label: 'GPT-5.4' },
    { id: 'gpt-5.4-pro', label: 'GPT-5.4 Pro' },
    { id: 'gpt-5.5-pro', label: 'GPT-5.5 Pro' },
    { id: 'gpt-6-luna', label: 'GPT-6 Luna' },
    { id: 'gpt-6-sol', label: 'GPT-6 Sol' },
    { id: 'gpt-6-astra', label: 'GPT-6 Astra' }
  ],
  anthropic: [
    { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5 (Recommended)' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
    { id: 'claude-sonnet-4-6', label: 'Claude Sonnet 4.6' }
  ],
  groq: GROQ_LANGUAGE_MODELS,
  gemini: [
    {
      id: 'gemini-3.8-flash',
      label: 'Gemini 3.8 Flash (Recommended)',
      description: 'Newest Flash generation'
    },
    {
      id: 'gemini-3.5-flash-lite',
      label: 'Gemini 3.5 Flash-Lite',
      description: 'Ultra fast and cost-efficient'
    },
    {
      id: 'gemini-3.5-flash',
      label: 'Gemini 3.5 Flash',
      description: 'Best price/performance ratio'
    },
    {
      id: 'gemini-3.6-flash',
      label: 'Gemini 3.6 Flash',
      description: 'Newest Flash generation'
    },
    {
      id: 'gemini-3.1-flash-lite',
      label: 'Gemini 3.1 Flash-Lite',
      description: 'Ultra fast and cost-efficient'
    },
    {
      id: 'gemini-3.1-pro-preview',
      label: 'Gemini 3.1 Pro (Preview)',
      description: 'Advanced reasoning for complex problems'
    },
    {
      id: 'gemini-3-flash-preview',
      label: 'Gemini 3 Flash (Preview)',
      description: 'Preview build'
    },
    {
      id: 'gemini-2.5-flash-lite',
      label: 'Gemini 2.5 Flash-Lite',
      description: 'Ultra fast and cost-efficient'
    },
    {
      id: 'gemini-2.5-flash',
      label: 'Gemini 2.5 Flash',
      description: 'Best price/performance ratio'
    },
    {
      id: 'gemini-2.5-pro',
      label: 'Gemini 2.5 Pro',
      description: 'Advanced reasoning for complex problems'
    }
  ],
  deepseek: [
    { id: 'deepseek-flash', label: 'DeepSeek V4.1 Flash (Recommended)' },
    { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro' }
  ],
  openrouter: OPENROUTER_FALLBACK_MODELS,
  sarvam: [
    { id: 'sarvam-105b', label: 'Sarvam 105B (Recommended)' },
    { id: 'sarvam-105b-conversations', label: 'Sarvam 105B Conversations' }
  ],
  mistral: [
    { id: 'mistral-small-latest', label: 'Mistral Small (Recommended)' },
    { id: 'mistral-medium-latest', label: 'Mistral Medium' },
    { id: 'ministral-14b-latest', label: 'Ministral 14B' },
    { id: 'ministral-8b-latest', label: 'Ministral 8B' },
    { id: 'ministral-3b-latest', label: 'Ministral 3B' }
  ],
  custom: [
    { id: 'gpt-4o-mini', label: 'GPT-4o Mini' },
    { id: 'gpt-4o', label: 'GPT-4o' },
    { id: 'custom-model', label: 'Custom Model' }
  ]
} as const

export const LANGUAGE_MODEL_PROVIDERS: readonly LanguageProviderMeta[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    sublabel: 'GPT',
    apiKeyUrl: 'https://platform.openai.com/api-keys',
    defaultModel: 'gpt-5.4-nano',
    apiUrl: 'https://api.openai.com/v1/chat/completions'
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    sublabel: 'Claude',
    apiKeyUrl: 'https://console.anthropic.com/settings/keys',
    defaultModel: 'claude-haiku-4-5',
    apiUrl: 'https://api.anthropic.com/v1/messages'
  },
  {
    id: 'groq',
    name: 'Groq',
    sublabel: 'Fast Llama',
    apiKeyUrl: 'https://console.groq.com/keys',
    defaultModel: 'qwen/qwen3.8-27b',
    apiUrl: 'https://api.groq.com/openai/v1/chat/completions'
  },
  {
    id: 'gemini',
    name: 'Google',
    sublabel: 'Gemini',
    apiKeyUrl: 'https://aistudio.google.com/app/apikey',
    defaultModel: 'gemini-3.8-flash',
    apiUrl: 'https://generativelanguage.googleapis.com/v1beta/models'
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    sublabel: 'Chat',
    apiKeyUrl: 'https://platform.deepseek.com/api_keys',
    defaultModel: 'deepseek-flash',
    apiUrl: 'https://api.deepseek.com/chat/completions'
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    sublabel: 'Multi-Provider',
    apiKeyUrl: 'https://openrouter.ai/keys',
    defaultModel: 'google/gemini-3.5-flash-lite',
    apiUrl: 'https://openrouter.ai/api/v1/chat/completions'
  },
  {
    id: 'sarvam',
    name: 'Sarvam',
    sublabel: '105B',
    apiKeyUrl: 'https://dashboard.sarvam.ai',
    defaultModel: 'sarvam-105b',
    apiUrl: 'https://api.sarvam.ai/v1/chat/completions'
  },
  {
    id: 'mistral',
    name: 'Mistral',
    sublabel: 'Small & Medium',
    apiKeyUrl: 'https://console.mistral.ai/api-keys',
    defaultModel: 'mistral-small-latest',
    apiUrl: 'https://api.mistral.ai/v1/chat/completions'
  },
  {
    id: 'custom',
    name: 'Custom API',
    sublabel: 'OpenAI-compatible',
    apiKeyUrl: null,
    defaultModel: 'gpt-4o-mini',
    apiUrl: null
  }
] as const

export const LANGUAGE_MODEL_PROVIDER_META: Record<
  BuiltInLanguageProviderId,
  LanguageProviderMeta
> = Object.fromEntries(
  LANGUAGE_MODEL_PROVIDERS.map((meta) => [meta.id, meta])
) as Record<BuiltInLanguageProviderId, LanguageProviderMeta>

/** Return Vowen's default model ID (`Vs`) for a provider. */
export function getDefaultLanguageModel(provider: LanguageModelProviderId | string): string {
  if (isBuiltInLanguageProviderId(provider)) {
    return LANGUAGE_MODEL_PROVIDER_META[provider].defaultModel
  }
  return 'gpt-4o-mini'
}

/** Return the dropdown/catalog options (`br`) for a provider. */
export function getCatalogModelsForProvider(
  provider: LanguageModelProviderId | string,
  dynamicOpenRouterModels?: readonly LanguageModelOption[] | null
): LanguageModelOption[] {
  if (provider === 'openrouter') {
    const source =
      dynamicOpenRouterModels && dynamicOpenRouterModels.length > 0
        ? dynamicOpenRouterModels
        : OPENROUTER_FALLBACK_MODELS
    return source.map((option) => ({ ...option }))
  }
  if (isBuiltInLanguageProviderId(provider)) {
    return LANGUAGE_MODEL_CATALOGS[provider].map((option) => ({ ...option }))
  }
  return []
}

export const LEARNED_TEXT_ONLY_TTL_MS = 2_592_000_000

const GROQ_VISION_REGEX = /vision|llama-4|llama-3\.2-(11b|90b)|qwen3\.8|muse-spark/
const TEXT_ONLY_REGEX =
  /(^|[-_/.])(o1-mini|o1-preview|o3-mini|gpt-3\.5|gpt-35|gpt-oss|davinci|babbage|deepseek-(chat|reasoner|coder)|deepseek-v4-pro)|llama-?3(\.\d)?-\d+b(?![\w.-]*vision)/

export interface VisionCapabilityContext {
  learned?: Record<string, number | boolean> | null
  acceptsImages?: boolean
  openRouterModalities?: readonly string[] | null
  catalogImages?: boolean
  now?: number
}

export function capabilityKey(provider: string, model: string): string {
  return `${provider || ''}::${String(model || '').toLowerCase()}`
}

export function isLearnedTextOnly(
  map: Record<string, number | boolean> | null | undefined,
  provider: string,
  model: string,
  now = Date.now()
): boolean {
  const val = map ? map[capabilityKey(provider, model)] : null
  return (
    val === true ||
    (typeof val === 'number' && val > 0 && now - val < LEARNED_TEXT_ONLY_TTL_MS)
  )
}

export function providerRuleAcceptsImages(provider: string, model: string): boolean {
  if (!provider || provider === 'custom') return false
  const lower = String(model || '').toLowerCase()
  if (!lower) return false
  switch (provider) {
    case 'openai':
    case 'deepseek':
      return !TEXT_ONLY_REGEX.test(lower)
    case 'anthropic':
      return !/claude-(2|instant)/.test(lower)
    case 'gemini':
    case 'openrouter':
      return true
    case 'groq':
      return GROQ_VISION_REGEX.test(lower)
    case 'sarvam':
      return false
    case 'mistral':
      return !/(codestral|devstral|mistral-code|voxtral)/.test(lower)
    default:
      return false
  }
}

export function modelAcceptsImages(
  provider: string,
  model: string,
  ctx: VisionCapabilityContext = {}
): boolean {
  if (!provider) return false
  if (provider === 'custom' && typeof ctx.acceptsImages === 'boolean') {
    return ctx.acceptsImages
  }
  if (isLearnedTextOnly(ctx.learned, provider, model, ctx.now) || ctx.catalogImages === false) {
    return false
  }
  if (provider === 'openrouter' && Array.isArray(ctx.openRouterModalities)) {
    return ctx.openRouterModalities.includes('image')
  }
  return providerRuleAcceptsImages(provider, model)
}

export interface SavedLanguageProviderConfig {
  provider: LanguageModelProviderId
  connected: boolean
  model: string
  baseUrl?: string
  customApiFormat?: CustomApiFormat
  acceptsImages?: boolean
}

export interface LanguageProviderStatusEntry {
  provider: LanguageModelProviderId
  connected: boolean
  model: string
  maskedKey: string | null
  hasSavedKey: boolean
  baseUrl?: string
  customApiFormat?: CustomApiFormat
  acceptsImages?: boolean
}

export function getLanguageProviderDisplayName(
  provider: LanguageModelProviderId | string
): string {
  if (isBuiltInLanguageProviderId(provider)) {
    return LANGUAGE_MODEL_PROVIDER_META[provider].name
  }
  return provider
}

export interface LanguageModelSettings {
  provider: LanguageModelProviderId
  connected: boolean
  model: string
  baseUrl?: string
  customApiFormat?: CustomApiFormat
  acceptsImages?: boolean
  configs: Record<string, SavedLanguageProviderConfig>
  learnedTextOnlyModels: Record<string, number>
}

export const AGENT_MEMORY_MAX_CHARS = 4_000

export interface AgentMemorySettings {
  firstName: string
  lastName: string
  preferencesMd: string
  previousPreferencesMd: string | null
  updatedAt: string | null
}

export interface AgentProfileUpdateInput {
  firstName: string
  lastName: string
}

export interface AgentContactEvidence {
  platform: string
  name: string
  kind?: string
  detail?: string
}

export interface AgentMemoryContext {
  firstName: string
  lastName: string
  preferencesMd: string
}

export const DEFAULT_AGENT_MEMORY_SETTINGS: AgentMemorySettings = {
  firstName: '',
  lastName: '',
  preferencesMd: '',
  previousPreferencesMd: null,
  updatedAt: null
}

/** Normalize persisted or caller-supplied agent memory metadata cleanly. */
export function normalizeAgentMemorySettings(raw: unknown): AgentMemorySettings {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ...DEFAULT_AGENT_MEMORY_SETTINGS }
  }
  const source = raw as Record<string, unknown>
  const firstName = typeof source.firstName === 'string' ? source.firstName.trim() : ''
  const lastName = typeof source.lastName === 'string' ? source.lastName.trim() : ''
  const preferencesMd =
    typeof source.preferencesMd === 'string'
      ? source.preferencesMd.replace(/\r\n/g, '\n')
      : ''
  const previousPreferencesMd =
    typeof source.previousPreferencesMd === 'string'
      ? source.previousPreferencesMd.replace(/\r\n/g, '\n')
      : null
  const updatedAt =
    typeof source.updatedAt === 'string' && source.updatedAt.trim().length > 0
      ? source.updatedAt.trim()
      : null

  return {
    firstName,
    lastName,
    preferencesMd,
    previousPreferencesMd,
    updatedAt
  }
}

export interface LoginItemSettingsState {
  openAtLogin: boolean
  openAsHidden: boolean
}

export const WIRED_NATIVE_ACTION_IDS = [
  'insertText',
  'createPrompt',
  'editText',
  'openApp'
] as const

export type WiredNativeActionId = (typeof WIRED_NATIVE_ACTION_IDS)[number]

export type NativeActionToggles = Record<WiredNativeActionId, boolean>

export const DEFAULT_NATIVE_ACTION_TOGGLES: NativeActionToggles = {
  insertText: true,
  createPrompt: true,
  editText: true,
  openApp: true
}

export function isWiredNativeActionId(value: unknown): value is WiredNativeActionId {
  return (
    typeof value === 'string' &&
    (WIRED_NATIVE_ACTION_IDS as readonly string[]).includes(value)
  )
}

/**
 * Normalize persisted or caller-supplied native action toggles cleanly.
 * Only the 4 wired action IDs are kept; legacy `viewScreen === false` disables `insertText`.
 */
export function normalizeNativeActionToggles(raw: unknown): NativeActionToggles {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ...DEFAULT_NATIVE_ACTION_TOGGLES }
  }
  const source = raw as Record<string, unknown>
  const merged: NativeActionToggles = { ...DEFAULT_NATIVE_ACTION_TOGGLES }
  for (const id of WIRED_NATIVE_ACTION_IDS) {
    if (typeof source[id] === 'boolean') {
      merged[id] = source[id]
    }
  }
  if (source.viewScreen === false) {
    merged.insertText = false
  }
  return merged
}

export interface NativeActionStatus {
  id: WiredNativeActionId
  enabled: boolean
  available: boolean
}

export interface NativeActionsListResult {
  success: boolean
  platformSupported: boolean
  actions?: NativeActionStatus[]
  screenRecordingPermission?: SystemPermissionStatus
  error?: string
}

export interface NativeActionsToggleOptions {
  screenPermissionFlow?: string
}

export interface NativeActionsToggleResult {
  success: boolean
  actions?: NativeActionStatus[]
  screenRecordingPermission?: SystemPermissionStatus
  error?: string
}

export interface KestrelSettings {
  hotkey: string
  /** Every shortcut that starts Agent Mode; `hotkey` is the first entry. */
  agentHotkeys?: string[]
  dictationHotkey?: string
  /** Every shortcut that starts Dictation Mode; `dictationHotkey` is the first entry. */
  dictationHotkeys?: string[]
  handsFreeHotkey?: string
  dictationDoubleTapEnabled?: boolean
  agentDoubleTapEnabled?: boolean
  asrMode: AsrMode
  appearanceTheme?: AppearanceTheme
  launchAtLogin?: boolean
  startInBackground?: boolean
  closeToTray?: boolean
  onboardingCompleted?: boolean
  onboardingStep?: number
  skippedDictation?: boolean
  toggleSounds?: boolean
  muteWhenDictating?: boolean
  micDeviceId?: string
  micSelected?: string
  preferredMicDeviceId?: string
  preferredMicSelected?: string
  micExplicitlySet?: boolean
  agentVoiceId?: string
  agentVoiceSpeed?: number
  agentVoiceEnabled?: boolean
  dictation: DictationSettings
  speech: SpeechSettings
  languageModel: LanguageModelSettings
  agentMemory: AgentMemorySettings
  integrationActionPermissions?: Record<string, boolean>
  nativeActionToggles?: NativeActionToggles
  remindersEnabled?: boolean
  showBarAlways?: boolean
  hideSideNotchWhenMinimized?: boolean
  sideNotchHiddenUntil?: number
  hideTopNotch?: boolean
}


export const IPC = {
  getState: 'kestrel:get-state',
  retryHotkey: 'kestrel:retry-hotkey',
  hideWindow: 'kestrel:hide-window',
  quit: 'kestrel:quit',
  windowMinimize: 'kestrel:window-minimize',
  windowMaximizeToggle: 'kestrel:window-maximize-toggle',
  windowClose: 'kestrel:window-close',
  state: 'kestrel:state',
  summon: 'kestrel:summon',
  summonResult: 'kestrel:summon-result',
  getSettings: 'kestrel:get-settings',
  getSettingsSync: 'kestrel:get-settings-sync',
  saveSettings: 'kestrel:save-settings',
  settingsChanged: 'kestrel:settings-changed',
  shortcutCapture: 'kestrel:shortcut-capture',
  keyEvent: 'kestrel:key-event',
  getSystemTheme: 'kestrel:get-system-theme',
  systemThemeChanged: 'kestrel:system-theme-changed',
  audioDevicesChanged: 'kestrel:audio-devices-changed',
  forceAudioDeviceReload: 'kestrel:force-audio-device-reload',
  getLoginItemSettings: 'kestrel:get-login-item-settings',
  setLoginItemSettings: 'kestrel:set-login-item-settings',
  getDictationState: 'kestrel:get-dictation-state',
  dictationState: 'kestrel:dictation-state',
  dictationStart: 'kestrel:dictation-start',
  dictationStop: 'kestrel:dictation-stop',
  dictationCancel: 'kestrel:dictation-cancel',
  dictationAudio: 'kestrel:dictation-audio',
  dictationAudioError: 'kestrel:dictation-audio-error',
  dictationReady: 'kestrel:dictation-ready',
  dictationUsedApps: 'kestrel:dictation-used-apps',
  dictationInstalledApps: 'kestrel:dictation-installed-apps',
  dictationAppIcons: 'kestrel:dictation-app-icons',
  pillShow: 'kestrel:pill-show',
  pillHide: 'kestrel:pill-hide',
  pillState: 'kestrel:pill-state',
  pillAudioWave: 'kestrel:pill-audio-wave',
  pillReady: 'kestrel:pill-ready',
  pillStopHandsFree: 'kestrel:pill-stop-hands-free',
  pillCancelHandsFree: 'kestrel:pill-cancel-hands-free',
  pillRegion: 'kestrel:pill-region',
  pillPointer: 'kestrel:pill-pointer',
  pillHandsFreeHint: 'kestrel:pill-hands-free-hint',
  pillSpaceHandsFreeHint: 'kestrel:pill-space-hands-free-hint',
  pillTimeLimitWarning: 'kestrel:pill-time-limit-warning',
  pillAutoEnded: 'kestrel:pill-auto-ended',
  pillStartDictation: 'kestrel:pill-start-dictation',
  pillMicNotice: 'kestrel:pill-mic-notice',
  pillMicNoticeDismiss: 'kestrel:pill-mic-notice-dismiss',
  micNoticeAction: 'kestrel:mic-notice-action',
  notchShow: 'kestrel:notch-show',
  notchHide: 'kestrel:notch-hide',
  notchDismiss: 'kestrel:notch-dismiss',
  notchCancelActive: 'kestrel:notch-cancel-active',
  notchStart: 'kestrel:notch-start',
  notchStop: 'kestrel:notch-stop',
  notchCancel: 'kestrel:notch-cancel',
  notchState: 'kestrel:notch-state',
  notchAudio: 'kestrel:notch-audio',
  notchAudioEnd: 'kestrel:notch-audio-end',
  notchAudioError: 'kestrel:notch-audio-error',
  notchSpeech: 'kestrel:notch-speech',
  notchReady: 'kestrel:notch-ready',
  notchActivity: 'kestrel:notch-activity',
  notchFocusInput: 'kestrel:notch-focus-input',
  notchTimeLimitWarning: 'kestrel:notch-time-limit-warning',
  notchAutoEnded: 'kestrel:notch-auto-ended',
  openNotchResult: 'kestrel:open-notch-result',
  dismissNotchResult: 'kestrel:dismiss-notch-result',
  notchRegion: 'kestrel:notch-region',
  notchPointer: 'kestrel:notch-pointer',
  notchCollapse: 'kestrel:notch-collapse',
  notchDecide: 'kestrel:notch-decide',
  notchSubmitText: 'kestrel:notch-submit-text',
  notchRemoveSelectedText: 'kestrel:notch-remove-selected-text',
  notchSetFocusable: 'kestrel:notch-set-focusable',
  notchStartTyping: 'kestrel:notch-start-typing',
  copyToClipboard: 'kestrel:copy-to-clipboard',
  authGetState: 'kestrel:auth-get-state',
  authSignOut: 'kestrel:auth-sign-out',
  authOpenOAuthUrl: 'kestrel:auth-open-oauth-url',
  authStateChanged: 'kestrel:auth-state-changed',
  integrationsGetStatus: 'kestrel:integrations-get-status',
  integrationsSetKey: 'kestrel:integrations-set-key',
  integrationsClearKey: 'kestrel:integrations-clear-key',
  integrationsConnect: 'kestrel:integrations-connect',
  integrationsDisconnect: 'kestrel:integrations-disconnect',
  integrationsRefresh: 'kestrel:integrations-refresh',
  integrationsChanged: 'kestrel:integrations-changed',
  integrationsGetActionPermissions: 'kestrel:integrations-get-action-permissions',
  integrationsSetActionPermission: 'kestrel:integrations-set-action-permission',
  historyList: 'kestrel:history-list',
  historyDelete: 'kestrel:history-delete',
  historyChanged: 'kestrel:history-changed',
  insightsGet: 'kestrel:insights-get',
  insightsChanged: 'insights:changed',
  permissionsGetStatus: 'kestrel:permissions-get-status',
  permissionsRequestMicrophone: 'kestrel:permissions-request-microphone',
  permissionsRequestAccessibility: 'kestrel:permissions-request-accessibility',
  permissionsRequestScreen: 'kestrel:permissions-request-screen',
  accountDelete: 'kestrel:account-delete',
  sidebarRestoreHistory: 'kestrel:sidebar-restore-history',
  sidebarSetInteractive: 'kestrel:sidebar-set-interactive',
  sidebarSetFocusable: 'kestrel:sidebar-set-focusable',
  sidebarTogglePin: 'kestrel:sidebar-toggle-pin',
  sidebarRegion: 'kestrel:sidebar-region',
  sidebarCollapse: 'kestrel:sidebar-collapse',
  sidebarPointer: 'kestrel:sidebar-pointer',
  sidebarForceOpen: 'kestrel:sidebar-force-open',
  sidebarExpandedChanged: 'kestrel:sidebar-expanded-changed',
  spotlightReady: 'kestrel:spotlight-ready',
  spotlightPrepareHistory: 'kestrel:spotlight-prepare-history',
  spotlightStartHistory: 'kestrel:spotlight-start-history',
  spotlightOpenHistory: 'kestrel:spotlight-open-history',
  spotlightFinish: 'kestrel:spotlight-finish',
  spotlightDismiss: 'kestrel:spotlight-dismiss',
  spotlightState: 'kestrel:spotlight-state',
  spotlightEnded: 'kestrel:spotlight-ended',
  notchRestoreHistory: 'kestrel:notch-restore-history',
  speechSynthesize: 'speech:synthesize',
  speechStreamStart: 'speech:stream-start',
  speechStreamCancel: 'speech:stream-cancel',
  speechChunk: 'speech:chunk',
  speechStreamDone: 'speech:stream-done',
  speechStreamError: 'speech:stream-error',
  slackFetchMessages: 'kestrel:slack-fetch-messages',
  slackListChannels: 'kestrel:slack-list-channels',
  speechGetStatus: 'kestrel:speech-get-status',
  speechSaveCloudKey: 'kestrel:speech-save-cloud-key',
  speechFetchOpenRouterModels: 'kestrel:speech-fetch-openrouter-models',
  speechSaveGroqKey: 'kestrel:speech-save-groq-key',
  speechSaveDeepgramKey: 'kestrel:speech-save-deepgram-key',
  speechTestAndSaveCustomServer: 'kestrel:speech-test-and-save-custom-server',
  speechSelectModel: 'kestrel:speech-select-model',
  speechDisconnectProvider: 'kestrel:speech-disconnect-provider',
  speechStatusChanged: 'kestrel:speech-status-changed',
  parakeetStartDownload: 'kestrel:parakeet-start-download',
  parakeetCancelDownload: 'kestrel:parakeet-cancel-download',
  parakeetDeleteModel: 'kestrel:parakeet-delete-model',
  parakeetDownloadProgress: 'kestrel:parakeet-download-progress',
  parakeetDownloadComplete: 'kestrel:parakeet-download-complete',
  parakeetDownloadError: 'kestrel:parakeet-download-error',
  updateState: 'kestrel:update-state',
  updateGetState: 'kestrel:update-get-state',
  updateCheck: 'kestrel:update-check',
  updateDownload: 'kestrel:update-download',
  updateInstall: 'kestrel:update-install',
  ensureKokoro: 'kestrel:ensure-kokoro',
  cancelKokoro: 'kestrel:cancel-kokoro',
  speechLocalStartDownload: 'kestrel:speech-local-start-download',
  speechLocalCancelDownload: 'kestrel:speech-local-cancel-download',
  speechLocalDeleteModel: 'kestrel:speech-local-delete-model',
  speechLocalDownloadProgress: 'kestrel:speech-local-download-progress',
  speechLocalDownloadComplete: 'kestrel:speech-local-download-complete',
  speechLocalDownloadError: 'kestrel:speech-local-download-error',
  languageModelGetStatus: 'kestrel:language-model-get-status',
  languageModelConnect: 'kestrel:language-model-connect',
  languageModelSwitch: 'kestrel:language-model-switch',
  languageModelDisconnect: 'kestrel:language-model-disconnect',
  languageModelFetchOpenRouterModels: 'kestrel:language-model-fetch-openrouter-models',
  languageModelConnectGroq: 'kestrel:language-model-connect-groq',
  languageModelDisconnectGroq: 'kestrel:language-model-disconnect-groq',
  languageModelChanged: 'kestrel:language-model-changed',
  agentMemoryGet: 'kestrel:agent-memory:get',
  agentMemoryUpdateProfile: 'kestrel:agent-memory:update-profile',
  agentMemorySavePreferences: 'kestrel:agent-memory:save-preferences',
  agentMemoryUndoPreferences: 'kestrel:agent-memory:undo-preferences',
  navigateTab: 'kestrel:navigate-tab',
  schedulingNotificationShow: 'kestrel:scheduling-notification-show',
  schedulingNotificationHide: 'kestrel:scheduling-notification-hide',
  schedulingNotificationSpeech: 'kestrel:scheduling-notification-speech',
  schedulingNotificationSpeechStop: 'kestrel:scheduling-notification-speech-stop',
  schedulingNotificationSpeechFinished: 'kestrel:scheduling-notification-speech-finished',
  schedulingNotificationReady: 'kestrel:scheduling-notification-ready',
  schedulingNotificationShown: 'kestrel:scheduling-notification-shown',
  schedulingNotificationMouseEvents: 'kestrel:scheduling-notification-mouse-events',
  schedulingNotificationHoverRect: 'kestrel:scheduling-notification-hover-rect',
  schedulingNotificationResult: 'kestrel:scheduling-notification-result',
  schedulingNotificationBacklog: 'kestrel:scheduling-notification-backlog',
  schedulingNotificationExpand: 'kestrel:scheduling-notification-expand',
  schedulingListItems: 'kestrel:scheduling-list-items',
  schedulingCancelItem: 'kestrel:scheduling-cancel-item',
  schedulingPauseItem: 'kestrel:scheduling-pause-item',
  schedulingResumeItem: 'kestrel:scheduling-resume-item',
  schedulingListNotifications: 'kestrel:scheduling-list-notifications',
  schedulingMarkNotificationRead: 'kestrel:scheduling-mark-notification-read',
  schedulingMarkAllNotificationsRead: 'kestrel:scheduling-mark-all-notifications-read',
  schedulingUnreadCount: 'kestrel:scheduling-unread-count',
  schedulingNotificationsUpdated: 'kestrel:scheduling-notifications-updated',
  nativeActionsList: 'native-actions:list',
  nativeActionsToggle: 'native-actions:toggle',
  openScreenRecordingSettings: 'open-screen-recording-settings',
  notchCopyDraft: 'notch:copy-draft',
  notchDismissDraft: 'notch:dismiss-draft',
  notchCopyPrompt: 'notch:copy-prompt',
  notchDismissPrompt: 'notch:dismiss-prompt',
  browseNotchFolder: 'kestrel:browse-notch-folder',
  openNotchFolder: 'kestrel:open-notch-folder',
  notchResultContextMenu: 'kestrel:notch-result-context-menu'
} as const

/** Dedicated channels for the transparent screen overlay renderer. */
export const SCREEN_OVERLAY_IPC = {
  start: 'kestrel:screen-overlay-start',
  point: 'kestrel:screen-overlay-point',
  finish: 'kestrel:screen-overlay-finish',
  finishAck: 'kestrel:screen-overlay-finish-ack',
  cancel: 'kestrel:screen-overlay-cancel',
  compose: 'kestrel:screen-overlay-compose',
  composed: 'kestrel:screen-overlay-composed',
  composeError: 'kestrel:screen-overlay-compose-error',
  ready: 'kestrel:screen-overlay-ready',
  setGestures: 'kestrel:screen-overlay-set-gestures',
  setPointerDown: 'kestrel:screen-overlay-set-pointer-down',
  gestureDetected: 'kestrel:screen-overlay-gesture-detected',
  captureGesture: 'kestrel:screen-overlay-capture-gesture',
  gestureCaptured: 'kestrel:screen-overlay-gesture-captured',
  gestureCaptureError: 'kestrel:screen-overlay-gesture-capture-error',
  rejectGesture: 'kestrel:screen-overlay-reject-gesture'
} as const

export type DesktopPlatform =
  | 'aix'
  | 'android'
  | 'darwin'
  | 'freebsd'
  | 'haiku'
  | 'linux'
  | 'openbsd'
  | 'sunos'
  | 'win32'
  | 'cygwin'
  | 'netbsd'

export interface KestrelRuntimeState {
  hotkey: string
  hotkeyLabel: string[]
  hotkeyRegistered: boolean
  hotkeyError: string | null
  handsFreeHotkeyRegistered?: boolean
  handsFreeHotkeyError?: string | null
  triggerCount: number
  lastTriggeredAt: number | null
  windowFocused: boolean
  appVersion: string
  platform?: DesktopPlatform
  /** True when the low-level key hook is running and can drive push-to-talk. */
  hookRunning: boolean
  /** Startup failure for the low-level key hook, surfaced instead of crashing. */
  hookError: string | null
  settings: KestrelSettings
  asrMode: AsrMode
  asrReady: boolean
  asrError: string | null
  apiUrl: string
  /** OAuth and magic-link redirect URL resolved from `app.isPackaged` in main. */
  authRedirectUrl?: string
}

export interface SummonEvent {
  at: number
  count: number
}

export interface SummonResult {
  at: number
  focused: boolean
  verifiedAfterMs: number
}

export type SystemPermissionStatus =
  | 'granted'
  | 'denied'
  | 'restricted'
  | 'not-determined'
  | 'unknown'

export interface SystemPermissionSnapshot {
  microphone: SystemPermissionStatus
  accessibility: SystemPermissionStatus
  screen: SystemPermissionStatus
}

export interface SystemPermissionRequestResult {
  granted: boolean
  status: SystemPermissionSnapshot
  message?: string
}

export type DictationStatus = 'idle' | 'listening' | 'transcribing' | 'pasting' | 'error'

export interface DictationRuntimeState {
  status: DictationStatus
  lastTranscript: string | null
  provider: string | null
  latencyMs: number | null
  lastError: string | null
  lastCompletedAt: number | null
  updatedAt: number
}

export interface DictationAudioPayload {
  audio: ArrayBuffer
  mimeType: string
}

export interface DictationAudioErrorPayload {
  message: string
}

export type PillMode = 'idle' | 'recording' | 'transcribing' | 'success' | 'error'

export interface PillTargetApp {
  name: string
  bundleId?: string
  icon?: string
}

export interface PillStatePayload {
  mode: PillMode
  targetApp?: PillTargetApp | null
  error?: string | null
  handsFree?: boolean
  skipSound?: boolean
}

export interface PillPointerPayload {
  inside: boolean
  x: number
  y: number
}

export type NotchPointerPayload = PillPointerPayload

export interface HandsFreeHintPayload {
  currentShortcutKeys: string[]
  handsFreeShortcutKeys: string[]
}

export interface SpaceHandsFreeHintPayload {
  triggerKeys: string[]
}

export interface TimeLimitWarningPayload {
  remainingSeconds: number
}

export type NotchPhase = 'idle' | 'listening' | 'processing' | 'acting' | 'result' | 'error'

export interface NotchWeatherCard {
  kind: 'weather'
  location: string
  temperature: string
  low: string
  high?: string
  condition: string
  icon: string
}

export type NotchDriveFormat =
  | 'document'
  | 'spreadsheet'
  | 'presentation'
  | 'markdown'
  | 'text'

export interface NotchDriveCard {
  kind: 'drive_file'
  mode: 'create' | 'edit' | 'delete'
  format: NotchDriveFormat
  name: string
  content?: string
  folder?: string | null
  fileId?: string | null
}

/** A Notion page preview / confirmation card in the notch. */
export interface NotchNotionCard {
  kind: 'notion_page'
  mode: 'create'
  title: string
  parentName?: string
  isDatabase?: boolean
  content?: string
  parentId?: string
}

export interface NotchSlackRecentMessage {
  user: string | null
  username?: string | null
  text: string
  ts: string
  avatar?: string
}

export interface NotchSlackTargetItem {
  id: string
  name: string
  type: 'channel' | 'dm'
  isPrivate?: boolean
  avatar?: string
  email?: string
}

/** A Slack message or reminder waiting on the user's approval. */
export interface NotchSlackCard {
  kind: 'slack_message'
  mode: 'send' | 'schedule' | 'reminder'
  /** Channel name/handle or person name the message goes to. */
  target: string
  message: string
  /** Human-readable time for schedule/reminder, null for send. */
  when: string | null
  channelId?: string
  threadTs?: string | null
  isDm?: boolean
  avatar?: string
  recentMessages?: NotchSlackRecentMessage[]
}

/**
 * A drafted reply shown for review: editable text with a copy button, exactly
 * like VoiceOS. Nothing is sent or pasted by the app.
 */
export interface NotchEmailReplyCard {
  kind: 'email_reply'
  title: string
  body: string
  threadCount: number | null
}

export interface ScheduleGlanceEntry {
  time?: string
  title: string
  note?: string
  repeat?: boolean
  state?: 'next' | 'now' | 'paused'
}

export interface ScheduleGlanceGroup {
  label: string
  entries: ScheduleGlanceEntry[]
}

export interface NotchScheduleCard {
  kind: 'schedule'
  title?: string
  trailing?: string
  groups: ScheduleGlanceGroup[]
  footnote?: string
}

export type NotchCard =
  | NotchWeatherCard
  | NotchEmailListCard
  | NotchEmailComposeCard
  | NotchEmailReplyCard
  | NotchCalendarCard
  | NotchDriveCard
  | NotchNotionCard
  | NotchSlackCard
  | NotchScheduleCard
  | Record<string, unknown>

/** One email row in {@link NotchEmailListCard}. Display-only. */
export interface NotchEmailListRow {
  /** Sender display name, e.g. "Product Hunt Daily". */
  title: string
  /** Subject line, or subject plus a short preview. */
  subtitle: string
  /** Short date such as "Nov 11". */
  trailing: string
}

/** The newest emails, newest first, under a titled heading. */
export interface NotchEmailListCard {
  kind: 'email_list'
  /** e.g. "Unread inbox: first 5" or "Latest inbox emails". */
  title: string
  rows: NotchEmailListRow[]
}

/** A composed email waiting on the user's choice. */
export interface NotchEmailComposeCard {
  kind: 'email_compose'
  mode: 'send' | 'reply' | 'draft'
  /** e.g. "New Message" or "Reply". */
  title: string
  to: string[]
  cc: string[]
  bcc: string[]
  subject: string
  body: string
  /** Messages in the thread, for "View thread (N)". Null when new. */
  threadCount: number | null
}

/** One calendar event shown on the timeline or in a preview list. */
export interface NotchCalendarEvent {
  id: string
  summary: string
  /** ISO 8601 string, e.g. "2026-11-14T19:00:00". */
  start: string
  /** ISO 8601 string, e.g. "2026-11-14T20:00:00", or null for open-ended. */
  end: string | null
  allDay?: boolean
  backgroundColor?: string
}

/** A Google Calendar event preview / confirmation card in the notch. */
export interface NotchCalendarCard {
  kind: 'calendar_event'
  mode: 'create' | 'patch' | 'delete'
  /** Event title / summary, e.g. "Meeting" or "Lunch with Sarah". */
  title: string
  /** ISO 8601 start time. */
  start: string
  /** ISO 8601 end time. */
  end: string
  /** Event length in minutes, e.g. 60. */
  durationMinutes: number
  /** Connected Google account / email, e.g. "faizj18.work@gmail.com". */
  account?: string
  /** Calendar name / display name, e.g. "Primary". */
  calendarName?: string
  location?: string
  description?: string
  attendees?: string[]
  existingEvents?: NotchCalendarEvent[]
  backgroundColor?: string
}

export type NotchFileKind = 'file' | 'folder'

/**
 * A file or folder row shown in the notch. Display-only: the absolute path
 * never leaves the main process; `id` is opaque to the renderer.
 */
export interface NotchFileResult {
  id: number
  name: string
  kind?: NotchFileKind
  extension?: string | null
  sizeBytes: number | null
  modified: string
  thumbnail?: string | null
}

export interface NotchFileResultsMeta {
  folderName: string | null
  folderId: number | null
  totalCount: number
}

export interface NotchOpenResult {
  ok: boolean
  message?: string
}

export interface NotchBrowseFolderResult {
  ok: boolean
  message?: string
  results?: NotchFileResult[]
  resultsLabel?: string
  resultsMeta?: NotchFileResultsMeta | null
}

/** The results card rectangle in window CSS pixels. */
export interface NotchInteractiveRegion {
  left: number
  top: number
  width: number
  height: number
  /** Optional extra window height needed for floating overlays outside the card contour (e.g. shot preview). */
  windowHeight?: number
  /** Optional additional clickable rects outside the card contour (e.g. a pinned shot preview card). */
  extraRects?: Array<{ left: number; top: number; width: number; height: number }>
}

/** The active clickable contour rectangle for the sidebar in window CSS pixels. */
export type SidebarInteractiveRegion = NotchInteractiveRegion

export interface SidebarPointerPayload {
  atLeftEdge: boolean
  x: number
  y: number
}

export type SidebarForceOpenPayload = { active: boolean; waitForClick?: boolean }

export type SpotlightCutout = {
  x: number
  y: number
  width: number
  height: number
  radius: number
}

export type SpotlightStatePayload = {
  active: boolean
  historyExpanded: boolean
  cutout: SpotlightCutout
}

export type SpotlightEndReason = 'finished' | 'dismissed'

export type SpotlightEndedPayload = { reason: SpotlightEndReason }

/** Which card the user is looking at when a write needs a decision. */
export type NotchDecisionKind = 'confirm' | 'undo'

/** The only actions the renderer may send back for a decision card. */
export type NotchDecisionAction = 'confirm' | 'cancel' | 'undo'

/**
 * A card-shaped object the user edited before confirming. It carries display
 * data only; the backend validates it and ignores anything it cannot use.
 */
export type NotchDecisionEdits = Record<string, unknown>

/**
 * A write that is waiting on the user. `planId` is the only handle the renderer
 * holds; `target` is a display-only absolute path so the user can see exactly
 * what will be touched. The renderer never uses it to run anything.
 */
export interface NotchDecision {
  kind: NotchDecisionKind
  planId: string
  /** Absolute path shown on the card, or null when there is nothing to show. */
  target: string | null
  /** True while the user's choice is in flight to the backend. */
  busy: boolean
}

export interface PromptShotSummary {
  badge: number
  thumb: string
  appName?: string | null
  windowTitle?: string | null
}

export interface NotchStagedDraft {
  draftId: string
  text: string
  status: 'editing' | 'updating'
}

export interface NotchStagedPrompt {
  promptId: string
  text: string
  shots: PromptShotSummary[]
}

/** One live activity tag shown in the notch while a local turn runs. */
export interface NotchActivityStep {
  id?: string
  toolName?: string
  label: string
  state: 'running' | 'done'
}

export interface PillMicNoticePayload {
  reason: MicNoticeReason
}

export interface NotchStatePayload {
  phase: NotchPhase
  status?: string | null
  transcript: string | null
  message: string | null
  spoken?: string | null
  /** Non-null when a microphone capture/signal failure notice should be shown in the notch. */
  micFailureReason?: MicNoticeReason | null
  /** Active main-initiated speech stream ID when main started TTS early for this turn. */
  speechStreamId?: string | null
  card?: NotchCard | null
  /** Live progress tags for this turn, oldest first. */
  steps?: NotchActivityStep[] | null
  /** Present only when the turn produced file-search or folder-list results. */
  results?: NotchFileResult[] | null
  /** Plain-text card header, e.g. "2025 Tax Returns — 10 items". */
  resultsLabel?: string | null
  /** Metadata for folder browsing and count display; contains no raw paths. */
  resultsMeta?: NotchFileResultsMeta | null
  /** Present only when a write is waiting on the user's choice. */
  decision?: NotchDecision | null
  /**
   * Text the user had highlighted in another app when the turn started. The
   * notch pins it as a chip; the agent receives it as edit context.
   */
  selectedText?: string[] | null
  gestureShotThumbs?: Record<number, string> | null
  stagedDraft?: NotchStagedDraft | null
  stagedPrompt?: NotchStagedPrompt | null
  handsFree?: boolean
  skipSound?: boolean
  remainingSeconds?: number | null
  at: number
}

export interface NotchActivity {
  at: number
  phase: NotchPhase
  status?: string | null
  transcript: string | null
  message: string | null
  spoken?: string | null
  /** Active main-initiated speech stream ID when main started TTS early for this turn. */
  speechStreamId?: string | null
  card?: NotchCard | null
  results?: NotchFileResult[] | null
  resultsLabel?: string | null
  resultsMeta?: NotchFileResultsMeta | null
  decision?: NotchDecision | null
  selectedText?: string[] | null
  steps?: NotchActivityStep[] | null
}

export interface NotchStartPayload {
  sessionId: number
  handsFree?: boolean
  skipSound?: boolean
}

export interface NotchStopPayload {
  handsFree?: boolean
  skipSound?: boolean
}

export interface NotchCancelPayload {
  handsFree?: boolean
  skipSound?: boolean
}

export interface NotchAudioPayload {
  samples: Float32Array
  sampleRate: number
}

export interface NotchAudioErrorPayload {
  message: string
}

export interface ScreenOverlayPoint {
  x: number
  y: number
}

/** The display-relative DIP size of the monitor the hold was locked to. */
export interface ScreenOverlayStart {
  width: number
  height: number
  cursor?: ScreenOverlayPoint
  tagText?: string
  gestures?: boolean
}

export interface ScreenOverlayCompose {
  image: Uint8Array | string
  mimeType?: 'image/jpeg' | 'image/png'
}

export interface ScreenOverlayGestureDetected {
  seq: number
  kind: 'circle' | 'scribble'
  centerX: number
  centerY: number
  minX: number
  minY: number
  width: number
  height: number
  capturedAtMs: number
}

export interface ScreenOverlayGestureCaptureRequest {
  seq: number
  badge: number
  image: Uint8Array | string
  mimeType?: 'image/jpeg' | 'image/png'
  rect: { x: number; y: number; width: number; height: number }
  scale: number
  afterCaptureAtMs: number
}

export interface ScreenOverlayGestureCaptured {
  seq: number
  full: ArrayBuffer | Uint8Array
  thumbDataUrl: string
  capturedAtMs: number
}

export interface ScreenOverlayGestureReject {
  seq: number
  count: number
  max: number
}

export interface ScreenFrame {
  imageBase64: string
  mimeType: 'image/jpeg' | 'image/png'
}

export interface GestureShot {
  badge: number
  appName: string | null
  windowTitle: string | null
  data: Uint8Array
  thumbDataUrl: string
  voicedMsAtCapture: number | null
  capturedAtMs: number
}

export interface GestureSpeechSummary {
  startedAtMs: number
  endedAtMs: number
  totalVoicedMs: number
}

export interface ScreenTurn {
  marked: boolean
  frame: ScreenFrame | null
  error: string | null
  gestureShots?: GestureShot[]
  speech?: GestureSpeechSummary | null
}

/** The narrow surface exposed to the dedicated overlay preload. */
export interface KestrelOverlayApi {
  onStart: (callback: (payload: ScreenOverlayStart) => void) => () => void
  onPoint: (callback: (point: ScreenOverlayPoint) => void) => () => void
  onFinish: (callback: () => void) => () => void
  onCancel: (callback: () => void) => () => void
  onCompose: (callback: (payload: ScreenOverlayCompose) => void) => () => void
  onSetGestures: (callback: (enabled: boolean) => void) => () => void
  onSetPointerDown: (callback: (down: boolean) => void) => () => void
  onCaptureGesture: (
    callback: (payload: ScreenOverlayGestureCaptureRequest) => void
  ) => () => void
  onRejectGesture: (callback: (payload: ScreenOverlayGestureReject) => void) => () => void
  notifyReady: () => void
  acknowledgeFinish: () => void
  sendComposed: (image: ArrayBuffer) => void
  sendComposeError: (message: string) => void
  sendGestureDetected: (payload: ScreenOverlayGestureDetected) => void
  sendGestureCaptured: (payload: ScreenOverlayGestureCaptured) => void
  sendGestureCaptureError: (seq: number, message: string) => void
}

export interface SaveSettingsResult {
  state: KestrelRuntimeState
  settings: KestrelSettings
}

/** The apps Kestrel can drive through Composio. Ids match the App Store catalog. */
export const INTEGRATION_IDS = [
  'googlecalendar',
  'gmail',
  'googlesuper',
  'notion',
  'slack'
] as const

export type IntegrationId = (typeof INTEGRATION_IDS)[number]

/** True when `value` is one of the known integration ids. */
export function isIntegrationId(value: unknown): value is IntegrationId {
  return (
    typeof value === 'string' &&
    (INTEGRATION_IDS as readonly string[]).includes(value)
  )
}

export interface IntegrationStatus {
  id: IntegrationId
  label: string
  connected: boolean
  /** How many voice tools this provider contributed. */
  toolCount: number
  error: string | null
}

export interface IntegrationsStatus {
  /** True when a Composio API key is available (stored by the user, or from the environment). */
  hasKey: boolean
  keySource: 'stored' | 'env' | null
  sessionId: string | null
  providers: IntegrationStatus[]
  /** A problem with the key or the Composio session, shown verbatim to the user. */
  error: string | null
}

export interface IntegrationConnectResult {
  ok: boolean
  /** The Composio authorization link, when one was produced. */
  url: string | null
  /** A short line to show the user. */
  message: string
}

export interface IntegrationDisconnectResult {
  ok: boolean
  /** A short line to show the user. */
  message: string
}

export interface ActionResponse {
  status: 'ok' | 'unhandled' | 'error' | 'pending' | 'cancelled'
  action: string
  message: string
  text?: string | null
  dryRun?: boolean
  risk?: string | null
  requiresConfirmation?: boolean | null
  planId?: string | null
  results?: Array<Record<string, unknown>> | null
  folder?: string | null
  totalCount?: number | null
  canUndo?: boolean | null
  /** Display-only absolute path for a create/delete card. Never sent to a model. */
  target?: string | null
  card?: NotchCard | null
  spokenResponse?: string | null
  draftId?: string | null
  promptId?: string | null
  prompt?: string | null
  shots?: PromptShotSummary[] | null
  availableBadges?: number[] | null
}

export interface ScreenAnswerResponse {
  spokenResponse?: string | null
  answer: string
  model?: string
  latencyMs?: number
}

export interface ScreenAskInput {
  question: string
  imageBase64: string
  marked: boolean
}

/**
 * One finished voice turn, saved locally on the user's machine.
 * Text only: no audio, screenshots, or other media are ever stored.
 */
export interface HistoryRecord {
  id: string
  /** ISO 8601 timestamp of when the turn finished. */
  createdAt: string
  /** What the user said (or asked about the screen). */
  prompt: string
  /** What the assistant said back. */
  reply: string
  /** The action/tool label that produced the reply, or null for a plain answer. */
  tool: string | null
  mode?: 'dictate' | 'agent'
  appName?: string | null
  appIcon?: string | null
  /** How long the user spoke, when the caller knows it. Used for time-saved maths. */
  durationSeconds?: number | null
  language?: string | null
}

/** The fields a caller supplies; the store adds `id` and `createdAt`. */
export interface NewHistoryRecord {
  prompt: string
  reply: string
  tool?: string | null
  mode?: 'dictate' | 'agent'
  appName?: string | null
  appIcon?: string | null
  durationSeconds?: number | null
  language?: string | null
}

export interface HistoryRestorePayload {
  prompt: string
  reply: string
}

export interface AuthTokens {
  accessToken: string
  refreshToken?: string
  expiresIn?: number
  /** Unix timestamp in seconds when the access token expires. */
  expiresAt?: number
  tokenType?: string
}

export interface AuthUser {
  id: string
  email: string
  name?: string
  avatarUrl?: string
}

export type AuthState =
  | { status: 'unauthenticated' }
  | { status: 'authenticating'; startedAt: number }
  | { status: 'authenticated'; user: AuthUser; tokens: AuthTokens }
  | { status: 'error'; message: string }

export interface SpeechSynthesizeOptions {
  voice?: string
  speed?: number
}

export interface SpeechChunkPayload {
  requestId: string
  index: number
  text: string
  audio: Uint8Array
  /** Optional MIME type, e.g. 'audio/pcm;rate=24000'. Defaults to WAV when omitted. */
  mimeType?: string
}

export interface SpeechStreamDonePayload {
  requestId: string
}

export interface SpeechStreamErrorPayload {
  requestId: string
  message: string
}

export interface DeleteAccountResult {
  ok: boolean
  /** Present when `ok` is false so the UI can explain what failed. */
  error?: string
}

export interface LocalSpeechModelStatus {
  downloaded: boolean
  downloading: boolean
  progress: number
  downloadedMB: string
  totalMB: string
  sizeMB: number
  error: string | null
}

export type ParakeetModelStatus = LocalSpeechModelStatus

export interface GroqSpeechProviderStatus {
  configured: boolean
  maskedKey: string | null
}

export interface DeepgramSpeechProviderStatus {
  configured: boolean
  maskedKey: string | null
}

export interface CustomSpeechServerConfigStatus {
  configured: boolean
}

export interface CustomSpeechServerStatus {
  configured: boolean
  baseUrl: string
  model: string
  hasApiKey: boolean
  maskedKey: string | null
}

export interface CloudSpeechProviderStatusEntry {
  configured: boolean
  maskedKey: string | null
  hasReusableKey: boolean
  model?: string
}

export interface SpeechProviderStatus {
  activeModelId: SpeechModelId | null
  parakeet: LocalSpeechModelStatus
  nemotron: LocalSpeechModelStatus
  whisper: Record<WhisperLocalSpeechModelId, LocalSpeechModelStatus>
  cloud: Record<CloudByokSpeechModelId, CloudSpeechProviderStatusEntry>
  groqTurbo: GroqSpeechProviderStatus
  groqV3: GroqSpeechProviderStatus
  deepgramNova2: DeepgramSpeechProviderStatus
  deepgramNova3: DeepgramSpeechProviderStatus
  customServer: CustomSpeechServerStatus
  hasReusableGroqKey: boolean
  hasReusableDeepgramKey: boolean
}

export interface SaveCloudSpeechKeyInput {
  modelId: CloudByokSpeechModelId
  apiKey?: string
  reuseSavedKey?: boolean
  model?: string
  activate?: boolean
}

export interface OpenRouterSttModelOption {
  value: string
  label: string
}

export interface SaveGroqSpeechKeyInput {
  modelId: GroqSpeechModelId
  apiKey?: string
  reuseSavedGroqKey?: boolean
  activate?: boolean
}

export interface SaveDeepgramSpeechKeyInput {
  modelId: DeepgramSpeechModelId
  apiKey?: string
  reuseSavedDeepgramKey?: boolean
  activate?: boolean
}

export interface SaveCustomSpeechServerInput {
  baseUrl: string
  model: string
  apiKey?: string
  activate?: boolean
}

export interface DisconnectSpeechProviderInput {
  modelId: SpeechModelId
  fallbackModelId?: SpeechModelId | null
}

export interface SpeechActionResult {
  ok: boolean
  status: SpeechProviderStatus
  message?: string
  error?: string
}

export interface LocalSpeechDownloadProgressPayload {
  modelId: LocalSpeechModelId
  downloaded: number
  total: number
  progress: number
  downloadedMB: string
  totalMB: string
}

export interface LocalSpeechDownloadCompletePayload {
  modelId: LocalSpeechModelId
  status: SpeechProviderStatus
}

export interface LocalSpeechDownloadErrorPayload {
  modelId: LocalSpeechModelId
  error: string
  cancelled?: boolean
  status: SpeechProviderStatus
}

export interface ParakeetDownloadProgressPayload extends LocalSpeechDownloadProgressPayload {
  modelId: 'parakeet-tdt-0.6b-v2'
}

export interface ParakeetDownloadCompletePayload extends LocalSpeechDownloadCompletePayload {
  modelId: 'parakeet-tdt-0.6b-v2'
}

export interface ParakeetDownloadErrorPayload extends LocalSpeechDownloadErrorPayload {
  modelId: 'parakeet-tdt-0.6b-v2'
}

export interface LanguageModelStatus {
  provider: LanguageModelProviderId
  connected: boolean
  model: string
  availableModels: LanguageModelOption[]
  maskedKey: string | null
  /** @deprecated Temporary compatibility field until Task 2/3 removes it. */
  visionModel?: string
  hasReusableSpeechGroqKey: boolean
  baseUrl?: string
  customApiFormat?: CustomApiFormat
  acceptsImages?: boolean
  providers?: Record<string, LanguageProviderStatusEntry>
  learnedTextOnlyModels?: Record<string, number>
}

export interface ConnectLanguageModelInput {
  provider: LanguageModelProviderId
  apiKey?: string
  model: string
  baseUrl?: string
  customApiFormat?: CustomApiFormat
  acceptsImages?: boolean
  removeApiKey?: boolean
  reuseSavedGroqKey?: boolean
}

export interface DisconnectLanguageModelInput {
  provider: LanguageModelProviderId
  fallbackProvider?: LanguageModelProviderId | null
}

export interface FetchOpenRouterModelsResult {
  ok: boolean
  models: LanguageModelOption[]
  error?: string
}

export interface ConnectGroqLanguageModelInput {
  apiKey?: string
  model: string
  reuseSavedGroqKey?: boolean
}

export interface LanguageModelActionResult {
  ok: boolean
  status: LanguageModelStatus
  message?: string
  error?: string
}

export type SettingsNavigationTab = 'speech-models' | 'language-models'

export interface InstalledAppInfo {
  name: string
  icon: string
}

export interface ReminderRecurrenceRule {
  type: 'daily' | 'weekdays' | 'weekly'
  hour: number
  minute: number
  /** 0 = Sunday .. 6 = Saturday, used when `type === 'weekly'`. */
  weekday?: number
}

export interface ReminderPayload {
  message: string
  recurrence: ReminderRecurrenceRule | null
  url?: string | null
}

export type ScheduledItemKind = 'reminder' | 'action' | 'monitor' | 'reply_watch'

export type ScheduledItemStatus =
  | 'active'
  | 'paused'
  | 'completed'
  | 'cancelled'
  | 'executing'
  | 'failed'
  | 'missed'

export type ScheduledItemRecord =
  | {
      id: string
      userId: string
      kind: 'reminder'
      status: ScheduledItemStatus
      title: string
      payload: ReminderPayload
      timezone: string
      nextFireAtMs: number | null
      createdAtMs: number
      updatedAtMs: number
    }
  | {
      id: string
      userId: string
      kind: Exclude<ScheduledItemKind, 'reminder'>
      status: ScheduledItemStatus
      title: string
      payload: Record<string, unknown>
      timezone: string
      nextFireAtMs: number | null
      createdAtMs: number
      updatedAtMs: number
    }

export type ScheduledFireState =
  | 'pending'
  | 'executing'
  | 'done'
  | 'failed'
  | 'missed'
  | 'cancelled'
  | 'unknown'

export interface ScheduledFireRecord {
  id: string
  itemId: string
  occurrenceKey: string
  state: ScheduledFireState
  attempts: number
  lastError: string | null
  createdAtMs: number
  updatedAtMs: number
}

export type UserNotificationKind =
  | 'reminder'
  | 'action_result'
  | 'monitor_email'
  | 'reply_message'
  | 'integration_suggestion'
  | 'system'
  | 'app_update'

export interface NotificationAction {
  id: string
  label: string
  title?: string
}

export interface NotificationEmailMeta {
  from: string
  subject: string
  snippet: string
  receivedAtMs: number
  gmailMessageId: string
  threadId: string | null
  replyThreadTs?: string
  source?: string
  messageUrl?: string | null
}

export interface NotificationIntegrationMeta {
  slug: string
  name: string
  logo?: string
  acceptLabel?: string
}

export interface NotificationSourceAppMeta {
  id: string
  name: string
  icon?: string
}

export interface NotificationMeta {
  overdueMs?: number
  url?: string | null
  actionOk?: boolean
  urgent?: boolean
  email?: NotificationEmailMeta
  integration?: NotificationIntegrationMeta
  sourceApp?: NotificationSourceAppMeta
  reminderActions?: {
    serverId: string
    actions: NotificationAction[]
    data?: Record<string, unknown>
  }
  taskResult?: {
    sessionId: string
    [key: string]: unknown
  }
  [key: string]: unknown
}

export interface UserNotificationRecord {
  id: string
  userId: string
  itemId: string | null
  fireId: string | null
  kind: UserNotificationKind
  title: string
  body: string
  spokenText: string | null
  meta: NotificationMeta | null
  createdAtMs: number
  spokenAtMs: number | null
  presentedAtMs: number | null
  presentAttempts: number
  readAtMs: number | null
}

export interface NotificationPayload {
  id: string
  kind: UserNotificationKind
  title: string
  body: string
  createdAtMs: number
  readAtMs: number | null
  overdueMs?: number
  actionOk?: boolean
  email?: NotificationEmailMeta
  integration?: NotificationIntegrationMeta
  canSnooze: boolean
  sourceApp?: NotificationSourceAppMeta
  actions?: NotificationAction[]
  url?: string
}

export interface NotificationShowPayload {
  notification: NotificationPayload
  waiting: NotificationPayload[]
  transition?: 'advance'
  expanded?: boolean
  nativeMaterialAttached?: boolean
}

export interface NotificationBacklogPayload {
  waiting: NotificationPayload[]
}

export interface NotificationSpeechPayload {
  notificationId: string
  audioBase64: string
  mimeType?: string
}

export type NotificationResultOutcome = 'done' | 'snooze' | 'opened' | 'dismissed'

export interface NotificationResultPayload {
  notificationId: string
  outcome: NotificationResultOutcome
  url?: string
}

export interface NotificationBoundsRect {
  left: number
  top: number
  right: number
  bottom: number
}

export type ScheduledItemSummary = Pick<
  ScheduledItemRecord,
  'id' | 'kind' | 'title' | 'status' | 'nextFireAtMs' | 'timezone'
>

export interface SchedulingActionResult {
  ok: boolean
  error?: string
}

export interface KeyEventPayload {
  type: 'keydown' | 'keyup'
  key: string
  eventTimeMs: number
}

export interface KestrelApi {
  getState: () => Promise<KestrelRuntimeState>
  retryHotkey: () => Promise<KestrelRuntimeState>
  getSettings: () => Promise<KestrelSettings>
  /**
   * Synchronous settings snapshot, mirroring VoiceOS's `electron-store-get`
   * sendSync read. Lets the notch paint `hideTopNotch` correctly on its first
   * frame instead of waiting for an async IPC reply.
   */
  getSettingsSync?: () => KestrelSettings | null
  saveSettings: (settings: Partial<KestrelSettings>) => Promise<SaveSettingsResult>
  /** Suspend push-to-talk triggers while a shortcut is being recorded. */
  setShortcutCapture?: (enabled: boolean) => void
  onKeyEvent?: (callback: (event: KeyEventPayload) => void) => () => void
  hideWindow: () => void
  quitApp: () => void
  minimizeWindow: () => void
  toggleMaximizeWindow: () => void
  closeWindow: () => void
  onState: (callback: (state: KestrelRuntimeState) => void) => () => void
  onSettingsChanged: (callback: (settings: KestrelSettings) => void) => () => void
  notifyAudioDevicesChanged?: () => void
  onForceAudioDeviceReload?: (callback: () => void) => () => void
  getSystemTheme?: () => Promise<EffectiveTheme>
  onSystemThemeChanged?: (callback: (theme: EffectiveTheme) => void) => () => void
  getLoginItemSettings?: () => Promise<LoginItemSettingsState>
  setLoginItemSettings?: (enabled: boolean) => Promise<void>
  getSystemPermissions?: () => Promise<SystemPermissionSnapshot>
  requestMicrophonePermission?: () => Promise<SystemPermissionRequestResult>
  requestAccessibilityPermission?: () => Promise<SystemPermissionRequestResult>
  requestScreenPermission?: () => Promise<SystemPermissionRequestResult>
  onNotchShow: (callback: () => void) => () => void
  onNotchHide: (callback: () => void) => () => void
  onNotchDismiss: (callback: () => void) => () => void
  onNotchCollapse?: (callback: () => void) => () => void
  onNotchStart: (callback: (payload: NotchStartPayload) => void) => () => void
  onNotchStop: (callback: (payload?: NotchStopPayload) => void) => () => void
  onNotchCancel: (callback: (payload?: NotchCancelPayload) => void) => () => void
  onNotchState: (callback: (state: NotchStatePayload) => void) => () => void
  onNotchActivity: (callback: (activity: NotchActivity) => void) => () => void
  onNotchFocusInput?: (callback: () => void) => () => void
  onNotchTimeLimitWarning?: (callback: (payload: TimeLimitWarningPayload) => void) => () => void
  onNotchAutoEnded?: (callback: () => void) => () => void
  sendNotchAudio: (samples: Float32Array, sampleRate: number) => void
  sendNotchAudioEnd: () => void
  sendNotchAudioError: (message: string) => void
  notifyNotchSpeech: (speaking: boolean) => void
  notifyNotchReady: () => void
  openNotchResult: (id: number) => Promise<NotchOpenResult>
  browseNotchFolder?: (id: number) => Promise<NotchBrowseFolderResult>
  openNotchFolder?: (folderId?: number | null) => Promise<NotchOpenResult>
  showNotchResultContextMenu?: (id: number) => void
  dismissNotchResult: () => void
  cancelNotchActive: () => void
  decideNotch: (action: NotchDecisionAction, edits?: NotchDecisionEdits) => void
  submitNotchText: (text: string) => void
  removeNotchSelectedText: (index: number) => void
  setNotchFocusable: (focusable: boolean) => void
  startNotchTyping: () => void
  copyToClipboard: (text: string) => void
  setNotchRegion: (region: NotchInteractiveRegion | null) => void
  onNotchPointer?: (callback: (payload: NotchPointerPayload) => void) => () => void
  collapseNotch?: () => void
  getAuthState: () => Promise<AuthState>
  onAuthStateChanged: (callback: (state: AuthState) => void) => () => void
  signOut: () => Promise<void>
  openOAuthUrl: (url: string) => Promise<void>
  getIntegrationsStatus: () => Promise<IntegrationsStatus>
  setIntegrationsKey: (key: string) => Promise<IntegrationsStatus>
  clearIntegrationsKey: () => Promise<IntegrationsStatus>
  connectIntegration: (id: IntegrationId) => Promise<IntegrationConnectResult>
  disconnectIntegration: (id: IntegrationId) => Promise<IntegrationDisconnectResult>
  refreshIntegrations: () => Promise<IntegrationsStatus>
  onIntegrationsChanged: (callback: (status: IntegrationsStatus) => void) => () => void
  getIntegrationActionPermissions?: () => Promise<Record<string, boolean>>
  setIntegrationActionPermission?: (
    appId: IntegrationId,
    actionId: string,
    asksFirst: boolean
  ) => Promise<Record<string, boolean>>
  listHistory: () => Promise<HistoryRecord[]>
  deleteHistory: (id: string) => Promise<HistoryRecord[]>
  onHistoryChanged: (callback: () => void) => () => void
  getInsights: () => Promise<InsightsPayload>
  onInsightsChanged: (callback: () => void) => () => void
  deleteAccount: () => Promise<DeleteAccountResult>
  restoreHistoryInNotch: (payload: HistoryRestorePayload) => void
  sidebarRestoreHistory: (prompt: string, reply: string) => void
  onNotchRestoreHistory: (callback: (payload: HistoryRestorePayload) => void) => () => void
  setSidebarInteractive: (interactive: boolean) => void
  setSidebarFocusable?: (focusable: boolean) => Promise<void> | void
  setSidebarRegion: (region: SidebarInteractiveRegion | null) => void
  onSidebarCollapse: (callback: () => void) => () => void
  onSidebarPointer: (callback: (payload: SidebarPointerPayload) => void) => () => void
  onSidebarForceOpen?: (callback: (payload: SidebarForceOpenPayload) => void) => () => void
  notifySidebarExpandedChanged?: (expanded: boolean) => void
  prepareHistorySpotlight?: () => Promise<boolean>
  startHistorySpotlight?: () => Promise<boolean>
  spotlightReady?: () => void
  spotlightOpenHistory?: () => void
  spotlightFinish?: () => void
  spotlightDismiss?: () => void
  onSpotlightState?: (callback: (payload: SpotlightStatePayload) => void) => () => void
  onSpotlightEnded?: (callback: (payload: SpotlightEndedPayload) => void) => () => void
  synthesizeSpeech: (text: string, options?: SpeechSynthesizeOptions) => Promise<Uint8Array | null>
  startSpeechStream: (
    requestId: string,
    text: string,
    options?: SpeechSynthesizeOptions
  ) => void
  cancelSpeechStream: (requestId: string) => void
  onSpeechChunk: (callback: (payload: SpeechChunkPayload) => void) => () => void
  onSpeechStreamDone: (callback: (payload: SpeechStreamDonePayload) => void) => () => void
  onSpeechStreamError: (callback: (payload: SpeechStreamErrorPayload) => void) => () => void
  onPillShow?: (callback: () => void) => () => void
  onPillHide?: (callback: () => void) => () => void
  onPillState?: (callback: (state: PillStatePayload) => void) => () => void
  onPillAudioWave?: (callback: (level: number) => void) => () => void
  notifyPillReady?: () => void
  stopPillHandsFree?: () => void
  cancelPillHandsFree?: () => void
  setPillRegion?: (region: NotchInteractiveRegion | null) => void
  onPillPointer?: (callback: (payload: PillPointerPayload) => void) => () => void
  onPillHandsFreeHint?: (callback: (payload: HandsFreeHintPayload) => void) => () => void
  onPillSpaceHandsFreeHint?: (callback: (payload: SpaceHandsFreeHintPayload) => void) => () => void
  onPillTimeLimitWarning?: (callback: (payload: TimeLimitWarningPayload) => void) => () => void
  onPillAutoEnded?: (callback: () => void) => () => void
  onPillMicNotice?: (callback: (payload: PillMicNoticePayload | null) => void) => () => void
  sendMicNoticeAction?: (reason: MicNoticeReason) => void
  dismissPillMicNotice?: () => void
  startDictationFromPill?: () => void
  slackFetchMessages: (
    channelId: string,
    threadTs?: string
  ) => Promise<{
    success: boolean
    messages: NotchSlackRecentMessage[]
    users: Record<string, { name: string; avatar?: string }>
  }>
  slackListChannels: () => Promise<{ success: boolean; targets: NotchSlackTargetItem[] }>
  getSpeechStatus?: () => Promise<SpeechProviderStatus>
  saveCloudSpeechKey?: (input: SaveCloudSpeechKeyInput) => Promise<SpeechActionResult>
  fetchOpenRouterSpeechModels?: (forceRefresh?: boolean) => Promise<OpenRouterSttModelOption[]>
  saveGroqSpeechKey?: (input: SaveGroqSpeechKeyInput) => Promise<SpeechActionResult>
  saveDeepgramSpeechKey?: (input: SaveDeepgramSpeechKeyInput) => Promise<SpeechActionResult>
  testAndSaveCustomSpeechServer?: (
    input: SaveCustomSpeechServerInput
  ) => Promise<SpeechActionResult>
  selectSpeechModel?: (modelId: SpeechModelId) => Promise<SpeechActionResult>
  disconnectSpeechProvider?: (
    input: DisconnectSpeechProviderInput
  ) => Promise<SpeechActionResult>
  onSpeechStatusChanged?: (callback: (status: SpeechProviderStatus) => void) => () => void
  startParakeetDownload?: () => Promise<SpeechActionResult>
  cancelParakeetDownload?: () => Promise<SpeechActionResult>
  deleteParakeetModel?: () => Promise<SpeechActionResult>
  onParakeetDownloadProgress?: (
    callback: (payload: ParakeetDownloadProgressPayload) => void
  ) => () => void
  onParakeetDownloadComplete?: (
    callback: (payload: ParakeetDownloadCompletePayload) => void
  ) => () => void
  onParakeetDownloadError?: (
    callback: (payload: ParakeetDownloadErrorPayload) => void
  ) => () => void
  appUpdates?: import('./update').AppUpdates
  ensureKokoro?: () => Promise<void>
  cancelKokoro?: () => Promise<void>
  startLocalSpeechDownload?: (modelId: LocalSpeechModelId) => Promise<SpeechActionResult>
  cancelLocalSpeechDownload?: (modelId: LocalSpeechModelId) => Promise<SpeechActionResult>
  deleteLocalSpeechModel?: (modelId: LocalSpeechModelId) => Promise<SpeechActionResult>
  onLocalSpeechDownloadProgress?: (
    callback: (payload: LocalSpeechDownloadProgressPayload) => void
  ) => () => void
  onLocalSpeechDownloadComplete?: (
    callback: (payload: LocalSpeechDownloadCompletePayload) => void
  ) => () => void
  onLocalSpeechDownloadError?: (
    callback: (payload: LocalSpeechDownloadErrorPayload) => void
  ) => () => void
  getLanguageModelStatus?: () => Promise<LanguageModelStatus>
  connectLanguageModel?: (
    input: ConnectLanguageModelInput
  ) => Promise<LanguageModelActionResult>
  switchLanguageModel?: (
    provider: LanguageModelProviderId
  ) => Promise<LanguageModelActionResult>
  disconnectLanguageModel?: (
    input: DisconnectLanguageModelInput
  ) => Promise<LanguageModelActionResult>
  fetchOpenRouterModels?: (forceRefresh?: boolean) => Promise<FetchOpenRouterModelsResult>
  connectGroqLanguageModel?: (
    input: ConnectGroqLanguageModelInput
  ) => Promise<LanguageModelActionResult>
  disconnectGroqLanguageModel?: () => Promise<LanguageModelActionResult>
  onLanguageModelChanged?: (callback: (status: LanguageModelStatus) => void) => () => void
  getAgentMemory: () => Promise<AgentMemorySettings>
  updateAgentProfile: (input: AgentProfileUpdateInput) => Promise<AgentMemorySettings>
  saveAgentMemory: (preferencesMd: string) => Promise<AgentMemorySettings>
  undoAgentMemory: () => Promise<AgentMemorySettings>
  getUsedApps: () => Promise<string[]>
  getInstalledApps: () => Promise<InstalledAppInfo[]>
  getAppIcons: () => Promise<Record<string, string>>
  onNavigateTab?: (callback: (tab: SettingsNavigationTab) => void) => () => void
  onSchedulingNotificationShow?: (callback: (payload: NotificationShowPayload) => void) => () => void
  onSchedulingNotificationHide?: (
    callback: (options?: { preserveSpeechFor?: string }) => void
  ) => () => void
  onSchedulingNotificationSpeech?: (
    callback: (payload: NotificationSpeechPayload) => void
  ) => () => void
  onSchedulingNotificationSpeechStop?: (callback: () => void) => () => void
  onSchedulingNotificationBacklog?: (
    callback: (payload: NotificationBacklogPayload) => void
  ) => () => void
  notifySchedulingNotificationReady?: () => void
  notifySchedulingNotificationShown?: (notificationId: string) => void
  notifySchedulingNotificationSpeechFinished?: (notificationId: string) => void
  setSchedulingNotificationMouseEvents?: (
    ignore: boolean,
    bounds?: NotificationBoundsRect
  ) => void
  setSchedulingNotificationHoverRect?: (rect: NotificationBoundsRect) => void
  sendSchedulingNotificationResult?: (payload: NotificationResultPayload) => void
  setSchedulingNotificationExpanded?: (expanded: boolean) => void
  listScheduledItems?: () => Promise<{ items: ScheduledItemSummary[] }>
  cancelScheduledItem?: (id: string) => Promise<SchedulingActionResult>
  pauseScheduledItem?: (id: string) => Promise<SchedulingActionResult>
  resumeScheduledItem?: (id: string) => Promise<SchedulingActionResult>
  listNotifications?: () => Promise<{ notifications: NotificationPayload[]; unread: number }>
  markNotificationRead?: (id: string) => Promise<boolean>
  markAllNotificationsRead?: () => Promise<boolean>
  getUnreadNotificationCount?: () => Promise<number>
  onSchedulingNotificationsUpdated?: (callback: () => void) => () => void
  nativeActions?: {
    list: () => Promise<NativeActionsListResult>
    toggle: (
      id: WiredNativeActionId,
      enabled: boolean,
      options?: NativeActionsToggleOptions
    ) => Promise<NativeActionsToggleResult>
  }
  openScreenRecordingSettings?: () => Promise<void>
  copyNotchDraft?: (draftId: string, text: string) => void
  dismissNotchDraft?: (draftId: string) => void
  copyNotchPrompt?: (promptId: string, text: string) => void
  dismissNotchPrompt?: (promptId: string) => void
}

/** One app's usage in the Insights top-apps list. */
export interface InsightsAppUsage {
  appName: string
  sessions: number
  words: number
  /** Sessions relative to the most-used app, 0..1. */
  relative: number
  /** Sessions relative to all sessions, 0..1. */
  share: number
}

/** Aggregated numbers for the Insights tab. Crosses IPC, so no Map. */
export interface InsightsPayload {
  totalSessions: number
  totalWords: number
  timeSavedSeconds: number
  weekSessions: number
  weekWords: number
  weekTimeSavedSeconds: number
  avgWPM: number | null
  typingMultiple: number | null
  dayMap: Record<string, { sessions: number; words: number }>
  hourCounts: number[]
  topApps: InsightsAppUsage[]
  appsUsed: number
  agent: {
    prompts: number
    sessions: number
    timeSavedSeconds: number
    weekTimeSavedSeconds: number
    conversations: number
  }
  streak: {
    current: number
    longest: number
    activeToday: boolean
  }
}
