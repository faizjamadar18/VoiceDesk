import { describe, expect, it } from 'vitest'
import { shortcutTokens } from '../shared/types'
import { canonicalizeHotkey, isElectronAccelerator, parseHotkey } from './hotkey'

describe('hotkey CapsLock support', () => {
  it('parses and canonicalizes CapsLock and caps aliases with modifiers', () => {
    expect(parseHotkey('Shift+CapsLock')).toEqual({
      key: 'CapsLock',
      ctrl: false,
      alt: false,
      shift: true,
      meta: false
    })
    expect(canonicalizeHotkey('Shift+CapsLock')).toBe('Shift+CapsLock')
    expect(canonicalizeHotkey('shift+caps')).toBe('Shift+CapsLock')
    expect(shortcutTokens('Shift+Caps')).toEqual(['shift', 'capslock'])
    expect(shortcutTokens('Shift+CapsLock')).toEqual(['shift', 'capslock'])
  })

  it('treats CapsLock chords as hook-only rather than Electron globalShortcut accelerators', () => {
    expect(isElectronAccelerator('Shift+CapsLock')).toBe(false)
    expect(isElectronAccelerator('Control+CapsLock')).toBe(false)
    expect(isElectronAccelerator('Control+Shift')).toBe(false)
    expect(isElectronAccelerator('Control+Alt+Space')).toBe(true)
  })
})
