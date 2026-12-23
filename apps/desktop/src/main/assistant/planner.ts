/**
 * Turn a transcript into a directive the desktop can execute.
 *
 * Ported from apps/api/app/planner.py. A directive is either a plain answer,
 * a tool call, a screen question, or "I don't understand". The rule planner
 * preserves the original deterministic behaviour; the Groq planner delegates
 * the choice to a model, and the fallback planner keeps the app working when
 * the model is unavailable.
 */

import { DEFAULT_NATIVE_ACTION_TOGGLES } from '../../shared/types'
import { planAction } from './actions'
import { AGENT_REPLY_INSTRUCTION, createSpeechReadyDeltaHandler } from './agent-reply'
import { chooseCategories, PANEL_FOCUS_NOTE } from './category-router'
import { GroqRequestTooLargeError } from './groq'
import { isApprovalPromptText } from '../history/context'
import { ToolRegistry } from './registry'
import { buildToolMenu } from './tool-menu'
import type {
  AssistantTurnImage,
  ChatTurn,
  Directive,
  LlmClient,
  LlmReply,
  PlanContext,
  Planner,
  ToolCall,
  ToolSpec
} from './types'

/** The rule planner cannot rewrite, so it asks for the model to be configured. */
const MODEL_NEEDED_FOR_REWRITE =
  'I need the AI model configured to rewrite your selection.'

const APPROVAL_PROMPT_RETRY_NOTE =
  'Never write "Approval needed." as plain text. Call the appropriate tool now so the real confirmation card can be shown, or ask the user for the missing detail without claiming approval is needed.'

const APPROVAL_PROMPT_FALLBACK =
  "I couldn't prepare that confirmation card. Please try asking again."

/** One short question when the category router cannot place the request. */
const ROUTER_CLARIFY =
  "I'm not sure what you'd like me to do — could you say that again?"

export class RulePlanner implements Planner {
  private readonly clock: () => Date

  constructor(clock?: () => Date) {
    this.clock = clock ?? (() => new Date())
  }

  async plan(
    transcript: string,
    context?: PlanContext
  ): Promise<Directive> {
    const create = matchCreate(transcript)
    if (create !== null) {
      return create
    }

    const deleteDirective = matchDelete(transcript)
    if (deleteDirective !== null) {
      return deleteDirective
    }

    const fileQuery = fileSearchQuery(transcript)
    if (fileQuery !== null) {
      return {
        kind: 'tool',
        call: { name: 'search_files', arguments: { query: fileQuery } }
      }
    }

    const folderTarget = listFolderQuery(transcript)
    if (folderTarget !== null) {
      return {
        kind: 'tool',
        call: { name: 'list_folder', arguments: { folder: folderTarget } }
      }
    }

    const weatherLocation = matchWeather(transcript)
    if (weatherLocation !== null) {
      return {
        kind: 'tool',
        call: { name: 'get_weather', arguments: { location: weatherLocation } }
      }
    }

    const plan = planAction(transcript, this.clock())
    const toggles = context?.toggles ?? DEFAULT_NATIVE_ACTION_TOGGLES

    // Rules cannot rewrite text. With a selection captured, a plain "type ..."
    // or an unrecognized instruction is about that selection, so ask for the
    // model instead of typing the wrong thing over it.
    if (
      toggles.editText !== false &&
      context?.targetEditable !== false &&
      (context?.selectedText ?? '').trim() !== '' &&
      (plan.action === 'type' || plan.action === 'none')
    ) {
      return { kind: 'none', message: MODEL_NEEDED_FOR_REWRITE }
    }

    if (plan.action === 'open_app' && plan.target != null) {
      if (toggles.openApp === false) {
        return { kind: 'none', message: 'Open app is turned off in Agent settings.' }
      }
      return {
        kind: 'tool',
        call: { name: 'open_app', arguments: { app: plan.target } }
      }
    }
    if (plan.action === 'browser' && plan.url != null) {
      return {
        kind: 'tool',
        call: {
          name: 'web_search',
          arguments: { query: queryFromUrl(plan.url) }
        }
      }
    }
    if (plan.action === 'type' && plan.text != null) {
      return {
        kind: 'tool',
        call: { name: 'type_text', arguments: { text: plan.text } }
      }
    }
    if (plan.action === 'answer') {
      return { kind: 'answer', message: plan.message }
    }
    return { kind: 'none', message: plan.message }
  }
}

