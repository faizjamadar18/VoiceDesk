/**
 * Assistant domain seam.
 *
 * These interfaces mirror the Python backend contracts in
 * apps/api/app/tools.py and apps/api/app/planner.py, with the dependency
 * shapes from files.py, windows_search.py, weather.py, and actions.py.
 * Field names use camelCase; the Python side used snake_case.
 */

import type {
  ActionResponse,
  AgentContactEvidence,
  NativeActionToggles,
  PromptShotSummary
} from '../../shared/types'
export type { PromptShotSummary } from '../../shared/types'
import type { SchedulingToolRuntimeDeps } from '../scheduling/scheduling-tools'
import type { TurnContext } from '../scheduling/timezone'
import type { PromptInsertService, TurnShot } from './prompt-insert'

export type JsonSchema = Record<string, unknown>

export interface ToolSpec {
  name: string
  description: string
  parameters: JsonSchema
  risk: string
  requiresConfirmation: boolean
  undo?: string | null
  actionLabel?: string | null
  /** Stable category ID used by the two-call router. */
  category?: string
  /** Human label when the category is a connected server (MCP). */
  categoryLabel?: string
}

export interface ToolCall {
  name: string
  arguments: Record<string, unknown>
  /** Proposed wording, used only after a successful result. Never tool input. */
  reply?: { message: string; spokenResponse: string }
}

export class ToolGuardError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ToolGuardError'
  }
}

export interface AssistantTurnImage {
  imageBase64: string
  mimeType: string
  label?: string
}

export interface AssistantTurnContext {
  panelReply?: string
  turnId?: string
  attempt?: number
  targetEditable?: boolean | null
  turnShots?: readonly TurnShot[]
  images?: readonly AssistantTurnImage[]
}

export interface OpenAppOptions {
  url?: string | null
  browser?: string | null
}

export interface LlmReply {
  calls: ToolCall[]
  content: string | null
}

export interface ToolOutcome {
  /** Facts to display under a generated heading. Empty when the heading is sufficient. */
  resultDetails?: string
  status: string
  action: string
  message: string
  text?: string | null
  url?: string | null
  target?: string | null
  results?: Array<Record<string, unknown>> | null
  folder?: string | null
  totalCount?: number | null
  planId?: string | null
  risk?: string | null
  requiresConfirmation?: boolean
  canUndo?: boolean
  card?: Record<string, unknown> | null
  spokenResponse?: string | null
  contactEvidence?: AgentContactEvidence[]
  data?: Record<string, unknown> | null
  draftId?: string | null
  promptId?: string | null
  prompt?: string | null
  shots?: PromptShotSummary[] | null
  availableBadges?: number[] | null
}

export interface ToolPreparation {
  arguments: Record<string, unknown>
  display?: string | null
  message?: string | null
  outcome?: ToolOutcome | null
  card?: Record<string, unknown> | null
}

export interface ActionExecutor {
  openApp(app: string, options?: OpenAppOptions): void | Promise<void>
  openUrl(url: string, options?: { browser?: string | null }): void | Promise<void>
  getCachedAppNames?(): string[]
}

export interface FileSearch {
  search(
    query: string,
    limit?: number
  ): Array<Record<string, unknown>> | Promise<Array<Record<string, unknown>>>
}

export interface FileEntryResult {
  name: string
  path: string
  kind: 'file' | 'folder'
  extension: string | null
  sizeBytes: number | null
  modified: string
}

export interface ListFolderResult {
  path: string
  totalCount: number
  entries: FileEntryResult[]
}

/**
 * Filesystem operations used by the file tools.
 *
 * Python passed `pathlib.Path` values around; TypeScript represents those
 * same absolute paths as strings. Implementations own the safety checks.
 */
export interface FileOpsLike {
  createFolder(name: string, location?: string | null): string | Promise<string>
  createFile(name: string, location?: string | null): string | Promise<string>
  deleteFile(path: string): string | Promise<string>
  resolveDeleteTarget(path: string): string | Promise<string>
  removeCreated(path: string): void | Promise<void>
  listFolder?(
    target: string,
    options?: { includeHidden?: boolean; limit?: number; roots?: readonly string[] }
  ): Promise<ListFolderResult>
}

export interface WeatherResult {
  location: string
  temperature: string
  low: string
  high: string
  condition: string
  icon: string
  spoken: string
}

export interface WeatherClientLike {
  fetch(location: string): Promise<WeatherResult>
}

/** Everything the model needs to write a contextual email reply body. */
export interface EmailReplyRequest {
  sender: string
  subject: string
  body: string
  instruction: string
  draft: string
}

/** Minimal context required by native desktop tools (`open_app`, `edit_text`, `draft_reply`, `create_prompt`). */
export interface NativeToolContext {
  executor?: ActionExecutor
  clock?: () => Date
  now?: () => Date
  dryRun?: boolean
  transcript?: string
  selectedText?: string | null
  targetEditable?: boolean | null
  toggles?: NativeActionToggles
  promptInsert?: PromptInsertService
  history?: unknown
}

