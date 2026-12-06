import { describe, expect, it } from 'vitest'
import {
  MAX_SHORTCUTS_PER_MODE,
  acceleratorToDisplayKeys,
  canonicalizeAccelerator,
  displayKeysToAccelerator,
  domKeyToDisplayKey,
  findTriggerContainingChord,
  formatShortcutForDisplay,
  isReservedCombination,
  shortcutKey,
  validateHandsFreeKeys,
  validateShortcutForDuplicate,
  validateShortcutKeys
} from './shortcut-keys'

describe('shortcut key conversion', () => {
  it('renders Control+Alt in VoiceOS modifier order (Alt then Ctrl)', () => {
    expect(acceleratorToDisplayKeys('Control+Alt')).toEqual(['option-left', 'control-left'])
    expect(acceleratorToDisplayKeys('Control+Shift')).toEqual(['control-left', 'shift-left'])
  })

  it('round-trips the supported accelerator forms', () => {
    for (const accelerator of [
      'Control+Alt',
      'Control+Shift',
      'Control+Shift+Space',
      'Alt+F8',
      'Meta+Tab',
      'Control+Semicolon'
    ]) {
      expect(displayKeysToAccelerator(acceleratorToDisplayKeys(accelerator))).toBe(
        accelerator === 'Control+Semicolon' ? 'Control+;' : accelerator
      )
    }
  })

  it('maps DOM keyboard codes to the display keys the keycaps use', () => {
    expect(domKeyToDisplayKey({ code: 'ControlLeft', key: 'Control' })).toBe('control-left')
    expect(domKeyToDisplayKey({ code: 'ControlRight', key: 'Control' })).toBe('control-right')
    expect(domKeyToDisplayKey({ code: 'AltLeft', key: 'Alt' })).toBe('option-left')
    expect(domKeyToDisplayKey({ code: 'AltRight', key: 'Alt' })).toBe('option-right')
    expect(domKeyToDisplayKey({ code: 'ShiftLeft', key: 'Shift' })).toBe('shift-left')
    expect(domKeyToDisplayKey({ code: 'MetaLeft', key: 'Meta' })).toBe('command-left')
    expect(domKeyToDisplayKey({ code: 'KeyV', key: 'v' })).toBe('v')
    expect(domKeyToDisplayKey({ code: 'Digit1', key: '1' })).toBe('1')
    expect(domKeyToDisplayKey({ code: 'F8', key: 'F8' })).toBe('f8')
    expect(domKeyToDisplayKey({ code: 'Space', key: ' ' })).toBe('space')
    expect(domKeyToDisplayKey({ code: 'Semicolon', key: ';' })).toBe(';')
    expect(domKeyToDisplayKey({ code: 'Unidentified', key: 'x' })).toBeNull()
  })
})

describe('shortcut validation', () => {
  it('allows modifier-only chords with at least two modifiers', () => {
    expect(validateShortcutKeys(['control-left', 'shift-left'])).toEqual({
      ok: true,
      accelerator: 'Control+Shift'
    })
  })

  it('rejects a single modifier key', () => {
    const result = validateShortcutKeys(['control-left'])
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('two modifier keys')
  })

  it('rejects a plain letter but allows a function key on its own', () => {
    expect(validateShortcutKeys(['a']).ok).toBe(false)
    expect(validateShortcutKeys(['f8'])).toEqual({ ok: true, accelerator: 'F8' })
  })

  it('rejects reserved system combinations', () => {
    expect(isReservedCombination(['control-left', 'c'], 'win32')).toBe('Reserved for copying')
    expect(isReservedCombination(['option-left', 'tab'], 'win32')).toBe(
      'System app switching (Alt+Tab)'
    )
    expect(isReservedCombination(['control-left', 'shift-left', 'c'], 'win32')).toBeNull()
  })

  it('rejects a shortcut already used by the other mode', () => {
    const result = validateShortcutKeys(['control-left', 'alt-left'], {
      otherHotkey: 'Control+Alt',
      otherLabel: 'Dictation Mode'
    })
    expect(result.ok).toBe(false)
    if (!result.ok) expect(result.error).toContain('Dictation Mode')
  })

  it('rejects more than five keys and unsupported keys', () => {
    const tooMany = validateShortcutKeys([
      'control-left',
      'shift-left',
      'alt-left',
      'a',
      'b',
      'c'
    ])
    expect(tooMany.ok).toBe(false)
    if (!tooMany.ok) expect(tooMany.error).toContain('Maximum 5 keys')

    const unsupported = validateShortcutKeys(['control-left', 'f13'])
    expect(unsupported.ok).toBe(false)
  })

  it('does not capture Escape as a display key', () => {
    expect(domKeyToDisplayKey({ code: 'Escape', key: 'Escape' })).toBeNull()
  })
})