export const LOOK_AT_SCREEN_SPEC: ToolSpec = {
  name: 'look_at_screen',
  description:
    "Answer questions about what is on the user's screen, including errors, " +
    'but not general knowledge.',
  parameters: {
    type: 'object',
    properties: {},
    required: []
  },
  risk: 'read',
  requiresConfirmation: false,
  category: 'screen'
}

const TOOL_REPLY_INSTRUCTION = `Use only the chosen tool's listed arguments. Extra keys invalidate the action.
When offered, supply both fields in the user's language for display after success only.
_written: a short completion sentence for the action, or a topic heading for lookups. The app appends actual details.
_spoken: one short natural confirmation. Neither field should include names, numbers, paths, URLs, IDs, code or placeholders.
Never guess results or put these fields inside user content.`

/** Extend only the worker schema. Preserve third-party tools that own either name. */
function withReplyFields(spec: ToolSpec): ToolSpec {
  if (['look_at_screen', 'draft_reply', 'create_prompt'].includes(spec.name)) return spec
  const { properties = {}, required = [] } = spec.parameters
  if (!properties || typeof properties !== 'object' || !Array.isArray(required) ||
      '_written' in properties || '_spoken' in properties) return spec
  return {
    ...spec,
    parameters: {
      ...spec.parameters,
      ...(spec.category?.startsWith('mcp:') ? {} : { additionalProperties: false }),
      properties: {
        ...properties,
        _written: { type: 'string' },
        _spoken: { type: 'string' }
      },
      required: [...required, '_written', '_spoken']
    }
  }
}

function separateReply(call: ToolCall): ToolCall {
  const { _written, _spoken, ...args } = call.arguments
  const clean: ToolCall = { name: call.name, arguments: args }
  if (typeof _written === 'string' && _written.trim() &&
      typeof _spoken === 'string' && _spoken.trim()) {
    clean.reply = { message: _written.trim(), spokenResponse: _spoken.trim() }
  }
  return clean
}

function formatDictionaryContext(
  entries: PlanContext['dictionary']
): string | null {
  if (!entries || entries.length === 0) return null
  const lines: string[] = []
  for (const entry of entries) {
    const text = typeof entry?.text === 'string' ? entry.text.trim() : ''
    if (!text) continue
    const description =
      typeof entry.description === 'string' ? entry.description.trim() : ''
    lines.push(description ? `- ${text} (spoken as "${description}")` : `- ${text}`)
  }
  if (lines.length === 0) return null
  return (
    'Custom dictionary (preferred spellings for names, terms, and spoken aliases):\n' +
    lines.join('\n')
  )
}

export class GroqPlanner implements Planner {
  private readonly registry: ToolRegistry
  readonly client: LlmClient
  private readonly recentContext: (() => ChatTurn[]) | undefined
  private readonly isToolAvailable: ((toolName: string) => boolean) | undefined

  constructor(
    registry: ToolRegistry,
    client: LlmClient,
    recentContext?: () => ChatTurn[],
    isToolAvailable?: (toolName: string) => boolean
  ) {
    this.registry = registry
    this.client = client
    this.recentContext = recentContext
    this.isToolAvailable = isToolAvailable
  }

