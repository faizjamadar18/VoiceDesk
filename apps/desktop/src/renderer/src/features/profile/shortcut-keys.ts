/**
 * Convert between the persisted Electron accelerator strings
 * (`Control+Shift+Space`) and the key names the VoiceOS keycap component
 * renders (`control-left`, `shift-left`, `space`).
 *
 * The capture editor works on display keys, matching VoiceOS, and only turns
 * them into an accelerator when the user saves.
 */

import {
  DEFAULT_DICTATION_HOTKEY,
  DEFAULT_HOTKEY,
  MAX_SHORTCUTS_PER_MODE,
  findTriggerContainingChord,
  shortcutKey,
  type KestrelSettings
} from '../../../../shared/types'

export { MAX_SHORTCUTS_PER_MODE, findTriggerContainingChord, shortcutKey }

export const MAX_SHORTCUT_KEYS = 5

export type ShortcutPlatform = 'darwin' | 'win32' | 'linux'
export type ShortcutMode = 'agent' | 'dictation'

const MODIFIER_DISPLAY: Record<string, string> = {
  control: 'control-left',
  ctrl: 'control-left',
  commandorcontrol: 'control-left',
  cmdorctrl: 'control-left',
  alt: 'option-left',
  option: 'option-left',
  shift: 'shift-left',
  meta: 'command-left',
  super: 'command-left',
  command: 'command-left',
  cmd: 'command-left',
  win: 'command-left',
  windows: 'command-left'
}

const MAIN_KEY_ALIASES: Record<string, string> = {
  space: 'space',
  tab: 'tab',
  enter: 'enter',
  return: 'enter',
  backspace: 'backspace',
  delete: 'delete',
  del: 'delete',
  insert: 'insert',
  home: 'home',
  end: 'end',
  pageup: 'pageup',
  pagedown: 'pagedown',
  up: 'up',
  arrowup: 'up',
  down: 'down',
  arrowdown: 'down',
  left: 'left',
  arrowleft: 'left',
  right: 'right',
  arrowright: 'right',
  semicolon: ';',
  ';': ';',
  equal: '=',
  '=': '=',
  comma: ',',
  ',': ',',
  minus: '-',
  '-': '-',
  period: '.',
  '.': '.',
  slash: '/',
  '/': '/',
  backquote: '`',
  '`': '`',
  bracketleft: '[',
  '[': '[',
  backslash: '\\',
  '\\': '\\',
  bracketright: ']',
  ']': ']',
  quote: "'",
  "'": "'",
  capslock: 'caps',
  caps: 'caps'
}

const MAIN_ACCELERATOR_TOKENS: Record<string, string> = {
  space: 'Space',
  tab: 'Tab',
  enter: 'Enter',
  backspace: 'Backspace',
  delete: 'Delete',
  insert: 'Insert',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pagedown: 'PageDown',
  up: 'Up',
  down: 'Down',
  left: 'Left',
  right: 'Right',
  caps: 'CapsLock'
}

const MODIFIER_ACCELERATOR_TOKENS: Record<string, string> = {
  'control-left': 'Control',
  'control-right': 'Control',
  'ctrl-left': 'Control',
  'ctrl-right': 'Control',
  'option-left': 'Alt',
  'option-right': 'Alt',
  'alt-left': 'Alt',
  'alt-right': 'Alt',
  'shift-left': 'Shift',
  'shift-right': 'Shift',
  'command-left': 'Meta',
  'command-right': 'Meta',
  'cmd-left': 'Meta',
  'cmd-right': 'Meta',
  'meta-left': 'Meta',
  'meta-right': 'Meta',
  'win-left': 'Meta',
  'win-right': 'Meta'
}

const PUNCTUATION = new Set([';', '=', ',', '-', '.', '/', '`', '[', '\\', ']', "'"])
const FUNCTION_KEY = /^f(?:[1-9]|1[0-2])$/

const DOM_CODE_MAP: Record<string, string> = {
  ControlLeft: 'control-left',
  ControlRight: 'control-right',
  AltLeft: 'option-left',
  AltRight: 'option-right',
  ShiftLeft: 'shift-left',
  ShiftRight: 'shift-right',
  MetaLeft: 'command-left',
  MetaRight: 'command-right',
  Space: 'space',
  Tab: 'tab',
  Enter: 'enter',
  Backspace: 'backspace',
  Delete: 'delete',
  Insert: 'insert',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Semicolon: ';',
  Equal: '=',
  Comma: ',',
  Minus: '-',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  BracketLeft: '[',
  Backslash: '\\',
  BracketRight: ']',
  Quote: "'",
  CapsLock: 'caps'
}

