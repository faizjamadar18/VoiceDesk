import {
  capabilityKey,
  getDefaultLanguageModel,
  isBuiltInLanguageProviderId,
  isCustomLanguageProviderId,
  isLearnedTextOnly,
  LEARNED_TEXT_ONLY_TTL_MS,
  modelAcceptsImages,
  providerRuleAcceptsImages,
  type CustomApiFormat,
  type LanguageModelOption,
  type LanguageModelProviderId,
  type VisionCapabilityContext
} from '../shared/types'

export {
  capabilityKey,
  isLearnedTextOnly,
  LEARNED_TEXT_ONLY_TTL_MS,
  modelAcceptsImages,
  providerRuleAcceptsImages
}

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export interface ProviderRuntimeConfig {
  provider: LanguageModelProviderId
  apiKey: string
  model: string
  baseUrl?: string
  customName?: string
  customApiFormat?: CustomApiFormat
  acceptsImages?: boolean
  openRouterSupportsTemperature?: boolean
  openRouterInputModalities?: readonly string[] | null
  learnedTextOnlyModels?: Record<string, number> | null
}

export interface ProviderTextRequest {
  systemPrompt: string
  userPrompt: string
  maxTokens?: number
  temperature?: number
  timeoutMs?: number
  signal?: AbortSignal
  promptCacheKey?: string
  unboundedOutput?: boolean
}

export interface ProviderVisionImage {
  base64: string
  mimeType: string
}

export interface ProviderVisionRequest {
  systemPrompt: string
  userPrompt: string
  images: readonly ProviderVisionImage[]
  maxTokens?: number
  temperature?: number
  topP?: number
  timeoutMs?: number
  signal?: AbortSignal
  retryWithoutImages?: boolean
  onLearnedTextOnly?: (provider: LanguageModelProviderId, model: string) => void
}

export interface ProviderToolDefinition {
  name: string
  description: string
  parameters: Record<string, unknown>
}

export interface ProviderToolTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface ProviderToolChoiceRequest {
  systemPrompt: string
  userPrompt: string
  tools: readonly ProviderToolDefinition[]
  history?: readonly ProviderToolTurn[]
  maxTokens?: number
  temperature?: number
  timeoutMs?: number
  signal?: AbortSignal
}

export interface ProviderToolChoiceResult {
  calls: Array<{ name: string; arguments: Record<string, unknown> }>
  content: string | null
}

export interface ProviderConnectionTestResult {
  response: string
  customApiFormat?: CustomApiFormat
}

export interface OpenRouterModelMetadata {
  inputModalities: string[] | null
  supportsTemperature: boolean
}

export class ProviderRequestError extends Error {
  readonly status?: number
  readonly bodyText?: string
  readonly isNetworkError: boolean

  constructor(
    message: string,
    options: { status?: number; bodyText?: string; isNetworkError?: boolean } = {}
  ) {
    super(message)
    this.name = 'ProviderRequestError'
    this.status = options.status
    this.bodyText = options.bodyText
    this.isNetworkError = options.isNetworkError === true
  }
}

export class ProviderQuotaError extends ProviderRequestError {
  constructor(message: string, options: { status?: number; bodyText?: string } = {}) {
    super(message, options)
    this.name = 'ProviderQuotaError'
  }
}

export class ProviderVisionUnsupportedError extends ProviderRequestError {
  constructor(message: string, options: { status?: number; bodyText?: string } = {}) {
    super(message, options)
    this.name = 'ProviderVisionUnsupportedError'
  }
}

const TEST_SYSTEM_PROMPT =
  'You are a test assistant. Respond with only "OK" to confirm the connection is working.'
const TEST_USER_PROMPT =
  'Please confirm the connection is working by responding with "OK".'

const ERROR_QUOTA =
  'API quota exceeded. Your API plan has reached its usage limit. Please check your billing details or try a different model.'
const ERROR_INVALID_KEY = 'Invalid API key. Please check your API key and try again.'
const ERROR_NETWORK =
  'Network error. Please check your internet connection and try again. If other apps are online, a VPN, proxy, firewall, or antivirus scanning HTTPS traffic may be blocking the request.'
const ERROR_CUSTOM_API_NO_FORMAT =
  'Custom API server did not respond to either chat/completions or responses format. Check your Base URL and model name.'
const ERROR_REASONING_BUDGET_EXHAUSTED =
  'The model spent its entire token budget on reasoning and returned no answer. Choose a model without a thinking mode for this Custom API in Language models, or turn off thinking mode on your server.'

const DEFAULT_TEST_TIMEOUT_MS = 10_000
const DEFAULT_TEXT_TIMEOUT_MS = 15_000
const DEFAULT_VISION_TIMEOUT_MS = 30_000
const OPENROUTER_MODELS_TIMEOUT_MS = 10_000
const OPENROUTER_MODELS_CACHE_TTL_MS = 3_600_000
const MAX_SCHEMA_DEPTH = 6
const MAX_TOOL_NAME_LEN = 64
const MCP_DESCRIPTION_MAX_CHARS = 200
const MCP_PARAM_DESCRIPTION_MAX_CHARS = 300
const MCP_TOOL_SCHEMA_MAX_CHARS = 0x898
const MCP_INLINE_EXAMPLE_MAX_CHARS = 60

const STRIPPED_SCHEMA_KEYS = new Set([
  'propertyNames',
  'patternProperties',
  'not',
  'if',
  'then',
  'else',
  'dependencies',
  'dependentRequired',
  'dependentSchemas',
  'unevaluatedProperties',
  'unevaluatedItems',
  'contentEncoding',
  'contentMediaType',
  'contentSchema',
  '$schema',
  '$comment',
  '$id',
  '$anchor',
  '$dynamicAnchor',
  '$dynamicRef',
  '$ref',
  '$defs',
  'definitions',
  'title',
  'readOnly',
  'writeOnly',
  'deprecated',
  'examples',
  'default',
  'example',
  'minLength',
  'maxLength',
  'pattern',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'minItems',
  'maxItems',
  'uniqueItems',
  'minProperties',
  'maxProperties'
])

const ALLOWED_SCHEMA_FORMATS = new Set([
  'date',
  'date-time',
  'time',
  'duration',
  'uuid',
  'email',
  'uri',
  'url',
  'ipv4',
  'ipv6',
  'hostname'
])

const IMAGE_REJECTION_RE = new RegExp(
  [
    'image_url[^.]{0,40}(?:only supported|not supported|not allowed)',
    'variant[^.]{0,10}image_url',
    '(?:support|enabled|allowed)[^.]{0,40}image[ _-]input',
    "image[ _-]input[^.]{0,40}(?:not|isn't) (?:supported|enabled|allowed)",
    'images? (?:are|is) not (?:supported|enabled|allowed)',
    "does(?: not|n't) support (?:image|vision|multimodal)",
    "(?:don't|do not|cannot|can't) (?:read|accept|process) images?",
    'vision (?:is )?not (?:supported|enabled)',
    'not a (?:vision|multimodal)',
    'multimodal (?:input )?(?:is )?not supported',
    'content type[^.]{0,20}image_url[^.]{0,40}not supported'
  ].join('|'),
  'i'
)

const REASONING_EFFORT_UNSUPPORTED = new Set<string>()
let deepSeekThinkingUnsupported = false

let openRouterModelsCache: LanguageModelOption[] | null = null
let openRouterModelsCacheTime = 0
let openRouterModalitiesCache: Record<string, string[]> = {}
let openRouterParamsCache: Record<string, Set<string>> = {}