  async plan(
    transcript: string,
    context?: PlanContext
  ): Promise<Directive> {
    const toggles = context?.toggles ?? DEFAULT_NATIVE_ACTION_TOGGLES
    const registrySpecs = this.registry.specsForContext({
      transcript,
      selectedText: context?.selectedText,
      targetEditable: context?.targetEditable,
      hasFreshStagedPrompt: context?.hasFreshStagedPrompt,
      toggles,
      installedAppNames: context?.installedAppNames,
      isToolAvailable: this.isToolAvailable
    })
    const specs =
      toggles.insertText !== false
        ? [...registrySpecs, LOOK_AT_SCREEN_SPEC]
        : registrySpecs
    const recent = this.recentContext?.() ?? []
    const panelReply = !context?.selectedText?.trim() && !context?.images?.length
      ? context?.panelReply?.trim()
      : undefined
    const history: ChatTurn[] = panelReply &&
      !(recent.at(-1)?.role === 'assistant' && recent.at(-1)?.content === panelReply)
      ? [...recent, { role: 'assistant', content: panelReply }]
      : recent
    const activeNotification = context?.activeNotificationContext
    const images =
      toggles.insertText !== false && context?.images && context.images.length > 0
        ? context.images
        : undefined

    // Call 1: route to categories over a small menu. No tools, no selection,
    // no images, no history — just the words and a hint.
    const menu = buildToolMenu(specs, { connectionFailures: context?.connectionFailures })
    const toolEntries = menu.filter((entry) => entry.id !== 'chat')
    const canRoute =
      toolEntries.length > 0 && this.client.complete !== undefined
    let chosenSpecs: ToolSpec[]
    let routedCategories: string[] | null = null
    if (toolEntries.length === 0) {
      chosenSpecs = []
    } else if (!canRoute) {
      // A client without the router method keeps the legacy single call.
      chosenSpecs = specs
    } else {
      context?.onStage?.({ kind: 'routing' })
      const route = await chooseCategories(this.client, transcript, menu, {
        activeApp: context?.activeApp ?? null,
        previousAction: previousActionFrom(recent),
        ...(panelReply ? { panelVisible: true } : {}),
        hasSelection: Boolean(context?.selectedText?.trim()),
        hasScreenshot: Boolean(context?.images?.length),
        hasReminder: Boolean(context?.activeNotificationContext?.trim())
      })
      if (route.status === 'unclear') {
        return { kind: 'answer', message: ROUTER_CLARIFY }
      }
      context?.onStage?.({ kind: 'route', categories: route.categories })
      // The second category may be an alternative, e.g. local writing vs Gmail.
      const message = context?.connectionFailures?.get(route.categories[0])
      if (message) return { kind: 'connection_error', message }
      routedCategories = route.categories
      chosenSpecs = menu
        .filter((entry) => route.categories.includes(entry.id))
        .flatMap((entry) => entry.tools)
    }

    // An explicit request to schedule delivery never authorizes an immediate send.
    const scheduledSlack = /^\s*(?:(?:can|could|would) you\s+)?(?:please\s+)?schedule\s+(?:a\s+|an\s+|the\s+|this\s+)?slack\s+(?:message|dm)\b/i.test(transcript)
    if (scheduledSlack && canRoute) {
      chosenSpecs = chosenSpecs.filter(spec => spec.name === 'slack_schedule_message')
    }
    // Call 2: only the chosen categories' specs.
    const forceTool =
      routedCategories !== null &&
      !routedCategories.includes('chat') &&
      // `writing` can be an opinion question about the selection, so it keeps
      // the model free to answer without touching the text.
      !routedCategories.includes('writing') &&
      // A Slack send/schedule request can be missing the message itself.
      !routedCategories.includes('slack')
    const workerSpecs = chosenSpecs.map(withReplyFields)
    const replyTools = new Set(workerSpecs.filter((spec, i) => spec !== chosenSpecs[i]).map(spec => spec.name))
    const mayAnswerDirectly = !forceTool && Boolean(context?.onStage)
    const speechStream = mayAnswerDirectly
      ? createSpeechReadyDeltaHandler(transcript, (text) => {
          if (
            isApprovalPromptText(text) ||
            (routedCategories !== null &&
              !routedCategories.includes('chat') &&
              claimsCompletedAction(text))
          ) {
            return
          }
          context?.onStage?.({ kind: 'speech_ready', text })
        })
      : null
    const dictionaryContext = formatDictionaryContext(context?.dictionary)
    const workerContextParts = [
      activeNotification,
      panelReply && PANEL_FOCUS_NOTE,
      dictionaryContext,
      !forceTool && AGENT_REPLY_INSTRUCTION,
      replyTools.size > 0 && TOOL_REPLY_INSTRUCTION
    ].filter((part): part is string => Boolean(part))
    const reply = await this.chooseWithRetry(
      transcript,
      workerSpecs,
      history,
      context?.selectedText,
      workerContextParts.join('\n') || undefined,
      images,
      forceTool,
      speechStream?.onDelta,
      speechStream?.reset
    )

    const offered = new Set(chosenSpecs.map((spec) => spec.name))
    const specsByName = new Map(chosenSpecs.map((spec) => [spec.name, spec]))
    const pickCall = (
      candidate: LlmReply
    ): { directive: Directive } | { content: string; missingDetailTool: string | null } => {
      let missingDetailTool: string | null = null
      for (const call of candidate.calls) {
        // Only a routed turn restricts calls to what call 2 offered. A client
        // without the router method keeps the legacy registry-wide check.
        if (canRoute && !offered.has(call.name)) {
          continue
        }
        if (call.name === LOOK_AT_SCREEN_SPEC.name) {
          return { directive: { kind: 'screen', question: transcript } }
        }
        const spec = specsByName.get(call.name) ?? this.registry.get(call.name)?.spec
        if (spec === undefined) {
          continue
        }
        if (!hasRequiredArguments(spec, call.arguments)) {
          missingDetailTool = call.name
          continue
        }
        return {
          directive: {
            kind: 'tool',
            call: replyTools.has(call.name) ? separateReply(call) : call
          }
        }
      }
      return { content: (candidate.content ?? '').trim(), missingDetailTool }
    }

    let resolved = pickCall(reply)
    if ('directive' in resolved) {
      return resolved.directive
    }
    if (resolved.content && isApprovalPromptText(resolved.content)) {
      if (workerSpecs.length === 0) {
        return { kind: 'answer', message: APPROVAL_PROMPT_FALLBACK }
      }
      const retryReply = await this.chooseWithRetry(
        transcript,
        workerSpecs,
        history,
        context?.selectedText,
        [...workerContextParts, APPROVAL_PROMPT_RETRY_NOTE].join('\n'),
        images,
        true
      )
      resolved = pickCall(retryReply)
      if ('directive' in resolved) {
        return resolved.directive
      }
      if (!resolved.content && resolved.missingDetailTool === null) {
        return { kind: 'answer', message: APPROVAL_PROMPT_FALLBACK }
      }
      if (resolved.content && isApprovalPromptText(resolved.content)) {
        return { kind: 'answer', message: APPROVAL_PROMPT_FALLBACK }
      }
    }
    const { content, missingDetailTool } = resolved
    if (content) {
      if (
        routedCategories !== null &&
        !routedCategories.includes('chat') &&
        claimsCompletedAction(content)
      ) {
        // An action route with no tool call must never report success: the
        // action did not run.
        return {
          kind: 'none',
          message: "I couldn't complete that. Please try again."
        }
      }
      return { kind: 'answer', message: content }
    }
    if (missingDetailTool !== null) {
      return { kind: 'answer', message: missingDetailQuestion(missingDetailTool) }
    }
    return { kind: 'none', message: "I couldn't find a tool for that." }
  }