export interface ToolContext extends NativeToolContext {
  executor: ActionExecutor
  clock: () => Date
  fileRoots: string[]
  dryRun: boolean
  fileOps: FileOpsLike
  fileSearch: FileSearch
  weather: WeatherClientLike
  transcript?: string
  /** Text the user highlighted in another app when the turn started. */
  selectedText?: string | null
  /** Writes an email reply body, or null when the model is unavailable. */
  composeEmailReply?: (input: EmailReplyRequest) => Promise<string | null>
  /** Optional scheduling runtime dependencies for reminder & notification tools. */
  scheduling?: SchedulingToolRuntimeDeps | null
  /** Optional turn context for reconnect replay deduplication. */
  turnContext?: TurnContext | null
}

export interface Tool {
  spec: ToolSpec
  run(
    args: Record<string, unknown>,
    ctx: ToolContext
  ): ToolOutcome | Promise<ToolOutcome>
  prepare?(
    args: Record<string, unknown>,
    ctx: ToolContext
  ): ToolPreparation | Promise<ToolPreparation>
  /**
   * Fold the user's card edits into the prepared arguments. Returns the full
   * new arguments, validated strictly; unknown or malformed fields are
   * ignored rather than thrown.
   */
  applyEdits?(
    args: Record<string, unknown>,
    edits: Record<string, unknown>
  ): Record<string, unknown>
}

export interface AnswerDirective {
  kind: 'answer'
  message: string
}

export interface ToolDirective {
  kind: 'tool'
  call: ToolCall
}

export interface NoDirective {
  kind: 'none'
  message: string
}

export interface ScreenDirective {
  kind: 'screen'
  question: string
}

export type Directive =
  | { kind: 'connection_error'; message: string }
  | AnswerDirective
  | ToolDirective
  | NoDirective
  | ScreenDirective

/** Custom dictionary spelling entry passed into the Agent planner context. */
export interface PlanDictionaryEntry {
  text: string
  description?: string
}

/** What the planner knows beyond the spoken transcript itself. */
export interface PlanContext {
  panelReply?: string
  /** Categories the router can recognize but cannot execute. */
  connectionFailures?: ReadonlyMap<string, string>
  /** Text the user highlighted in another app when the turn started. */
  selectedText?: string | null
  /** Optional `ACTIVE NOTIFICATION CARD:` section injected dynamically per turn. */
  activeNotificationContext?: string | null
  /** Whether the currently focused target is an editable text field. */
  targetEditable?: boolean | null
  /** Whether a staged prompt is still fresh within TTL. */
  hasFreshStagedPrompt?: boolean
  /** Current native action toggles (defaults to all enabled when omitted). */
  toggles?: NativeActionToggles
  /** Cached installed app names for open_app description enrichment. */
  installedAppNames?: readonly string[]
  /** Multimodal images attached to the turn when insertText is enabled. */
  images?: readonly AssistantTurnImage[]
  /** Name of the app the user is looking at, when known. */
  activeApp?: string | null
  /** Non-empty custom dictionary spelling entries (never replacement shortcuts). */
  dictionary?: readonly PlanDictionaryEntry[]
  /** Progress callback for the turn (routing, chosen categories, tool stages). */
  onStage?: (stage: TurnStage) => void
}

/** Progress the UI can show while a turn is in flight. */
export type TurnStage =
  | { kind: 'routing' }
  | { kind: 'route'; categories: string[] }
  | { kind: 'tool'; tool: string; label: string }
  | { kind: 'tool_done'; tool: string }
  | { kind: 'answering' }
  | { kind: 'speech_ready'; text: string }

export interface Planner {
  plan(transcript: string, context?: PlanContext): Promise<Directive>
}

/** One prior conversation turn replayed to the model. */
export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface LlmClient {
  choose(
    transcript: string,
    specs: ToolSpec[],
    history?: ChatTurn[],
    selectedText?: string | null,
    activeNotificationContext?: string | null,
    images?: readonly AssistantTurnImage[] | null,
    requireTool?: boolean,
    onTextDelta?: (delta: string) => void
  ): Promise<LlmReply>
  /**
   * Raw text completion with no tools and no history, used for the small
   * category-router call. Optional so existing test fakes stay valid.
   */
  complete?(
    prompt: string,
    options?: { system?: string; maxTokens?: number; temperature?: number }
  ): Promise<string>
}

export interface PendingRecord {
  planId: string
  tool: string
  arguments: Record<string, unknown>
  state: 'pending' | 'done' | 'cancelled'
  outcome?: ToolOutcome | null
}

/**
 * Shape of the assistant action endpoint response, aliased to ActionResponse
 * in apps/desktop/src/shared/types.ts (which carries Phase 2B draft/prompt fields).
 */
export type AssistantActionResponse = ActionResponse