describe('multi-shortcut duplicate validation', () => {
  it('exports MAX_SHORTCUTS_PER_MODE, shortcutKey, and canonicalizeAccelerator', () => {
    expect(MAX_SHORTCUTS_PER_MODE).toBe(5)
    expect(shortcutKey('Shift+Control')).toBe('control+shift')
    expect(canonicalizeAccelerator('Alt+Ctrl')).toBe('Control+Alt')
  })

  it('returns VoiceOS duplicate messages for same-mode and cross-mode collisions', () => {
    expect(
      validateShortcutForDuplicate('Alt+Ctrl', {
        mode: 'agent',
        sameModeHotkeys: ['Control+Alt', 'Alt+F8'],
        otherModeHotkeys: ['Control+Shift'],
        editingIndex: 1
      })
    ).toBe('This key combination is already used by another agent trigger')

    expect(
      validateShortcutForDuplicate('Control+Shift', {
        mode: 'dictation',
        sameModeHotkeys: ['Control+Shift', 'Control+Space'],
        otherModeHotkeys: ['Control+Alt'],
        editingIndex: 1
      })
    ).toBe('This key combination is already used by another dictation trigger')

    expect(
      validateShortcutForDuplicate('Control+Shift', {
        mode: 'agent',
        sameModeHotkeys: ['Control+Alt'],
        otherModeHotkeys: ['Control+Shift']
      })
    ).toBe('This key combination is already used by your dictation trigger')

    expect(
      validateShortcutForDuplicate('Control+Alt', {
        mode: 'dictation',
        sameModeHotkeys: ['Control+Shift'],
        otherModeHotkeys: ['Control+Alt']
      })
    ).toBe('This key combination is already used by your agent trigger')
  })

  it('excludes editingIndex when validating a shortcut in the same mode', () => {
    expect(
      validateShortcutForDuplicate('Control+Alt', {
        mode: 'agent',
        sameModeHotkeys: ['Control+Alt', 'Alt+F8'],
        otherModeHotkeys: ['Control+Shift'],
        editingIndex: 0
      })
    ).toBeNull()
  })

  it('validates multi-shortcut rules inside validateShortcutKeys', () => {
    expect(
      validateShortcutKeys(['option-left', 'control-left'], {
        mode: 'agent',
        sameModeHotkeys: ['Control+Alt', 'Alt+F8'],
        otherModeHotkeys: ['Control+Shift'],
        editingIndex: 0
      })
    ).toEqual({
      ok: true,
      accelerator: 'Control+Alt'
    })

    expect(
      validateShortcutKeys(['option-left', 'control-left'], {
        mode: 'agent',
        sameModeHotkeys: ['Control+Alt', 'Alt+F8'],
        otherModeHotkeys: ['Control+Shift'],
        editingIndex: 1
      })
    ).toEqual({
      ok: false,
      error: 'This key combination is already used by another agent trigger'
    })

    expect(
      validateShortcutKeys(['control-left', 'shift-left'], {
        mode: 'agent',
        sameModeHotkeys: ['Control+Alt'],
        otherModeHotkeys: ['Control+Shift']
      })
    ).toEqual({
      ok: false,
      error: 'This key combination is already used by your dictation trigger'
    })
  })
})