  /**
   * Ask the worker, shrinking the body once on HTTP 413. Never resends an
   * identical request: if there is no history or image to drop, it rethrows.
   */
  private async chooseWithRetry(
    transcript: string,
    specs: ToolSpec[],
    history: ChatTurn[],
    selectedText: string | null | undefined,
    activeNotification: string | null | undefined,
    images: readonly AssistantTurnImage[] | undefined,
    requireTool: boolean,
    onTextDelta?: (delta: string) => void,
    onRetryReset?: () => void
  ): Promise<LlmReply> {
    const ask = (
      turns: ChatTurn[],
      attachments: readonly AssistantTurnImage[] | undefined
    ): Promise<LlmReply> =>
      this.client.choose(
        transcript,
        specs,
        turns,
        selectedText,
        activeNotification ?? null,
        attachments,
        requireTool,
        onTextDelta
      )

    try {
      return await ask(history, images)
    } catch (error) {
      if (
        error instanceof GroqRequestTooLargeError &&
        (history.length > 0 || images !== undefined)
      ) {
        onRetryReset?.()
        return await ask([], undefined)
      }
      throw error
    }
  }
}

/** A call is usable only when every required argument has a real value. */
function hasRequiredArguments(
  spec: ToolSpec,
  args: Record<string, unknown>
): boolean {
  const required = spec.parameters['required']
  if (!Array.isArray(required)) {
    return true
  }
  return required.every((key) => {
    if (typeof key !== 'string') return true
    const value = args[key]
    if (value === undefined || value === null) return false
    return typeof value === 'string' ? value.trim() !== '' : true
  })
}

