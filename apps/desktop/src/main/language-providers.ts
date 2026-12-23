import {
  capabilityKey,
  getDefaultLanguageModel,
  isBuiltInLanguageProviderId,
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
  onTextDelta?: (delta: string) => void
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
  onTextDelta?: (delta: string) => void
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
  images?: readonly ProviderVisionImage[]
  requireTool?: boolean
  maxTokens?: number
  temperature?: number
  timeoutMs?: number
  signal?: AbortSignal
  onTextDelta?: (delta: string) => void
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

export function clearOpenRouterModelsCache(): void {
  openRouterModelsCache = null
  openRouterModelsCacheTime = 0
  openRouterModalitiesCache = {}
  openRouterParamsCache = {}
}

export function clearProviderLatches(): void {
  REASONING_EFFORT_UNSUPPORTED.clear()
  deepSeekThinkingUnsupported = false
}

export function getCachedOpenRouterModels(): LanguageModelOption[] | null {
  if (!openRouterModelsCache) return null
  return openRouterModelsCache.map((item) => ({ ...item }))
}

export function getOpenRouterModelMetadata(modelId: string): OpenRouterModelMetadata | null {
  const modalities = openRouterModalitiesCache[modelId] ?? null
  const params = openRouterParamsCache[modelId]
  if (!modalities && !params) return null
  return {
    inputModalities: modalities ? [...modalities] : null,
    supportsTemperature: params
      ? params.has('temperature')
      : openRouterFallbackSupportsTemperature(modelId)
  }
}

function openRouterFallbackSupportsTemperature(model: string): boolean {
  return !/(^|\/)(gpt-5|o1|o3|o4)(\b|[-.])/i.test(model)
}

export function openRouterSupportsTemperature(
  model: string,
  explicitOverride?: boolean
): boolean {
  if (typeof explicitOverride === 'boolean') return explicitOverride
  if (!model) return true
  const params = openRouterParamsCache[model]
  return params ? params.has('temperature') : openRouterFallbackSupportsTemperature(model)
}

export function isOpenAIResponsesOnly(model: string): boolean {
  return typeof model === 'string' && /^gpt-5(\.\d+)?-pro\b/.test(model.toLowerCase())
}

export function getOpenAIReasoningEffort(
  model: string
): 'none' | 'minimal' | 'low' | 'medium' | 'high' | null {
  if (!model || typeof model !== 'string') return null
  const lower = model.toLowerCase()
  if (lower.startsWith('gpt-5')) {
    const match = lower.match(/^gpt-5\.(\d+)/)
    const minor = match ? parseInt(match[1], 10) : -1
    if (/-pro\b/.test(lower)) {
      return minor === -1 ? 'high' : 'medium'
    }
    return minor >= 4 ? 'none' : 'minimal'
  }
  if (lower.startsWith('gpt-6')) {
    return lower.startsWith('gpt-6-astra') ? 'low' : 'none'
  }
  if (lower.startsWith('o1') || lower.startsWith('o3') || lower.startsWith('o4')) {
    return 'low'
  }
  return null
}

export function openAISupportsTemperature(model: string): boolean {
  if (!model || typeof model !== 'string') return true
  if (!/^gpt-6/i.test(model)) return true
  return getOpenAIReasoningEffort(model) === 'none'
}

export function isGemini3(model: string): boolean {
  return typeof model === 'string' && /gemini-3(\.\d+)?[-.]/i.test(model)
}

export function getGeminiThinkingConfig(
  model: string
): { thinkingLevel: 'low' | 'minimal' } | { thinkingBudget: number } | null {
  if (!model || typeof model !== 'string') return null
  const lower = model.toLowerCase()
  if (isGemini3(model)) {
    const rejectsMinimal = /-pro\b/.test(lower) || /gemini-3\.8[-.]/.test(lower)
    return { thinkingLevel: rejectsMinimal ? 'low' : 'minimal' }
  }
  if (lower.includes('gemini-2.5-pro')) {
    return { thinkingBudget: 128 }
  }
  if (lower.includes('gemini-2.5-flash') || lower.includes('gemini-2.5-flash-lite')) {
    return { thinkingBudget: 0 }
  }
  return null
}

export function getGeminiTemperature(model: string): number | null {
  return isGemini3(model) ? null : 0.7
}

export function sanitizeGeminiSchema(schema: unknown): Record<string, unknown> {
  if (!isRecord(schema)) return { type: 'object' }
  const out: Record<string, unknown> = {}
  if (typeof schema.type === 'string') out.type = schema.type.toLowerCase()
  if (typeof schema.description === 'string') out.description = schema.description
  if (Array.isArray(schema.enum)) out.enum = schema.enum.filter((val) => val !== null)
  if (typeof schema.format === 'string') out.format = schema.format

  if (out.type === 'object' || schema.properties) {
    out.type = 'object'
    const propsOut: Record<string, unknown> = {}
    const rawProps = isRecord(schema.properties) ? schema.properties : {}
    for (const [key, value] of Object.entries(rawProps)) {
      propsOut[key] = sanitizeGeminiSchema(value)
    }
    out.properties = propsOut
    if (Array.isArray(schema.required)) {
      out.required = schema.required.slice()
    }
  }

  if (out.type === 'array' || schema.items) {
    out.type = 'array'
    out.items = sanitizeGeminiSchema(schema.items || {})
  }
  return out
}

export function flattenMistralContent(content: unknown): unknown {
  if (!Array.isArray(content)) return content
  return content
    .filter(
      (part): part is { type: string; text: string } =>
        isRecord(part) && part.type === 'text' && typeof part.text === 'string'
    )
    .map((part) => part.text)
    .join('')
}

export function isValidCustomApiEnvelope(res: unknown): boolean {
  if (!isRecord(res)) return false
  const firstChoice = Array.isArray(res.choices) ? res.choices[0] : null
  if (isRecord(firstChoice) && isRecord(firstChoice.message)) {
    return true
  }
  return Array.isArray(res.output) && res.object === 'response'
}

export function extractCustomApiContent(res: unknown): string | null {
  if (!isRecord(res)) return null
  if (Array.isArray(res.choices) && isRecord(res.choices[0])) {
    const message = res.choices[0].message
    if (isRecord(message) && message.content != null) {
      const normalized = flattenMistralContent(message.content)
      if (typeof normalized === 'string') return normalized
    }
  }
  if (Array.isArray(res.output)) {
    for (const item of res.output) {
      if (isRecord(item) && item.type === 'message' && Array.isArray(item.content)) {
        const textBlock = item.content.find(
          (block): block is { type: string; text: string } =>
            isRecord(block) && block.type === 'output_text' && typeof block.text === 'string'
        )
        if (textBlock) return textBlock.text
      }
    }
  }
  if (typeof res.text === 'string') return res.text
  if (typeof res.content === 'string') return res.content
  return null
}

export function isReasoningOnlyResponse(res: unknown): boolean {
  if (!isRecord(res)) return false
  const firstChoice = Array.isArray(res.choices) ? res.choices[0] : null
  const msg = isRecord(firstChoice) && isRecord(firstChoice.message) ? firstChoice.message : null
  if (msg && msg.content == null && typeof (msg.reasoning_content ?? msg.reasoning) === 'string') {
    return true
  }
  if (Array.isArray(res.output) && res.output.length > 0) {
    return res.output.every((item) => isRecord(item) && item.type === 'reasoning')
  }
  return false
}

export function isImageRejectionError(error: unknown): boolean {
  if (!error) return false
  let combined = ''
  if (typeof error === 'string') {
    combined = error
  } else if (typeof error === 'object') {
    const err = error as Record<string, unknown>
    const response = isRecord(err.response) ? err.response : null
    const nestedErr = isRecord(err.error) ? err.error : null
    const parts: string[] = []
    if (typeof err.message === 'string') parts.push(err.message)
    if (typeof err.bodyText === 'string') parts.push(err.bodyText)
    if (nestedErr && typeof nestedErr.message === 'string') parts.push(nestedErr.message)
    if (response && response.data !== undefined) {
      try {
        parts.push(JSON.stringify(response.data))
      } catch {
        // ignore unserializable response data
      }
    }
    if (nestedErr) {
      try {
        parts.push(JSON.stringify(nestedErr))
      } catch {
        // ignore
      }
    }
    combined = parts.filter(Boolean).join(' ')
  }
  return IMAGE_REJECTION_RE.test(combined)
}

export function shouldRetryWithoutImages(error: unknown): boolean {
  if (!error) return false
  if (isImageRejectionError(error)) return true
  const errObj = typeof error === 'object' ? (error as Record<string, unknown>) : null
  const response = errObj && isRecord(errObj.response) ? errObj.response : null
  const nestedErr = errObj && isRecord(errObj.error) ? errObj.error : null
  const status = Number(
    errObj?.status ?? errObj?.statusCode ?? response?.status ?? nestedErr?.status
  )
  if ([400, 413, 415, 422].includes(status)) return true
  const message = String(errObj?.message ?? error ?? '')
  return /(?:HTTP|status(?: code)?)\s*(400|413|415|422)\b|^\s*(400|413|415|422)\b/i.test(message)
}

export function formatProviderConnectionError(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error ?? '')
  const cleaned = rawMessage
    .replace(/^\[GoogleGenerativeAI Error\]:\s*/i, '')
    .replace(/^Error fetching from \S+:\s*/i, '')
    .trim()

  const status =
    typeof error === 'object' && error !== null && 'status' in error
      ? (error as { status?: unknown }).status
      : undefined
  const lower = cleaned.toLowerCase()

  if (
    error instanceof ProviderQuotaError ||
    status === 429 ||
    cleaned.includes('429') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    /rate.?limit|billing|exceeded|\b429\b/i.test(cleaned)
  ) {
    return ERROR_QUOTA
  }

  if (
    status === 401 ||
    cleaned.includes('401') ||
    lower.includes('api key') ||
    lower.includes('unauthorized')
  ) {
    return ERROR_INVALID_KEY
  }

  const isLegacyUntypedGroqError =
    error instanceof Error && error.name === 'GroqError' && status === undefined
  const isProviderNetworkError =
    error instanceof ProviderRequestError && error.isNetworkError
  if (
    isProviderNetworkError ||
    isLegacyUntypedGroqError ||
    /fetch failed|failed to fetch|network|connection error|socket hang up|timed out|timeout|ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|certificate/i.test(
      cleaned
    )
  ) {
    return ERROR_NETWORK
  }

  if (!cleaned) return 'Connection failed'
  return cleaned.length > 300 ? `${cleaned.slice(0, 300)}...` : cleaned
}

