/**
 * Call 1 of the two-call planner: pick categories, never tools.
 *
 * The router sees the user's exact words and a small category menu. It has no
 * tool definitions, no selection, no images, no memory, and cannot execute
 * anything. Its reply is parsed defensively: anything unusable means "unclear"
 * and the planner asks one short question instead of sending the whole catalog.
 */

import type { ToolMenuEntry } from './tool-menu'
import type { LlmClient } from './types'

export const ROUTER_SYSTEM_PROMPT =
  'Choose which available category can handle the user\'s request. Prefer one category. Choose two only if both are needed or both are plausible from the wording and context. Choose chat for an ordinary question that needs no tool. If you cannot tell what the user means, return unclear. Use only IDs from the supplied menu. Return JSON only: {"categories":["id"]} or {"categories":[],"status":"unclear"}. Do not answer the user or perform the action.'

const ROUTER_MAX_TOKENS = 96
export const PANEL_FOCUS_NOTE = 'The open assistant panel shows your last answer. Resolve ambiguous references (this, it) from that answer. For a summary or rewrite of it, choose ONLY chat and return the revised text directly. Never type or edit in an app unless explicitly requested. An explicitly named subject takes priority.'
const MAX_CATEGORIES = 2
const MAX_PREVIOUS_ACTION_CHARS = 160

export interface RouterHint {
  panelVisible?: boolean
  activeApp?: string | null
  previousAction?: string | null
  hasSelection?: boolean
  hasScreenshot?: boolean
  hasReminder?: boolean
}

export type RouteResult =
  | { status: 'ok'; categories: string[] }
  | { status: 'unclear' }

const UNCLEAR: RouteResult = { status: 'unclear' }

/** Ask the model for category IDs, then keep only valid, offered ones. */
export async function chooseCategories(
  client: LlmClient,
  transcript: string,
  menu: readonly ToolMenuEntry[],
  hint: RouterHint
): Promise<RouteResult> {
  if (typeof client.complete !== 'function') {
    return UNCLEAR
  }

  let raw: string
  try {
    raw = await client.complete(buildRouterMessage(transcript, menu, hint), {
      system: ROUTER_SYSTEM_PROMPT,
      maxTokens: ROUTER_MAX_TOKENS,
      temperature: 0
    })
  } catch {
    return UNCLEAR
  }

  return parseRouteResult(raw, menu)
}

export function buildRouterMessage(
  transcript: string,
  menu: readonly ToolMenuEntry[],
  hint: RouterHint
): string {
  const lines: string[] = ['Categories:']
  for (const entry of menu) {
    lines.push(`${entry.id} — ${entry.description}`)
  }

  const context: string[] = []
  const activeApp = (hint.activeApp ?? '').trim()
  if (activeApp !== '') {
    context.push(`active app: ${activeApp}`)
  }
  if (hint.panelVisible) {
    context.push(PANEL_FOCUS_NOTE)
  }
  if (hint.hasSelection && !hint.hasScreenshot) {
    context.push('For ambiguous references use the selected text. Summarize it in chat without a screenshot. Explicit subjects take priority.')
  }
  if (hint.hasSelection !== undefined) {
    context.push(`text selected: ${hint.hasSelection ? 'yes' : 'no'}`)
  }
  if (hint.hasScreenshot !== undefined) {
    context.push(`screenshot attached: ${hint.hasScreenshot ? 'yes' : 'no'}`)
  }
  if (hint.hasReminder !== undefined) {
    context.push(`reminder visible: ${hint.hasReminder ? 'yes' : 'no'}`)
    if (hint.hasReminder && menu.some(entry => entry.id === 'reminders')) {
      context.push('snooze or dismiss this notification: reminders')
    }
  }

  const previousAction = firstLine(hint.previousAction ?? '').slice(
    0,
    MAX_PREVIOUS_ACTION_CHARS
  )

  if (context.length > 0 || previousAction !== '') {
    lines.push('', 'Context:')
    if (context.length > 0) {
      lines.push(context.join(' | '))
    }
    if (previousAction !== '') {
      lines.push(`previous action: ${previousAction}`)
    }
  }

  lines.push('', `Request: "${transcript}"`)
  return lines.join('\n')
}

/** Parse the router's JSON without ever throwing. */
export function parseRouteResult(
  raw: string,
  menu: readonly ToolMenuEntry[]
): RouteResult {
  const parsed = firstJsonObject(raw)
  if (parsed === null) {
    return UNCLEAR
  }
  const status = parsed['status']
  if (status === 'unclear') {
    return UNCLEAR
  }
  const categories = parsed['categories']
  if (!Array.isArray(categories)) {
    return UNCLEAR
  }

  const offered = new Set(menu.map((entry) => entry.id))
  const kept: string[] = []
  for (const value of categories) {
    if (typeof value !== 'string') {
      continue
    }
    if (!offered.has(value) || kept.includes(value)) {
      continue
    }
    kept.push(value)
    if (kept.length === MAX_CATEGORIES) {
      break
    }
  }
  if (kept.length === 0) {
    return UNCLEAR
  }
  return { status: 'ok', categories: kept }
}

/** Strip fences, then take the first balanced JSON object in the text. */
function firstJsonObject(raw: string): Record<string, unknown> | null {
  const text = stripCodeFences(raw)
  const start = text.indexOf('{')
  if (start === -1) {
    return null
  }
  for (let end = start + 1; end <= text.length; end += 1) {
    const candidate = text.slice(start, end + 1)
    let value: unknown
    try {
      value = JSON.parse(candidate)
    } catch {
      continue
    }
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      return value as Record<string, unknown>
    }
  }
  return null
}

function stripCodeFences(raw: string): string {
  return raw
    .replace(/```[A-Za-z0-9_-]*/g, '')
    .replace(/```/g, '')
    .trim()
}

function firstLine(text: string): string {
  return text.trim().split(/\r?\n/)[0].trim()
}
