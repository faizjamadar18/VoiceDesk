/**
 * Groq-backed planner client using the OpenAI-compatible tool calling API.
 *
 * Ported from apps/api/app/groq.py. The client talks to Groq over the global
 * `fetch`; tests inject a fake fetch seam so no request leaves the process.
 */

import {
  getDefaultLanguageModel,
  modelAcceptsImages,
  type AgentMemoryContext,
  type CustomApiFormat,
  type LanguageModelProviderId,
  type VisionCapabilityContext
} from '../../shared/types'
import {
  assembleOpenAIChatSse,
  chooseProviderTools,
  completeProviderText,
  getOpenRouterModelMetadata,
  isImageRejectionError,
  ProviderRequestError,
  type ProviderRuntimeConfig
} from '../language-providers'
import { currentTimezone } from '../scheduling/timezone'
import type {
  AssistantTurnImage,
  ChatTurn,
  LlmClient,
  LlmReply,
  ToolCall,
  ToolSpec
} from './types'

export const DEFAULT_GROQ_BASE_URL = 'https://api.groq.com/openai/v1'
export const DEFAULT_GROQ_MODEL = 'qwen/qwen3.8-27b'
export const GROQ_FALLBACK_MODELS = [
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b'
] as const
export const GROQ_TIMEOUT_SECONDS = 15.0

/** Most selection text sent to the model; the HTTP route caps it earlier. */
export const MAX_EMBEDDED_SELECTION_CHARS = 100_000

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

export class GroqError extends Error {
  readonly status?: number

  constructor(message: string, options: { status?: number } = {}) {
    super(message)
    this.name = 'GroqError'
    this.status = options.status
  }
}

export class GroqQuotaError extends GroqError {
  constructor(message: string, options: { status?: number } = {}) {
    super(message, options)
    this.name = 'GroqQuotaError'
  }
}

/** The request body was too large for the provider (HTTP 413). */
export class GroqRequestTooLargeError extends GroqError {
  constructor(message: string, options: { status?: number } = {}) {
    super(message, options)
    this.name = 'GroqRequestTooLargeError'
  }
}

export interface GroqClientOptions {
  fetch?: FetchLike
  baseUrl?: string
  model?: string
  clock?: () => Date
  getMemoryContext?: () => AgentMemoryContext | null
  getTimezone?: () => string
  getActiveNotificationContext?: () => string | null
}

type ChatMessageContent =
  | string
  | Array<
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string; detail?: string } }
    >

interface ChatMessage {
  role: string
  content: ChatMessageContent
}

interface FunctionTool {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: ToolSpec['parameters']
  }
}

interface ChatBody {
  model: string
  messages: ChatMessage[]
  tools?: FunctionTool[]
  tool_choice?: 'auto' | 'required'
  temperature: number
  max_tokens?: number
  stream?: boolean
}

export class GroqClient implements LlmClient {
  readonly baseUrl: string
  readonly model: string
  private readonly apiKey: string
  private readonly fetchImpl: FetchLike
  private readonly clock: () => Date
  private readonly getMemoryContext?: () => AgentMemoryContext | null
  private readonly getTimezone?: () => string
  private readonly getActiveNotificationContext?: () => string | null

  constructor(apiKey: string, options: GroqClientOptions = {}) {
    this.apiKey = apiKey
    this.fetchImpl =
      options.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.baseUrl = (options.baseUrl ?? DEFAULT_GROQ_BASE_URL).replace(/\/+$/, '')
    this.model = options.model ?? DEFAULT_GROQ_MODEL
    this.clock = options.clock ?? (() => new Date())
    this.getMemoryContext = options.getMemoryContext
    this.getTimezone = options.getTimezone
    this.getActiveNotificationContext = options.getActiveNotificationContext
  }

  static fromEnv(
    options: {
      fetch?: FetchLike
      getMemoryContext?: () => AgentMemoryContext | null
      getTimezone?: () => string
      getActiveNotificationContext?: () => string | null
    } = {}
  ): GroqClient {
    return new GroqClient(apiKeyFromEnv(), {
      fetch: options.fetch,
      baseUrl: baseUrlFromEnv(),
      model: process.env.KESTREL_GROQ_MODEL || DEFAULT_GROQ_MODEL,
      getMemoryContext: options.getMemoryContext,
      getTimezone: options.getTimezone,
      getActiveNotificationContext: options.getActiveNotificationContext
    })
  }

  async choose(
    transcript: string,
    specs: ToolSpec[],
    history: ChatTurn[] = [],
    selectedText?: string | null,
    activeNotificationContext?: string | null,
    images?: readonly AssistantTurnImage[] | null,
    requireTool = false,
    onTextDelta?: (delta: string) => void
  ): Promise<LlmReply> {
    return this.chooseWithMemory(
      transcript,
      specs,
      history,
      selectedText,
      undefined,
      activeNotificationContext,
      undefined,
      images,
      requireTool,
      onTextDelta
    )
  }

  /**
   * Raw completion with no tools and no history: the category-router call.
   * Same endpoint, headers, and model as `choose`.
   */
  async complete(
    prompt: string,
    options: {
      system?: string
      maxTokens?: number
      temperature?: number
    } = {}
  ): Promise<string> {
    const messages: ChatMessage[] = []
    if (options.system !== undefined) {
      messages.push({ role: 'system', content: options.system })
    }
    messages.push({ role: 'user', content: prompt })

    const response = await this.post(
      `${this.baseUrl}/chat/completions`,
      {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json'
      },
      {
        model: this.model,
        messages,
        temperature: options.temperature ?? 0,
        max_tokens: options.maxTokens ?? 96
      }
    )
    const data = await this.parseResponseJson(response, 'Groq router failed')
    return contentFromResponse(data) ?? ''
  }

  async chooseWithMemory(
    transcript: string,
    specs: ToolSpec[],
    history: ChatTurn[] = [],
    selectedText?: string | null,
    fallbackMemoryGetter?: () => AgentMemoryContext | null,
    activeNotificationContext?: string | null,
    timezoneOverride?: string | null,
    images?: readonly AssistantTurnImage[] | null,
    requireTool = false,
    onTextDelta?: (delta: string) => void
  ): Promise<LlmReply> {
    const url = `${this.baseUrl}/chat/completions`
    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json'
    }

