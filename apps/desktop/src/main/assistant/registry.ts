/**
 * In-memory tool registry, mirroring ToolRegistry in apps/api/app/tools.py.
 * Tools are offered sorted by name, so the menu is stable across runs.
 */

import {
  DEFAULT_NATIVE_ACTION_TOGGLES,
  type NativeActionToggles
} from '../../shared/types'
import type { JsonSchema, Tool, ToolSpec } from './types'

export interface RegistrySpecsContext {
  transcript?: string
  selectedText?: string | null
  targetEditable?: boolean | null
  hasFreshStagedPrompt?: boolean
  toggles?: NativeActionToggles
  installedAppNames?: readonly string[]
  isToolAvailable?: (toolName: string) => boolean
}

export function transcriptMentionsPrompt(text: string): boolean {
  const lowered = text.toLowerCase()
  return lowered.includes('prompt') || lowered.includes('プロンプト')
}

export function describeOpenAppWithInstalledApps(
  baseDescription: string,
  installedAppNames?: readonly string[]
): string {
  if (!installedAppNames || installedAppNames.length === 0) {
    return baseDescription
  }
  const names = installedAppNames.map((name) => name.trim()).filter(Boolean)
  if (names.length === 0) {
    return baseDescription
  }
  return (
    baseDescription +
    '\n\nApps installed on THIS device — when the user asks to open one of these ' +
    '(in any language, even if their words were mis-transcribed), pass its EXACT ' +
    'name shown here as app, so VoiceDesk opens the native app rather than the website: ' +
    names.join(', ') +
    '.'
  )
}

export class ToolRegistry {
  private readonly tools = new Map<string, Tool>()

  register(tool: Tool): void {
    this.tools.set(tool.spec.name, tool)
  }

  get(name: string): Tool | undefined {
    return this.tools.get(name)
  }

  /** Remove a tool. Returns true when something was removed. Idempotent. */
  delete(name: string): boolean {
    return this.tools.delete(name)
  }

  /** Tools sorted by name (code-unit order), independent of registration order. */
  specs(): ToolSpec[] {
    return [...this.tools.values()]
      .map((tool) => tool.spec)
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
  }

  /**
   * Tools filtered and adapted for the current turn's toggles, selection,
   * editable state, prompt-follow-up gate, and installed app catalog.
   */
  specsForContext(context: RegistrySpecsContext = {}): ToolSpec[] {
    const toggles = context.toggles ?? DEFAULT_NATIVE_ACTION_TOGGLES
    const hasSelection = (context.selectedText ?? '').trim().length > 0
    const results: ToolSpec[] = []

    for (const spec of this.specs()) {
      if (context.isToolAvailable && !context.isToolAvailable(spec.name)) {
        continue
      }
      if (spec.name === 'open_app') {
        if (toggles.openApp === false) continue
        const description = describeOpenAppWithInstalledApps(
          spec.description,
          context.installedAppNames
        )
        results.push(description === spec.description ? spec : { ...spec, description })
        continue
      }
      if (spec.name === 'edit_text') {
        if (
          toggles.editText === false ||
          context.targetEditable === false ||
          !hasSelection
        ) {
          continue
        }
        results.push(spec)
        continue
      }
      if (spec.name === 'draft_reply') {
        if (toggles.insertText === false) continue
        results.push(spec)
        continue
      }
      if (spec.name === 'create_prompt') {
        if (toggles.createPrompt === false) continue
        if (
          context.transcript !== undefined &&
          !transcriptMentionsPrompt(context.transcript) &&
          !context.hasFreshStagedPrompt
        ) {
          continue
        }
        results.push(spec)
        continue
      }
      if (spec.name === 'look_at_screen') {
        if (toggles.insertText === false) continue
        results.push(spec)
        continue
      }
      results.push(spec)
    }

    return results
  }

  functionDeclarations(): Array<{
    name: string
    description: string
    parameters: JsonSchema
  }> {
    return functionDeclarationsFromSpecs(this.specs())
  }
}

export function functionDeclarationsFromSpecs(
  specs: ToolSpec[]
): Array<{ name: string; description: string; parameters: JsonSchema }> {
  return specs.map((spec) => ({
    name: spec.name,
    description: spec.description,
    parameters: spec.parameters
  }))
}
