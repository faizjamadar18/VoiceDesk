import { describe, expect, it } from 'vitest'
import { buildKeyBinding } from './key-hook'
import { formatHotkey, isElectronAccelerator, parseHotkey } from './hotkey'

const KEYCODES = {
  Escape: 1,
  Tab: 15,
  Space: 57,
  Semicolon: 39,
  F8: 66,
  ArrowUp: 57416,
  Ctrl: 29,
  Shift: 42,
  Alt: 56,
  Meta: 3675
}

describe('hotkey parsing', () => {
  it('parses modifier chords and extended main keys', () => {
    expect(parseHotkey('Control+Tab')).toEqual({
      key: 'Tab',
      ctrl: true,
      alt: false,
      shift: false,
      meta: false
    })
    expect(parseHotkey('Alt+Up')?.key).toBe('Up')
    expect(parseHotkey('Control+Shift+Space')?.key).toBe('Space')
    expect(parseHotkey('Alt+PageDown')?.key).toBe('PageDown')
    expect(parseHotkey('Control+;')?.key).toBe(';')
    expect(parseHotkey('Meta+ArrowLeft')?.key).toBe('Left')
  })

  it('formats parsed shortcuts back to canonical accelerators', () => {
    expect(formatHotkey(parseHotkey('Alt+PageDown')!)).toBe('Alt+PageDown')
    expect(formatHotkey(parseHotkey('Control+;')!)).toBe('Control+;')
    expect(formatHotkey(parseHotkey('Control+Shift')!)).toBe('Control+Shift')
  })

  it('distinguishes global accelerators from hook-only chords', () => {
    expect(isElectronAccelerator('Control+Shift')).toBe(false)
    expect(isElectronAccelerator('Control+Tab')).toBe(true)
    expect(isElectronAccelerator('F8')).toBe(true)
  })

  it('maps extended keys onto the low-level hook key codes', () => {
    expect(buildKeyBinding(parseHotkey('Control+Tab')!, KEYCODES)).toEqual({
      modifierGroups: [[29]],
      mainCode: 15,
      escapeCode: 1
    })
    expect(buildKeyBinding(parseHotkey('Alt+Up')!, KEYCODES)).toEqual({
      modifierGroups: [[56]],
      mainCode: 57416,
      escapeCode: 1
    })
    expect(buildKeyBinding(parseHotkey('Control+;')!, KEYCODES)).toEqual({
      modifierGroups: [[29]],
      mainCode: 39,
      escapeCode: 1
    })
  })
})
