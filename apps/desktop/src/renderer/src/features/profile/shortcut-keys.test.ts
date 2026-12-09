import { describe, expect, it } from 'vitest'
import {
  acceleratorToDisplayKeys,
  displayKeysToAccelerator,
  domKeyToDisplayKey,
  normalizeRawKeyName,
  sortOnboardingTriggerKeys
} from './shortcut-keys'

describe('shortcut-keys CapsLock & onboarding helpers', () => {
  it('supports CapsLock in accelerator/display/DOM conversions', () => {
    expect(acceleratorToDisplayKeys('Shift+CapsLock')).toEqual(['shift-left', 'caps'])
    expect(acceleratorToDisplayKeys('Shift+Caps')).toEqual(['shift-left', 'caps'])
    expect(displayKeysToAccelerator(['shift-left', 'caps'])).toBe('Shift+CapsLock')
    expect(domKeyToDisplayKey({ code: 'CapsLock', key: 'CapsLock' })).toBe('caps')
  })

  it('normalizes raw key names matching VoiceOS keyNameMap, uiohook tokens, MouseButton*, and legacy keys', () => {
    expect(normalizeRawKeyName('ControlLeft')).toBe('control-left')
    expect(normalizeRawKeyName('ctrl-left')).toBe('control-left')
    expect(normalizeRawKeyName('ctrl-right')).toBe('control-right')
    expect(normalizeRawKeyName('AltLeft')).toBe('option-left')
    expect(normalizeRawKeyName('alt-left')).toBe('option-left')
    expect(normalizeRawKeyName('alt-right')).toBe('option-right')
    expect(normalizeRawKeyName('MetaLeft')).toBe('command-left')
    expect(normalizeRawKeyName('meta-left')).toBe('command-left')
    expect(normalizeRawKeyName('meta-right')).toBe('command-right')
    expect(normalizeRawKeyName('ShiftRight')).toBe('shift-right')
    expect(normalizeRawKeyName('CapsLock')).toBe('caps')
    expect(normalizeRawKeyName('capslock')).toBe('caps')
    expect(normalizeRawKeyName('Space')).toBe('space')
    expect(normalizeRawKeyName('ArrowUp')).toBe('up')
    expect(normalizeRawKeyName('ArrowRight')).toBe('right')
    expect(normalizeRawKeyName('Semicolon')).toBe(';')
    expect(normalizeRawKeyName('BracketLeft')).toBe('[')
    expect(normalizeRawKeyName('PageDown')).toBe('pagedown')
    expect(normalizeRawKeyName('KeyA')).toBe('a')
    expect(normalizeRawKeyName('Digit9')).toBe('9')
    expect(normalizeRawKeyName('Unknown(179)')).toBe('fn_fast')
    expect(normalizeRawKeyName('MouseButtonLeft')).toBe('mouse-left')
    expect(normalizeRawKeyName('MouseButton4')).toBe('mouse-button-4')
    expect(normalizeRawKeyName('control')).toBe('control-left')
    expect(normalizeRawKeyName('alt')).toBe('option-left')
    expect(normalizeRawKeyName('option')).toBe('option-left')
    expect(normalizeRawKeyName('shift')).toBe('shift-left')
    expect(normalizeRawKeyName('command')).toBe('command-left')
  })

  it('sorts onboarding trigger keys in VoiceOS KEY_DISPLAY_ORDER', () => {
    expect(
      sortOnboardingTriggerKeys([
        'space',
        'command-right',
        'command-left',
        'option-right',
        'option-left',
        'shift-right',
        'shift-left',
        'control-right',
        'control-left',
        'fn_fast',
        'fn'
      ])
    ).toEqual([
      'fn',
      'fn_fast',
      'control-left',
      'control-right',
      'shift-left',
      'shift-right',
      'option-left',
      'option-right',
      'command-left',
      'command-right',
      'space'
    ])

    expect(sortOnboardingTriggerKeys(['space', 'option-left', 'control-left'])).toEqual([
      'control-left',
      'option-left',
      'space'
    ])
  })
})
