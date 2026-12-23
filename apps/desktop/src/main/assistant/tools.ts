/**
 * Tool registry and built-in tools for Kestrel.
 *
 * A *tool* is a small, named capability with a JSON-Schema signature that a
 * model can call. The registry is the single source of truth for what Kestrel
 * can do, and it produces Google-style function declarations for the planner.
 */

import path from 'node:path'
import { ActionExecutionError, isHttpUrl } from './actions'
import { appLabel } from './app-catalog'
import {
  FileNotFoundError,
  InvalidNameError,
  LocationNotFound,
  TargetExists,
  UnsafeLocation
} from './files'
import { MAX_INSERT_TEXT_CHARS, PromptInsertService } from './prompt-insert'
import {
  createSchedulingTools,
  type SchedulingToolRuntimeDeps
} from '../scheduling/scheduling-tools'
import { ToolRegistry } from './registry'
import {
  ToolGuardError,
  type JsonSchema,
  type NativeToolContext,
  type Tool,
  type ToolContext,
  type ToolOutcome,
  type ToolPreparation,
  type ToolSpec
} from './types'
import { weatherToCard } from './weather'
import { WindowsSearchUnavailable } from './windows-search'

function objectSchema(
  properties: Record<string, unknown>,
  required: string[]
): JsonSchema {
  return {
    type: 'object',
    properties,
    required
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function pad2(value: number): string {
  return value.toString().padStart(2, '0')
}

function searchFilesError(error: unknown): ToolOutcome | null {
  if (error instanceof WindowsSearchUnavailable) {
    return {
      status: 'error',
      action: 'search_files',
      message:
        "I couldn't search your files because Windows Search " +
        'is not available on this PC.'
    }
  }
  return null
}

function readStringArg(
  arguments_: Record<string, unknown>,
  keys: readonly string[]
): string {
  for (const key of keys) {
    const value = arguments_[key]
    if (typeof value === 'string' && value.trim()) {
      return value.trim()
    }
  }
  return ''
}

export class OpenAppTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'open_app',
    description:
      "Open or focus a desktop app, OR open a web page in the user's browser — " +
      'one call handles both. Pass the NAME the user said as `app` to launch/focus ' +
      "an app ('open Spotify', 'switch to Slack', 'open Claude', 'open ChatGPT'; " +
      'aliases like browser=Chrome, code=Cursor/VS Code resolve automatically). ' +
      'IMPORTANT: for anything that is also a website (Slack, Notion, Claude, ' +
      'ChatGPT, Spotify, Linear, …) STILL pass its NAME in `app` — never the ' +
      'URL — and put the site in `url` as a fallback. VoiceDesk opens the ' +
      'installed native app when present, otherwise `url` in the browser. ONLY ' +
      'pass a full https URL as `app` when the user dictated an actual web ' +
      "address ('open arxiv.org'). When the user names a browser ('open it in " +
      "Brave/Edge'), also set `browser`.",
    parameters: objectSchema(
      {
        app: {
          type: 'string',
          description:
            "Name or alias of the app to open (e.g. 'Chrome', 'Spotify', 'Cursor', 'Slack'), OR a full https URL to open a web page."
        },
        app_name: {
          type: 'string',
          description: "Alias for `app`: the installed application's common name or a full https URL."
        },
        url: {
          type: 'string',
          description:
            'Optional fallback website (full https URL) to open in the browser when the app is not installed.'
        },
        browser: {
          type: 'string',
          description:
            "Optional browser name when opening a URL (e.g. 'Chrome', 'Edge', 'Brave', 'Firefox')."
        }
      },
      []
    ),
    risk: 'read',
    requiresConfirmation: false,
    actionLabel: 'open_app',
    category: 'apps'
  }

  async run(
    arguments_: Record<string, unknown>,
    ctx: NativeToolContext
  ): Promise<ToolOutcome> {
    if (ctx.toggles?.openApp === false) {
      throw new ToolGuardError('Open app is turned off in Agent settings.')
    }

    const app = readStringArg(arguments_, ['app', 'app_name', 'appName', 'name'])
    if (!app) {
      return {
        status: 'error',
        action: 'open_app',
        message: 'app_name is required to open an app.'
      }
    }

    const rawUrl = readStringArg(arguments_, ['url', 'website'])
    const url = rawUrl && isHttpUrl(rawUrl) ? rawUrl : null
    const browser = readStringArg(arguments_, ['browser', 'browser_name']) || null

    if (!ctx.dryRun && ctx.executor) {
      try {
        await ctx.executor.openApp(app, {
          ...(url ? { url } : {}),
          ...(browser ? { browser } : {})
        })
      } catch (error) {
        if (error instanceof ActionExecutionError) {
          return {
            status: 'error',
            action: 'open_app',
            message: error.message,
            target: app
          }
        }
        throw error
      }
    }
    return {
      status: 'ok',
      action: 'open_app',
      resultDetails: app,
      message: isHttpUrl(app) ? `Opening ${app}.` : `Opening ${appLabel(app)}.`,
      target: app
    }
  }
}

