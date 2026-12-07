import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  AGENT_COMMIT_WINDOW_MS,
  AGENT_TRIGGER_TAP_WINDOW_MS,
  DICTATE_ACCIDENTAL_TAP_MS,
  DICTATE_RELEASE_HANDS_FREE_GRACE_MS,
  DICTATE_TRIGGER_MULTI_TAP_WINDOW_MS,
  DICTATION_MAX_DURATION_MS,
  DICTATION_WARNING_DELAY_MS,
  HANDS_FREE_HINT_DELAY_MS,
  KEY_REPEAT_MAX_GAP_MS,
  SPACE_HANDS_FREE_HINT_MAX_SHOWS,
  VoiceOsShortcutEngine,
  type VoiceOsShortcutCallbacks,
  type VoiceOsShortcutConfig
} from './voiceos-shortcut-engine'

interface Harness {
  engine: VoiceOsShortcutEngine
  calls: string[]
  callbacks: {
    canStartDictation: ReturnType<typeof vi.fn>
    onDictationStart: ReturnType<typeof vi.fn>
    onDictationEnterHandsFree: ReturnType<typeof vi.fn>
    onDictationStop: ReturnType<typeof vi.fn>
    onDictationCancel: ReturnType<typeof vi.fn>
    onAgentCaptureSelection: ReturnType<typeof vi.fn>
    onAgentStart: ReturnType<typeof vi.fn>
    onAgentEnterHandsFree: ReturnType<typeof vi.fn>
    onAgentStop: ReturnType<typeof vi.fn>
    onAgentCancel: ReturnType<typeof vi.fn>
    onAgentOpenComposer: ReturnType<typeof vi.fn>
    onEscapeIdle: ReturnType<typeof vi.fn>
    onHandsFreeHint: ReturnType<typeof vi.fn>
    onSpaceHandsFreeHint: ReturnType<typeof vi.fn>
    onTimeLimitWarning: ReturnType<typeof vi.fn>
    onAutoEnded: ReturnType<typeof vi.fn>
  }
  down: (key: string) => void
  up: (key: string) => void
  tap: (keys: string[], holdMs?: number) => void
  advance: (ms: number) => void
}

function createHarness(overrides: Partial<VoiceOsShortcutConfig> = {}): Harness {
  const calls: string[] = []
  let canStart = true

  const callbacks: Harness['callbacks'] = {
    canStartDictation: vi.fn(() => canStart),
    onDictationStart: vi.fn((opts) => {
      calls.push(`dictation:start:${opts.handsFree ? 'handsFree' : 'ptt'}`)
    }),
    onDictationEnterHandsFree: vi.fn(() => {
      calls.push('dictation:handsFree')
    }),
    onDictationStop: vi.fn(() => {
      calls.push('dictation:stop')
    }),
    onDictationCancel: vi.fn((opts) => {
      calls.push(`dictation:cancel:${opts.skipSound ? 'silent' : 'sound'}`)
    }),
    onAgentCaptureSelection: vi.fn(() => {
      calls.push('agent:captureSelection')
    }),
    onAgentStart: vi.fn((opts) => {
      calls.push(`agent:start:${opts.handsFree ? 'handsFree' : 'ptt'}`)
    }),
    onAgentEnterHandsFree: vi.fn(() => {
      calls.push('agent:handsFree')
    }),
    onAgentStop: vi.fn(() => {
      calls.push('agent:stop')
    }),
    onAgentCancel: vi.fn((opts) => {
      calls.push(
        `agent:cancel:${opts.skipSound ? 'silent' : 'sound'}:${opts.preserveSelectedText ? 'keepSel' : 'dropSel'}`
      )
    }),
    onAgentOpenComposer: vi.fn(() => {
      calls.push('agent:openComposer')
    }),
    onEscapeIdle: vi.fn(() => {
      calls.push('escape:idle')
    }),
    onHandsFreeHint: vi.fn((payload) => {
      calls.push(`hint:handsFree:${payload.currentShortcutTokens.join('+')}`)
    }),
    onSpaceHandsFreeHint: vi.fn((count) => {
      calls.push(`hint:space:${count}`)
    }),
    onTimeLimitWarning: vi.fn((remaining, mode) => {
      calls.push(`limit:warn:${mode}:${remaining}`)
    }),
    onAutoEnded: vi.fn((mode) => {
      calls.push(`limit:autoEnd:${mode}`)
    })
  }

  const config: VoiceOsShortcutConfig = {
    enabled: true,
    agentHotkeys: ['Control+Alt'],
    dictationHotkeys: ['Control+Shift'],
    handsFreeHotkey: 'Control+Shift+Space',
    dictationDoubleTapEnabled: true,
    agentDoubleTapEnabled: true,
    spaceHandsFreeHintCount: 0,
    ...overrides
  }

  const engine = new VoiceOsShortcutEngine(config, callbacks as VoiceOsShortcutCallbacks)

  const down = (key: string) => {
    engine.handleKeyEvent({ type: 'keydown', key })
  }
  const up = (key: string) => {
    engine.handleKeyEvent({ type: 'keyup', key })
  }
  const advance = (ms: number) => {
    vi.advanceTimersByTime(ms)
  }
  const tap = (keys: string[], holdMs = 40) => {
    for (const k of keys) down(k)
    if (holdMs > 0) advance(holdMs)
    for (const k of [...keys].reverse()) up(k)
  }

  return { engine, calls, callbacks, down, up, tap, advance }
}