export async function fetchOpenRouterModels(
  fetchImpl: FetchLike = defaultFetch,
  options: { forceRefresh?: boolean; timeoutMs?: number } = {}
): Promise<LanguageModelOption[]> {
  const now = Date.now()
  if (
    !options.forceRefresh &&
    openRouterModelsCache &&
    now - openRouterModelsCacheTime < OPENROUTER_MODELS_CACHE_TTL_MS
  ) {
    return openRouterModelsCache.map((item) => ({ ...item }))
  }

  const timeoutMs = options.timeoutMs ?? OPENROUTER_MODELS_TIMEOUT_MS
  const response = await executeFetch(
    fetchImpl,
    'https://openrouter.ai/api/v1/models',
    {
      method: 'GET',
      headers: { Accept: 'application/json' }
    },
    timeoutMs,
    undefined,
    'OpenRouter models request timed out'
  )

  if (!response.ok) {
    throw new ProviderRequestError(
      `OpenRouter models API returned HTTP ${response.status}`,
      { status: response.status }
    )
  }

  let payload: unknown
  try {
    payload = await response.json()
  } catch {
    throw new Error('Failed to parse OpenRouter models response')
  }

  if (!isRecord(payload) || !Array.isArray(payload.data)) {
    throw new Error('Unexpected response format from OpenRouter models API')
  }

  const nextModalities: Record<string, string[]> = {}
  const nextParams: Record<string, Set<string>> = {}
  const models: LanguageModelOption[] = []

  for (const item of payload.data) {
    if (!isRecord(item)) continue
    const id = typeof item.id === 'string' ? item.id : ''
    const name = typeof item.name === 'string' ? item.name : ''
    if (!id) continue

    const arch = isRecord(item.architecture) ? item.architecture : null
    if (arch && Array.isArray(arch.input_modalities)) {
      nextModalities[id] = arch.input_modalities.filter(
        (m): m is string => typeof m === 'string'
      )
    }

    const supported = Array.isArray(item.supported_parameters)
      ? item.supported_parameters.filter((p): p is string => typeof p === 'string')
      : []
    nextParams[id] = new Set(supported)

    if (name) {
      const modalities = nextModalities[id]
      models.push(
        modalities && !modalities.includes('image')
          ? { id, label: name, images: false }
          : { id, label: name }
      )
    }
  }

  models.sort((a, b) => a.label.localeCompare(b.label))

  openRouterModalitiesCache = nextModalities
  openRouterParamsCache = nextParams
  openRouterModelsCache = models
  openRouterModelsCacheTime = now

  return models.map((item) => ({ ...item }))
}

export async function detectCustomAPIFormat(
  config: ProviderRuntimeConfig,
  fetchImpl: FetchLike = defaultFetch,
  timeoutMs = DEFAULT_TEST_TIMEOUT_MS
): Promise<{ format: CustomApiFormat; response: string }> {
  const baseUrl = requireCustomBaseUrl(config.baseUrl)
  const headers = buildCustomHeaders(config.apiKey)

  try {
    const res = await postJson(
      fetchImpl,
      `${baseUrl}/chat/completions`,
      headers,
      {
        model: config.model,
        messages: [
          { role: 'system', content: TEST_SYSTEM_PROMPT },
          { role: 'user', content: TEST_USER_PROMPT }
        ],
        max_tokens: 512
      },
      timeoutMs
    )
    const extracted = extractCustomApiTestResponse(res)
    if (extracted !== null) {
      return { format: 'completions', response: extracted }
    }
  } catch {
    // Fall through to Responses endpoint probe.
  }

  try {
    const res = await postJson(
      fetchImpl,
      `${baseUrl}/responses`,
      headers,
      {
        model: config.model,
        instructions: TEST_SYSTEM_PROMPT,
        input: TEST_USER_PROMPT,
        max_output_tokens: 512
      },
      timeoutMs
    )
    const extracted = extractCustomApiTestResponse(res)
    if (extracted !== null) {
      return { format: 'responses', response: extracted }
    }
  } catch {
    // Throw Vowen's unified custom_api_no_format error below.
  }

  throw new ProviderRequestError(ERROR_CUSTOM_API_NO_FORMAT)
}

export async function testProviderConnection(
  config: ProviderRuntimeConfig,
  fetchImpl: FetchLike = defaultFetch
): Promise<ProviderConnectionTestResult> {
  if (isCustomProvider(config.provider)) {
    const detected = await detectCustomAPIFormat(config, fetchImpl, DEFAULT_TEST_TIMEOUT_MS)
    return {
      response: detected.response,
      customApiFormat: detected.format
    }
  }

  const response = await completeProviderText(
    config,
    {
      systemPrompt: TEST_SYSTEM_PROMPT,
      userPrompt: TEST_USER_PROMPT,
      maxTokens: 10,
      timeoutMs: DEFAULT_TEST_TIMEOUT_MS
    },
    fetchImpl
  )

  return { response }
}

export async function completeProviderText(
  config: ProviderRuntimeConfig,
  request: ProviderTextRequest,
  fetchImpl: FetchLike = defaultFetch
): Promise<string> {
  const result = await executeProviderRequest(
    config,
    {
      systemPrompt: request.systemPrompt,
      userPrompt: request.userPrompt,
      images: [],
      tools: [],
      history: [],
      maxTokens: request.maxTokens,
      temperature: request.temperature,
      timeoutMs: request.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS,
      signal: request.signal,
      promptCacheKey: request.promptCacheKey,
      unboundedOutput: request.unboundedOutput,
      onTextDelta: request.onTextDelta
    },
    fetchImpl
  )
  return result.content ?? ''
}

export async function completeProviderVision(
  config: ProviderRuntimeConfig,
  request: ProviderVisionRequest,
  fetchImpl: FetchLike = defaultFetch
): Promise<string> {
  const model = resolveModel(config)
  const capabilityCtx = buildCapabilityContext(config, model)
  const hasImages = request.images.length > 0

  if (hasImages && !modelAcceptsImages(config.provider, model, capabilityCtx)) {
    throw new ProviderVisionUnsupportedError(
      `Model "${model}" on ${config.provider} does not support images. Choose a vision-capable model in Language models.`
    )
  }

  const send = async (images: readonly ProviderVisionImage[]): Promise<string> => {
    const result = await executeProviderRequest(
      config,
      {
        systemPrompt: request.systemPrompt,
        userPrompt: request.userPrompt,
        images,
        tools: [],
        history: [],
        maxTokens: request.maxTokens,
        temperature: request.temperature,
        topP: request.topP,
        timeoutMs: request.timeoutMs ?? DEFAULT_VISION_TIMEOUT_MS,
        signal: request.signal,
        onTextDelta: request.onTextDelta
      },
      fetchImpl
    )
    return result.content ?? ''
  }

  try {
    return await send(request.images)
  } catch (error) {
    if (hasImages && isImageRejectionError(error)) {
      if (config.provider !== 'gemini' && config.provider !== 'anthropic') {
        try {
          request.onLearnedTextOnly?.(config.provider, model)
        } catch {
          // ignore callback failures
        }
      }
      if (request.retryWithoutImages) {
        return await send([])
      }
      throw new ProviderVisionUnsupportedError(
        `Model "${model}" rejected image input. Future requests will treat it as text-only.`,
        {
          status:
            error instanceof ProviderRequestError ? error.status : undefined,
          bodyText:
            error instanceof ProviderRequestError ? error.bodyText : undefined
        }
      )
    }
    throw error
  }
}

export async function chooseProviderTools(
  config: ProviderRuntimeConfig,
  request: ProviderToolChoiceRequest,
  fetchImpl: FetchLike = defaultFetch
): Promise<ProviderToolChoiceResult> {
  const result = await executeProviderRequest(
    config,
    {
      systemPrompt: request.systemPrompt,
      userPrompt: request.userPrompt,
      images: request.images ?? [],
      tools: request.tools,
      history: request.history ?? [],
      requireTool: request.requireTool,
      maxTokens: request.maxTokens,
      temperature: request.temperature,
      timeoutMs: request.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS,
      signal: request.signal,
      onTextDelta: request.onTextDelta
    },
    fetchImpl
  )
  return {
    calls: result.calls,
    content: result.content
  }
}

interface UnifiedRequestParams {
  systemPrompt: string
  userPrompt: string
  images: readonly ProviderVisionImage[]
  tools: readonly ProviderToolDefinition[]
  history: readonly ProviderToolTurn[]
  requireTool?: boolean
  maxTokens?: number
  temperature?: number
  topP?: number
  timeoutMs: number
  signal?: AbortSignal
  promptCacheKey?: string
  unboundedOutput?: boolean
  onTextDelta?: (delta: string) => void
}

async function executeProviderRequest(
  config: ProviderRuntimeConfig,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  const provider = config.provider
  const model = resolveModel(config)

  if (isCustomProvider(provider)) {
    return executeCustomProviderRequest(config, model, req, fetchImpl)
  }

  if (!isBuiltInLanguageProviderId(provider)) {
    throw new ProviderRequestError(`Unsupported language model provider: ${provider}`)
  }

  switch (provider) {
    case 'openai':
      return isOpenAIResponsesOnly(model)
        ? executeOpenAIResponses(config.apiKey, model, req, fetchImpl)
        : executeOpenAIChatCompletions(config.apiKey, model, req, fetchImpl)
    case 'anthropic':
      return executeAnthropic(config.apiKey, model, req, fetchImpl)
    case 'gemini':
      return executeGemini(config.apiKey, model, req, fetchImpl)
    case 'groq':
      return executeGroq(config.apiKey, model, req, fetchImpl)
    case 'deepseek':
      return executeDeepSeek(config.apiKey, model, req, fetchImpl)
    case 'openrouter':
      return executeOpenRouter(config, model, req, fetchImpl)
    case 'sarvam':
      return executeSarvam(config.apiKey, model, req, fetchImpl)
    case 'mistral':
      return executeMistral(config.apiKey, model, req, fetchImpl)
    case 'custom':
      return executeCustomProviderRequest(config, model, req, fetchImpl)
  }
}