export class WebSearchTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'web_search',
    description: "Search the web using the user's default browser.",
    parameters: objectSchema(
      { query: { type: 'string', description: 'The search query.' } },
      ['query']
    ),
    risk: 'read',
    requiresConfirmation: false,
    actionLabel: 'browser',
    category: 'information'
  }

  async run(arguments_: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
    const query = String(arguments_['query'])
    const url = `https://www.google.com/search?q=${quotePlus(query)}`
    if (!ctx.dryRun) {
      await ctx.executor.openUrl(url)
    }
    return {
      status: 'ok',
      action: 'browser',
      resultDetails: query,
      message: `Searching the web for ${query}.`,
      url
    }
  }
}

export class TypeTextTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'type_text',
    description: 'Type text into the app the user is currently focused on.',
    parameters: objectSchema(
      { text: { type: 'string', description: 'The text to type.' } },
      ['text']
    ),
    risk: 'write',
    requiresConfirmation: false,
    actionLabel: 'type',
    category: 'writing'
  }

  run(arguments_: Record<string, unknown>, _ctx: ToolContext): ToolOutcome {
    return {
      status: 'ok',
      action: 'type',
      resultDetails: '',
      message: 'Typing that into the focused app.',
      text: String(arguments_['text'])
    }
  }
}

export class CurrentTimeTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'current_time',
    description: 'Tell the user the current local time.',
    parameters: objectSchema({}, []),
    risk: 'read',
    requiresConfirmation: false,
    actionLabel: 'answer',
    category: 'information'
  }

  run(_arguments: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
    const now = ctx.clock()
    return {
      status: 'ok',
      action: 'answer',
      message: `It's ${pad2(now.getHours())}:${pad2(now.getMinutes())}.`
    }
  }
}

export class CurrentDateTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'current_date',
    description: 'Answer requests for the calendar date or day of the week.',
    parameters: objectSchema({}, []),
    risk: 'read',
    requiresConfirmation: false,
    actionLabel: 'answer',
    category: 'information'
  }

  run(_arguments: Record<string, unknown>, ctx: ToolContext): ToolOutcome {
    const now = ctx.clock()
    const year = now.getFullYear().toString().padStart(4, '0')
    return {
      status: 'ok',
      action: 'answer',
      message: `Today is ${year}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())}.`
    }
  }
}

export class SearchFilesTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'search_files',
    description:
      "Search the user's local files by file name or folder path, read only.",
    parameters: objectSchema(
      {
        query: {
          type: 'string',
          description: 'Words to match in a file or folder name.'
        }
      },
      ['query']
    ),
    risk: 'read',
    requiresConfirmation: false,
    actionLabel: 'search_files',
    category: 'local_files'
  }

  async run(arguments_: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
    const query = String(arguments_['query'])
    let found: Array<Record<string, unknown>>
    try {
      found = await ctx.fileSearch.search(query)
    } catch (error) {
      const failure = searchFilesError(error)
      if (failure !== null) {
        return failure
      }
      throw error
    }
    const results = found.map((item) => {
      const kind = item['kind'] === 'folder' ? 'folder' : 'file'
      const name = String(item['name'] ?? '')
      const extension =
        kind === 'folder'
          ? null
          : typeof item['extension'] === 'string'
            ? item['extension'] || null
            : item['extension'] === null
              ? null
              : path.extname(name).toLowerCase() || null
      return {
        name: item['name'],
        path: item['path'],
        kind,
        extension,
        sizeBytes: kind === 'folder' ? null : (item['sizeBytes'] ?? null),
        modified: item['modified'] ?? ''
      }
    })
    return {
      status: 'ok',
      action: 'search_files',
      folder: null,
      totalCount: results.length,
      resultDetails: `${query} · ${results.length}`,
      message: `I found ${results.length} ${results.length === 1 ? 'item' : 'items'} matching "${query}".`,
      results
    }
  }
}