function missingDetailQuestion(toolName: string): string {
  if (toolName === 'open_app') {
    return 'Which app should I open?'
  }
  return 'I need one more detail to do that — could you say it again?'
}

/** A model must not claim an action ran when it never called a tool. */
const COMPLETED_ACTION_PATTERN =
  /\b(?:i(?:'ve| have)?\s+(?:sent|opened|created|saved|scheduled|drafted|replied|added|deleted|moved|shared|posted|snoozed|dismissed)|(?:it'?s|that'?s)\s+done|done[.!]?$)/i

function claimsCompletedAction(content: string): boolean {
  return COMPLETED_ACTION_PATTERN.test(content)
}

/** First line of the previous turn, so the router knows a follow-up context. */
function previousActionFrom(history: readonly ChatTurn[]): string | null {
  const last = history[history.length - 1]
  if (last === undefined) {
    return null
  }
  const first = last.content.trim().split(/\r?\n/)[0].trim()
  return first === '' ? null : first
}

export class FallbackPlanner implements Planner {
  readonly primary: Planner
  readonly fallback: Planner

  constructor(primary: Planner, fallback: Planner) {
    this.primary = primary
    this.fallback = fallback
  }

  async plan(
    transcript: string,
    context?: PlanContext
  ): Promise<Directive> {
    try {
      return await this.primary.plan(transcript, context)
    } catch (error) {
      console.warn(
        `Primary planner failed (${errorName(error)}: ${errorMessage(error)}); falling back to rules.`
      )
      return await this.fallback.plan(transcript, context)
    }
  }
}

const FILE_SEARCH_PATTERN =
  /^(?:find|search|show)\s+(?:me\s+)?(?:for\s+)?(?:my\s+)?files?\s+(?:named|called|for)\s+(?<query>.+)$/i

const LIST_FOLDER_EXPLICIT_PATTERN =
  /^(?:(?:list|show|open|view|browse)\s+(?:me\s+)?(?:(?:what(?:'s| is)\s+(?:in|inside)|the\s+(?:files|contents|items)\s+(?:in|inside|of))\s+)?|(?:what(?:'s| is)\s+(?:in|inside)\s+))(?:(?:the|my|our)\s+)?(?<folder>.+?)\s+(?:folder|directory)$/i

const LIST_FOLDER_DIRECT_PATTERN =
  /^(?:list|show(?:\s+me)?\s+(?:what(?:'s| is)\s+(?:in|inside))|what(?:'s| is)\s+(?:in|inside)|list\s+(?:the\s+)?(?:files|contents|items)\s+(?:in|inside|of))\s+(?:(?:the|my|our)\s+)?(?<folder>.+)$/i

const OPEN_KNOWN_FOLDER_PATTERN =
  /^(?:open|show|view|browse)\s+(?:me\s+)?(?:(?:the|my|our)\s+)?(?<folder>desktop|documents?|docs|downloads?|pictures|photos|videos?|home)$/i

const CREATE_FOLDER_PATTERN =
  /^(?:create|make|new)\s+(?:a\s+)?(?:new\s+)?folder\s+(?:called\s+|named\s+)?(?<name>.+?)(?:\s+(?:on|in|inside|under)\s+(?<location>.+))?$/i

const CREATE_FILE_PATTERN =
  /^(?:create|make|new)\s+(?:a\s+)?(?:new\s+)?(?:text\s+|empty\s+)?file\s+(?:called\s+|named\s+)?(?<name>.+?)(?:\s+(?:on|in|inside|under)\s+(?<location>.+))?$/i

const DELETE_FILE_PATTERN =
  /^(?:delete|remove|trash)\s+(?:the\s+)?(?:file\s+)?(?<query>.+)$/i

const WEATHER_LOCATION_PATTERN =
  /(?:weather\s+(?:like\s+)?(?:in|for|of|at)\s+([a-zA-Z\s]+?))(?:\s+today|\s+now|\s+currently)?$/i

export function matchWeather(transcript: string): string | null {
  const text = collapseWhitespace(transcript).replace(/[.,!?;:]+$/, '')
  const match = WEATHER_LOCATION_PATTERN.exec(text)
  if (match !== null) {
    const location = match[1].trim()
    if (location) {
      return location
    }
  }
  if (/\bweather\b/i.test(text)) {
    return 'Current Location'
  }
  return null
}

export function matchCreate(transcript: string): Directive | null {
  const normalized = collapseWhitespace(transcript).replace(/[.,!?;:]+$/, '')
  if (!normalized) {
    return null
  }

  const patterns: Array<{ pattern: RegExp; tool: string }> = [
    { pattern: CREATE_FOLDER_PATTERN, tool: 'create_folder' },
    { pattern: CREATE_FILE_PATTERN, tool: 'create_file' }
  ]

  for (const { pattern, tool } of patterns) {
    const match = pattern.exec(normalized)
    if (match === null) {
      continue
    }
    const name = cleanFragment(match.groups?.name ?? '')
    if (!name) {
      continue
    }
    const args: Record<string, unknown> = { name }
    const location = match.groups?.location
    if (location) {
      const cleaned = cleanFragment(location)
      if (cleaned) {
        args.location = cleaned
      }
    }
    return { kind: 'tool', call: { name: tool, arguments: args } }
  }
  return null
}

export function matchDelete(transcript: string): Directive | null {
  const normalized = collapseWhitespace(transcript).replace(/[.,!?;:]+$/, '')
  const match = DELETE_FILE_PATTERN.exec(normalized)
  if (match === null) {
    return null
  }
  const query = cleanFragment(match.groups?.query ?? '')
  if (!query) {
    return null
  }
  return { kind: 'tool', call: { name: 'delete_file', arguments: { query } } }
}

export function cleanFragment(value: string): string {
  return value
    .trim()
    .replace(/^["']+|["']+$/g, '')
    .replace(/[.,!?;:]+$/, '')
    .trim()
}

export function fileSearchQuery(transcript: string): string | null {
  const normalized = collapseWhitespace(transcript)
  const match = FILE_SEARCH_PATTERN.exec(normalized)
  if (match === null) {
    return null
  }
  let query = (match.groups?.query ?? '').trim()
  query = query.replace(/^["']+|["']+$/g, '')
  query = query.replace(/[.,!?;:]+$/, '')
  return query || null
}

export function listFolderQuery(transcript: string): string | null {
  const normalized = collapseWhitespace(transcript).replace(/[.,!?;:?]+$/, '')
  if (!normalized) {
    return null
  }
  for (const pattern of [
    LIST_FOLDER_EXPLICIT_PATTERN,
    LIST_FOLDER_DIRECT_PATTERN,
    OPEN_KNOWN_FOLDER_PATTERN
  ]) {
    const match = pattern.exec(normalized)
    if (match === null) continue
    const folder = cleanFragment(match.groups?.folder ?? '')
      .replace(/\s+(?:folder|directory)$/i, '')
      .trim()
    if (folder) {
      return folder
    }
  }
  return null
}

export function queryFromUrl(url: string): string {
  try {
    const parsed = new URL(url, 'https://example.invalid')
    return parsed.searchParams.get('q') ?? ''
  } catch {
    return ''
  }
}

function collapseWhitespace(value: string): string {
  return value.trim().split(/\s+/).join(' ')
}

function errorName(error: unknown): string {
  if (error instanceof Error) {
    return error.constructor.name || error.name
  }
  return typeof error
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