async function executeOpenAIChatCompletions(
  apiKey: string,
  model: string,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  const { openAiTools, nameMap, knownNames } = prepareOpenAITools(req.tools)
  const messages = buildOpenAIMessages(req, false)
  const reasoningEffort = getOpenAIReasoningEffort(model)

  const body: Record<string, unknown> = {
    model,
    messages,
    ...(req.unboundedOutput ? {} : { max_completion_tokens: req.maxTokens ?? 4096 }),
    ...(openAISupportsTemperature(model) ? { temperature: req.temperature ?? 0.7 } : {}),
    prompt_cache_key: req.promptCacheKey ?? 'vowen-transcription-enhancer'
  }
  if (reasoningEffort) {
    body.reasoning_effort = reasoningEffort
  }
  if (openAiTools.length > 0) {
    body.tools = openAiTools
    body.tool_choice = req.requireTool ? 'required' : 'auto'
    const keepNone = /^gpt-6/i.test(model) && body.reasoning_effort === 'none'
    if ('reasoning_effort' in body && !keepNone) {
      delete body.reasoning_effort
    }
  }

  const data = await postOpenAIChatCompletion(
    fetchImpl,
    'https://api.openai.com/v1/chat/completions',
    buildBearerHeaders(apiKey),
    body,
    req
  )

  return parseOpenAICompatibleResponse('OpenAI', model, data, {
    nameMap,
    knownNames,
    hasTools: openAiTools.length > 0,
    unboundedOutput: req.unboundedOutput
  })
}

async function executeOpenAIResponses(
  apiKey: string,
  model: string,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  const { mappedTools, nameMap, knownNames } = prepareResponsesTools(req.tools)
  const reasoningEffort = getOpenAIReasoningEffort(model)

  const input: unknown[] = [
    req.tools.length > 0
      ? { role: 'system', content: req.systemPrompt }
      : { role: 'system', content: [{ type: 'input_text', text: req.systemPrompt }] },
    ...req.history.map((turn) => ({
      role: turn.role,
      content: turn.content
    })),
    {
      role: 'user',
      content: [
        { type: 'input_text', text: req.userPrompt },
        ...req.images.map((img) => ({
          type: 'input_image',
          image_url: `data:${img.mimeType};base64,${img.base64}`,
          detail: 'high'
        }))
      ]
    }
  ]

  const body: Record<string, unknown> = {
    model,
    input,
    ...(req.unboundedOutput ? {} : { max_output_tokens: Math.max(16, req.maxTokens ?? 4096) }),
    prompt_cache_key: req.promptCacheKey ?? 'vowen-transcription-enhancer'
  }
  if (reasoningEffort) {
    body.reasoning = { effort: reasoningEffort }
  }
  if (mappedTools.length > 0) {
    body.tools = mappedTools
    body.tool_choice = req.requireTool ? 'required' : 'auto'
  }

  const data = await postOpenAIResponses(
    fetchImpl,
    'https://api.openai.com/v1/responses',
    buildBearerHeaders(apiKey),
    body,
    req
  )

  return parseResponsesApiOutput('openai', model, data, {
    nameMap,
    knownNames,
    hasTools: mappedTools.length > 0,
    unboundedOutput: req.unboundedOutput
  })
}

async function executeAnthropic(
  apiKey: string,
  model: string,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  const tools = req.tools
  const nameMap = tools.length > 0 ? buildToolNameMap(tools) : null
  const anthropicTools = tools.map((tool) => ({
    name: nameMap?.toShort.get(tool.name) ?? tool.name,
    description: compressDescription(tool.description || tool.name, MCP_DESCRIPTION_MAX_CHARS),
    input_schema: coerceToolSchema(tool.parameters || { type: 'object', properties: {} }, {
      wrapRootInObject: true
    })
  }))

  const userContent: Array<Record<string, unknown>> = [
    ...req.images.map((img) => ({
      type: 'image',
      source: {
        type: 'base64',
        media_type: img.mimeType,
        data: img.base64
      }
    })),
    { type: 'text', text: req.userPrompt }
  ]

  const messages = [
    ...req.history.map((turn) => ({
      role: turn.role,
      content: turn.content
    })),
    {
      role: 'user',
      content: userContent
    }
  ]

  const body: Record<string, unknown> = {
    model,
    max_tokens: req.maxTokens ?? 4096,
    system: [
      {
        type: 'text',
        text: req.systemPrompt,
        cache_control: { type: 'ephemeral', ttl: '1h' }
      }
    ],
    messages
  }
  if (anthropicTools.length > 0) {
    body.tools = anthropicTools
    if (req.requireTool) {
      body.tool_choice = { type: 'any' }
    }
  }

  const data = await postJsonOrStream({
    fetchImpl,
    url: 'https://api.anthropic.com/v1/messages',
    headers: {
      Accept: req.onTextDelta ? 'text/event-stream, application/json' : 'application/json',
      'Content-Type': 'application/json',
      'X-Api-Key': apiKey,
      'anthropic-version': '2023-06-01'
    },
    body,
    timeoutMs: req.timeoutMs,
    callerSignal: req.signal,
    onTextDelta: req.onTextDelta,
    assembleSse: assembleAnthropicSse,
    fallbackText: extractAnthropicFallbackText
  })

  if (!isRecord(data)) {
    throw new ProviderRequestError('Anthropic response was not a JSON object.')
  }

  const blocks = Array.isArray(data.content) ? data.content : []
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = []
  const textParts: string[] = []

  for (const block of blocks) {
    if (!isRecord(block)) continue
    if (block.type === 'tool_use' && typeof block.name === 'string') {
      const qualified = nameMap?.toQualified.get(block.name) ?? block.name
      calls.push({
        name: qualified,
        arguments: isRecord(block.input) ? block.input : {}
      })
    } else if (block.type === 'text' && typeof block.text === 'string') {
      textParts.push(block.text)
    }
  }

  const stopReason = typeof data.stop_reason === 'string' ? data.stop_reason : 'unknown'
  if (
    req.unboundedOutput &&
    (stopReason === 'max_tokens' || stopReason === 'model_context_window_exceeded')
  ) {
    throw outputTruncatedError('Anthropic', model)
  }

  const text = textParts.join('')
  if (calls.length === 0 && !text.trim()) {
    const blockTypes =
      blocks
        .map((b) => (isRecord(b) && typeof b.type === 'string' ? b.type : null))
        .filter(Boolean)
        .join(', ') || 'none'
    throw new ProviderRequestError(
      `Anthropic returned no text content (stop_reason: ${stopReason}, blocks: ${blockTypes}). ` +
        (stopReason === 'max_tokens'
          ? 'The response hit the max_tokens limit before producing output.'
          : 'This usually means the request was accepted but produced no usable output.')
    )
  }

  return {
    calls,
    content: text.trim() ? text : null
  }
}

async function executeGemini(
  apiKey: string,
  model: string,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  const cleanModel = model.replace(/^models\//, '')
  const url = req.onTextDelta
    ? `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:streamGenerateContent?alt=sse`
    : `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent`

  const defaultTemp = getGeminiTemperature(model)
  const generationConfig: Record<string, unknown> = {
    ...(req.temperature !== undefined
      ? defaultTemp === null
        ? {}
        : { temperature: req.temperature }
      : defaultTemp !== null
        ? { temperature: defaultTemp }
        : {})
  }
  if (req.maxTokens !== undefined) {
    generationConfig.maxOutputTokens = req.maxTokens
  }
  if (req.topP !== undefined) {
    generationConfig.topP = req.topP
  }
  const thinkingConfig = getGeminiThinkingConfig(model)
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig
  }

  const contents: Array<Record<string, unknown>> = [
    ...req.history.map((turn) => ({
      role: turn.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: turn.content }]
    })),
    {
      role: 'user',
      parts: [
        { text: req.userPrompt },
        ...req.images.map((img) => ({
          inlineData: {
            mimeType: img.mimeType,
            data: img.base64
          }
        }))
      ]
    }
  ]

  const body: Record<string, unknown> = {
    systemInstruction: {
      role: 'system',
      parts: [{ text: req.systemPrompt }]
    },
    generationConfig,
    safetySettings: [],
    contents
  }

  if (req.tools.length > 0) {
    body.tools = [
      {
        functionDeclarations: req.tools.map((tool) => ({
          name: tool.name,
          description: compressDescription(tool.description || tool.name, MCP_DESCRIPTION_MAX_CHARS),
          parameters: sanitizeGeminiSchema(tool.parameters)
        }))
      }
    ]
    if (req.requireTool) {
      body.toolConfig = { functionCallingConfig: { mode: 'ANY' } }
    }
  }

  const data = await postJsonOrStream({
    fetchImpl,
    url,
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
      'x-goog-api-client': 'genai-js/0.24.1'
    },
    body,
    timeoutMs: req.timeoutMs,
    callerSignal: req.signal,
    onTextDelta: req.onTextDelta,
    streamBody: false,
    assembleSse: assembleGeminiSse,
    fallbackText: extractGeminiFallbackText
  })

  if (!isRecord(data)) {
    throw new ProviderRequestError('Gemini response was not a JSON object.')
  }

  const promptFeedback = isRecord(data.promptFeedback) ? data.promptFeedback : null
  if (promptFeedback && typeof promptFeedback.blockReason === 'string') {
    throw new ProviderRequestError(
      `[GoogleGenerativeAI Error]: Candidate was blocked due to ${promptFeedback.blockReason}`
    )
  }

  const candidates = Array.isArray(data.candidates) ? data.candidates : []
  const firstCandidate = isRecord(candidates[0]) ? candidates[0] : null
  if (!firstCandidate) {
    throw new ProviderRequestError('[GoogleGenerativeAI Error]: Gemini returned no candidates.')
  }

  const finishReason =
    typeof firstCandidate.finishReason === 'string' ? firstCandidate.finishReason : 'unknown'
  if (req.unboundedOutput && finishReason === 'MAX_TOKENS') {
    throw outputTruncatedError('Google', model)
  }

  const contentObj = isRecord(firstCandidate.content) ? firstCandidate.content : null
  const parts = contentObj && Array.isArray(contentObj.parts) ? contentObj.parts : []
  const textParts: string[] = []
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = []

  for (const part of parts) {
    if (!isRecord(part)) continue
    if (part.thought === true) continue
    if (typeof part.text === 'string' && part.text) {
      textParts.push(part.text)
    }
    if (isRecord(part.functionCall) && typeof part.functionCall.name === 'string') {
      calls.push({
        name: part.functionCall.name,
        arguments: isRecord(part.functionCall.args) ? part.functionCall.args : {}
      })
    }
  }

  const text = textParts.join('')
  if (calls.length === 0 && !text.trim()) {
    throw new ProviderRequestError(
      `[GoogleGenerativeAI Error]: Gemini returned no usable text (finishReason: ${finishReason}).`
    )
  }

  return {
    calls,
    content: text.trim() ? text : null
  }
}