export class ListFolderTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'list_folder',
    description:
      'List the contents of a local folder with each entry’s name, kind, size, and modified date, shown on screen. ' +
      'Folders sort first. Use whenever the user asks to see, open, show, or list what is inside a folder ' +
      '(e.g. Desktop, Documents, Downloads, Pictures, Music, Videos, home, or a named subfolder).',
    parameters: objectSchema(
      {
        folder: {
          type: 'string',
          description:
            "Folder to list: a known folder ('Desktop', 'Documents', 'Downloads', 'Pictures', 'Music', 'Videos', 'home'), " +
            "a path ('~/Documents/Taxes'), or a folder name ('Voice Desk v2')."
        },
        includeHidden: {
          type: 'boolean',
          description: 'Include dotfiles and hidden entries. Defaults to false.'
        }
      },
      ['folder']
    ),
    risk: 'read',
    requiresConfirmation: false,
    actionLabel: 'list_folder',
    category: 'local_files'
  }

  async run(arguments_: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
    const folder = readStringArg(arguments_, ['folder', 'path'])
    if (!folder) {
      return {
        status: 'error',
        action: 'list_folder',
        message: 'A folder name or path is required.'
      }
    }
    if (typeof ctx.fileOps.listFolder !== 'function') {
      return {
        status: 'error',
        action: 'list_folder',
        message: 'Folder listing is not available.'
      }
    }

    const includeHidden = arguments_['includeHidden'] === true
    let listed
    try {
      listed = await ctx.fileOps.listFolder(folder, {
        includeHidden,
        roots: ctx.fileRoots
      })
    } catch (error) {
      if (isFileWriteError(error) || error instanceof FileNotFoundError) {
        return {
          status: 'error',
          action: 'list_folder',
          message: errorMessage(error)
        }
      }
      throw error
    }

    const folderName = path.basename(listed.path) || listed.path
    const itemNoun = listed.totalCount === 1 ? 'item' : 'items'
    return {
      status: 'ok',
      action: 'list_folder',
      folder: listed.path,
      totalCount: listed.totalCount,
      resultDetails: `${folderName} · ${listed.totalCount} ${itemNoun}`,
      message: `I've displayed the ${listed.totalCount} ${itemNoun} in your ${folderName} folder on screen.`,
      results: listed.entries.map((entry) => ({
        name: entry.name,
        path: entry.path,
        kind: entry.kind,
        extension: entry.extension,
        sizeBytes: entry.sizeBytes,
        modified: entry.modified
      }))
    }
  }
}

export class CreateFolderTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'create_folder',
    description:
      'Create one new folder where the user says, or on the Desktop.',
    parameters: objectSchema(
      {
        name: { type: 'string', description: 'The new folder name.' },
        location: {
          type: 'string',
          description:
            "Where to create it, e.g. 'Desktop', 'Downloads', " +
            "'in my Documents'. Defaults to the Desktop."
        }
      },
      ['name']
    ),
    risk: 'write',
    requiresConfirmation: false,
    undo: 'remove_created',
    actionLabel: 'create_folder',
    category: 'local_files'
  }

  async run(arguments_: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
    const name = arguments_['name']
    const location = arguments_['location']
    if (ctx.dryRun) {
      return {
        status: 'ok',
        action: 'create_folder',
        message: `Created folder "${String(name)}".`
      }
    }
    let target: string
    try {
      target = await ctx.fileOps.createFolder(
        String(name),
        location === null || location === undefined ? null : String(location)
      )
    } catch (error) {
      if (isFileWriteError(error)) {
        return {
          status: 'error',
          action: 'create_folder',
          message: errorMessage(error)
        }
      }
      throw error
    }
    return {
      status: 'ok',
      action: 'create_folder',
      resultDetails: target,
      message: `Created "${path.basename(target)}" in ${path.dirname(target)}.`,
      target,
      canUndo: true
    }
  }
}