export interface DuplicateShortcutValidationOptions {
  mode?: ShortcutMode
  sameModeHotkeys?: readonly string[]
  otherModeHotkeys?: readonly string[]
  /** Index inside `sameModeHotkeys` currently being edited (excluded from collision check). */
  editingIndex?: number
  otherLabel?: string
}

export interface ShortcutValidationOptions extends DuplicateShortcutValidationOptions {
  /** The shortcut in the other mode, so the two can never collide. */
  otherHotkey?: string
  /** The hands-free shortcut, so no mode trigger can contain it. */
  handsFreeHotkey?: string
  platform?: ShortcutPlatform
}

export interface HandsFreeValidationOptions {
  agentHotkeys?: readonly string[]
  dictationHotkeys?: readonly string[]
  platform?: ShortcutPlatform
}

const HANDS_FREE_NEEDS_MODIFIER_MESSAGE =
  "Include at least one modifier key (fn, ⌃, ⌥, ⌘, ⇧) or mouse button so normal typing can't trigger hands-free mode."

const DISPLAY_MODIFIER_LEGACY: Record<string, string> = {
  command: 'command-left',
  control: 'control-left',
  option: 'option-left',
  shift: 'shift-left',
  alt: 'option-left',
  ctrl: 'control-left',
  cmd: 'command-left',
  meta: 'command-left',
  win: 'command-left'
}

function formatDisplayKeyToken(key: string, platform: ShortcutPlatform): string {
  const lower = key.trim().toLowerCase()
  const normalized = DISPLAY_MODIFIER_LEGACY[lower] ?? lower
  if (normalized.includes('-')) {
    const [baseKey] = normalized.split('-')
    switch (baseKey) {
      case 'command':
        return platform === 'darwin' ? '⌘ command' : '⊞ win'
      case 'control':
        return platform === 'darwin' ? '⌃ control' : 'Ctrl control'
      case 'shift':
        return '⇧ shift'
      case 'fn':
      case 'option':
        return platform === 'darwin' ? '⌥ option' : 'Alt alt'
    }
  }
  return normalized
}

/** Format an accelerator string or display-key array for VoiceOS error messages. */
export function formatShortcutForDisplay(
  acceleratorOrKeys: string | readonly string[],
  platform: ShortcutPlatform = 'win32'
): string {
  const keys =
    typeof acceleratorOrKeys === 'string'
      ? acceleratorToDisplayKeys(acceleratorOrKeys)
      : sortDisplayKeys(acceleratorOrKeys)
  return keys.map((key) => formatDisplayKeyToken(key, platform)).join(' + ')
}

export type ShortcutValidation =
  | { ok: true; accelerator: string }
  | { ok: false; error: string }

/** Best-effort platform detection for the renderer (no Node `process`). */
export function detectShortcutPlatform(): ShortcutPlatform {
  if (typeof navigator !== 'undefined') {
    const platform = navigator.platform ?? ''
    const userAgent = navigator.userAgent ?? ''
    if (/Mac/i.test(platform) || /Mac OS X/i.test(userAgent)) return 'darwin'
    if (/Linux/i.test(platform) || /Linux/i.test(userAgent)) return 'linux'
  }
  return 'win32'
}

function displayPriority(key: string): number {
  const lower = key.toLowerCase()
  if (lower.startsWith('fn')) return 0
  if (lower.startsWith('option') || lower.startsWith('alt')) return 1
  if (lower.startsWith('control') || lower.startsWith('ctrl')) return 2
  if (lower.startsWith('shift')) return 3
  if (lower.startsWith('command') || lower.startsWith('cmd') || lower.startsWith('meta') || lower.startsWith('win')) {
    return 4
  }
  if (lower.startsWith('mouse')) return 5
  return 6
}