async function executeGroq(
  apiKey: string,
  model: string,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  return executeWithReasoningEffortLatch('groq', model, async (includeReasoningEffort) => {
    const { openAiTools, nameMap, knownNames } = prepareOpenAITools(req.tools)
    const messages = buildOpenAIMessages(req, true)
    const body: Record<string, unknown> = {
      model,
      messages,
      ...(req.unboundedOutput ? {} : { max_tokens: req.maxTokens ?? 4096 }),
      temperature: req.temperature ?? 0.7,
      ...(includeReasoningEffort ? reasoningEffortParams('groq', model) : {})
    }
    if (req.topP !== undefined) {
      body.top_p = req.topP
    }
    if (openAiTools.length > 0) {
      body.tools = openAiTools
      body.tool_choice = req.requireTool ? 'required' : 'auto'
    }

    const data = await postOpenAIChatCompletion(
      fetchImpl,
      'https://api.groq.com/openai/v1/chat/completions',
      buildBearerHeaders(apiKey),
      body,
      req
    )

    return parseOpenAICompatibleResponse('Groq', model, data, {
      nameMap,
      knownNames,
      hasTools: openAiTools.length > 0,
      unboundedOutput: req.unboundedOutput
    })
  })
}

async function executeDeepSeek(
  apiKey: string,
  model: string,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  const run = async (): Promise<ProviderToolChoiceResult> => {
    const { openAiTools, nameMap, knownNames } = prepareOpenAITools(req.tools)
    const messages = buildOpenAIMessages(req, false)
    const body: Record<string, unknown> = {
      model,
      messages,
      max_tokens: req.maxTokens ?? 4096,
      temperature: req.temperature ?? 0.7,
      ...(deepSeekThinkingUnsupported ? {} : { thinking: { type: 'disabled' } })
    }
    if (openAiTools.length > 0) {
      body.tools = openAiTools
      body.tool_choice = req.requireTool ? 'required' : 'auto'
    }

    const data = await postOpenAIChatCompletion(
      fetchImpl,
      'https://api.deepseek.com/chat/completions',
      buildBearerHeaders(apiKey),
      body,
      req
    )

    return parseOpenAICompatibleResponse('DeepSeek', model, data, {
      nameMap,
      knownNames,
      hasTools: openAiTools.length > 0,
      requireNonEmptyText: true,
      includeReasoningInEmptyError: true
    })
  }

  try {
    return await run()
  } catch (error) {
    if (!isThinkingParamRejection(error)) throw error
    deepSeekThinkingUnsupported = true
    return await run()
  }
}

async function executeOpenRouter(
  config: ProviderRuntimeConfig,
  model: string,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  const { openAiTools, nameMap, knownNames } = prepareOpenAITools(req.tools)
  const messages = buildOpenAIMessages(req, false)
  const supportsTemp = openRouterSupportsTemperature(model, config.openRouterSupportsTemperature)
  const body: Record<string, unknown> = {
    model,
    messages,
    ...(req.unboundedOutput ? {} : { max_tokens: Math.max(16, req.maxTokens ?? 4096) }),
    ...(supportsTemp ? { temperature: req.temperature ?? 0.7 } : {}),
    provider: { sort: 'latency' }
  }
  if (openAiTools.length > 0) {
    body.tools = openAiTools
    body.tool_choice = req.requireTool ? 'required' : 'auto'
  }

  const data = await postOpenAIChatCompletion(
    fetchImpl,
    'https://openrouter.ai/api/v1/chat/completions',
    {
      ...buildBearerHeaders(config.apiKey),
      'HTTP-Referer': 'https://vowen.app',
      'X-Title': 'Vowen'
    },
    body,
    req
  )

  return parseOpenAICompatibleResponse('OpenRouter', model, data, {
    nameMap,
    knownNames,
    hasTools: openAiTools.length > 0,
    unboundedOutput: req.unboundedOutput
  })
}

const SARVAM_OUTPUT_CAPS: Record<string, { output: number; window: number }> = {
  'sarvam-105b': { output: 128_000, window: 128_000 },
  'sarvam-105b-conversations': { output: 8_192, window: 32_000 }
}

/** Fit Sarvam output token budget inside the model window, or null to fall back to default. */
export function sarvamOutputFit(model: string, promptChars: number): number | null {
  const cap = SARVAM_OUTPUT_CAPS[model.toLowerCase()]
  if (!cap) return null
  const estTokens = Math.ceil(promptChars / 3)
  const avail = Math.min(cap.output, cap.window - estTokens - 2048)
  return avail > 4096 ? avail : null
}

/** Flatten array content blocks with newlines and guard empty tool messages for Sarvam. */
export function normalizeSarvamMessages<T extends { role?: unknown; content?: unknown }>(
  messages: readonly T[]
): Array<Omit<T, 'content'> & { content: unknown }> {
  return messages.map((msg) => {
    let content = msg.content
    if (Array.isArray(content)) {
      content = content
        .filter(
          (part): part is { type: string; text: string } =>
            isRecord(part) && part.type === 'text' && typeof part.text === 'string'
        )
        .map((part) => part.text)
        .join('\n')
    }
    if (msg.role === 'tool' && (typeof content !== 'string' || !content.trim())) {
      content = '(empty result)'
    }
    return { ...msg, content }
  })
}

async function executeSarvam(
  apiKey: string,
  model: string,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  return executeWithReasoningEffortLatch('sarvam', model, async (includeReasoningEffort) => {
    const { openAiTools, nameMap, knownNames } = prepareOpenAITools(req.tools)
    const messages = normalizeSarvamMessages(buildOpenAIMessages(req, false))
    const promptChars = messages.reduce(
      (sum, msg) => sum + (typeof msg.content === 'string' ? msg.content.length : 0),
      0
    )
    const fitMaxTokens = req.unboundedOutput ? sarvamOutputFit(model, promptChars) : null
    const body: Record<string, unknown> = {
      model,
      messages,
      max_tokens: fitMaxTokens ?? req.maxTokens ?? 4096,
      temperature: req.temperature ?? 0.7,
      ...(openAiTools.length === 0 && includeReasoningEffort
        ? reasoningEffortParams('sarvam', model)
        : {})
    }
    if (openAiTools.length > 0) {
      body.tools = openAiTools
      // Leave on 'auto': this endpoint is /v1/chat/completions while Sarvam documents 'required' on /v2.
      body.tool_choice = 'auto'
    }

    const data = await postOpenAIChatCompletion(
      fetchImpl,
      'https://api.sarvam.ai/v1/chat/completions',
      {
        ...buildBearerHeaders(apiKey),
        'api-subscription-key': apiKey
      },
      body,
      req
    )

    return parseOpenAICompatibleResponse('Sarvam', model, data, {
      nameMap,
      knownNames,
      hasTools: openAiTools.length > 0,
      unboundedOutput: req.unboundedOutput,
      requireNonEmptyText: true,
      includeReasoningInEmptyError: true
    })
  })
}

async function executeMistral(
  apiKey: string,
  model: string,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  return executeWithReasoningEffortLatch('mistral', model, async (includeReasoningEffort) => {
    const { openAiTools, nameMap, knownNames } = prepareOpenAITools(req.tools)
    const messages = buildOpenAIMessages(req, false)
    const body: Record<string, unknown> = {
      model,
      messages,
      max_tokens: req.maxTokens ?? 4096,
      temperature: req.temperature ?? 0.7,
      ...(includeReasoningEffort ? reasoningEffortParams('mistral', model) : {})
    }
    if (openAiTools.length > 0) {
      body.tools = openAiTools
      body.tool_choice = req.requireTool ? 'any' : 'auto'
    }

    const data = await postOpenAIChatCompletion(
      fetchImpl,
      'https://api.mistral.ai/v1/chat/completions',
      buildBearerHeaders(apiKey),
      body,
      req
    )

    return parseOpenAICompatibleResponse('Mistral', model, data, {
      nameMap,
      knownNames,
      hasTools: openAiTools.length > 0,
      requireNonEmptyText: true
    })
  })
}

async function executeCustomProviderRequest(
  config: ProviderRuntimeConfig,
  model: string,
  req: UnifiedRequestParams,
  fetchImpl: FetchLike
): Promise<ProviderToolChoiceResult> {
  const baseUrl = requireCustomBaseUrl(config.baseUrl)
  const format: CustomApiFormat = config.customApiFormat ?? 'completions'
  const headers = buildCustomHeaders(config.apiKey)

  if (format === 'responses') {
    const { mappedTools, nameMap, knownNames } = prepareResponsesTools(req.tools)
    const hasImages = req.images.length > 0
    const input =
      hasImages || req.history.length > 0
        ? [
            ...req.history.map((turn) => ({ role: turn.role, content: turn.content })),
            {
              role: 'user',
              content: [
                { type: 'input_text', text: req.userPrompt },
                ...req.images.map((img) => ({
                  type: 'input_image',
                  image_url: `data:${img.mimeType};base64,${img.base64}`
                }))
              ]
            }
          ]
        : req.userPrompt

    const body: Record<string, unknown> = {
      model,
      instructions: req.systemPrompt,
      input,
      max_output_tokens: req.maxTokens ?? 4096
    }
    if (mappedTools.length > 0) {
      body.tools = mappedTools
      body.tool_choice = req.requireTool ? 'required' : 'auto'
    }

    const data = await postOpenAIResponses(
      fetchImpl,
      `${baseUrl}/responses`,
      headers,
      body,
      req
    )

    return parseResponsesApiOutput('custom', model, data, {
      nameMap,
      knownNames,
      hasTools: mappedTools.length > 0,
      customReasoningCheck: true
    })
  }

  const { openAiTools, nameMap, knownNames } = prepareOpenAITools(req.tools)
  const messages = buildOpenAIMessages(req, false, true)
  const body: Record<string, unknown> = {
    model,
    messages,
    max_tokens: req.maxTokens ?? 4096
  }
  if (openAiTools.length > 0) {
    body.tools = openAiTools
    body.tool_choice = req.requireTool ? 'required' : 'auto'
  }

  const data = await postOpenAIChatCompletion(
    fetchImpl,
    `${baseUrl}/chat/completions`,
    headers,
    body,
    req
  )

  return parseCustomCompletionsResponse(data, {
    nameMap,
    knownNames,
    hasTools: openAiTools.length > 0
  })
}