export class CreateFileTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'create_file',
    description:
      'Create one new, empty file where the user says, or on the Desktop.',
    parameters: objectSchema(
      {
        name: {
          type: 'string',
          description: "The new file name, e.g. 'notes.txt'."
        },
        location: {
          type: 'string',
          description:
            "Where to create it, e.g. 'Desktop', 'Downloads', " +
            "'in my Documents'. Defaults to the Desktop."
        }
      },
      ['name']
    ),
    risk: 'write',
    requiresConfirmation: false,
    undo: 'remove_created',
    actionLabel: 'create_file',
    category: 'local_files'
  }

  async run(arguments_: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
    const name = arguments_['name']
    const location = arguments_['location']
    if (ctx.dryRun) {
      return {
        status: 'ok',
        action: 'create_file',
        message: `Created file "${String(name)}".`
      }
    }
    let target: string
    try {
      target = await ctx.fileOps.createFile(
        String(name),
        location === null || location === undefined ? null : String(location)
      )
    } catch (error) {
      if (isFileWriteError(error)) {
        return {
          status: 'error',
          action: 'create_file',
          message: errorMessage(error)
        }
      }
      throw error
    }
    return {
      status: 'ok',
      action: 'create_file',
      resultDetails: target,
      message: `Created "${path.basename(target)}" in ${path.dirname(target)}.`,
      target,
      canUndo: true
    }
  }
}

export class DeleteFileTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'delete_file',
    description:
      'Move one named file to the Windows Recycle Bin, never deleting it ' +
      'permanently.',
    parameters: objectSchema(
      {
        query: {
          type: 'string',
          description: 'Words from the name of the file to delete.'
        }
      },
      ['query']
    ),
    risk: 'write',
    requiresConfirmation: true,
    actionLabel: 'delete_file',
    category: 'local_files'
  }

  async prepare(
    arguments_: Record<string, unknown>,
    ctx: ToolContext
  ): Promise<ToolPreparation> {
    const rawQuery = arguments_['query']
    const query = (rawQuery === undefined ? '' : String(rawQuery)).trim()
    if (!query) {
      return {
        arguments: arguments_,
        outcome: {
          status: 'unhandled',
          action: 'delete_file',
          message: 'Which file should I delete?'
        }
      }
    }

    let found: Array<Record<string, unknown>>
    try {
      found = await ctx.fileSearch.search(query)
    } catch (error) {
      if (error instanceof WindowsSearchUnavailable) {
        return {
          arguments: arguments_,
          outcome: {
            status: 'error',
            action: 'delete_file',
            message:
              "I can't search your files because Windows Search is " +
              'not available on this PC.'
          }
        }
      }
      throw error
    }

    const existing: Array<Record<string, unknown>> = []
    for (const item of found) {
      if (item['kind'] === 'folder') {
        continue
      }
      let resolved: string
      try {
        resolved = await ctx.fileOps.resolveDeleteTarget(
          String(item['path'] ?? '')
        )
      } catch (error) {
        if (
          error instanceof UnsafeLocation ||
          error instanceof FileNotFoundError
        ) {
          continue
        }
        throw error
      }
      existing.push({
        name: item['name'] || path.basename(resolved),
        path: resolved,
        sizeBytes: item['sizeBytes'],
        modified: item['modified'] || ''
      })
    }

    if (existing.length === 0) {
      return {
        arguments: arguments_,
        outcome: {
          status: 'unhandled',
          action: 'delete_file',
          message: `I couldn't find a file matching "${query}".`
        }
      }
    }

    if (existing.length > 1) {
      return {
        arguments: arguments_,
        outcome: {
          status: 'unhandled',
          action: 'delete_file',
          message:
            `I found ${existing.length} files matching "${query}". ` +
            'Which one do you mean?',
          results: existing
        }
      }
    }

    const only = existing[0]
    return {
      arguments: { path: only['path'] },
      display: String(only['path']),
      message: `Delete "${String(only['name'])}"? Approval needed.`
    }
  }

  async run(arguments_: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
    const target = arguments_['path']
    if (ctx.dryRun) {
      return {
        status: 'ok',
        action: 'delete_file',
        message: 'Moved the file to the Recycle Bin.',
        target: String(target)
      }
    }

    let removed: string
    try {
      removed = await ctx.fileOps.deleteFile(String(target))
    } catch (error) {
      if (
        error instanceof UnsafeLocation ||
        error instanceof FileNotFoundError
      ) {
        return {
          status: 'error',
          action: 'delete_file',
          message: errorMessage(error)
        }
      }
      throw error
    }
    return {
      status: 'ok',
      action: 'delete_file',
      resultDetails: removed,
      message: `Moved "${path.basename(removed)}" to the Recycle Bin.`,
      target: removed
    }
  }
}