const RAW_KEY_NAME_MAP: Record<string, string> = {
  MetaLeft: 'command-left',
  MetaRight: 'command-right',
  ControlLeft: 'control-left',
  ControlRight: 'control-right',
  Control: 'control-left',
  Alt: 'option-left',
  AltGr: 'option-right',
  AltLeft: 'option-left',
  AltRight: 'option-right',
  Option: 'option-left',
  ShiftLeft: 'shift-left',
  ShiftRight: 'shift-right',
  Shift: 'shift-left',
  Meta: 'command-left',
  Command: 'command-left',
  Function: 'fn',
  'Unknown(179)': 'fn_fast',
  KeyA: 'a',
  KeyB: 'b',
  KeyC: 'c',
  KeyD: 'd',
  KeyE: 'e',
  KeyF: 'f',
  KeyG: 'g',
  KeyH: 'h',
  KeyI: 'i',
  KeyJ: 'j',
  KeyK: 'k',
  KeyL: 'l',
  KeyM: 'm',
  KeyN: 'n',
  KeyO: 'o',
  KeyP: 'p',
  KeyQ: 'q',
  KeyR: 'r',
  KeyS: 's',
  KeyT: 't',
  KeyU: 'u',
  KeyV: 'v',
  KeyW: 'w',
  KeyX: 'x',
  KeyY: 'y',
  KeyZ: 'z',
  Digit1: '1',
  Digit2: '2',
  Digit3: '3',
  Digit4: '4',
  Digit5: '5',
  Digit6: '6',
  Digit7: '7',
  Digit8: '8',
  Digit9: '9',
  Digit0: '0',
  Space: 'space',
  Enter: 'enter',
  Return: 'enter',
  Escape: 'esc',
  Backspace: 'backspace',
  Tab: 'tab',
  CapsLock: 'caps',
  Delete: 'delete',
  Insert: 'insert',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
  BackQuote: '`',
  Backquote: '`',
  Semicolon: ';',
  Equal: '=',
  Comma: ',',
  Minus: '-',
  Period: '.',
  Slash: '/',
  BracketLeft: '[',
  Backslash: '\\',
  BracketRight: ']',
  Quote: "'",
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  MouseButtonLeft: 'mouse-left',
  MouseButtonRight: 'mouse-right',
  MouseButtonMiddle: 'mouse-middle'
}

const LEGACY_RAW_KEY_MAP: Record<string, string> = {
  command: 'command-left',
  cmd: 'command-left',
  meta: 'command-left',
  win: 'command-left',
  control: 'control-left',
  ctrl: 'control-left',
  option: 'option-left',
  alt: 'option-left',
  shift: 'shift-left',
  'ctrl-left': 'control-left',
  'ctrl-right': 'control-right',
  'alt-left': 'option-left',
  'alt-right': 'option-right',
  'meta-left': 'command-left',
  'meta-right': 'command-right',
  'cmd-left': 'command-left',
  'cmd-right': 'command-right',
  'win-left': 'command-left',
  'win-right': 'command-right',
  capslock: 'caps'
}

const ONBOARDING_KEY_DISPLAY_ORDER: Record<string, number> = {
  fn: 0,
  fn_fast: 1,
  'control-left': 2,
  'control-right': 3,
  'shift-left': 4,
  'shift-right': 5,
  'option-left': 6,
  'option-right': 7,
  'command-left': 8,
  'command-right': 9
}

/** Normalize raw DOM/uiohook key tokens into VoiceOS keycap tokens. */
export function normalizeRawKeyName(rawKey: string): string {
  const mappedKey = RAW_KEY_NAME_MAP[rawKey]
  if (mappedKey) return mappedKey
  const mouseButtonMatch = rawKey.match(/^MouseButton(\d+)$/)
  if (mouseButtonMatch) {
    return `mouse-button-${mouseButtonMatch[1]}`
  }
  const lower = rawKey.toLowerCase()
  return LEGACY_RAW_KEY_MAP[lower] ?? lower
}

/** Sort onboarding trigger keys using VoiceOS `KEY_DISPLAY_ORDER`. */
export function sortOnboardingTriggerKeys(keys: readonly string[]): string[] {
  return [...keys].sort((a, b) => {
    const orderA = ONBOARDING_KEY_DISPLAY_ORDER[a] ?? 100
    const orderB = ONBOARDING_KEY_DISPLAY_ORDER[b] ?? 100
    return orderA - orderB
  })
}