async function executeWithReasoningEffortLatch(
  provider: 'groq' | 'mistral' | 'sarvam',
  model: string,
  fn: (includeReasoningEffort: boolean) => Promise<ProviderToolChoiceResult>
): Promise<ProviderToolChoiceResult> {
  const key = `${provider}:${model}`
  const latched = REASONING_EFFORT_UNSUPPORTED.has(key)
  try {
    return await fn(!latched)
  } catch (error) {
    if (latched || !isReasoningEffortRejection(error)) throw error
    REASONING_EFFORT_UNSUPPORTED.add(key)
    return await fn(false)
  }
}

function reasoningEffortParams(
  provider: 'groq' | 'mistral' | 'sarvam',
  model: string
): Record<string, string | null> {
  if (!model) return {}
  const key = `${provider}:${model}`
  if (REASONING_EFFORT_UNSUPPORTED.has(key)) return {}
  const lower = model.toLowerCase()
  if (provider === 'groq') {
    if (lower.includes('gpt-oss')) return { reasoning_effort: 'low' }
    if (/qwen3/.test(lower)) return { reasoning_effort: 'none' }
    return {}
  }
  if (provider === 'sarvam') {
    return { reasoning_effort: null }
  }
  if (/^(mistral-(small|medium|large)|magistral)/.test(lower)) {
    return { reasoning_effort: 'none' }
  }
  return {}
}

function isReasoningEffortRejection(error: unknown): boolean {
  if (!(error instanceof ProviderRequestError)) return false
  if (error.status !== 400 && error.status !== 422) return false
  return `${error.message} ${error.bodyText ?? ''}`.toLowerCase().includes('reasoning_effort')
}

function isThinkingParamRejection(error: unknown): boolean {
  if (!(error instanceof ProviderRequestError)) return false
  if (error.status !== 400 && error.status !== 422) return false
  return `${error.message} ${error.bodyText ?? ''}`.toLowerCase().includes('thinking')
}

function buildOpenAIMessages(
  req: UnifiedRequestParams,
  stringUserWhenNoImages: boolean,
  alwaysWrapCustomText = false
): Array<Record<string, unknown>> {
  const userContent =
    req.images.length > 0
      ? [
          { type: 'text', text: req.userPrompt },
          ...req.images.map((img) => ({
            type: 'image_url',
            image_url: {
              url: `data:${img.mimeType};base64,${img.base64}`,
              detail: 'high'
            }
          }))
        ]
      : stringUserWhenNoImages && !alwaysWrapCustomText
        ? req.userPrompt
        : req.tools.length > 0 && !alwaysWrapCustomText
          ? req.userPrompt
          : [{ type: 'text', text: req.userPrompt }]

  return [
    { role: 'system', content: req.systemPrompt },
    ...req.history.map((turn) => ({ role: turn.role, content: turn.content })),
    { role: 'user', content: userContent }
  ]
}

interface ParseOpenAIOptions {
  nameMap: ToolNameMap | null
  knownNames: Set<string>
  hasTools: boolean
  unboundedOutput?: boolean
  requireNonEmptyText?: boolean
  includeReasoningInEmptyError?: boolean
}

function parseOpenAICompatibleResponse(
  providerLabel: string,
  model: string,
  data: unknown,
  options: ParseOpenAIOptions
): ProviderToolChoiceResult {
  if (!isRecord(data) || !Array.isArray(data.choices) || data.choices.length === 0) {
    throw new ProviderRequestError(`${providerLabel} response did not include any choices.`)
  }
  const choice = isRecord(data.choices[0]) ? data.choices[0] : {}
  const finishReason = typeof choice.finish_reason === 'string' ? choice.finish_reason : null
  if (options.unboundedOutput && finishReason === 'length') {
    throw outputTruncatedError(providerLabel, model)
  }

  const message = isRecord(choice.message) ? choice.message : null
  if (!message) {
    throw new ProviderRequestError(`${providerLabel} response choice had no message object.`)
  }

  const rawContent = flattenMistralContent(message.content)
  const contentStr = typeof rawContent === 'string' ? rawContent : null
  const nativeCalls = parseOpenAINativeToolCalls(message.tool_calls, options.nameMap)

  if (nativeCalls.length > 0) {
    return {
      calls: nativeCalls,
      content: contentStr && contentStr.trim() ? contentStr : null
    }
  }

  if (options.hasTools && contentStr) {
    const legacyCalls = parseLegacyToolCalls(contentStr, options.nameMap, options.knownNames)
    if (legacyCalls.length > 0) {
      return { calls: legacyCalls, content: null }
    }
  }

  if (options.requireNonEmptyText && (contentStr == null || contentStr.trim() === '')) {
    const reasoning = message.reasoning_content ?? message.reasoning
    const hasReasoning = typeof reasoning === 'string' && reasoning.trim() !== ''
    const suffix =
      options.includeReasoningInEmptyError && hasReasoning
        ? '; the entire response was reasoning output'
        : ''
    throw new ProviderRequestError(
      `${providerLabel} returned no content (finish_reason: ${finishReason || 'unknown'}${suffix}).`
    )
  }

  return {
    calls: [],
    content: contentStr
  }
}

function parseCustomCompletionsResponse(
  data: unknown,
  options: { nameMap: ToolNameMap | null; knownNames: Set<string>; hasTools: boolean }
): ProviderToolChoiceResult {
  if (!isRecord(data)) {
    throw new ProviderRequestError('Unexpected response structure from custom API')
  }

  const firstChoice = Array.isArray(data.choices) && isRecord(data.choices[0]) ? data.choices[0] : null
  const message = firstChoice && isRecord(firstChoice.message) ? firstChoice.message : null
  const nativeCalls = message
    ? parseOpenAINativeToolCalls(message.tool_calls, options.nameMap)
    : []

  if (nativeCalls.length > 0) {
    const text = extractCustomApiContent(data)
    return {
      calls: nativeCalls,
      content: text && text.trim() ? text : null
    }
  }

  const extracted = extractCustomApiContent(data)
  if (extracted == null) {
    if (isReasoningOnlyResponse(data)) {
      throw new ProviderRequestError(ERROR_REASONING_BUDGET_EXHAUSTED)
    }
    throw new ProviderRequestError('Unexpected response structure from custom API')
  }

  if (options.hasTools) {
    const legacyCalls = parseLegacyToolCalls(extracted, options.nameMap, options.knownNames)
    if (legacyCalls.length > 0) {
      return { calls: legacyCalls, content: null }
    }
  }

  return {
    calls: [],
    content: extracted
  }
}

function parseResponsesApiOutput(
  provider: string,
  model: string,
  data: unknown,
  options: {
    nameMap: ToolNameMap | null
    knownNames: Set<string>
    hasTools: boolean
    unboundedOutput?: boolean
    customReasoningCheck?: boolean
  }
): ProviderToolChoiceResult {
  if (!isRecord(data)) {
    throw new ProviderRequestError('OpenAI response was not a JSON object.')
  }
  if (data.status === 'failed') {
    const errObj = isRecord(data.error) ? data.error : null
    const errMsg = errObj && typeof errObj.message === 'string' ? errObj.message : 'response failed'
    throw new ProviderRequestError(`OpenAI could not finish the answer: ${errMsg}`)
  }
  const incompleteDetails = isRecord(data.incomplete_details) ? data.incomplete_details : null
  if (
    options.unboundedOutput &&
    data.status === 'incomplete' &&
    incompleteDetails?.reason === 'max_output_tokens'
  ) {
    throw outputTruncatedError(provider === 'openai' ? 'OpenAI' : 'Custom API', model)
  }

  const output = Array.isArray(data.output) ? data.output : []
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = []
  const messageTexts: string[] = []

  for (const item of output) {
    if (!isRecord(item)) continue
    if (item.type === 'function_call' && typeof item.name === 'string') {
      const qualified = options.nameMap?.toQualified.get(item.name) ?? item.name
      calls.push({
        name: qualified,
        arguments: parseToolArguments(item.arguments)
      })
    } else if (item.type === 'message' && Array.isArray(item.content)) {
      for (const block of item.content) {
        if (isRecord(block) && block.type === 'output_text' && typeof block.text === 'string') {
          messageTexts.push(block.text)
        }
      }
    }
  }

  const outputText =
    typeof data.output_text === 'string' && data.output_text.length > 0
      ? data.output_text
      : messageTexts.join('')

  if (calls.length > 0) {
    return {
      calls,
      content: outputText.trim() ? outputText : null
    }
  }

  if (options.hasTools && outputText) {
    const legacyCalls = parseLegacyToolCalls(outputText, options.nameMap, options.knownNames)
    if (legacyCalls.length > 0) {
      return { calls: legacyCalls, content: null }
    }
  }

  if (options.customReasoningCheck && !outputText) {
    if (isReasoningOnlyResponse(data)) {
      throw new ProviderRequestError(ERROR_REASONING_BUDGET_EXHAUSTED)
    }
    const extracted = extractCustomApiContent(data)
    if (extracted == null) {
      throw new ProviderRequestError('Unexpected response structure from custom API')
    }
    return { calls: [], content: extracted }
  }

  return {
    calls: [],
    content: outputText
  }
}

function parseOpenAINativeToolCalls(
  rawToolCalls: unknown,
  nameMap: ToolNameMap | null
): Array<{ name: string; arguments: Record<string, unknown> }> {
  if (!Array.isArray(rawToolCalls) || rawToolCalls.length === 0) return []
  const calls: Array<{ name: string; arguments: Record<string, unknown> }> = []
  for (const item of rawToolCalls) {
    if (!isRecord(item) || !isRecord(item.function)) continue
    const rawName = typeof item.function.name === 'string' ? item.function.name.trim() : ''
    if (!rawName) continue
    const qualified = nameMap?.toQualified.get(rawName) ?? rawName
    calls.push({
      name: qualified,
      arguments: parseToolArguments(item.function.arguments)
    })
  }
  return calls
}