export class GetWeatherTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'get_weather',
    description:
      'Get current weather ("weather right now") or a forecast for the requested location.',
    parameters: {
      type: 'object',
      properties: {
        location: {
          type: 'string',
          description:
            "City, state, or country name (e.g. 'India', 'San Francisco', 'London')."
        }
      },
      required: ['location']
    },
    risk: 'read',
    requiresConfirmation: false,
    actionLabel: 'Weather',
    category: 'information'
  }

  prepare(arguments_: Record<string, unknown>): ToolPreparation {
    return { arguments: arguments_ }
  }

  async run(arguments_: Record<string, unknown>, ctx: ToolContext): Promise<ToolOutcome> {
    const location = arguments_['location'] ?? 'Current Location'
    const weather = await ctx.weather.fetch(String(location))
    return {
      status: 'ok',
      action: 'weather',
      message: `Weather for ${weather.location}: ${weather.temperature}, ${weather.condition}.`,
      card: weatherToCard(weather),
      spokenResponse: weather.spoken
    }
  }
}

/** Longest rewritten selection the desktop will paste back. */
export const MAX_EDIT_TEXT_CHARS = 50_000

/**
 * Paste a rewritten version of the user's selection in place of the selection.
 *
 * The desktop owns the paste; this tool only produces the final text. It runs
 * only when the turn carried a captured selection, so a model that calls it
 * while the user asked a plain question gets an honest answer instead.
 */
export class EditTextTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'edit_text',
    description:
      "Replace the user's currently selected text with a new, rewritten " +
      'version. Use this ONLY when the user asks you to CHANGE the selected ' +
      'text: rewrite, edit, rephrase, translate, shorten, lengthen, fix, ' +
      "polish, or otherwise transform it. The user's selected text is " +
      'provided to you as context — return the FULL replacement text in ' +
      '`new_text`, not a diff or summary. The replacement is pasted directly ' +
      "over the selection in the user's active app. Do NOT call this when " +
      'the user asks a QUESTION about the selected text (an opinion, ' +
      'feedback, whether the tone or wording is good, what it means) — answer ' +
      'their question as a normal reply and leave their text untouched.',
    parameters: objectSchema(
      {
        new_text: {
          type: 'string',
          description:
            "The complete rewritten text to paste in place of the user's " +
            'selection. Include the full final text, not just changes.'
        }
      },
      ['new_text']
    ),
    risk: 'write',
    requiresConfirmation: false,
    actionLabel: 'edit_text',
    category: 'writing'
  }

  run(arguments_: Record<string, unknown>, ctx: NativeToolContext): ToolOutcome {
    if (ctx.toggles?.editText === false) {
      throw new ToolGuardError('Edit selected text is turned off in Agent settings.')
    }

    const selection = (ctx.selectedText ?? '').trim()
    if (!selection) {
      return {
        status: 'unhandled',
        action: 'edit_text',
        message:
          'There is no selected text to rewrite. Answer the user normally instead.'
      }
    }

    if (ctx.targetEditable === false) {
      throw new ToolGuardError(
        "The text you selected isn't inside an editable text field, so VoiceDesk can't replace it. Highlight the text inside a writable input or document and try again."
      )
    }

    const raw =
      typeof arguments_['new_text'] === 'string'
        ? arguments_['new_text']
        : typeof arguments_['newText'] === 'string'
          ? arguments_['newText']
          : arguments_['text']
    const newText = (raw === undefined ? '' : String(raw)).trim()
    if (!newText) {
      return {
        status: 'error',
        action: 'edit_text',
        message: 'Replacement text was empty.'
      }
    }
    if (newText.length > MAX_EDIT_TEXT_CHARS) {
      return {
        status: 'error',
        action: 'edit_text',
        message: `Replacement text is too long (${newText.length} characters).`
      }
    }

    return {
      status: 'ok',
      action: 'edit_text',
      resultDetails: '',
      message: 'Updated your selection.',
      text: newText,
      spokenResponse: 'Updated your selection.'
    }
  }
}