    let remaining = [...specs]
    let sendImages =
      images && images.length > 0 && modelAcceptsImages('groq', this.model)
        ? images
        : undefined
    let response: Response | undefined
    let elapsedMs = 0
    let systemSuffix: string | null = null
    let requireToolCall = requireTool
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const body = this.buildBody(
        transcript,
        remaining,
        history,
        selectedText,
        fallbackMemoryGetter,
        activeNotificationContext,
        timezoneOverride,
        sendImages,
        systemSuffix,
        requireToolCall
      )
      if (onTextDelta) {
        body.stream = true
      }
      const startedAt = this.clock().getTime()
      response = await this.post(url, headers, body)
      elapsedMs = this.clock().getTime() - startedAt
      if (response.status === 400 && attempt < 2) {
        const failure = await providerErrorBody(response)
        if (isToolUseFailure(failure.code, failure.message)) {
          // Groq's model produced a malformed tool call. That is transient and
          // says nothing about the schema: retry the same tools instead of
          // dropping the one the model was trying to use.
          console.warn(
            'Groq failed to generate a valid tool call; retrying the same request.'
          )
          systemSuffix =
            'Retry: use exactly one of the provided tool names with valid ' +
            'JSON arguments. Do not invent a tool name.'
          // The user asked for an action; a second text-only answer would be a
          // silent failure. Force a real tool call on the retry.
          requireToolCall = true
          continue
        }
        if (sendImages && isImageRejectionError(failure.message)) {
          sendImages = undefined
          continue
        }
        const dropped = offendingTool(failure.message, remaining)
        if (dropped !== null) {
          console.warn(
            `Groq rejected the schema for tool ${JSON.stringify(dropped)}; retrying without it.`
          )
          remaining = remaining.filter((spec) => spec.name !== dropped)
          continue
        }
      }
      break
    }

    if (response === undefined) {
      throw new GroqError('Groq planner request failed (no response).')
    }

    const data = await this.parseResponseJson(response, 'Groq planner failed', onTextDelta)

    const usage = usageFrom(data)
    console.info(
      `[groq] ${this.model} prompt=${usage.prompt} completion=${usage.completion} in ${elapsedMs}ms`
    )

    return replyFromResponse(data)
  }

  /**
   * Perform a live connection check against Groq chat completions.
   * Throws `GroqQuotaError` on HTTP 429 and `GroqError` on auth/HTTP/network failures.
   */
  async testConnection(): Promise<string> {
    const url = `${this.baseUrl}/chat/completions`
    const headers = {
      Authorization: `Bearer ${this.apiKey}`,
      'Content-Type': 'application/json'
    }
    const body: ChatBody = {
      model: this.model,
      messages: [
        {
          role: 'system',
          content:
            'You are a test assistant. Respond with only "OK" to confirm the connection is working.'
        },
        {
          role: 'user',
          content: 'Please confirm the connection is working by responding with "OK".'
        }
      ],
      max_tokens: 10,
      temperature: 0.7
    }

    const response = await this.post(url, headers, body, 'connection')
    const data = await this.parseResponseJson(response, 'Groq connection test failed')

    if (choicesFrom(data) === null) {
      throw new GroqError('Groq response did not include any choices.')
    }

    return contentFromResponse(data) ?? ''
  }

  private async parseResponseJson(
    response: Response,
    errorPrefix: string,
    onTextDelta?: (delta: string) => void
  ): Promise<unknown> {
    if (response.status === 429) {
      throw new GroqQuotaError(
        `Groq quota exhausted for ${this.model} (HTTP 429).`,
        { status: 429 }
      )
    }

    if (response.status === 413) {
      throw new GroqRequestTooLargeError(
        `${errorPrefix}: the request was too large for ${this.model} (HTTP 413).`,
        { status: 413 }
      )
    }

    if (response.status >= 400) {
      throw new GroqError(
        `${errorPrefix} with HTTP ${response.status}: ${await errorSnippet(response)}`,
        { status: response.status }
      )
    }

    const contentType = response.headers.get('content-type')?.toLowerCase() ?? ''
    if (onTextDelta && contentType.includes('text/event-stream')) {
      try {
        return await assembleOpenAIChatSse(response, onTextDelta)
      } catch (error) {
        if (error instanceof GroqError) throw error
        const message =
          error instanceof Error ? error.message : 'Groq stream failed'
        throw new GroqError(message, { status: response.status })
      }
    }

    let data: unknown
    try {
      data = await response.json()
    } catch {
      throw new GroqError('Groq response was not valid JSON.')
    }
    if (onTextDelta) {
      const reply = replyFromResponse(data)
      if (reply.calls.length === 0 && reply.content) {
        onTextDelta(reply.content)
      }
    }
    return data
  }

  private buildBody(
    transcript: string,
    specs: ToolSpec[],
    history: ChatTurn[],
    selectedText?: string | null,
    fallbackMemoryGetter?: () => AgentMemoryContext | null,
    activeNotificationContext?: string | null,
    timezoneOverride?: string | null,
    images?: readonly AssistantTurnImage[] | null,
    systemSuffix?: string | null,
    requireToolCall = false
  ): ChatBody {
    const tools: FunctionTool[] = specs.map((spec) => ({
      type: 'function',
      function: {
        name: spec.name,
        description: spec.description,
        parameters: spec.parameters
      }
    }))
    const memoryContext = readMemoryContextSafely(
      this.getMemoryContext ?? fallbackMemoryGetter
    )
    const resolvedTimezone =
      (typeof timezoneOverride === 'string' && timezoneOverride.trim()) ||
      readTimezoneSafely(this.getTimezone)
    const resolvedNotificationContext =
      activeNotificationContext ??
      readNotificationContextSafely(this.getActiveNotificationContext)
    const userPrompt = buildAssistantUserPrompt(transcript, selectedText)
    const userContent: ChatMessageContent =
      images && images.length > 0
        ? [
            { type: 'text', text: userPrompt },
            ...images.map((img) => ({
              type: 'image_url' as const,
              image_url: {
                url: `data:${img.mimeType};base64,${img.imageBase64}`,
                detail: 'high'
              }
            }))
          ]
        : userPrompt
    return {
      model: this.model,
      messages: [
        {
          role: 'system',
          content:
            buildAssistantSystemPrompt(this.clock, memoryContext, {
              timezone: resolvedTimezone,
              activeNotificationContext: resolvedNotificationContext,
              activeCategories: activeCategoriesFromSpecs(specs)
            }) +
            (systemSuffix ? `\n\n${systemSuffix}` : '')
        },
        ...history.map((turn) => ({ role: turn.role, content: turn.content })),
        {
          role: 'user',
          content: userContent
        }
      ],
      tools,
      tool_choice: requireToolCall && tools.length > 0 ? 'required' : 'auto',
      temperature: 0.1
    }
  }

  private async post(
    url: string,
    headers: Record<string, string>,
    body: ChatBody,
    kind: 'planner' | 'connection' = 'planner'
  ): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(GROQ_TIMEOUT_SECONDS * 1000)
      })
    } catch (error) {
      throw new GroqError(
        `Groq ${kind} request failed (${errorName(error)}).`
      )
    }
  }
}