function parseLegacyToolCalls(
  text: string,
  nameMap: ToolNameMap | null,
  knownNames: Set<string>
): Array<{ name: string; arguments: Record<string, unknown> }> {
  const trimmed = text.trim()
  const firstBrace = trimmed.indexOf('{')
  const lastBrace = trimmed.lastIndexOf('}')
  if (firstBrace === -1 || lastBrace <= firstBrace) return []

  let parsed: unknown = null
  try {
    parsed = JSON.parse(trimmed)
  } catch {
    try {
      parsed = JSON.parse(trimmed.slice(firstBrace, lastBrace + 1))
    } catch {
      return []
    }
  }

  if (!isRecord(parsed) || !Array.isArray(parsed.tool_calls) || parsed.tool_calls.length === 0) {
    return []
  }

  const valid = parsed.tool_calls.every(
    (entry) =>
      isRecord(entry) &&
      typeof entry.name === 'string' &&
      (entry.name.includes('__') ||
        Boolean(nameMap?.toQualified.has(entry.name)) ||
        knownNames.has(entry.name))
  )
  if (!valid) return []

  return parsed.tool_calls.map((entry) => {
    const rec = entry as Record<string, unknown>
    const rawName = String(rec.name)
    const qualified = nameMap?.toQualified.get(rawName) ?? rawName
    const argsRaw = rec.arguments !== undefined ? rec.arguments : rec.params
    return {
      name: qualified,
      arguments: parseToolArguments(argsRaw)
    }
  })
}

function parseToolArguments(raw: unknown): Record<string, unknown> {
  if (isRecord(raw)) return raw
  if (typeof raw !== 'string' || !raw.trim()) return {}
  try {
    const parsed = JSON.parse(raw)
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

interface ToolNameMap {
  toShort: Map<string, string>
  toQualified: Map<string, string>
}

export function buildToolNameMap(tools: readonly { name: string }[]): ToolNameMap {
  const toShort = new Map<string, string>()
  const toQualified = new Map<string, string>()
  const used = new Set<string>()

  for (const tool of tools) {
    const qualified = tool.name
    let base = qualified.replace(/[^a-zA-Z0-9_-]/g, '_')
    if (base.length > MAX_TOOL_NAME_LEN) {
      const hash = djb2Hex8(qualified)
      base = `${base.slice(0, MAX_TOOL_NAME_LEN - 1 - hash.length)}_${hash}`
    }
    let candidate = base
    let counter = 1
    while (used.has(candidate)) {
      const suffix = `_${counter++}`
      candidate = `${base.slice(0, MAX_TOOL_NAME_LEN - suffix.length)}${suffix}`
    }
    used.add(candidate)
    toShort.set(qualified, candidate)
    toQualified.set(candidate, qualified)
  }

  return { toShort, toQualified }
}

function djb2Hex8(value: string): string {
  let hash = 0x1505
  for (let i = 0; i < value.length; i += 1) {
    hash = ((33 * hash) ^ value.charCodeAt(i)) >>> 0
  }
  return hash.toString(16).padStart(8, '0').slice(0, 8)
}

function isSimpleAdditionalPropertiesSchema(schema: Record<string, unknown>): boolean {
  return !(schema.anyOf || schema.oneOf || schema.allOf || schema.properties)
}

function sanitizeJsonSchema(schema: unknown, depth = 0): Record<string, unknown> {
  if (!isRecord(schema)) return { type: 'object' }
  if (depth > MAX_SCHEMA_DEPTH) return { type: 'object' }

  const inlineExample =
    depth > 0 && !schema.properties
      ? extractInlineExample(schema.examples !== undefined ? schema.examples : schema.example)
      : null

  let hasDescription = false
  const out: Record<string, unknown> = {}

  for (const [key, value] of Object.entries(schema)) {
    if (STRIPPED_SCHEMA_KEYS.has(key)) continue

    if (key === 'additionalProperties' || key === 'additionalItems') {
      if (typeof value === 'boolean') {
        if (value === false) continue
        out[key] = true
      } else if (isRecord(value) && isSimpleAdditionalPropertiesSchema(value)) {
        out[key] = sanitizeJsonSchema(value, depth + 1)
      }
      continue
    }

    if (key === 'type' && Array.isArray(value)) {
      const firstNonNull = value.find((t) => typeof t === 'string' && t !== 'null')
      if (typeof firstNonNull === 'string') out.type = firstNonNull
      continue
    }

    if (key === 'allOf') {
      if (!Array.isArray(value) || value.length === 0) continue
      const first = sanitizeJsonSchema(value[0], depth + 1)
      for (const [fk, fv] of Object.entries(first)) {
        if (!(fk in out)) out[fk] = fv
      }
      continue
    }

    if (key === 'oneOf' || key === 'anyOf') {
      if (!Array.isArray(value)) continue
      out.anyOf = value.map((item) => sanitizeJsonSchema(item, depth + 1))
      continue
    }

    if (key === 'properties' && isRecord(value)) {
      const nextProps: Record<string, unknown> = {}
      for (const [pk, pv] of Object.entries(value)) {
        nextProps[pk] = sanitizeJsonSchema(pv, depth + 1)
      }
      out.properties = nextProps
      continue
    }

    if (key === 'items') {
      if (Array.isArray(value)) {
        out.items = value.map((item) => sanitizeJsonSchema(item, depth + 1))
      } else if (isRecord(value)) {
        out.items = sanitizeJsonSchema(value, depth + 1)
      }
      continue
    }

    if (key === 'format' && typeof value === 'string') {
      if (ALLOWED_SCHEMA_FORMATS.has(value)) out.format = value
      continue
    }

    if (key === 'description' && typeof value === 'string') {
      out.description =
        depth === 0
          ? compressDescription(value, MCP_DESCRIPTION_MAX_CHARS)
          : compressParamDescription(value, MCP_PARAM_DESCRIPTION_MAX_CHARS, inlineExample)
      hasDescription = true
      continue
    }

    out[key] = value
  }

  if (!hasDescription && inlineExample) {
    out.description = `e.g. ${inlineExample}`
  }
  if (!('type' in out) && 'properties' in out) {
    out.type = 'object'
  }
  return out
}

export function coerceToolSchema(
  schema: unknown,
  options: { wrapRootInObject?: boolean } = {}
): Record<string, unknown> {
  const sanitized = trimSchemaToSize(sanitizeJsonSchema(schema), MCP_TOOL_SCHEMA_MAX_CHARS)
  if (options.wrapRootInObject) {
    if (sanitized.type !== 'object') {
      return {
        type: 'object',
        properties: { input: sanitized },
        required: ['input']
      }
    }
    if (!sanitized.properties) {
      sanitized.properties = {}
    }
  }
  return sanitized
}

function trimSchemaToSize(
  schema: Record<string, unknown>,
  maxChars: number
): Record<string, unknown> {
  if (!maxChars || maxChars <= 0 || JSON.stringify(schema).length <= maxChars) {
    return schema
  }
  const nodes: Array<{ node: Record<string, unknown>; depth: number; len: number }> = []
  const visit = (node: unknown, depth: number): void => {
    if (!node || typeof node !== 'object') return
    if (Array.isArray(node)) {
      node.forEach((child) => visit(child, depth))
      return
    }
    const rec = node as Record<string, unknown>
    if (depth > 0 && typeof rec.description === 'string') {
      nodes.push({ node: rec, depth, len: rec.description.length })
    }
    for (const key of ['properties', 'items', 'additionalProperties', 'anyOf', 'oneOf', 'allOf']) {
      const child = rec[key]
      if (!child || typeof child !== 'object') continue
      if (key === 'properties' && !Array.isArray(child)) {
        Object.values(child).forEach((prop) => visit(prop, depth + 1))
      } else if (Array.isArray(child)) {
        child.forEach((entry) => visit(entry, depth + 1))
      } else {
        visit(child, depth + 1)
      }
    }
  }

  visit(schema, 0)
  nodes.sort((a, b) => b.len - a.len)

  for (const item of nodes) {
    if (JSON.stringify(schema).length <= maxChars) break
    const desc = String(item.node.description || '')
    const exampleMatch = desc.match(/\se\.g\.\s.+$/)
    const withoutExample = desc.replace(/\se\.g\.\s.+$/, '')
    const firstSentence = splitSentences(withoutExample)[0] || ''
    item.node.description = `${firstSentence}${exampleMatch ? exampleMatch[0] : ''}`.trim()
  }

  for (const item of nodes) {
    if (JSON.stringify(schema).length <= maxChars) break
    delete item.node.description
  }

  return schema
}

function extractInlineExample(raw: unknown): string | null {
  const list = Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]
  for (const candidate of list) {
    if (candidate == null || typeof candidate === 'object') continue
    const str = String(candidate).replace(/\s+/g, ' ').trim()
    if (!str) continue
    return str.length > MCP_INLINE_EXAMPLE_MAX_CHARS
      ? `${str.slice(0, MCP_INLINE_EXAMPLE_MAX_CHARS - 1)}…`
      : str
  }
  return null
}

function splitSentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+(?=[A-Z(])/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function compressDescription(description: string, maxChars: number): string {
  if (!description || typeof description !== 'string') return ''
  if (!maxChars || maxChars <= 0) return description
  let out = description.split(/\n\s*\n/)[0].split(/\n\s*[-*]\s/)[0].trim()
  const sentenceMatch = out.match(/^(.+?[.!?])\s+[A-Z]/)
  if (sentenceMatch) out = sentenceMatch[1]
  if (out.length > maxChars) out = `${out.slice(0, maxChars - 1).trim()}…`
  return out
}

function compressParamDescription(
  description: string,
  maxChars: number,
  inlineExample: string | null
): string {
  if (!description) return inlineExample ? `e.g. ${inlineExample}` : ''
  if (!maxChars || maxChars <= 0) return description
  const sentences = splitSentences(description.split(/\n\s*\n/)[0].trim())
  if (sentences.length === 0) return ''
  const exampleSuffix = inlineExample ? ` e.g. ${inlineExample}` : ''
  const limit = Math.max(0, maxChars - exampleSuffix.length)
  let lead = sentences[0]
  if (lead.length > limit) {
    lead = `${lead.slice(0, Math.max(0, limit - 1)).trim()}…`
  }
  return `${lead}${exampleSuffix}`
}

function prepareOpenAITools(tools: readonly ProviderToolDefinition[]) {
  if (tools.length === 0) {
    return { openAiTools: [], nameMap: null as ToolNameMap | null, knownNames: new Set<string>() }
  }
  const nameMap = buildToolNameMap(tools)
  const knownNames = new Set(tools.map((t) => t.name))
  const openAiTools = tools.map((tool) => ({
    type: 'function' as const,
    function: {
      name: nameMap.toShort.get(tool.name) ?? tool.name,
      description: compressDescription(tool.description || tool.name, MCP_DESCRIPTION_MAX_CHARS),
      parameters: coerceToolSchema(tool.parameters || { type: 'object', properties: {} })
    }
  }))
  return { openAiTools, nameMap, knownNames }
}

function prepareResponsesTools(tools: readonly ProviderToolDefinition[]) {
  if (tools.length === 0) {
    return { mappedTools: [], nameMap: null as ToolNameMap | null, knownNames: new Set<string>() }
  }
  const nameMap = buildToolNameMap(tools)
  const knownNames = new Set(tools.map((t) => t.name))
  const mappedTools = tools.map((tool) => ({
    type: 'function' as const,
    name: nameMap.toShort.get(tool.name) ?? tool.name,
    description: compressDescription(tool.description || tool.name, MCP_DESCRIPTION_MAX_CHARS),
    parameters: coerceToolSchema(tool.parameters || { type: 'object', properties: {} }),
    strict: false
  }))
  return { mappedTools, nameMap, knownNames }
}

function extractCustomApiTestResponse(res: unknown): string | null {
  const extracted = extractCustomApiContent(res)
  if (extracted != null) {
    const cleaned = stripReasoningTags(extracted)
    return cleaned || 'OK'
  }
  return isValidCustomApiEnvelope(res) ? 'OK' : null
}

function stripReasoningTags(text: string): string {
  if (!text) return ''
  return text
    .replace(/<thinking>[\s\S]*?<\/thinking>/g, '')
    .replace(/<think>[\s\S]*?<\/think>/g, '')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/g, '')
    .replace(/<(?:thinking|think|reasoning)>[\s\S]*$/, '')
    .trim()
    .replace(/^(?:\s*<\/?transcript\s*>)+/i, '')
    .replace(/(?:<\/?transcript\s*>\s*)+$/i, '')
    .trim()
}

function buildCapabilityContext(
  config: ProviderRuntimeConfig,
  model: string
): VisionCapabilityContext {
  const openRouterMeta =
    config.provider === 'openrouter' ? getOpenRouterModelMetadata(model) : null
  return {
    learned: config.learnedTextOnlyModels ?? null,
    acceptsImages: config.acceptsImages,
    openRouterModalities:
      config.openRouterInputModalities !== undefined
        ? config.openRouterInputModalities
        : openRouterMeta?.inputModalities ?? null
  }
}

function resolveModel(config: ProviderRuntimeConfig): string {
  const trimmed = typeof config.model === 'string' ? config.model.trim() : ''
  return trimmed || getDefaultLanguageModel(config.provider)
}

function isCustomProvider(provider: string): boolean {
  return provider === 'custom'
}

function requireCustomBaseUrl(baseUrl: string | undefined): string {
  const cleaned = typeof baseUrl === 'string' ? baseUrl.trim().replace(/\/+$/, '') : ''
  if (!cleaned) {
    throw new ProviderRequestError('Base URL is required for custom API')
  }
  let parsed: URL
  try {
    parsed = new URL(cleaned)
  } catch {
    throw new ProviderRequestError('Invalid Base URL: must start with http:// or https://')
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ProviderRequestError('Invalid Base URL: must start with http:// or https://')
  }
  return cleaned
}

function buildBearerHeaders(apiKey: string): Record<string, string> {
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    Authorization: `Bearer ${apiKey}`
  }
}