export class DraftReplyTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'draft_reply',
    description:
      'Draft a REPLY or MESSAGE to a conversation the user is looking at, for them to review. ' +
      'Use this ONLY when the user explicitly asks you to reply to, respond to, answer, or ' +
      "write back to a message, comment, email, chat, DM, or post they are looking at ('reply to this', " +
      "'answer him', 'write back saying I am in'). Do NOT call it to search, navigate, open something, " +
      'or answer a question about the screen. Write the full reply yourself from the attached screen ' +
      'context. The reply is staged as an editable card and copied to the clipboard — nothing is pasted ' +
      'or sent automatically. Call once and stop without a spoken wrap-up.',
    parameters: objectSchema(
      {
        text: {
          type: 'string',
          description:
            'The complete, final reply text to stage for review. Write it yourself from the screen/conversation content — the full reply, not a summary or placeholder.'
        }
      },
      ['text']
    ),
    risk: 'write',
    requiresConfirmation: false,
    actionLabel: 'draft_reply',
    category: 'writing'
  }

  run(arguments_: Record<string, unknown>, ctx: NativeToolContext): ToolOutcome {
    if (ctx.toggles?.insertText === false) {
      throw new ToolGuardError(
        'Point and ask about your screen is turned off in Agent settings.'
      )
    }

    const raw =
      typeof arguments_['text'] === 'string'
        ? arguments_['text']
        : typeof arguments_['new_text'] === 'string'
          ? arguments_['new_text']
          : ''
    const text = raw.trim()
    if (!text) {
      return {
        status: 'error',
        action: 'draft_reply',
        message: 'text is required — provide the complete reply text to stage.'
      }
    }
    if (text.length > MAX_INSERT_TEXT_CHARS) {
      return {
        status: 'error',
        action: 'draft_reply',
        message: `Text is too long (${text.length} chars). Keep replies under ${MAX_INSERT_TEXT_CHARS} characters.`
      }
    }

    const promptInsert = ctx.promptInsert ?? new PromptInsertService()
    const staged = promptInsert.stageScreenInsert({ text })
    return {
      status: 'ok',
      action: 'draft_reply',
      message: staged.message,
      text: staged.text,
      draftId: staged.draftId,
      spokenResponse: null
    }
  }
}

const CREATE_PROMPT_DESCRIPTION = [
  'Create a ready-to-paste prompt for another AI only when the user asks to create/write/make/build a prompt, or revise a staged prompt. Circling is pointing: screenshots, including AI apps, never imply a prompt request. Answer ordinary questions directly.',
  "Keep the prompt as close as possible to the user's own words, language, tone, order, and level of detail. Remove only nonsemantic fillers such as um/uh and accidental repetition, clean punctuation, resolve explicit self-corrections, and remove the 'create a prompt' wrapper. Preserve every actual request and constraint, including phrases like 'I think', 'maybe', and 'a little'. Use plain prose by default; do not rewrite into an expanded brief unless asked.",
  'For Create Prompt, include ALL captured screenshots by default: omit only true duplicates or screenshots the user explicitly asks to exclude. Use [img N] inline where helpful, and pass all available screenshot_badges minus duplicates and explicit exclusions (or omit on first draft to attach all captures, or on wording-only revisions to preserve existing attachments; pass [] only when requested or when there are no captures).',
  'The prompt is staged with the selected images for review; nothing is pasted or sent by this tool. Do not use draft_reply. After success, stop without an assistant reply or spoken confirmation.'
].join('\n')