describe('hands-free containment and validation', () => {
  it('findTriggerContainingChord detects exact and superset triggers regardless of aliases or order', () => {
    expect(
      findTriggerContainingChord('Ctrl+Shift', ['Control+Alt', 'Shift+Control+Space'])
    ).toBe('Shift+Control+Space')
    expect(findTriggerContainingChord('Alt+Ctrl', ['Control+Alt', 'Control+Shift'])).toBe(
      'Control+Alt'
    )
    expect(findTriggerContainingChord('Control+Shift+Space', ['Control+Shift'])).toBeNull()
    expect(findTriggerContainingChord('', ['Control+Alt'])).toBeNull()
    expect(findTriggerContainingChord('Control+Alt', [])).toBeNull()
  })

  it('formatShortcutForDisplay formats accelerators and display keys per platform', () => {
    expect(formatShortcutForDisplay('Control+Shift+Space', 'win32')).toBe(
      'Ctrl control + ⇧ shift + space'
    )
    expect(formatShortcutForDisplay('Control+Shift+Space', 'darwin')).toBe(
      '⌃ control + ⇧ shift + space'
    )
    expect(formatShortcutForDisplay(['control-left', 'option-left'], 'win32')).toBe(
      'Alt alt + Ctrl control'
    )
  })

  it('validateShortcutKeys rejects triggers that contain the hands-free shortcut', () => {
    expect(
      validateShortcutKeys(['control-left', 'shift-left', 'space'], {
        mode: 'agent',
        sameModeHotkeys: ['Control+Alt'],
        otherModeHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space',
        platform: 'win32'
      })
    ).toEqual({
      ok: false,
      error:
        'This trigger contains your hands-free shortcut (Ctrl control + ⇧ shift + space) and would always activate it'
    })

    expect(
      validateShortcutKeys(['control-left', 'shift-left', 'space'], {
        mode: 'dictation',
        sameModeHotkeys: ['Alt+Shift'],
        otherModeHotkeys: ['Control+Alt'],
        handsFreeHotkey: 'Control+Shift',
        platform: 'darwin'
      })
    ).toEqual({
      ok: false,
      error:
        'This trigger contains your hands-free shortcut (⌃ control + ⇧ shift) and would always activate it'
    })

    // Shorter trigger than handsFreeHotkey is allowed
    expect(
      validateShortcutKeys(['control-left', 'shift-left'], {
        mode: 'dictation',
        sameModeHotkeys: ['Alt+Shift'],
        otherModeHotkeys: ['Control+Alt'],
        handsFreeHotkey: 'Control+Shift+Space',
        platform: 'win32'
      })
    ).toEqual({
      ok: true,
      accelerator: 'Control+Shift'
    })
  })

  it('validateHandsFreeKeys enforces modifiers, reserved chords, and trigger containment', () => {
    expect(validateHandsFreeKeys([])).toEqual({
      ok: false,
      error: 'Press keys to add a shortcut.'
    })

    expect(
      validateHandsFreeKeys(['control-left', 'shift-left', 'option-left', 'a', 'b', 'c'])
    ).toEqual({
      ok: false,
      error: 'Maximum 5 keys allowed'
    })

    expect(validateHandsFreeKeys(['control-left', 'f13'])).toEqual({
      ok: false,
      error: 'That key combination is not supported. Try another one.'
    })

    expect(validateHandsFreeKeys(['control-left', 'c'], { platform: 'win32' })).toEqual({
      ok: false,
      error: 'Reserved for copying'
    })

    for (const noModifier of [['f8'], ['space'], ['a']]) {
      expect(validateHandsFreeKeys(noModifier)).toEqual({
        ok: false,
        error:
          "Include at least one modifier key (fn, ⌃, ⌥, ⌘, ⇧) or mouse button so normal typing can't trigger hands-free mode."
      })
    }

    expect(
      validateHandsFreeKeys(['control-left', 'option-left'], {
        agentHotkeys: ['Control+Alt'],
        dictationHotkeys: ['Control+Shift'],
        platform: 'win32'
      })
    ).toEqual({
      ok: false,
      error:
        'Add another key: pressing the Alt alt + Ctrl control trigger would always activate this shortcut'
    })

    expect(
      validateHandsFreeKeys(['control-left'], {
        agentHotkeys: ['Control+Alt'],
        dictationHotkeys: ['Control+Shift'],
        platform: 'darwin'
      })
    ).toEqual({
      ok: false,
      error:
        'Add another key: pressing the ⌥ option + ⌃ control trigger would always activate this shortcut'
    })

    expect(
      validateHandsFreeKeys(['control-left', 'shift-left', 'space'], {
        agentHotkeys: ['Control+Alt'],
        dictationHotkeys: ['Control+Shift'],
        platform: 'win32'
      })
    ).toEqual({
      ok: true,
      accelerator: 'Control+Shift+Space'
    })
  })
})