/** Sort in the VoiceOS display order: Alt, Ctrl, Shift, then the main key. */
export function sortDisplayKeys(keys: readonly string[]): string[] {
  return [...keys].sort((a, b) => displayPriority(a) - displayPriority(b))
}

function acceleratorTokenToDisplay(token: string): string | null {
  const lower = token.toLowerCase()
  if (MODIFIER_DISPLAY[lower]) return MODIFIER_DISPLAY[lower]
  if (/^[a-z]$/.test(lower)) return lower
  if (/^[0-9]$/.test(lower)) return lower
  if (FUNCTION_KEY.test(lower)) return lower
  const alias = MAIN_KEY_ALIASES[lower]
  if (alias) return alias
  if (token.length === 1 && PUNCTUATION.has(token)) return token
  return null
}

/** Turn a stored accelerator into the keycaps shown in settings. */
export function acceleratorToDisplayKeys(accelerator: string): string[] {
  const tokens = accelerator
    .split('+')
    .map((token) => token.trim())
    .filter(Boolean)
  const keys: string[] = []
  for (const token of tokens) {
    const display = acceleratorTokenToDisplay(token)
    if (display && !keys.includes(display)) keys.push(display)
  }
  return sortDisplayKeys(keys)
}

function displayKeyToAcceleratorToken(key: string): string | null {
  const lower = key.toLowerCase()
  const modifier = MODIFIER_ACCELERATOR_TOKENS[lower]
  if (modifier) return modifier
  if (/^[a-z]$/.test(lower)) return lower.toUpperCase()
  if (/^[0-9]$/.test(lower)) return lower
  if (FUNCTION_KEY.test(lower)) return lower.toUpperCase()
  const main = MAIN_ACCELERATOR_TOKENS[lower]
  if (main) return main
  if (key.length === 1 && PUNCTUATION.has(key)) return key
  return null
}

/**
 * Turn captured display keys into a canonical accelerator. Returns null for
 * keys the main-process parser cannot handle, or for more than one main key.
 */
export function displayKeysToAccelerator(keys: readonly string[]): string | null {
  const modifiers: string[] = []
  const mainKeys: string[] = []
  for (const key of keys) {
    const token = displayKeyToAcceleratorToken(key)
    if (!token) return null
    if (token === 'Control' || token === 'Alt' || token === 'Shift' || token === 'Meta') {
      if (!modifiers.includes(token)) modifiers.push(token)
    } else {
      mainKeys.push(token)
    }
  }
  if (mainKeys.length > 1) return null

  const ordered = ['Control', 'Alt', 'Shift', 'Meta'].filter((modifier) =>
    modifiers.includes(modifier)
  )
  return [...ordered, ...mainKeys].join('+')
}

/** Map a DOM KeyboardEvent to a display key. Unsupported keys return null. */
export function domKeyToDisplayKey(event: { code: string; key: string }): string | null {
  if (event.code === 'Escape' || event.key === 'Escape') return null

  const mapped = DOM_CODE_MAP[event.code]
  if (mapped) return mapped

  const letter = /^Key([A-Z])$/.exec(event.code)
  if (letter) return letter[1].toLowerCase()

  const digit = /^Digit([0-9])$/.exec(event.code)
  if (digit) return digit[1]

  const functionKey = /^F([1-9]|1[0-2])$/.exec(event.code)
  if (functionKey) return `f${functionKey[1]}`

  return null
}

function modifierVariants(modifier: string): string[] {
  return [modifier, `${modifier}-left`, `${modifier}-right`]
}

interface ReservedCombination {
  keys: string[]
  reason: string
}

function reservedCombos(modifier: string, key: string, reason: string): ReservedCombination[] {
  return modifierVariants(modifier).map((variant) => ({ keys: [variant, key], reason }))
}

function reservedCombinations(platform: ShortcutPlatform): ReservedCombination[] {
  const common = reservedCombos('control', 'tab', 'Browser tab switching')
  if (platform === 'darwin') {
    return [
      ...common,
      ...reservedCombos('command', 'c', 'Reserved for copying'),
      ...reservedCombos('command', 'v', 'Reserved for pasting'),
      ...reservedCombos('command', 'q', 'System quit command'),
      ...reservedCombos('command', 'w', 'Close window'),
      ...reservedCombos('command', 'tab', 'System app switching')
    ]
  }
  return [
    ...common,
    ...reservedCombos('control', 'c', 'Reserved for copying'),
    ...reservedCombos('control', 'v', 'Reserved for pasting'),
    ...reservedCombos('control', 'w', 'Close tab/window'),
    ...reservedCombos('option', 'tab', 'System app switching (Alt+Tab)'),
    ...reservedCombos('command', 'tab', 'System virtual desktop switching (Win+Tab)')
  ]
}