export class CreatePromptTool implements Tool {
  readonly spec: ToolSpec = {
    name: 'create_prompt',
    description: CREATE_PROMPT_DESCRIPTION,
    parameters: objectSchema(
      {
        prompt: {
          type: 'string',
          description:
            "The complete prompt, staying close to the user's own words with light cleanup only. No expanded explanation or breakdown. Use [img N] where helpful; omitting a prose reference does not detach its screenshot."
        },
        screenshot_badges: {
          type: 'array',
          items: { type: 'integer', minimum: 1 },
          description:
            'Include ALL available screenshot badges by default. Remove only true duplicates or user-requested exclusions, never based on relevance or necessity. Omit on a first draft to attach all captures, or on wording-only revisions to preserve existing attachments. [] removes all and is only for no captures or an explicit user request for no screenshots.'
        }
      },
      ['prompt']
    ),
    risk: 'write',
    requiresConfirmation: false,
    actionLabel: 'create_prompt',
    category: 'writing'
  }

  run(arguments_: Record<string, unknown>, ctx: NativeToolContext): ToolOutcome {
    if (ctx.toggles?.createPrompt === false) {
      throw new ToolGuardError('Create prompt is turned off in Agent settings.')
    }

    const rawPrompt =
      typeof arguments_['prompt'] === 'string' ? arguments_['prompt'] : ''
    const promptInsert = ctx.promptInsert ?? new PromptInsertService()
    let staged
    try {
      staged = promptInsert.stageCreatePrompt({
        prompt: rawPrompt.trim(),
        screenshot_badges: arguments_['screenshot_badges']
      })
    } catch (error) {
      return {
        status: 'error',
        action: 'create_prompt',
        message: errorMessage(error)
      }
    }

    return {
      status: 'ok',
      action: 'create_prompt',
      message: staged.message,
      promptId: staged.promptId,
      prompt: staged.prompt,
      shots: staged.shots.map((shot) => ({
        badge: shot.badge,
        thumb: shot.thumbDataUrl,
        appName: shot.appName ?? null,
        windowTitle: shot.windowTitle ?? null
      })),
      availableBadges: staged.availableBadges,
      spokenResponse: null
    }
  }
}

function isFileWriteError(error: unknown): boolean {
  return (
    error instanceof UnsafeLocation ||
    error instanceof LocationNotFound ||
    error instanceof TargetExists ||
    error instanceof InvalidNameError
  )
}

function quotePlus(value: string): string {
  return encodeURIComponent(value)
    .replace(/[!'()*]/g, (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    )
    .replace(/%20/g, '+')
}

export interface DefaultRegistryOptions {
  scheduling?: SchedulingToolRuntimeDeps | null
}

function resolveSchedulingDeps(
  options?: DefaultRegistryOptions | SchedulingToolRuntimeDeps | null
): SchedulingToolRuntimeDeps | null {
  if (!options) return null
  if ('store' in options) return options
  return options.scheduling ?? null
}

export function builtinTools(
  options?: DefaultRegistryOptions | SchedulingToolRuntimeDeps | null
): Tool[] {
  const scheduling = resolveSchedulingDeps(options)
  return [
    new OpenAppTool(),
    new WebSearchTool(),
    new TypeTextTool(),
    new CurrentTimeTool(),
    new CurrentDateTool(),
    new SearchFilesTool(),
    new ListFolderTool(),
    new CreateFolderTool(),
    new CreateFileTool(),
    new DeleteFileTool(),
    new GetWeatherTool(),
    new EditTextTool(),
    new DraftReplyTool(),
    new CreatePromptTool(),
    ...(scheduling ? createSchedulingTools(scheduling) : [])
  ]
}

export function builtinToolNames(
  options?: DefaultRegistryOptions | SchedulingToolRuntimeDeps | null
): ReadonlySet<string> {
  return new Set(builtinTools(options).map((tool) => tool.spec.name))
}

export function buildDefaultRegistry(
  _fileOps?: unknown,
  options?: DefaultRegistryOptions | SchedulingToolRuntimeDeps | null
): ToolRegistry {
  const registry = new ToolRegistry()
  for (const tool of builtinTools(options)) {
    registry.register(tool)
  }
  return registry
}