describe('VoiceOsShortcutEngine', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('exports the exact VoiceOS timing constants', () => {
    expect(AGENT_COMMIT_WINDOW_MS).toBe(200)
    expect(AGENT_TRIGGER_TAP_WINDOW_MS).toBe(500)
    expect(DICTATE_RELEASE_HANDS_FREE_GRACE_MS).toBe(75)
    expect(DICTATE_TRIGGER_MULTI_TAP_WINDOW_MS).toBe(500)
    expect(DICTATE_ACCIDENTAL_TAP_MS).toBe(200)
    expect(HANDS_FREE_HINT_DELAY_MS).toBe(60_000)
    expect(DICTATION_MAX_DURATION_MS).toBe(20 * 60_000)
    expect(DICTATION_WARNING_DELAY_MS).toBe(19 * 60_000)
    expect(KEY_REPEAT_MAX_GAP_MS).toBe(2500)
    expect(SPACE_HANDS_FREE_HINT_MAX_SHOWS).toBe(3)
  })

  it('normalizes left/right side-tagged modifiers and ignores auto-repeat within 2500ms', () => {
    const h = createHarness()

    h.down('control-right')
    h.down('shift-right')
    expect(h.calls).toEqual(['dictation:start:ptt'])

    // Auto-repeat within 2500ms does not restart or enter hands-free
    h.advance(1000)
    h.down('shift-right')
    h.advance(1000)
    h.down('control-right')
    expect(h.calls).toEqual(['dictation:start:ptt'])

    h.up('shift-right')
    h.up('control-right')
    h.advance(DICTATE_RELEASE_HANDS_FREE_GRACE_MS)
    expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:stop'])
  })

  it('keeps canonical modifier held when releasing one side while the opposite side stays down', () => {
    const h = createHarness()

    h.down('control-left')
    h.down('control-right')
    h.down('shift-left')
    expect(h.calls).toEqual(['dictation:start:ptt'])

    // Release control-right while control-left and shift-left stay held -> must NOT stop yet
    h.up('control-right')
    h.advance(DICTATE_TRIGGER_MULTI_TAP_WINDOW_MS)
    expect(h.callbacks.onDictationStop).not.toHaveBeenCalled()

    // Releasing shift-left actually breaks the chord after the 75ms release grace
    h.up('shift-left')
    h.up('control-left')
    h.advance(DICTATE_RELEASE_HANDS_FREE_GRACE_MS)
    expect(h.callbacks.onDictationStop).toHaveBeenCalledTimes(1)
  })

  describe('Dictation double-tap & press-once', () => {
    it('discards accidental dictation tap (<200ms) silently after the 500ms multi-tap window', () => {
      const h = createHarness()

      h.tap(['control-left', 'shift-left'], 100)
      expect(h.calls).toEqual(['dictation:start:ptt'])

      // Still waiting for potential second tap before 500ms
      h.advance(399)
      expect(h.callbacks.onDictationCancel).not.toHaveBeenCalled()
      expect(h.callbacks.onDictationStop).not.toHaveBeenCalled()

      // At 500ms from press, discards silently
      h.advance(1)
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:cancel:silent'])
      expect(h.callbacks.onDictationStop).not.toHaveBeenCalled()
    })

    it('submits valid dictation hold between 200ms and 500ms after multi-tap window expires', () => {
      const h = createHarness()

      h.tap(['control-left', 'shift-left'], 250)
      expect(h.calls).toEqual(['dictation:start:ptt'])

      h.advance(249)
      expect(h.callbacks.onDictationStop).not.toHaveBeenCalled()

      h.advance(1)
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:stop'])
      expect(h.callbacks.onDictationCancel).not.toHaveBeenCalled()
    })

    it('locks into hands-free on double-tap within 500ms and stops on a later press', () => {
      const h = createHarness()

      h.tap(['control-left', 'shift-left'], 80)
      h.advance(100) // t=180
      h.down('control-left')
      h.down('shift-left')
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:handsFree'])

      // Releasing keys keeps hands-free recording alive
      h.up('shift-left')
      h.up('control-left')
      h.advance(1000)
      expect(h.callbacks.onDictationStop).not.toHaveBeenCalled()
      expect(h.callbacks.onDictationCancel).not.toHaveBeenCalled()

      // Later trigger press stops hands-free cleanly
      h.down('control-left')
      h.down('shift-left')
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:handsFree', 'dictation:stop'])
      h.up('shift-left')
      h.up('control-left')
    })

    it('cancels hands-free silently on triple-tap within 500ms', () => {
      const h = createHarness()

      // Tap 1 (0..60ms)
      h.tap(['control-left', 'shift-left'], 60)
      h.advance(60) // t=120
      // Tap 2 (120..180ms) -> locks hands-free
      h.tap(['control-left', 'shift-left'], 60)
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:handsFree'])

      h.advance(60) // t=240 < 500
      // Tap 3 -> cancels silently
      h.down('control-left')
      h.down('shift-left')
      expect(h.calls).toEqual([
        'dictation:start:ptt',
        'dictation:handsFree',
        'dictation:cancel:silent'
      ])
      expect(h.callbacks.onDictationStop).not.toHaveBeenCalled()

      h.up('shift-left')
      h.up('control-left')
    })

    it('skips the 500ms multi-tap delay when dictationDoubleTapEnabled is false', () => {
      const h = createHarness({ dictationDoubleTapEnabled: false })

      // <200ms tap cancels after 75ms grace, not 500ms
      h.tap(['control-left', 'shift-left'], 100)
      h.advance(DICTATE_RELEASE_HANDS_FREE_GRACE_MS - 1)
      expect(h.callbacks.onDictationCancel).not.toHaveBeenCalled()
      h.advance(1)
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:cancel:silent'])

      // >=200ms hold submits after 75ms grace
      h.tap(['control-left', 'shift-left'], 250)
      h.advance(DICTATE_RELEASE_HANDS_FREE_GRACE_MS)
      expect(h.calls).toEqual([
        'dictation:start:ptt',
        'dictation:cancel:silent',
        'dictation:start:ptt',
        'dictation:stop'
      ])

      // Tapping again within 500ms does NOT enter hands-free
      h.tap(['control-left', 'shift-left'], 220)
      h.advance(50)
      h.down('control-left')
      h.down('shift-left')
      expect(h.callbacks.onDictationEnterHandsFree).not.toHaveBeenCalled()
    })

    it('flushes pending dictation release immediately when an unrelated key is pressed', () => {
      const h = createHarness()

      // <200ms tap + unrelated key after 75ms grace -> immediate silent cancel
      h.tap(['control-left', 'shift-left'], 100)
      h.advance(DICTATE_RELEASE_HANDS_FREE_GRACE_MS + 10)
      h.down('a')
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:cancel:silent'])
      h.up('a')

      // >=200ms hold + unrelated key after 75ms grace -> immediate submit
      h.tap(['control-left', 'shift-left'], 250)
      h.advance(DICTATE_RELEASE_HANDS_FREE_GRACE_MS + 10)
      h.down('a')
      expect(h.calls).toEqual([
        'dictation:start:ptt',
        'dictation:cancel:silent',
        'dictation:start:ptt',
        'dictation:stop'
      ])
      h.up('a')
    })

    it('emits handsFreeHint after 60s of push-to-talk hold unless upgraded earlier', () => {
      const h = createHarness()

      h.down('control-left')
      h.down('shift-left')
      h.advance(HANDS_FREE_HINT_DELAY_MS - 1)
      expect(h.callbacks.onHandsFreeHint).not.toHaveBeenCalled()
      h.advance(1)
      expect(h.callbacks.onHandsFreeHint).toHaveBeenCalledTimes(1)

      h.up('shift-left')
      h.up('control-left')
      h.advance(DICTATE_RELEASE_HANDS_FREE_GRACE_MS)
    })
  })

  describe('Dedicated handsFreeHotkey', () => {
    it('starts dictation directly in hands-free from idle when exact chord is completed', () => {
      const h = createHarness({
        dictationHotkeys: ['Alt+F8'],
        handsFreeHotkey: 'Control+Shift+Space'
      })

      h.down('control-left')
      h.down('shift-left')
      h.down('space')
      expect(h.calls).toEqual(['dictation:start:handsFree'])
      expect(h.callbacks.onDictationEnterHandsFree).not.toHaveBeenCalled()

      // Releasing keys keeps recording; pressing handsFreeHotkey again stops and suppresses Space release/repeat
      h.up('space')
      h.up('shift-left')
      h.up('control-left')
      expect(h.callbacks.onDictationStop).not.toHaveBeenCalled()

      h.down('control-left')
      h.down('shift-left')
      h.down('space')
      expect(h.calls).toEqual(['dictation:start:handsFree', 'dictation:stop'])

      // Held Space auto-repeat & Space release must NOT re-trigger
      h.advance(500)
      h.down('space')
      h.up('space')
      h.up('shift-left')
      h.up('control-left')
      expect(h.calls).toEqual(['dictation:start:handsFree', 'dictation:stop'])
    })

    it('upgrades active dictation and active agent in place to hands-free', () => {
      const h = createHarness({
        dictationHotkeys: ['Control+Shift'],
        agentHotkeys: ['Control+Alt'],
        handsFreeHotkey: 'Control+Shift+Space'
      })

      // Dictation PTT -> add Space -> upgrades in place
      h.down('control-left')
      h.down('shift-left')
      h.down('space')
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:handsFree'])
      h.up('space')
      h.up('shift-left')
      h.up('control-left')
      h.down('control-left')
      h.down('shift-left')
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:handsFree', 'dictation:stop'])
      h.up('shift-left')
      h.up('control-left')

      // Agent PTT past 200ms commit window -> press Alt+Shift+Space -> upgrades Agent to hands-free
      const h2 = createHarness({
        agentHotkeys: ['Control+Alt'],
        dictationHotkeys: ['Alt+F8'],
        handsFreeHotkey: 'Control+Shift+Space'
      })
      h2.down('control-left')
      h2.down('alt-left')
      h2.advance(AGENT_COMMIT_WINDOW_MS + 10)
      h2.up('alt-left')
      // Within 75ms release grace, press handsFreeHotkey (Control is still down, press Shift + Space)
      h2.advance(30)
      h2.down('shift-left')
      h2.down('space')
      expect(h2.calls).toEqual([
        'agent:captureSelection',
        'agent:start:ptt',
        'agent:handsFree'
      ])
    })

    it('upgrades dictation within 75ms release grace when handsFreeHotkey lands just after release', () => {
      const h = createHarness({
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Alt+Space'
      })

      h.down('control-left')
      h.down('shift-left')
      h.advance(250)
      h.up('shift-left')
      // 40ms after release (within 75ms grace), Alt+Space completes Control+Alt+Space
      h.advance(40)
      h.down('alt-left')
      h.down('space')
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:handsFree'])
    })

    it('suppresses Space release/repeat after toggle-stopping hands-free with Control+Shift+Space', () => {
      const h = createHarness({
        dictationHotkeys: ['Control+Shift'],
        handsFreeHotkey: 'Control+Shift+Space'
      })

      // Start via Control+Shift -> add Space to enter hands-free
      h.down('control-left')
      h.down('shift-left')
      h.down('space')
      h.up('space')
      h.up('shift-left')
      h.up('control-left')
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:handsFree'])

      // Toggle stop using Control+Shift+Space (Shift completes Control+Shift -> stops and suppresses Shift, Space is swallowed)
      h.down('control-left')
      h.down('shift-left')
      expect(h.calls).toEqual(['dictation:start:ptt', 'dictation:handsFree', 'dictation:stop'])
      h.down('space')
      h.advance(100)
      h.down('space')
      h.up('space')
      h.up('shift-left')
      h.up('control-left')
      expect(h.callbacks.onDictationStart).toHaveBeenCalledTimes(1)
      expect(h.callbacks.onSpaceHandsFreeHint).not.toHaveBeenCalled()
    })

    it('shows Space hands-free hint up to 3 times only in hands-free dictation', () => {
      const h = createHarness({
        dictationHotkeys: ['Control+Shift'],
        agentHotkeys: ['Control+Alt'],
        handsFreeHotkey: 'Control+Shift+Space',
        spaceHandsFreeHintCount: 1
      })

      // Enter hands-free dictation via double-tap
      h.tap(['control-left', 'shift-left'], 60)
      h.advance(60)
      h.tap(['control-left', 'shift-left'], 60)
      h.advance(500)

      h.down('space') // count -> 2
      h.down('space') // repeat -> ignored
      h.up('space')
      h.down('space') // count -> 3
      h.up('space')
      h.down('space') // count already 3 -> ignored
      h.up('space')

      expect(h.callbacks.onSpaceHandsFreeHint).toHaveBeenCalledTimes(2)
      expect(h.callbacks.onSpaceHandsFreeHint).toHaveBeenNthCalledWith(1, 2)
      expect(h.callbacks.onSpaceHandsFreeHint).toHaveBeenNthCalledWith(2, 3)

      // Cancel via escape, then enter hands-free Agent -> Space must NOT show dictation hint
      h.down('escape')
      h.up('escape')
      h.tap(['control-left', 'alt-left'], 60)
      h.advance(60)
      h.tap(['control-left', 'alt-left'], 60)
      expect(h.calls.at(-1)).toBe('agent:handsFree')

      h.engine.updateConfig({ spaceHandsFreeHintCount: 0 })
      h.down('space')
      h.up('space')
      expect(h.callbacks.onSpaceHandsFreeHint).toHaveBeenCalledTimes(2)
    })
  })

  describe('Agent single-tap, double-tap, hold, and contamination rollback', () => {
    it('opens composer with preserved selection after 500ms on a <500ms single tap', () => {
      const h = createHarness()

      h.tap(['control-left', 'alt-left'], 100)
      expect(h.calls).toEqual(['agent:captureSelection', 'agent:start:ptt'])

      h.advance(399)
      expect(h.callbacks.onAgentOpenComposer).not.toHaveBeenCalled()

      h.advance(1)
      expect(h.calls).toEqual([
        'agent:captureSelection',
        'agent:start:ptt',
        'agent:openComposer'
      ])
    })

    it('opens composer immediately on release when agentDoubleTapEnabled is false', () => {
      const h = createHarness({ agentDoubleTapEnabled: false })

      h.tap(['control-left', 'alt-left'], 100)
      expect(h.calls).toEqual([
        'agent:captureSelection',
        'agent:start:ptt',
        'agent:openComposer'
      ])
    })

    it('cancels silently without opening composer if an unrelated key is pressed during tap window', () => {
      const h = createHarness()

      h.tap(['control-left', 'alt-left'], 250) // past 200ms commit window, <500ms tap window
      h.advance(50)
      h.down('k')
      h.up('k')
      h.advance(300)

      expect(h.calls).toEqual([
        'agent:captureSelection',
        'agent:start:ptt',
        'agent:cancel:silent:dropSel'
      ])
      expect(h.callbacks.onAgentOpenComposer).not.toHaveBeenCalled()
    })

    it('rolls back provisional Agent silently on chord contamination within 200ms', () => {
      const h = createHarness()

      h.down('control-left')
      h.down('alt-left')
      h.advance(100) // inside 200ms provisional window
      h.down('c')
      expect(h.calls).toEqual([
        'agent:captureSelection',
        'agent:start:ptt',
        'agent:cancel:silent:dropSel'
      ])

      h.up('c')
      h.up('alt-left')
      h.up('control-left')
      h.advance(600)
      expect(h.callbacks.onAgentOpenComposer).not.toHaveBeenCalled()
      expect(h.callbacks.onAgentStop).not.toHaveBeenCalled()
    })

    it('locks Agent into hands-free on double-tap and cancels on triple-tap within 500ms', () => {
      const h = createHarness()

      // Double-tap -> locks hands-free
      h.tap(['control-left', 'alt-left'], 80)
      h.advance(60)
      h.tap(['control-left', 'alt-left'], 80)
      expect(h.calls).toEqual([
        'agent:captureSelection',
        'agent:start:ptt',
        'agent:handsFree'
      ])

      // Triple-tap within 500ms -> cancels silently
      h.advance(50)
      h.down('control-left')
      h.down('alt-left')
      expect(h.calls).toEqual([
        'agent:captureSelection',
        'agent:start:ptt',
        'agent:handsFree',
        'agent:cancel:silent:dropSel'
      ])
    })

    it('submits Agent hold when held >= 500ms', () => {
      const h = createHarness()

      h.tap(['control-left', 'alt-left'], AGENT_TRIGGER_TAP_WINDOW_MS)
      expect(h.calls).toEqual([
        'agent:captureSelection',
        'agent:start:ptt',
        'agent:stop'
      ])
      expect(h.callbacks.onAgentOpenComposer).not.toHaveBeenCalled()
    })
  })

  describe('Escape, UI controls, reset, and 20-minute limit', () => {
    it('cancels active Dictation or Agent on Escape silently and calls onEscapeIdle when idle', () => {
      const h = createHarness()

      // Idle Escape
      h.down('escape')
      h.down('escape') // repeat ignored
      h.up('escape')
      expect(h.calls).toEqual(['escape:idle'])

      // Escape during Dictation (with trigger held) cancels silently and suppresses held keys until release
      h.down('control-left')
      h.down('shift-left')
      h.down('escape')
      expect(h.calls).toEqual([
        'escape:idle',
        'dictation:start:ptt',
        'dictation:cancel:silent'
      ])
      h.up('escape')
      h.down('shift-left') // repeat while held
      h.up('shift-left')
      h.up('control-left')
      expect(h.callbacks.onDictationStart).toHaveBeenCalledTimes(1)

      // Escape during Agent pending tap cancels silently
      h.tap(['control-left', 'alt-left'], 80)
      h.down('escape')
      h.up('escape')
      expect(h.calls.at(-1)).toBe('agent:cancel:silent:dropSel')
      h.advance(500)
      expect(h.callbacks.onAgentOpenComposer).not.toHaveBeenCalled()
    })

    it('supports stopFromUi, cancelFromUi, and reset cleanly', () => {
      const h = createHarness()

      // stopFromUi in hands-free dictation
      h.tap(['control-left', 'shift-left'], 60)
      h.advance(60)
      h.tap(['control-left', 'shift-left'], 60)
      h.engine.stopFromUi()
      expect(h.calls.at(-1)).toBe('dictation:stop')

      // cancelFromUi in hands-free agent
      h.tap(['control-left', 'alt-left'], 60)
      h.advance(60)
      h.tap(['control-left', 'alt-left'], 60)
      h.engine.cancelFromUi()
      expect(h.calls.at(-1)).toBe('agent:cancel:silent:dropSel')

      // reset clears pending tap timers cleanly
      h.tap(['control-left', 'alt-left'], 80)
      h.engine.reset()
      h.advance(600)
      expect(h.callbacks.onAgentOpenComposer).not.toHaveBeenCalled()
    })

    it('leaves no dangling timers when clearActiveState is called synchronously inside onAgentStart', () => {
      const onAgentCancel = vi.fn()
      const onAgentStop = vi.fn()
      let engine!: VoiceOsShortcutEngine
      engine = new VoiceOsShortcutEngine(
        {
          enabled: true,
          agentHotkeys: ['Control+Alt'],
          dictationHotkeys: ['Control+Shift'],
          handsFreeHotkey: 'Control+Shift+Space',
          dictationDoubleTapEnabled: true,
          agentDoubleTapEnabled: true
        },
        {
          onDictationStart: vi.fn(),
          onDictationEnterHandsFree: vi.fn(),
          onDictationStop: vi.fn(),
          onDictationCancel: vi.fn(),
          onAgentCaptureSelection: vi.fn(),
          onAgentStart: () => {
            engine.clearActiveState('agent')
          },
          onAgentEnterHandsFree: vi.fn(),
          onAgentStop,
          onAgentCancel,
          onAgentOpenComposer: vi.fn(),
          onEscapeIdle: vi.fn()
        }
      )

      engine.handleKeyEvent({ type: 'keydown', key: 'control-left' })
      engine.handleKeyEvent({ type: 'keydown', key: 'alt-left' })
      expect(engine.active).toBe(false)
      expect(vi.getTimerCount()).toBe(0)

      // Pressing another key within 200ms must NOT fire rollback cancel
      vi.advanceTimersByTime(50)
      engine.handleKeyEvent({ type: 'keydown', key: 'c' })
      expect(onAgentCancel).not.toHaveBeenCalled()

      vi.advanceTimersByTime(600)
      engine.handleKeyEvent({ type: 'keyup', key: 'c' })
      engine.handleKeyEvent({ type: 'keyup', key: 'alt-left' })
      engine.handleKeyEvent({ type: 'keyup', key: 'control-left' })
      expect(onAgentStop).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    })

    it('emits 19-minute warning and auto-ends at 20 minutes for dictation and hands-free agent', () => {
      const h = createHarness()

      // Hands-free dictation
      h.tap(['control-left', 'shift-left'], 60)
      h.advance(60)
      h.tap(['control-left', 'shift-left'], 60)

      h.advance(DICTATION_WARNING_DELAY_MS)
      expect(h.callbacks.onTimeLimitWarning).toHaveBeenCalledWith(60, 'dictation')

      h.advance(60_000)
      expect(h.callbacks.onDictationStop).toHaveBeenCalledTimes(1)
      expect(h.callbacks.onAutoEnded).toHaveBeenCalledWith('dictation')

      // Hands-free agent
      h.tap(['control-left', 'alt-left'], 60)
      h.advance(60)
      h.tap(['control-left', 'alt-left'], 60)

      h.advance(DICTATION_WARNING_DELAY_MS)
      expect(h.callbacks.onTimeLimitWarning).toHaveBeenCalledWith(60, 'agent')

      h.advance(60_000)
      expect(h.callbacks.onAgentStop).toHaveBeenCalledTimes(1)
      expect(h.callbacks.onAutoEnded).toHaveBeenCalledWith('agent')
    })

    it('supports startDictationFromUi() with hands-free stop, hotkey stop, Escape cancel, and duration caps', () => {
      const h = createHarness()

      expect(h.engine.startDictationFromUi()).toBe(true)
      expect(h.callbacks.onDictationStart).toHaveBeenCalledWith({ handsFree: true })
      expect(h.engine.active).toBe(true)
      expect(h.engine.currentMode).toBe('dictation')
      expect(h.engine.handsFreeActive).toBe(true)

      // Cannot start a second session while already active
      expect(h.engine.startDictationFromUi()).toBe(false)

      // Pressing Escape cancels pill-triggered dictation cleanly
      h.down('escape')
      h.up('escape')
      expect(h.callbacks.onDictationCancel).toHaveBeenCalledWith({ skipSound: true })
      expect(h.engine.active).toBe(false)

      // Starting again and pressing the dictation hotkey stops & pastes
      expect(h.engine.startDictationFromUi()).toBe(true)
      h.down('control-left')
      h.down('shift-left')
      expect(h.callbacks.onDictationStop).toHaveBeenCalledTimes(1)
      expect(h.engine.active).toBe(false)
      h.up('shift-left')
      h.up('control-left')

      // Respects disabled / canStartDictation guards
      h.engine.setEnabled(false)
      expect(h.engine.startDictationFromUi()).toBe(false)
    })
  })
})