function sameKeySet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const left = [...a].map((key) => key.toLowerCase()).sort()
  const right = [...b].map((key) => key.toLowerCase()).sort()
  return left.every((key, index) => key === right[index])
}

/** The reserved-combination reason, or null when the chord is free. */
export function isReservedCombination(
  keys: readonly string[],
  platform: ShortcutPlatform = 'win32'
): string | null {
  const normalized = sortDisplayKeys(keys)
  for (const reserved of reservedCombinations(platform)) {
    if (sameKeySet(normalized, sortDisplayKeys(reserved.keys))) return reserved.reason
  }
  return null
}

export function canonicalizeAccelerator(accelerator: string): string {
  return displayKeysToAccelerator(acceleratorToDisplayKeys(accelerator)) ?? accelerator.toUpperCase()
}

/**
 * Return the non-empty shortcut list for one mode, falling back to the legacy
 * single-accelerator field or `null` when neither is configured.
 */
export function resolveConfiguredHotkeys(list: unknown, fallback: unknown): string[] | null {
  if (Array.isArray(list)) {
    const valid = list
      .filter((value): value is string => typeof value === 'string' && value.trim().length > 0)
      .map((value) => value.trim())
    if (valid.length > 0) return valid
  }
  if (typeof fallback === 'string' && fallback.trim().length > 0) {
    return [fallback.trim()]
  }
  return null
}

/** Return the primary (first) configured shortcut for `mode`, or its default. */
export function resolvePrimaryShortcut(
  settings: Partial<KestrelSettings> | null | undefined,
  mode: ShortcutMode
): string {
  if (mode === 'agent') {
    return resolveConfiguredHotkeys(settings?.agentHotkeys, settings?.hotkey)?.[0] ?? DEFAULT_HOTKEY
  }
  return (
    resolveConfiguredHotkeys(settings?.dictationHotkeys, settings?.dictationHotkey)?.[0] ??
    DEFAULT_DICTATION_HOTKEY
  )
}

function acceleratorsMatch(a: string, b: string): boolean {
  return shortcutKey(canonicalizeAccelerator(a)) === shortcutKey(canonicalizeAccelerator(b))
}

const OTHER_MODE_TRIGGER_LABELS: Record<ShortcutMode, string> = {
  agent: 'dictation',
  dictation: 'agent'
}

/**
 * Validate a candidate shortcut against existing shortcuts in the same mode and
 * the opposing mode using VoiceOS-aligned error messages.
 */
export function validateShortcutForDuplicate(
  acceleratorOrKeys: string | readonly string[],
  options: DuplicateShortcutValidationOptions = {}
): string | null {
  const accelerator =
    typeof acceleratorOrKeys === 'string'
      ? acceleratorOrKeys
      : displayKeysToAccelerator(acceleratorOrKeys)
  if (!accelerator) return null

  const { sameModeHotkeys = [], otherModeHotkeys = [], editingIndex, mode, otherLabel } = options

  for (let index = 0; index < sameModeHotkeys.length; index += 1) {
    if (editingIndex !== undefined && index === editingIndex) continue
    const existing = sameModeHotkeys[index]
    if (!existing || !existing.trim()) continue
    if (acceleratorsMatch(accelerator, existing)) {
      return `This key combination is already used by another ${mode ? `${mode} ` : ''}trigger`
    }
  }

  for (const existing of otherModeHotkeys) {
    if (!existing || !existing.trim()) continue
    if (acceleratorsMatch(accelerator, existing)) {
      const targetLabel = mode ? OTHER_MODE_TRIGGER_LABELS[mode] : otherLabel
      return `This key combination is already used by your ${targetLabel ?? "other mode's"} trigger`
    }
  }

  return null
}