function buildCustomHeaders(apiKey: string): Record<string, string> {
  const trimmed = typeof apiKey === 'string' ? apiKey.trim() : ''
  return {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(trimmed ? { Authorization: `Bearer ${trimmed}` } : {})
  }
}

function outputTruncatedError(providerName: string, model: string): ProviderRequestError {
  const modelSuffix = model ? ` (${model})` : ''
  return new ProviderRequestError(
    `${providerName}${modelSuffix} stopped before finishing the summary: it reached the most this model can write in one reply. Try a different model.`
  )
}

async function postJsonOrStream(options: {
  fetchImpl: FetchLike
  url: string
  headers: Record<string, string>
  body: Record<string, unknown>
  timeoutMs: number
  callerSignal?: AbortSignal
  onTextDelta?: (delta: string) => void
  streamBody?: boolean
  assembleSse: (response: Response, onTextDelta: (delta: string) => void) => Promise<unknown>
  fallbackText?: (data: unknown) => string | null
}): Promise<unknown> {
  const {
    fetchImpl,
    url,
    headers,
    body,
    timeoutMs,
    callerSignal,
    onTextDelta,
    streamBody = true,
    assembleSse,
    fallbackText
  } = options

  const outgoingBody = onTextDelta && streamBody ? { ...body, stream: true } : body
  const response = await executeFetch(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(outgoingBody)
    },
    timeoutMs,
    callerSignal
  )

  const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
  if (onTextDelta && response.ok && contentType.includes('text/event-stream')) {
    return assembleSse(response, onTextDelta)
  }

  const parsed = await parseCheckedJsonResponse(response)
  if (onTextDelta && fallbackText) {
    const text = fallbackText(parsed)
    if (text) onTextDelta(text)
  }
  return parsed
}

function postOpenAIChatCompletion(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  req: UnifiedRequestParams
): Promise<unknown> {
  return postJsonOrStream({
    fetchImpl,
    url,
    headers,
    body,
    timeoutMs: req.timeoutMs,
    callerSignal: req.signal,
    onTextDelta: req.onTextDelta,
    assembleSse: assembleOpenAIChatSse,
    fallbackText: extractOpenAIChatFallbackText
  })
}

function postOpenAIResponses(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  req: UnifiedRequestParams
): Promise<unknown> {
  return postJsonOrStream({
    fetchImpl,
    url,
    headers,
    body,
    timeoutMs: req.timeoutMs,
    callerSignal: req.signal,
    onTextDelta: req.onTextDelta,
    assembleSse: assembleOpenAIResponsesSse,
    fallbackText: extractOpenAIResponsesFallbackText
  })
}

export async function readSseStream(
  response: Response,
  onEvent: (data: string, eventType: string | null) => void
): Promise<void> {
  let eventType: string | null = null
  let dataLines: string[] = []

  const flushEvent = (): void => {
    if (dataLines.length === 0) {
      eventType = null
      return
    }
    const payload = dataLines.join('\n')
    const currentType = eventType
    eventType = null
    dataLines = []
    onEvent(payload, currentType)
  }

  const processLine = (rawLine: string): void => {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (line === '') {
      flushEvent()
      return
    }
    if (line.startsWith(':')) return
    if (line.startsWith('event:')) {
      eventType = line.slice(6).trim()
      return
    }
    if (line.startsWith('data:')) {
      const value = line.slice(5)
      dataLines.push(value.startsWith(' ') ? value.slice(1) : value)
    }
  }

  if (!response.body) {
    const rawText = await readResponseText(response)
    for (const line of rawText.split('\n')) {
      processLine(line)
    }
    flushEvent()
    return
  }

  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8')
  let buffer = ''

  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      let nl = buffer.indexOf('\n')
      while (nl >= 0) {
        processLine(buffer.slice(0, nl))
        buffer = buffer.slice(nl + 1)
        nl = buffer.indexOf('\n')
      }
    }
    buffer += decoder.decode()
    if (buffer.length > 0) {
      for (const line of buffer.split('\n')) {
        processLine(line)
      }
    }
    flushEvent()
  } finally {
    try {
      reader.releaseLock()
    } catch {
      // Ignore already released readers.
    }
  }
}

export async function assembleOpenAIChatSse(
  response: Response,
  onTextDelta: (delta: string) => void
): Promise<unknown> {
  interface StreamToolCall {
    id?: string
    type?: string
    function: { name: string; arguments: string }
  }

  let content = ''
  let reasoning = ''
  let finishReason: string | null = null
  const toolCalls: StreamToolCall[] = []

  await readSseStream(response, (data) => {
    if (data === '[DONE]') return
    const parsed = safeJsonParse(data)
    if (!isRecord(parsed)) return
    if (parsed.error) {
      throw new ProviderRequestError(
        extractErrorMessage(parsed, data) || JSON.stringify(parsed.error),
        { status: response.status, bodyText: data }
      )
    }
    const choices = Array.isArray(parsed.choices) ? parsed.choices : []
    const choice = isRecord(choices[0]) ? choices[0] : null
    if (!choice) return
    if (typeof choice.finish_reason === 'string') {
      finishReason = choice.finish_reason
    }
    const delta = isRecord(choice.delta) ? choice.delta : null
    if (!delta) return

    const chunkText = flattenMistralContent(delta.content)
    if (typeof chunkText === 'string' && chunkText.length > 0) {
      content += chunkText
      onTextDelta(chunkText)
    }
    const chunkReasoning = delta.reasoning_content ?? delta.reasoning
    if (typeof chunkReasoning === 'string' && chunkReasoning.length > 0) {
      reasoning += chunkReasoning
    }
    if (Array.isArray(delta.tool_calls)) {
      for (const entry of delta.tool_calls) {
        if (!isRecord(entry)) continue
        const idx = typeof entry.index === 'number' && entry.index >= 0 ? entry.index : toolCalls.length
        const existing =
          toolCalls[idx] ?? (toolCalls[idx] = { function: { name: '', arguments: '' } })
        if (typeof entry.id === 'string') existing.id = entry.id
        if (typeof entry.type === 'string') existing.type = entry.type
        if (isRecord(entry.function)) {
          if (typeof entry.function.name === 'string') {
            existing.function.name += entry.function.name
          }
          if (typeof entry.function.arguments === 'string') {
            existing.function.arguments += entry.function.arguments
          }
        }
      }
    }
  })

  const assembledToolCalls = toolCalls.filter(Boolean)
  return {
    choices: [
      {
        message: {
          role: 'assistant',
          content: assembledToolCalls.length > 0 ? content || null : content,
          ...(assembledToolCalls.length > 0 ? { tool_calls: assembledToolCalls } : {}),
          ...(reasoning ? { reasoning_content: reasoning } : {})
        },
        finish_reason: finishReason
      }
    ]
  }
}

