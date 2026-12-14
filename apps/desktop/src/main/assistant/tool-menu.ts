/**
 * The small category menu the two-call planner routes over.
 *
 * Call 1 only ever sees this menu: a stable category id plus one short line,
 * never the full tool definitions. Call 2 receives the chosen categories'
 * specs alone. A spec without a `category` is skipped rather than guessed at.
 */

import type { ToolSpec } from './types'

export interface ToolMenuEntry {
  id: string
  description: string
  tools: ToolSpec[]
}

/** Fixed category order, so the menu is stable across runs. */
const CATEGORY_ORDER = [
  'apps',
  'writing',
  'local_files',
  'information',
  'reminders',
  'screen',
  'gmail',
  'calendar',
  'drive',
  'notion',
  'slack'
] as const

const CATEGORY_DESCRIPTIONS: Record<string, string> = {
  apps: 'open an installed application.',
  writing:
    'type text, edit a selection, draft a reply in the active app, or create a prompt.',
  local_files: 'find, create, or delete files and folders on this computer.',
  information: 'web search, weather, current time and date.',
  reminders: 'local reminders, scheduled items, and notification actions.',
  screen: 'answer a question about what is visible on screen.',
  gmail: 'read, search, send, reply to, or draft email.',
  calendar: 'create, move, cancel, or list calendar events.',
  drive: 'find or read files in Google Drive.',
  notion: 'read, search, or create Notion pages and databases.',
  slack: 'read or send Slack messages.',
  chat: 'answer a question without using a tool.'
}

const CATEGORY_PROGRESS_LABELS: Record<string, string> = {
  apps: 'Opening app',
  writing: 'Writing',
  local_files: 'Files',
  information: 'Looking it up',
  reminders: 'Reminders',
  screen: 'Reading screen',
  gmail: 'Gmail',
  calendar: 'Calendar',
  drive: 'Drive',
  notion: 'Notion',
  slack: 'Slack',
  chat: 'Thinking'
}

const MCP_PREFIX = 'mcp:'
const MCP_TOOL_NAMES_IN_DESCRIPTION = 3

function isMcpCategory(id: string): boolean {
  return id.startsWith(MCP_PREFIX)
}

/** Short label the progress UI shows for a category. */
export function categoryLabelFor(id: string): string {
  const known = CATEGORY_PROGRESS_LABELS[id]
  if (known !== undefined) {
    return known
  }
  if (isMcpCategory(id)) {
    const serverName = id.slice(MCP_PREFIX.length).trim()
    if (serverName !== '') {
      return serverName
    }
  }
  return id
}

function descriptionFor(id: string, tools: readonly ToolSpec[]): string | null {
  if (!isMcpCategory(id)) {
    return CATEGORY_DESCRIPTIONS[id] ?? null
  }
  const label = tools.find((tool) => tool.categoryLabel)?.categoryLabel
  if (label === undefined || label.trim() === '') {
    return null
  }
  const names = tools
    .slice(0, MCP_TOOL_NAMES_IN_DESCRIPTION)
    .map((tool) => tool.name)
  const available = names.length > 0 ? ` (${names.join(', ')})` : ''
  return `${label.trim()}: ${tools.length} tool${tools.length === 1 ? '' : 's'}${available}.`
}

/**
 * Group already-available specs into the router's menu. Groups are ordered by
 * the fixed category order, then MCP servers by id, then `chat`.
 */
export function buildToolMenu(
  specs: readonly ToolSpec[],
  options?: { chat?: boolean; connectionFailures?: ReadonlyMap<string, string> }
): ToolMenuEntry[] {
  const grouped = new Map<string, ToolSpec[]>()
  for (const spec of specs) {
    const category = spec.category
    if (category === undefined || category.trim() === '') {
      continue
    }
    const bucket = grouped.get(category)
    if (bucket === undefined) {
      grouped.set(category, [spec])
    } else {
      bucket.push(spec)
    }
  }

  const orderedIds = [
    ...CATEGORY_ORDER.filter((id) => grouped.has(id) || options?.connectionFailures?.has(id)),
    ...[...grouped.keys()]
      .filter(
        (id) =>
          !(CATEGORY_ORDER as readonly string[]).includes(id) &&
          isMcpCategory(id)
      )
      .sort()
  ]

  const entries: ToolMenuEntry[] = []
  for (const id of orderedIds) {
    const tools = grouped.get(id) ?? []
    const description = descriptionFor(id, tools)
    if (description === null) {
      continue
    }
    entries.push({ id, description, tools: [...tools] })
  }

  if (options?.chat !== false || entries.length > 0) {
    entries.push({
      id: 'chat',
      description: CATEGORY_DESCRIPTIONS.chat,
      tools: []
    })
  }
  return entries
}

/**
 * Rough token cost of a request body: about one token per four characters.
 * Only used for logging and tests — never a tokenizer count.
 */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4)
}