function countModifiers(accelerator: string): {
  tokens: string[]
  modifierCount: number
  hasMainKey: boolean
} {
  const tokens = accelerator.split('+')
  const modifierCount = tokens.filter(
    (token) => token === 'Control' || token === 'Alt' || token === 'Shift' || token === 'Meta'
  ).length
  return { tokens, modifierCount, hasMainKey: tokens.length > modifierCount }
}

function prepareShortcutAccelerator(
  keys: readonly string[]
): { ok: true; accelerator: string } | { ok: false; error: string } {
  if (keys.length === 0) {
    return { ok: false, error: 'Press keys to add a shortcut.' }
  }
  if (keys.length > MAX_SHORTCUT_KEYS) {
    return { ok: false, error: `Maximum ${MAX_SHORTCUT_KEYS} keys allowed` }
  }

  const accelerator = displayKeysToAccelerator(keys)
  if (!accelerator) {
    return { ok: false, error: 'That key combination is not supported. Try another one.' }
  }

  return { ok: true, accelerator }
}

export function validateShortcutKeys(
  keys: readonly string[],
  options: ShortcutValidationOptions = {}
): ShortcutValidation {
  const prepared = prepareShortcutAccelerator(keys)
  if (!prepared.ok) return prepared
  const { accelerator } = prepared

  const { tokens, modifierCount, hasMainKey } = countModifiers(accelerator)

  if (hasMainKey) {
    const mainKey = tokens[tokens.length - 1]
    if (modifierCount === 0 && !FUNCTION_KEY.test(mainKey.toLowerCase())) {
      return { ok: false, error: 'Add a modifier key, for example Ctrl, Alt or Shift.' }
    }
  } else if (modifierCount < 2) {
    return { ok: false, error: 'Use two modifier keys, for example Ctrl+Shift.' }
  }

  const platform = options.platform ?? 'win32'
  const reserved = isReservedCombination(keys, platform)
  if (reserved) return { ok: false, error: reserved }

  const duplicateError = validateShortcutForDuplicate(accelerator, options)
  if (duplicateError) {
    return { ok: false, error: duplicateError }
  }

  if (options.otherHotkey) {
    if (acceleratorsMatch(accelerator, options.otherHotkey)) {
      return {
        ok: false,
        error: `This shortcut is already used by ${options.otherLabel ?? 'the other mode'}.`
      }
    }
  }

  if (options.handsFreeHotkey?.trim()) {
    if (findTriggerContainingChord(options.handsFreeHotkey, [accelerator])) {
      return {
        ok: false,
        error: `This trigger contains your hands-free shortcut (${formatShortcutForDisplay(
          options.handsFreeHotkey,
          platform
        )}) and would always activate it`
      }
    }
  }

  return { ok: true, accelerator }
}

/** Validate captured display keys for the hands-free dictation shortcut. */
export function validateHandsFreeKeys(
  keys: readonly string[],
  options: HandsFreeValidationOptions = {}
): ShortcutValidation {
  const prepared = prepareShortcutAccelerator(keys)
  if (!prepared.ok) return prepared
  const { accelerator } = prepared

  const platform = options.platform ?? 'win32'
  const reserved = isReservedCombination(keys, platform)
  if (reserved) return { ok: false, error: reserved }

  const { modifierCount, hasMainKey } = countModifiers(accelerator)
  if (modifierCount === 0) {
    return { ok: false, error: HANDS_FREE_NEEDS_MODIFIER_MESSAGE }
  }

  const triggers = [...(options.agentHotkeys ?? []), ...(options.dictationHotkeys ?? [])].filter(
    (value) => value.trim().length > 0
  )
  const containingTrigger = findTriggerContainingChord(accelerator, triggers)
  if (containingTrigger) {
    return {
      ok: false,
      error: `Add another key: pressing the ${formatShortcutForDisplay(
        containingTrigger,
        platform
      )} trigger would always activate this shortcut`
    }
  }

  if (!hasMainKey && modifierCount < 2) {
    return { ok: false, error: 'Use two modifier keys, for example Ctrl+Shift.' }
  }

  return { ok: true, accelerator }
}

/** Strip Electron's `Error invoking remote method ...` wrapper from an IPC error. */
export function ipcErrorMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error)
  const marker = message.lastIndexOf('Error: ')
  return marker >= 0 ? message.slice(marker + 'Error: '.length) : message
}