async function assembleOpenAIResponsesSse(
  response: Response,
  onTextDelta: (delta: string) => void
): Promise<unknown> {
  let outputText = ''
  let completedResponse: Record<string, unknown> | null = null
  const items: Array<Record<string, unknown>> = []

  await readSseStream(response, (data, eventType) => {
    if (data === '[DONE]') return
    const parsed = safeJsonParse(data)
    if (!isRecord(parsed)) return
    const kind = typeof parsed.type === 'string' ? parsed.type : eventType ?? ''
    if (kind === 'error' || parsed.error) {
      throw new ProviderRequestError(
        extractErrorMessage(parsed, data) || 'OpenAI streaming error',
        { status: response.status, bodyText: data }
      )
    }
    if (kind === 'response.output_text.delta' && typeof parsed.delta === 'string' && parsed.delta) {
      outputText += parsed.delta
      onTextDelta(parsed.delta)
      return
    }
    if (
      (kind === 'response.completed' ||
        kind === 'response.incomplete' ||
        kind === 'response.failed') &&
      isRecord(parsed.response)
    ) {
      completedResponse = parsed.response
      return
    }
    if (kind === 'response.output_item.done' && isRecord(parsed.item)) {
      items.push(parsed.item)
    }
  })

  return completedResponse ?? { status: 'completed', output: items, output_text: outputText }
}

async function assembleAnthropicSse(
  response: Response,
  onTextDelta: (delta: string) => void
): Promise<unknown> {
  const blocks: Array<Record<string, unknown> & { _partialJson?: string }> = []
  let stopReason = 'end_turn'

  await readSseStream(response, (data, eventType) => {
    const parsed = safeJsonParse(data)
    if (!isRecord(parsed)) return
    const kind = typeof parsed.type === 'string' ? parsed.type : eventType ?? ''
    if (kind === 'error' || parsed.error) {
      throw new ProviderRequestError(
        extractErrorMessage(parsed, data) || 'Anthropic streaming error',
        { status: response.status, bodyText: data }
      )
    }
    if (kind === 'content_block_start' && isRecord(parsed.content_block)) {
      const idx = typeof parsed.index === 'number' ? parsed.index : blocks.length
      const block = { ...parsed.content_block } as Record<string, unknown> & {
        _partialJson?: string
      }
      if (block.type === 'tool_use') {
        block._partialJson = ''
      } else if (block.type === 'text' && typeof block.text === 'string' && block.text) {
        onTextDelta(block.text)
      }
      blocks[idx] = block
      return
    }
    if (kind === 'content_block_delta' && isRecord(parsed.delta)) {
      const idx = typeof parsed.index === 'number' ? parsed.index : Math.max(0, blocks.length - 1)
      const block = blocks[idx] ?? (blocks[idx] = { type: 'text', text: '' })
      if (parsed.delta.type === 'text_delta' && typeof parsed.delta.text === 'string') {
        block.text = `${typeof block.text === 'string' ? block.text : ''}${parsed.delta.text}`
        if (parsed.delta.text) onTextDelta(parsed.delta.text)
      } else if (
        parsed.delta.type === 'input_json_delta' &&
        typeof parsed.delta.partial_json === 'string'
      ) {
        block._partialJson = `${block._partialJson ?? ''}${parsed.delta.partial_json}`
      }
      return
    }
    if (kind === 'content_block_stop') {
      const idx = typeof parsed.index === 'number' ? parsed.index : Math.max(0, blocks.length - 1)
      const block = blocks[idx]
      if (block && block.type === 'tool_use' && block._partialJson) {
        const input = safeJsonParse(block._partialJson)
        if (isRecord(input)) block.input = input
        delete block._partialJson
      }
      return
    }
    if (kind === 'message_delta' && isRecord(parsed.delta)) {
      if (typeof parsed.delta.stop_reason === 'string') {
        stopReason = parsed.delta.stop_reason
      }
    }
  })

  return { content: blocks.filter(Boolean), stop_reason: stopReason }
}

async function assembleGeminiSse(
  response: Response,
  onTextDelta: (delta: string) => void
): Promise<unknown> {
  const parts: Array<Record<string, unknown>> = []
  let finishReason: string | undefined
  let promptFeedback: Record<string, unknown> | undefined

  await readSseStream(response, (data) => {
    if (data === '[DONE]') return
    const parsed = safeJsonParse(data)
    if (!isRecord(parsed)) return
    if (parsed.error) {
      throw new ProviderRequestError(
        extractErrorMessage(parsed, data) || JSON.stringify(parsed.error),
        { status: response.status, bodyText: data }
      )
    }
    if (isRecord(parsed.promptFeedback)) {
      promptFeedback = parsed.promptFeedback
    }
    const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : []
    const first = isRecord(candidates[0]) ? candidates[0] : null
    if (!first) return
    if (typeof first.finishReason === 'string') {
      finishReason = first.finishReason
    }
    const content = isRecord(first.content) ? first.content : null
    const chunkParts = content && Array.isArray(content.parts) ? content.parts : []
    for (const part of chunkParts) {
      if (!isRecord(part)) continue
      parts.push(part)
      if (part.thought !== true && typeof part.text === 'string' && part.text) {
        onTextDelta(part.text)
      }
    }
  })

  return {
    candidates: [{ content: { parts }, ...(finishReason ? { finishReason } : {}) }],
    ...(promptFeedback ? { promptFeedback } : {})
  }
}

function extractOpenAIChatFallbackText(data: unknown): string | null {
  if (!isRecord(data) || !Array.isArray(data.choices) || !isRecord(data.choices[0])) return null
  const message = isRecord(data.choices[0].message) ? data.choices[0].message : null
  if (!message) return null
  if (Array.isArray(message.tool_calls) && message.tool_calls.length > 0) return null
  const flat = flattenMistralContent(message.content)
  return typeof flat === 'string' && flat.length > 0 ? flat : null
}

function extractOpenAIResponsesFallbackText(data: unknown): string | null {
  if (!isRecord(data)) return null
  const output = Array.isArray(data.output) ? data.output : []
  if (output.some((item) => isRecord(item) && item.type === 'function_call')) return null
  if (typeof data.output_text === 'string' && data.output_text.length > 0) return data.output_text
  const texts: string[] = []
  for (const item of output) {
    if (!isRecord(item) || item.type !== 'message' || !Array.isArray(item.content)) continue
    for (const block of item.content) {
      if (isRecord(block) && block.type === 'output_text' && typeof block.text === 'string') {
        texts.push(block.text)
      }
    }
  }
  const combined = texts.join('')
  return combined.length > 0 ? combined : null
}

function extractAnthropicFallbackText(data: unknown): string | null {
  if (!isRecord(data) || !Array.isArray(data.content)) return null
  if (data.content.some((b) => isRecord(b) && b.type === 'tool_use')) return null
  const text = data.content
    .filter((b): b is Record<string, unknown> => isRecord(b) && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text as string)
    .join('')
  return text.length > 0 ? text : null
}

function extractGeminiFallbackText(data: unknown): string | null {
  if (!isRecord(data) || !Array.isArray(data.candidates) || !isRecord(data.candidates[0])) return null
  const content = isRecord(data.candidates[0].content) ? data.candidates[0].content : null
  const parts = content && Array.isArray(content.parts) ? content.parts : []
  if (parts.some((p) => isRecord(p) && isRecord(p.functionCall))) return null
  const text = parts
    .filter((p): p is Record<string, unknown> => isRecord(p) && p.thought !== true && typeof p.text === 'string')
    .map((p) => p.text as string)
    .join('')
  return text.length > 0 ? text : null
}

async function parseCheckedJsonResponse(response: Response): Promise<unknown> {
  const rawText = await readResponseText(response)
  const parsed = safeJsonParse(rawText)

  if (response.status === 429) {
    const errMsg = extractErrorMessage(parsed, rawText) || `Quota exhausted (HTTP 429).`
    throw new ProviderQuotaError(errMsg, { status: 429, bodyText: rawText })
  }

  if (!response.ok) {
    const errMsg =
      extractErrorMessage(parsed, rawText) || `Provider returned HTTP ${response.status}.`
    throw new ProviderRequestError(errMsg, { status: response.status, bodyText: rawText })
  }

  if (isRecord(parsed) && parsed.error) {
    const errMsg =
      extractErrorMessage(parsed, rawText) || JSON.stringify(parsed.error)
    throw new ProviderRequestError(errMsg, { status: response.status, bodyText: rawText })
  }

  if (parsed === null) {
    throw new ProviderRequestError('Provider response was not valid JSON.', {
      status: response.status,
      bodyText: rawText
    })
  }

  return parsed
}

async function postJson(
  fetchImpl: FetchLike,
  url: string,
  headers: Record<string, string>,
  body: Record<string, unknown>,
  timeoutMs: number,
  callerSignal?: AbortSignal
): Promise<unknown> {
  const response = await executeFetch(
    fetchImpl,
    url,
    {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    },
    timeoutMs,
    callerSignal
  )

  return parseCheckedJsonResponse(response)
}

async function executeFetch(
  fetchImpl: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  callerSignal?: AbortSignal,
  timeoutMessage?: string
): Promise<Response> {
  const controller = new AbortController()
  let timedOut = false
  const timer =
    timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true
          controller.abort()
        }, timeoutMs)
      : null

  const onCallerAbort = (): void => controller.abort()
  if (callerSignal) {
    if (callerSignal.aborted) controller.abort()
    else callerSignal.addEventListener('abort', onCallerAbort, { once: true })
  }

  try {
    return await fetchImpl(url, {
      ...init,
      signal: controller.signal
    })
  } catch (error) {
    if (timedOut) {
      throw new ProviderRequestError(timeoutMessage || 'Request timed out', {
        isNetworkError: true
      })
    }
    const msg = error instanceof Error ? error.message : String(error ?? 'Network request failed')
    throw new ProviderRequestError(msg, { isNetworkError: true })
  } finally {
    if (timer !== null) clearTimeout(timer)
    if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort)
  }
}

async function readResponseText(response: Response): Promise<string> {
  try {
    return await response.text()
  } catch {
    return ''
  }
}

function safeJsonParse(raw: string): unknown {
  if (!raw.trim()) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function extractErrorMessage(parsed: unknown, rawText: string): string {
  if (isRecord(parsed)) {
    if (isRecord(parsed.error) && typeof parsed.error.message === 'string') {
      return parsed.error.message
    }
    if (typeof parsed.error === 'string') {
      return parsed.error
    }
    if (typeof parsed.message === 'string') {
      return parsed.message
    }
  }
  return rawText.slice(0, 300).trim()
}

function defaultFetch(url: string, init: RequestInit): Promise<Response> {
  return globalThis.fetch(url, init)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