/**
 * Local wall-clock timestamp with an explicit UTC offset, e.g.
 * 2026-11-12T14:32:05+05:30.
 *
 * Built from the date's local fields rather than `toISOString()`, which emits
 * UTC and would lose the local wall clock.
 */
export function formatLocalTimestamp(date: Date): string {
  const pad = (value: number, width = 2): string =>
    String(value).padStart(width, '0')

  // `getTimezoneOffset()` returns the minutes to ADD to local time to reach
  // UTC, so a zone ahead of UTC (e.g. +05:30) yields a negative value. Flip
  // the sign to render the conventional local offset.
  const offsetMinutes = date.getTimezoneOffset()
  const sign = offsetMinutes <= 0 ? '+' : '-'
  const absoluteOffset = Math.abs(offsetMinutes)
  const offset = `${sign}${pad(Math.floor(absoluteOffset / 60))}:${pad(
    absoluteOffset % 60
  )}`

  const datePart =
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-` +
    `${pad(date.getDate())}`
  const timePart =
    `${pad(date.getHours())}:${pad(date.getMinutes())}:` +
    `${pad(date.getSeconds())}`

  return `${datePart}T${timePart}${offset}`
}

/** Safely invoke a dynamic memory context getter without throwing into callers. */
export function readMemoryContextSafely(
  getMemoryContext?: () => AgentMemoryContext | null
): AgentMemoryContext | null {
  if (!getMemoryContext) return null
  try {
    return getMemoryContext() ?? null
  } catch {
    return null
  }
}

function readTimezoneSafely(getTimezone?: () => string): string | null {
  if (!getTimezone) return null
  try {
    const tz = getTimezone()
    return typeof tz === 'string' && tz.trim() ? tz.trim() : null
  } catch {
    return null
  }
}

function readNotificationContextSafely(
  getActiveNotificationContext?: () => string | null
): string | null {
  if (!getActiveNotificationContext) return null
  try {
    return getActiveNotificationContext() ?? null
  } catch {
    return null
  }
}

function formatLocalTimeForPrompt(now: Date, timeZone: string): string {
  const formatOptions: Intl.DateTimeFormatOptions = {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short'
  }
  if (timeZone) {
    try {
      return now.toLocaleString('en-US', { ...formatOptions, timeZone })
    } catch {
      // Fall back to system timezone if an invalid zone name is supplied.
    }
  }
  return now.toLocaleString('en-US', formatOptions)
}

export interface AssistantSystemPromptOptions {
  timezone?: string | null
  activeNotificationContext?: string | null
  /**
   * Category IDs offered to the worker call. When omitted, every category is
   * treated as active, which keeps the legacy all-tools prompt byte-identical.
   */
  activeCategories?: ReadonlySet<string>
}

/**
 * Format user identity and markdown agent knowledge for Agent Mode system prompts.
 * Returns an empty string when name and preferencesMd are both empty.
 */
export function buildAssistantMemoryContextBlock(
  memoryContext?: AgentMemoryContext | null
): string {
  if (!memoryContext) return ''
  const firstName =
    typeof memoryContext.firstName === 'string' ? memoryContext.firstName.trim() : ''
  const lastName =
    typeof memoryContext.lastName === 'string' ? memoryContext.lastName.trim() : ''
  const fullName = [firstName, lastName].filter(Boolean).join(' ')
  const preferencesMd =
    typeof memoryContext.preferencesMd === 'string'
      ? memoryContext.preferencesMd.trim()
      : ''

  if (!fullName && !preferencesMd) {
    return ''
  }

  const sections: string[] = []
  const nameLines: string[] = []
  if (fullName) {
    nameLines.push(`User name: ${fullName}`)
  }
  if (firstName) {
    nameLines.push(`User given name: ${firstName}`)
  }
  if (lastName) {
    nameLines.push(`User family name: ${lastName}`)
  }
  if (nameLines.length > 0) {
    sections.push(nameLines.join('\n'))
  }
  if (preferencesMd) {
    sections.push(`Agent knowledge:\n${preferencesMd}`)
  }
  sections.push(
    'Use this user context and preferences naturally when relevant without inventing facts.'
  )
  return sections.join('\n\n')
}

export function buildAssistantSystemPrompt(
  clock: () => Date,
  memoryContext?: AgentMemoryContext | null,
  options?: AssistantSystemPromptOptions
): string {
  const now = clock()
  const tz =
    (typeof options?.timezone === 'string' && options.timezone.trim()) ||
    currentTimezone()
  const localTime = formatLocalTimeForPrompt(now, tz)
  return buildPromptSections(
    now,
    tz,
    localTime,
    memoryContext,
    options
  )
}

const PROMPT_CORE =
  'You are VoiceDesk, an executive voice assistant on Windows. ' +
  'The user interacts with you via voice and your answers are spoken aloud. ' +
  'Answer conversational questions concisely, warmly, and naturally. ' +
  'When the user asks to open an application, search files, check weather, ' +
  'type text, or perform any action, call the corresponding tool. ' +
  "Always call a tool if one fits the user's intent. " +
  'When the user asks to schedule, move, cancel, or check a meeting, ' +
  'or to check, read, send, reply to, or draft an email, ' +
  'and a matching tool is available, call that tool directly. ' +
  'Never ask the user which calendar, mailbox, or app to use. ' +
  'The request comes from speech recognition and a word may be misheard; ' +
  'infer the intended request from the active app and context instead of ' +
  'refusing because a word looks wrong. ' +
  'Use the exact tool names provided; never invent or guess a tool name.'

const PROMPT_EMAIL =
  'For email use only these tools: `gmail_list_emails` to list or ' +
  'check the inbox, setting `unread_only` when the user says unread; ' +
  '`gmail_read_email` to read one email, where the newest email is ' +
  "`position` 1, so 'the second one' means `position` 2; and " +
  '`gmail_send_email`, `gmail_reply_email`, or `gmail_create_draft` to ' +
  'send, reply, or draft. Speech recognition may hear "email" as "male" ' +
  'or "mail"; when Gmail is available and the sentence is about writing ' +
  'to someone, treat it as email. ' +
  'If the user names a person instead of an address, pass that ' +
  'name as the recipient and let the tool look it up; never ' +
  'invent, guess, or complete an email address yourself. ' +
  'For email reply, read, or list searches, pass only identifying ' +
  'keywords (sender, subject, or topic), never the full spoken ' +
  'sentence. ' +
  'When the user does not dictate the text, write the subject and the ' +
  'whole body yourself in a short, natural, professional tone, ' +
  'greeting by name when it is known and signing off with the ' +
  "user's own name only when they use one. Do not add extra sentences or " +
  'a sign-off the user did not ask for. Never invent an email ' +
  'address. If the user refers to an email from an earlier turn, use the ' +
  'list or read tool to find it instead of asking for details the ' +
  'conversation already has. In a follow-up like "reply to her", call ' +
  '`gmail_reply_email` with the sender name as `query` and the dictated ' +
  'text as `message`; do not claim you cannot find the email without ' +
  'searching. ' +
  'Results come back newest first, and only the newest few ' +
  'are shown or spoken.'

const PROMPT_NOTION =
  'When the user asks to find, search, read, summarize, or query pages, ' +
  'notes, or databases in Notion, call the matching Notion tool directly. ' +
  'When the user asks to read, view, or summarize a page or note ' +
  "(e.g., 'summarize my DP notes', 'read the project page'), " +
  'use `notion_read_page` passing the page name. ' +
  'When the user asks to read rows, tables, or a database, ' +
  'use `notion_query_database` passing the database name. ' +
  'When the user asks to search or find pages or databases, ' +
  'use `notion_search`. ' +
  'When the user asks to create a page, use `notion_create_page`. ' +
  'Never invent Notion IDs or ask the user which app to use when a Notion tool fits.'

const PROMPT_SLACK =
  'Use only these Slack tools: `slack_send_message` to send, ' +
  '`slack_schedule_message` to schedule, `slack_read_messages` to read, ' +
  '`slack_open_dm` to open a direct message, and `slack_reminder` to set ' +
  'a reminder. Pass a channel or person name as-is and let the tool ' +
  'resolve it. If asked to send or schedule a message without its content, ask what it should say.'

function buildPromptSections(
  now: Date,
  tz: string,
  localTime: string,
  memoryContext: AgentMemoryContext | null | undefined,
  options: AssistantSystemPromptOptions | undefined
): string {
  // An omitted set means "every category is active", keeping the legacy
  // all-tools prompt unchanged.
  const active = options?.activeCategories
  const includes = (category: string): boolean =>
    active === undefined || active.has(category)

  const parts: string[] = [PROMPT_CORE]
  if (includes('drive')) {
    parts.push('For deletion use drive_delete_file directly with the requested file name. The tool resolves the name.')
  }
  if (includes('calendar')) {
    parts.push('Schedule or book a new meeting: calendar_create_event with title and start. Move an existing meeting: calendar_move_event with its original description and new start. Cancel: calendar_cancel_event. List events only when asked to view the schedule.')
  }
  if (includes('writing')) {
    parts.push('When asked to create a prompt on a given topic, stage it with create_prompt. A topic is sufficient for a general prompt; leave optional details for later edits.')
  }
  if (includes('local_files')) {
    parts.push(
      'To list or show the contents of a folder use list_folder. To find files or folders by name use search_files. To create a folder or directory use create_folder. To create an empty document or file use create_file. Keep the requested name and location.'
    )
  }
  if (includes('information')) {
    parts.push('Choose by what the user wants to know. Weather now or today: call get_weather with the location. Only call current_time for a clock reading or current_date for a calendar date.')
  }
  if (includes('gmail')) {
    parts.push(PROMPT_EMAIL)
  }
  if (includes('notion')) {
    parts.push(PROMPT_NOTION)
  }
  if (includes('slack')) {
    parts.push(PROMPT_SLACK)
  }
  parts.push(
    `Current date and time: ${formatLocalTimestamp(now)} (${tz}). ` +
      'When a tool takes a datetime argument and the user gives a relative time, pass an ' +
      'absolute ISO 8601 datetime with timezone offset such as 2026-11-13T15:00:00+05:30 to the tool. ' +
      'Never pass a date word to a tool.\n' +
      (tz ? `Timezone: ${tz}\n` : '') +
      `Local time: ${localTime}`
  )
  const basePrompt = parts.join(' ')
  const sections: string[] = [basePrompt]
  const memoryBlock = buildAssistantMemoryContextBlock(memoryContext)
  if (memoryBlock) {
    sections.push(memoryBlock)
  }
  const activeNotification =
    typeof options?.activeNotificationContext === 'string'
      ? options.activeNotificationContext.trim()
      : ''
  if (activeNotification) {
    sections.push(activeNotification)
  }
  return sections.join('\n\n')
}

export function buildAssistantUserPrompt(
  transcript: string,
  selectedText?: string | null
): string {
  const selection = selectionBlock(selectedText)
  return selection === null ? transcript : `${selection}\n\n${transcript}`
}

/**
 * The block that hands the model the text the user had highlighted, prepended
 * to the current user turn. Returns null when there is no selection, so the
 * user message is byte-for-byte what it was before selection capture existed.
 */
function selectionBlock(
  selectedText: string | null | undefined
): string | null {
  const text = (selectedText ?? '').trim()
  if (!text) return null
  return (
    'The user has selected the following text in another application. ' +
    'If they ask you to change it (rewrite, rephrase, shorten, translate, ' +
    'fix grammar, make it sound more formal/polite/etc.), call `edit_text` ' +
    'with the complete replacement text. Read the selection as context; ' +
    'never answer about text that is not present.\n' +
    '---\n' +
    text.slice(0, MAX_EMBEDDED_SELECTION_CHARS) +
    '\n---'
  )
}

export function replyFromResponse(data: unknown): LlmReply {
  return {
    calls: toolCallsFromResponse(data),
    content: contentFromResponse(data)
  }
}

/**
 * Token counts for the usage log line. Numbers pass through as their decimal
 * form; anything missing or malformed renders as `?` so a reply still flows.
 */
function usageFrom(data: unknown): { prompt: string; completion: string } {
  const missing = { prompt: '?', completion: '?' }
  if (!isRecord(data)) return missing
  const usage = data.usage
  if (!isRecord(usage)) return missing

  const prompt = usage.prompt_tokens
  const completion = usage.completion_tokens
  return {
    prompt: typeof prompt === 'number' ? String(prompt) : '?',
    completion: typeof completion === 'number' ? String(completion) : '?'
  }
}

export function contentFromResponse(data: unknown): string | null {
  const choices = choicesFrom(data)
  if (choices === null) return null

  const message = messageFrom(choices[0])
  if (message === null) return null

  const content = message.content
  if (typeof content !== 'string') return null
  const stripped = content.trim()
  return stripped || null
}

export function toolCallsFromResponse(data: unknown): ToolCall[] {
  const choices = choicesFrom(data)
  if (choices === null) return []

  const message = messageFrom(choices[0])
  if (message === null) return []

  const rawToolCalls = message.tool_calls
  if (!Array.isArray(rawToolCalls) || rawToolCalls.length === 0) return []

  const calls: ToolCall[] = []
  for (const item of rawToolCalls) {
    if (!isRecord(item)) continue
    const fn = item.function
    if (!isRecord(fn)) continue
    const name = fn.name
    if (typeof name !== 'string' || name.trim() === '') continue

    const argsRaw = fn.arguments ?? '{}'
    let args: Record<string, unknown> = {}
    if (typeof argsRaw === 'string') {
      try {
        args = JSON.parse(argsRaw) as Record<string, unknown>
      } catch {
        args = {}
      }
    } else if (isRecord(argsRaw)) {
      args = argsRaw
    }
    calls.push({ name, arguments: args })
  }
  return calls
}

function choicesFrom(data: unknown): unknown[] | null {
  if (!isRecord(data)) return null
  const choices = data.choices
  if (!Array.isArray(choices) || choices.length === 0) return null
  return choices
}

function messageFrom(choice: unknown): Record<string, unknown> | null {
  if (!isRecord(choice)) return null
  const message = choice.message
  return isRecord(message) ? message : null
}

async function errorSnippet(response: Response): Promise<string> {
  let raw: string
  try {
    raw = await response.clone().text()
  } catch {
    return ''
  }

  try {
    const data: unknown = JSON.parse(raw)
    if (!isRecord(data)) {
      return raw.slice(0, 200)
    }
    const error = data.error
    if (isRecord(error) && 'message' in error) {
      return String(error.message)
    }
    return JSON.stringify(data)
  } catch {
    return raw.slice(0, 200)
  }
}

const TOOL_NAME_PATTERN = /tool[^A-Za-z0-9_-]+([A-Za-z0-9_-]+)/

interface ProviderErrorBody {
  code: string | null
  message: string
}

/** Read a provider error once so both the retry and the caller can use it. */
async function providerErrorBody(response: Response): Promise<ProviderErrorBody> {
  let raw: string
  try {
    raw = await response.clone().text()
  } catch {
    return { code: null, message: '' }
  }
  try {
    const data: unknown = JSON.parse(raw)
    if (isRecord(data) && isRecord(data.error)) {
      const code = typeof data.error.code === 'string' ? data.error.code : null
      const message =
        typeof data.error.message === 'string'
          ? data.error.message
          : JSON.stringify(data.error)
      return { code, message }
    }
  } catch {
    // Fall through to the raw snippet.
  }
  return { code: null, message: raw.slice(0, 200) }
}

/**
 * Groq reports a malformed model-generated tool call as HTTP 400 with
 * `code: "tool_use_failed"`. Retrying the same tools usually succeeds; dropping
 * the tool would silently remove the action the user asked for.
 */
export function isToolUseFailure(code: string | null, message: string): boolean {
  if (code === 'tool_use_failed') return true
  return /tool_use_failed|failed to call a function/i.test(message)
}

function offendingTool(message: string, specs: ToolSpec[]): string | null {
  const lowered = message.toLowerCase()
  if (!lowered.includes('schema') && !lowered.includes('parameters')) {
    return null
  }
  const names = new Set(specs.map((spec) => spec.name))
  const match = TOOL_NAME_PATTERN.exec(message)
  if (match !== null && names.has(match[1])) {
    return match[1]
  }
  for (const name of names) {
    if (message.includes(name)) {
      return name
    }
  }
  return null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Category IDs present in a worker request, for the prompt sections. */
function activeCategoriesFromSpecs(specs: readonly ToolSpec[]): Set<string> {
  const categories = new Set<string>()
  for (const spec of specs) {
    if (typeof spec.category === 'string' && spec.category.trim() !== '') {
      categories.add(spec.category)
    }
  }
  return categories
}

/** Re-throw a provider 413 as the distinct too-large error, if it is one. */
function asRequestTooLarge(error: unknown): GroqRequestTooLargeError | null {
  if (error instanceof GroqRequestTooLargeError) {
    return error
  }
  if (error instanceof ProviderRequestError && error.status === 413) {
    return new GroqRequestTooLargeError(error.message, { status: 413 })
  }
  return null
}

function errorName(error: unknown): string {
  if (error instanceof Error) {
    if (error instanceof DOMException && error.name) {
      return error.name
    }
    return error.constructor.name || error.name
  }
  return typeof error
}

function apiKeyFromEnv(): string {
  const key =
    (process.env.KESTREL_GROQ_API_KEY ?? '').trim() ||
    (process.env.GROQ_API_KEY ?? '').trim()
  if (!key) {
    throw new Error('No Groq API key found in environment.')
  }
  return key
}

function baseUrlFromEnv(): string {
  const url = (process.env.KESTREL_GROQ_BASE_URL ?? '').trim()
  return url || DEFAULT_GROQ_BASE_URL
}

/** Build a deduplicated Groq model fallback chain starting with `preferredModel`. */
export function modelChainFor(preferredModel: string): string[] {
  const preferred = preferredModel.trim() || DEFAULT_GROQ_MODEL
  const chain = [preferred]
  for (const model of GROQ_FALLBACK_MODELS) {
    if (!chain.includes(model)) {
      chain.push(model)
    }
  }
  return chain
}

export function modelChainFromEnv(): string[] {
  return modelChainFor(process.env.KESTREL_GROQ_MODEL || DEFAULT_GROQ_MODEL)
}

export interface ResilientLlmClientOptions {
  attempts?: number
  maxAttempts?: number
  backoff?: number
  cooldown?: number
  clock?: () => number
  sleep?: (seconds: number) => Promise<void>
  getMemoryContext?: () => AgentMemoryContext | null
  getTimezone?: () => string
  getActiveNotificationContext?: () => string | null
}

export class ResilientLlmClient implements LlmClient {
  private readonly clients: GroqClient[]
  private readonly attempts: number
  private readonly maxAttempts: number
  private readonly backoff: number
  private readonly cooldown: number
  private readonly clock: () => number
  private readonly sleep: (seconds: number) => Promise<void>
  private readonly getMemoryContext?: () => AgentMemoryContext | null
  private readonly getTimezone?: () => string
  private readonly getActiveNotificationContext?: () => string | null
  private readonly skipUntil = new Map<string, number>()

  constructor(
    clients: readonly GroqClient[],
    options: ResilientLlmClientOptions = {}
  ) {
    this.clients = [...clients]
    this.attempts = Math.max(1, options.attempts ?? 2)
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 2)
    this.backoff = options.backoff ?? 0.3
    this.cooldown = options.cooldown ?? 120.0
    this.clock =
      options.clock ?? (() => Date.now() / 1000)
    this.sleep =
      options.sleep ??
      ((seconds) =>
        new Promise<void>((resolve) => {
          setTimeout(resolve, seconds * 1000)
        }))
    this.getMemoryContext = options.getMemoryContext
    this.getTimezone = options.getTimezone
    this.getActiveNotificationContext = options.getActiveNotificationContext
  }

  get models(): string[] {
    return this.clients.map((client) => client.model)
  }

  private ordered(): GroqClient[] {
    const now = this.clock()
    const ready = this.clients.filter(
      (client) => (this.skipUntil.get(client.model) ?? 0) <= now
    )
    const cooling = this.clients.filter(
      (client) => (this.skipUntil.get(client.model) ?? 0) > now
    )
    return [...ready, ...cooling]
  }

  async choose(
    transcript: string,
    specs: ToolSpec[],
    history: ChatTurn[] = [],
    selectedText?: string | null,
    activeNotificationContext?: string | null,
    images?: readonly AssistantTurnImage[] | null,
    requireTool = false,
    onTextDelta?: (delta: string) => void
  ): Promise<LlmReply> {
    const failures: string[] = []
    const now = this.clock()
    const order = this.ordered()
    const spent = new Map<string, number>()
    let remainingAttempts = this.maxAttempts
    // Kept so the caller can shrink and retry when every model rejected the
    // same oversized body; the aggregate error below would hide the 413.
    let requestTooLarge: GroqRequestTooLargeError | null = null
    const resolvedNotification =
      activeNotificationContext ??
      readNotificationContextSafely(this.getActiveNotificationContext)
    const resolvedTimezone = readTimezoneSafely(this.getTimezone)

    // Spread the budget across models before retrying any one of them: each
    // pass gives every model one attempt, so a single unhealthy model cannot
    // burn the whole budget while its fallbacks sit idle.
    while (remainingAttempts > 0) {
      let progressed = false
      for (const client of order) {
        if (remainingAttempts <= 0) break
        const cooling = (this.skipUntil.get(client.model) ?? 0) > now
        const limit = cooling ? 1 : this.attempts
        const used = spent.get(client.model) ?? 0
        if (used >= limit) continue

        progressed = true
        remainingAttempts -= 1
        spent.set(client.model, used + 1)
        try {
          if (used > 0) {
            await this.sleep(this.backoff * used)
          }
          if (typeof client.chooseWithMemory === 'function') {
            return await client.chooseWithMemory(
              transcript,
              specs,
              history,
              selectedText,
              this.getMemoryContext,
              resolvedNotification,
              resolvedTimezone,
              images,
              requireTool,
              onTextDelta
            )
          }
          return await client.choose(
            transcript,
            specs,
            history,
            selectedText,
            resolvedNotification,
            images,
            requireTool,
            onTextDelta
          )
        } catch (error) {
          if (error instanceof GroqQuotaError) {
            this.skipUntil.set(client.model, this.clock() + this.cooldown)
            failures.push(`${client.model}: ${error.message}`)
            console.warn(
              `Groq model ${client.model} is out of quota; skipping it for ${Math.trunc(this.cooldown)}s.`
            )
            continue
          }
          if (error instanceof GroqRequestTooLargeError) {
            requestTooLarge = error
            this.skipUntil.set(client.model, this.clock() + this.cooldown)
            failures.push(`${client.model}: ${error.message}`)
            console.warn(
              `Groq model ${client.model} rejected an oversized request; skipping it for ${Math.trunc(this.cooldown)}s.`
            )
            continue
          }
          if (error instanceof GroqError) {
            failures.push(`${client.model}: ${error.message}`)
            console.warn(
              `Groq model ${client.model} failed (attempt ${used + 1}/${limit}): ${error.message}`
            )
            continue
          }
          throw error
        }
      }
      if (!progressed) break
    }
    if (requestTooLarge !== null) {
      throw requestTooLarge
    }
    throw new GroqError('All Groq models failed: ' + failures.join('; '))
  }

  /** Raw completion for the category router, with the same model fallback. */
  async complete(
    prompt: string,
    options: {
      system?: string
      maxTokens?: number
      temperature?: number
    } = {}
  ): Promise<string> {
    const failures: string[] = []
    const now = this.clock()
    const order = this.ordered()
    const spent = new Map<string, number>()
    let remainingAttempts = this.maxAttempts

    while (remainingAttempts > 0) {
      let progressed = false
      for (const client of order) {
        if (remainingAttempts <= 0) break
        if (typeof client.complete !== 'function') continue
        const cooling = (this.skipUntil.get(client.model) ?? 0) > now
        const limit = cooling ? 1 : this.attempts
        const used = spent.get(client.model) ?? 0
        if (used >= limit) continue

        progressed = true
        remainingAttempts -= 1
        spent.set(client.model, used + 1)
        try {
          if (used > 0) {
            await this.sleep(this.backoff * used)
          }
          return await client.complete(prompt, options)
        } catch (error) {
          if (
            error instanceof GroqQuotaError ||
            error instanceof GroqRequestTooLargeError
          ) {
            this.skipUntil.set(client.model, this.clock() + this.cooldown)
            failures.push(`${client.model}: ${error.message}`)
            continue
          }
          if (error instanceof GroqError) {
            failures.push(`${client.model}: ${error.message}`)
            continue
          }
          throw error
        }
      }
      if (!progressed) break
    }
    throw new GroqError('All Groq models failed: ' + failures.join('; '))
  }
}

export interface ProviderLlmClientOptions {
  fetch?: FetchLike
  clock?: () => Date
  getMemoryContext?: () => AgentMemoryContext | null
  getTimezone?: () => string
  getActiveNotificationContext?: () => string | null
  onLearnedTextOnly?: (provider: LanguageModelProviderId, model: string) => void
}

/** Single-model multi-provider planner/synthesis client backed by `language-providers.ts`. */
export class ProviderLlmClient implements LlmClient {
  readonly provider: LanguageModelProviderId
  readonly model: string
  readonly models: string[]
  private readonly config: ProviderRuntimeConfig
  private readonly fetchImpl: FetchLike
  private readonly clock: () => Date
  private readonly getMemoryContext?: () => AgentMemoryContext | null
  private readonly getTimezone?: () => string
  private readonly getActiveNotificationContext?: () => string | null
  private readonly onLearnedTextOnly?: (
    provider: LanguageModelProviderId,
    model: string
  ) => void

  constructor(
    config: ProviderRuntimeConfig,
    options: ProviderLlmClientOptions = {}
  ) {
    this.provider = config.provider
    this.model = config.model.trim() || getDefaultLanguageModel(config.provider)
    this.models = [this.model]
    this.config = { ...config, model: this.model }
    this.fetchImpl = options.fetch ?? ((url, init) => globalThis.fetch(url, init))
    this.clock = options.clock ?? (() => new Date())
    this.getMemoryContext = options.getMemoryContext
    this.getTimezone = options.getTimezone
    this.getActiveNotificationContext = options.getActiveNotificationContext
    this.onLearnedTextOnly = options.onLearnedTextOnly
  }

  async choose(
    transcript: string,
    specs: ToolSpec[],
    history: ChatTurn[] = [],
    selectedText?: string | null,
    activeNotificationContext?: string | null,
    images?: readonly AssistantTurnImage[] | null,
    requireTool = false,
    onTextDelta?: (delta: string) => void
  ): Promise<LlmReply> {
    const systemPrompt = buildAssistantSystemPrompt(
      this.clock,
      readMemoryContextSafely(this.getMemoryContext),
      {
        timezone: readTimezoneSafely(this.getTimezone),
        activeNotificationContext:
          activeNotificationContext ??
          readNotificationContextSafely(this.getActiveNotificationContext),
        activeCategories: activeCategoriesFromSpecs(specs)
      }
    )
    const userPrompt = buildAssistantUserPrompt(transcript, selectedText)
    const timeoutMs = GROQ_TIMEOUT_SECONDS * 1000

    const openRouterMeta =
      this.provider === 'openrouter' ? getOpenRouterModelMetadata(this.model) : null
    const capabilityCtx: VisionCapabilityContext = {
      learned: this.config.learnedTextOnlyModels ?? null,
      acceptsImages: this.config.acceptsImages,
      openRouterModalities:
        this.config.openRouterInputModalities !== undefined
          ? this.config.openRouterInputModalities
          : openRouterMeta?.inputModalities ?? null
    }
    const acceptedImages =
      images &&
      images.length > 0 &&
      modelAcceptsImages(this.provider, this.model, capabilityCtx)
        ? images.map((img) => ({ base64: img.imageBase64, mimeType: img.mimeType }))
        : []

    if (specs.length === 0 && history.length === 0 && acceptedImages.length === 0) {
      let text: string
      try {
        text = await completeProviderText(
          this.config,
          {
            systemPrompt,
            userPrompt,
            temperature: 0.1,
            timeoutMs,
            onTextDelta
          },
          this.fetchImpl
        )
      } catch (error) {
        throw asRequestTooLarge(error) ?? error
      }
      const trimmed = text.trim()
      return {
        calls: [],
        content: trimmed || null
      }
    }

    const requestTools = specs.map((spec) => ({
      name: spec.name,
      description: spec.description,
      parameters: spec.parameters
    }))
    const requestHistory = history.map((turn) => ({
      role: turn.role,
      content: turn.content
    }))

    const sendToolChoice = (requestImages: typeof acceptedImages) =>
      chooseProviderTools(
        this.config,
        {
          systemPrompt,
          userPrompt,
          tools: requestTools,
          history: requestHistory,
          ...(requestImages.length > 0 ? { images: requestImages } : {}),
          ...(requireTool && requestTools.length > 0 ? { requireTool: true } : {}),
          temperature: 0.1,
          timeoutMs,
          onTextDelta
        },
        this.fetchImpl
      )

    let reply
    try {
      reply = await sendToolChoice(acceptedImages)
    } catch (error) {
      if (acceptedImages.length > 0 && isImageRejectionError(error)) {
        if (this.provider !== 'gemini' && this.provider !== 'anthropic') {
          try {
            this.onLearnedTextOnly?.(this.provider, this.model)
          } catch {
            // ignore callback errors
          }
        }
        reply = await sendToolChoice([])
      } else {
        throw asRequestTooLarge(error) ?? error
      }
    }

    const trimmed = reply.content?.trim() ?? ''
    return {
      calls: reply.calls.map((call) => ({
        name: call.name,
        arguments: call.arguments
      })),
      content: trimmed || null
    }
  }

  /** Raw completion for the category-router call: no tools, no history. */
  async complete(
    prompt: string,
    options: {
      system?: string
      maxTokens?: number
      temperature?: number
    } = {}
  ): Promise<string> {
    try {
      return await completeProviderText(
        this.config,
        {
          systemPrompt: options.system ?? '',
          userPrompt: prompt,
          maxTokens: options.maxTokens ?? 96,
          temperature: options.temperature ?? 0,
          timeoutMs: GROQ_TIMEOUT_SECONDS * 1000
        },
        this.fetchImpl
      )
    } catch (error) {
      throw asRequestTooLarge(error) ?? error
    }
  }
}

export interface ResilientConfigInput {
  provider?: LanguageModelProviderId
  apiKey: string
  model?: string
  baseUrl?: string
  customApiFormat?: CustomApiFormat
  acceptsImages?: boolean
  openRouterSupportsTemperature?: boolean
  openRouterInputModalities?: readonly string[] | null
  learnedTextOnlyModels?: Record<string, number> | null
  fetch?: FetchLike
  promptClock?: () => Date
  getMemoryContext?: () => AgentMemoryContext | null
  getTimezone?: () => string
  getActiveNotificationContext?: () => string | null
  onLearnedTextOnly?: (provider: LanguageModelProviderId, model: string) => void
}

export function resilientForConfig(
  config: ResilientConfigInput,
  options: Omit<ResilientLlmClientOptions, 'clock' | 'sleep'> = {}
): ResilientLlmClient | ProviderLlmClient {
  const getMemoryContext = options.getMemoryContext ?? config.getMemoryContext
  const getTimezone = options.getTimezone ?? config.getTimezone
  const getActiveNotificationContext =
    options.getActiveNotificationContext ?? config.getActiveNotificationContext
  if (config.provider && config.provider !== 'groq') {
    const resolvedModel = config.model?.trim() || getDefaultLanguageModel(config.provider)
    return new ProviderLlmClient(
      {
        provider: config.provider,
        apiKey: config.apiKey,
        model: resolvedModel,
        ...(config.baseUrl ? { baseUrl: config.baseUrl } : {}),
        ...(config.customApiFormat ? { customApiFormat: config.customApiFormat } : {}),
        ...(typeof config.acceptsImages === 'boolean'
          ? { acceptsImages: config.acceptsImages }
          : {}),
        ...(typeof config.openRouterSupportsTemperature === 'boolean'
          ? { openRouterSupportsTemperature: config.openRouterSupportsTemperature }
          : {}),
        ...(config.openRouterInputModalities !== undefined
          ? { openRouterInputModalities: config.openRouterInputModalities }
          : {}),
        ...(config.learnedTextOnlyModels !== undefined
          ? { learnedTextOnlyModels: config.learnedTextOnlyModels }
          : {})
      },
      {
        fetch: config.fetch,
        clock: config.promptClock,
        getMemoryContext,
        getTimezone,
        getActiveNotificationContext,
        onLearnedTextOnly: config.onLearnedTextOnly
      }
    )
  }

  const baseUrl = config.baseUrl ?? DEFAULT_GROQ_BASE_URL
  return new ResilientLlmClient(
    modelChainFor(config.model ?? DEFAULT_GROQ_MODEL).map(
      (model) =>
        new GroqClient(config.apiKey, {
          baseUrl,
          model,
          fetch: config.fetch,
          clock: config.promptClock,
          getMemoryContext,
          getTimezone,
          getActiveNotificationContext
        })
    ),
    {
      ...options,
      getMemoryContext,
      getTimezone,
      getActiveNotificationContext
    }
  )
}

export function resilientFromEnv(
  options: Omit<ResilientLlmClientOptions, 'clock' | 'sleep'> = {}
): ResilientLlmClient {
  const apiKey = apiKeyFromEnv()
  const baseUrl = baseUrlFromEnv()
  return resilientForConfig(
    {
      apiKey,
      baseUrl,
      model: process.env.KESTREL_GROQ_MODEL || DEFAULT_GROQ_MODEL,
      getMemoryContext: options.getMemoryContext,
      getTimezone: options.getTimezone,
      getActiveNotificationContext: options.getActiveNotificationContext
    },
    options
  ) as ResilientLlmClient
}
