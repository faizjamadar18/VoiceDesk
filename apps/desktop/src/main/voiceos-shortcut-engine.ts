import { shortcutTokens } from '../shared/types'

export const AGENT_COMMIT_WINDOW_MS = 200
export const AGENT_TRIGGER_TAP_WINDOW_MS = 500
export const DICTATE_RELEASE_HANDS_FREE_GRACE_MS = 75
export const DICTATE_TRIGGER_MULTI_TAP_WINDOW_MS = 500
export const DICTATE_ACCIDENTAL_TAP_MS = 200
export const HANDS_FREE_HINT_DELAY_MS = 60_000
export const DICTATION_MAX_DURATION_MS = 20 * 60_000
export const DICTATION_WARNING_DELAY_MS = DICTATION_MAX_DURATION_MS - 60_000
export const KEY_REPEAT_MAX_GAP_MS = 2500
export const SPACE_HANDS_FREE_HINT_MAX_SHOWS = 3

export type ShortcutMode = 'dictation' | 'agent'

export interface ShortcutKeyEvent {
  type: 'keydown' | 'keyup'
  key: string
  eventTimeMs?: number
}

export interface VoiceOsShortcutConfig {
  enabled: boolean
  agentHotkeys: readonly string[]
  dictationHotkeys: readonly string[]
  handsFreeHotkey: string
  dictationDoubleTapEnabled: boolean
  agentDoubleTapEnabled: boolean
  spaceHandsFreeHintCount?: number
}

export interface VoiceOsShortcutCallbacks {
  canStartDictation?: () => boolean
  onDictationStart: (options: { handsFree: boolean }) => void
  onDictationEnterHandsFree: () => void
  onDictationStop: () => void
  onDictationCancel: (options: { skipSound: boolean }) => void
  onAgentCaptureSelection: () => void
  onAgentStart: (options: { handsFree: boolean }) => void
  onAgentEnterHandsFree: () => void
  onAgentStop: () => void
  onAgentCancel: (options: { skipSound: boolean; preserveSelectedText: boolean }) => void
  onAgentOpenComposer: () => void
  onEscapeIdle: () => void
  onHandsFreeHint?: (payload: {
    currentShortcutTokens: string[]
    handsFreeShortcutTokens: string[]
  }) => void
  onSpaceHandsFreeHint?: (newCount: number) => void
  onTimeLimitWarning?: (remainingSeconds: number, mode: ShortcutMode) => void
  onAutoEnded?: (mode: ShortcutMode) => void
}

export interface VoiceOsShortcutOptions {
  now?: () => number
  setTimeout?: typeof globalThis.setTimeout
  clearTimeout?: typeof globalThis.clearTimeout
}

interface ParsedModeShortcut {
  mode: ShortcutMode
  tokens: string[]
}

interface AgentTriggerGestureHeld {
  phase: 'held'
  pressedAt: number
}

interface AgentTriggerGestureReleased {
  phase: 'released'
  pressedAt: number
  releasedAt: number
  deadlineAt: number
  triggerTokens: string[]
  activationGeneration: number
  sawNonTriggerHandsFreePrefix: boolean
}

type AgentTriggerGesture = AgentTriggerGestureHeld | AgentTriggerGestureReleased

const SIDE_TAGGED_KEY_ALIASES: Record<string, string> = {
  'ctrl-left': 'control-left',
  'ctrl-right': 'control-right',
  controlleft: 'control-left',
  controlright: 'control-right',
  shiftleft: 'shift-left',
  shiftright: 'shift-right',
  'option-left': 'alt-left',
  'option-right': 'alt-right',
  altleft: 'alt-left',
  altright: 'alt-right',
  optionleft: 'alt-left',
  optionright: 'alt-right',
  'command-left': 'meta-left',
  'command-right': 'meta-right',
  'cmd-left': 'meta-left',
  'cmd-right': 'meta-right',
  'win-left': 'meta-left',
  'win-right': 'meta-right',
  metaleft: 'meta-left',
  metaright: 'meta-right',
  commandleft: 'meta-left',
  commandright: 'meta-right',
  esc: 'escape',
  caps: 'capslock'
}

const ANCHOR_MODIFIERS = new Set(['control', 'alt', 'shift', 'meta'])

function normalizeEventKey(rawKey: string): string {
  const lower = rawKey.trim().toLowerCase()
  if (!lower) return ''
  return SIDE_TAGGED_KEY_ALIASES[lower] ?? lower
}

function toCanonicalToken(normalizedEventKey: string): string {
  return shortcutTokens(normalizedEventKey)[0] ?? normalizedEventKey
}

function sameTokenSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const left = [...a].sort()
  const right = [...b].sort()
  return left.every((token, index) => token === right[index])
}

function chordHasAnchorKey(tokens: readonly string[]): boolean {
  return tokens.some((token) => ANCHOR_MODIFIERS.has(token))
}

/**
 * Pure VoiceOS-matched shortcut state machine unifying Dictation Mode, Agent Mode,
 * double-tap/triple-tap gestures, dedicated hands-free toggle, 200ms provisional
 * Agent commit/contamination rollback, Escape dismissal, and 20-minute recording caps.
 */
export class VoiceOsShortcutEngine {
  private readonly callbacks: VoiceOsShortcutCallbacks
  private readonly nowFn: (() => number) | undefined
  private readonly setTimeoutFn: typeof globalThis.setTimeout | undefined
  private readonly clearTimeoutFn: typeof globalThis.clearTimeout | undefined

  private enabled: boolean
  private modeShortcuts: ParsedModeShortcut[] = []
  private handsFreeTokens: string[] = []
  private dictationDoubleTapEnabled = true
  private agentDoubleTapEnabled = true
  private spaceHandsFreeHintCount = 0

  private readonly pressedKeys = new Set<string>()
  private readonly keyLastEventAt = new Map<string, number>()
  private suppressedTriggerKeys: string[] = []
  private escapeDown = false
  private escapeLastAt = 0

  private isActive = false
  private mode: ShortcutMode | null = null
  private activeShortcutTokens: string[] | null = null
  private pressedTimestamp: number | null = null
  private isHandsFree = false
  private activationGeneration = 0

  private pendingDictateReleaseTimer: ReturnType<typeof setTimeout> | null = null
  private pendingDictateHandsFreeGraceDeadlineAt: number | null = null
  private pendingDictateDoubleTapDeadlineAt: number | null = null
  private pendingDictateTriggerTokens: string[] = []
  private pendingDictateReleaseIsAccidentalTap = false
  private activeDictateTriggerPressedAt: number | null = null

  private handsFreeTripleTapCancelDeadlineAt: number | null = null
  private handsFreeTripleTapTriggerTokens: string[] = []

  private provisionalAgentTokens: string[] | null = null
  private agentActivationContaminated = false
  private agentCommitTimer: ReturnType<typeof setTimeout> | null = null
  private agentTriggerGesture: AgentTriggerGesture | null = null
  private agentTapDecisionTimer: ReturnType<typeof setTimeout> | null = null

  private handsFreeHintTimer: ReturnType<typeof setTimeout> | null = null
  private dictationWarningTimer: ReturnType<typeof setTimeout> | null = null
  private dictationMaxDurationTimer: ReturnType<typeof setTimeout> | null = null

  constructor(
    config: VoiceOsShortcutConfig,
    callbacks: VoiceOsShortcutCallbacks,
    options: VoiceOsShortcutOptions = {}
  ) {
    this.callbacks = callbacks
    this.nowFn = options.now
    this.setTimeoutFn = options.setTimeout
    this.clearTimeoutFn = options.clearTimeout
    this.enabled = config.enabled
    this.applyConfig(config)
  }

  private now(): number {
    return this.nowFn ? this.nowFn() : Date.now()
  }

  private scheduleTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout> {
    return this.setTimeoutFn ? this.setTimeoutFn(fn, ms) : globalThis.setTimeout(fn, ms)
  }

  private cancelTimeout(timer: ReturnType<typeof setTimeout> | null): void {
    if (timer === null) return
    if (this.clearTimeoutFn) {
      this.clearTimeoutFn(timer)
    } else {
      globalThis.clearTimeout(timer)
    }
  }

  private applyConfig(config: Partial<VoiceOsShortcutConfig>): void {
    if (config.enabled !== undefined) {
      this.enabled = config.enabled
    }
    if (config.agentHotkeys !== undefined || config.dictationHotkeys !== undefined) {
      const currentAgent = this.modeShortcuts
        .filter((s) => s.mode === 'agent')
        .map((s) => s.tokens)
      const currentDictation = this.modeShortcuts
        .filter((s) => s.mode === 'dictation')
        .map((s) => s.tokens)
      const nextAgent =
        config.agentHotkeys !== undefined
          ? config.agentHotkeys.map((h) => shortcutTokens(h)).filter((t) => t.length > 0)
          : currentAgent
      const nextDictation =
        config.dictationHotkeys !== undefined
          ? config.dictationHotkeys.map((h) => shortcutTokens(h)).filter((t) => t.length > 0)
          : currentDictation
      this.modeShortcuts = [
        ...nextAgent.map((tokens) => ({ mode: 'agent' as const, tokens })),
        ...nextDictation.map((tokens) => ({ mode: 'dictation' as const, tokens }))
      ].sort((a, b) => b.tokens.length - a.tokens.length)
    }
    if (config.handsFreeHotkey !== undefined) {
      this.handsFreeTokens = shortcutTokens(config.handsFreeHotkey)
    }
    if (config.dictationDoubleTapEnabled !== undefined) {
      this.dictationDoubleTapEnabled = config.dictationDoubleTapEnabled
    }
    if (config.agentDoubleTapEnabled !== undefined) {
      this.agentDoubleTapEnabled = config.agentDoubleTapEnabled
    }
    if (config.spaceHandsFreeHintCount !== undefined) {
      this.spaceHandsFreeHintCount = Math.max(0, Math.floor(config.spaceHandsFreeHintCount))
    }
  }

  updateConfig(config: Partial<VoiceOsShortcutConfig>): void {
    const wasEnabled = this.enabled
    this.applyConfig(config)
    if (wasEnabled && !this.enabled) {
      this.reset()
    }
  }

  setEnabled(enabled: boolean): void {
    if (this.enabled === enabled) return
    this.enabled = enabled
    if (!enabled) {
      this.reset()
    }
  }

  get currentMode(): ShortcutMode | null {
    return this.mode
  }

  get active(): boolean {
    return this.isActive
  }

  get handsFreeActive(): boolean {
    return this.isActive && this.isHandsFree
  }

  getState(): {
    isActive: boolean
    mode: ShortcutMode | null
    isHandsFree: boolean
    spaceHandsFreeHintCount: number
    pressedKeys: string[]
    suppressedTriggerKeys: string[]
  } {
    return {
      isActive: this.isActive,
      mode: this.mode,
      isHandsFree: this.isHandsFree,
      spaceHandsFreeHintCount: this.spaceHandsFreeHintCount,
      pressedKeys: [...this.pressedKeys],
      suppressedTriggerKeys: [...this.suppressedTriggerKeys]
    }
  }

  handleKeyEvent(event: ShortcutKeyEvent): void {
    const normalizedKey = normalizeEventKey(event.key)
    if (!normalizedKey) return

    const nowMs = event.eventTimeMs ?? this.now()
    const canonicalKey = toCanonicalToken(normalizedKey)

    if (canonicalKey === 'escape') {
      this.pressedKeys.delete(normalizedKey)
      this.keyLastEventAt.delete(normalizedKey)
      if (event.type === 'keyup') {
        this.escapeDown = false
        return
      }
      const isEscapeRepeat =
        this.escapeDown && nowMs - this.escapeLastAt <= KEY_REPEAT_MAX_GAP_MS
      this.escapeDown = true
      this.escapeLastAt = nowMs
      if (isEscapeRepeat) return
      if (!this.enabled) return
      this.handleEscape()
      return
    }

    const lastAt = this.keyLastEventAt.get(normalizedKey)
    const msSinceLast = lastAt !== undefined ? nowMs - lastAt : Infinity
    const isKeyRepeat =
      event.type === 'keydown' &&
      this.pressedKeys.has(normalizedKey) &&
      lastAt !== undefined &&
      msSinceLast <= KEY_REPEAT_MAX_GAP_MS

    if (event.type === 'keydown') {
      this.pressedKeys.add(normalizedKey)
      this.keyLastEventAt.set(normalizedKey, nowMs)
    } else {
      this.pressedKeys.delete(normalizedKey)
      this.keyLastEventAt.delete(normalizedKey)
    }

    if (this.suppressedTriggerKeys.length > 0) {
      this.suppressedTriggerKeys = this.suppressedTriggerKeys.filter(
        (k) =>
          this.pressedKeys.has(k) &&
          !(event.type === 'keydown' && normalizedKey === k && !isKeyRepeat)
      )
      if (this.suppressedTriggerKeys.length > 0 || event.type === 'keyup') return
    }

    if (!this.enabled) return

    if (this.agentTriggerGesture?.phase === 'released') {
      const gesture = this.agentTriggerGesture
      if (
        !this.isActive ||
        this.mode !== 'agent' ||
        this.activationGeneration !== gesture.activationGeneration
      ) {
        this.clearAgentTriggerGesture()
      } else if (event.type === 'keyup') {
        return
      } else {
        const withinWindow = nowMs >= gesture.releasedAt && nowMs < gesture.deadlineAt
        const triggerPressed =
          this.agentDoubleTapEnabled &&
          gesture.triggerTokens.includes(canonicalKey) &&
          this.hasAllCanonicalTokens(gesture.triggerTokens) &&
          this.pressedKeysMatchTokens(gesture.triggerTokens, true)
        const withinHandsFreeGrace =
          nowMs - gesture.releasedAt <= DICTATE_RELEASE_HANDS_FREE_GRACE_MS
        const handsFreePressed =
          withinHandsFreeGrace &&
          this.isHandsFreeKey(canonicalKey) &&
          this.hasAllCanonicalTokens(this.handsFreeTokens)

        if (withinWindow && !isKeyRepeat && (triggerPressed || handsFreePressed)) {
          this.enterHandsFreeMode(
            triggerPressed
              ? { deadlineAt: gesture.deadlineAt, triggerTokens: gesture.triggerTokens }
              : undefined
          )
          return
        }

        const belongsToTrigger = gesture.triggerTokens.includes(canonicalKey)
        if (withinWindow && belongsToTrigger && this.agentDoubleTapEnabled) {
          return
        }
        if (withinWindow && withinHandsFreeGrace && this.isHandsFreeKey(canonicalKey)) {
          gesture.sawNonTriggerHandsFreePrefix = true
          return
        }
        this.finishAgentTap(false)
      }
    }

    if (this.pendingDictateReleaseTimer !== null && event.type === 'keydown') {
      const handsFreeGraceDeadlineAt = this.pendingDictateHandsFreeGraceDeadlineAt
      const isWithinHandsFreeGrace =
        handsFreeGraceDeadlineAt !== null && nowMs <= handsFreeGraceDeadlineAt
      const handsFreeCompleted =
        isWithinHandsFreeGrace &&
        this.isHandsFreeKey(canonicalKey) &&
        this.hasAllCanonicalTokens(this.handsFreeTokens)
      const triggerPressCompleted =
        this.pendingDictateTriggerTokens.length > 0 &&
        this.pendingDictateTriggerTokens.includes(canonicalKey) &&
        this.hasAllCanonicalTokens(this.pendingDictateTriggerTokens) &&
        this.pressedKeysMatchTokens(this.pendingDictateTriggerTokens, true)
      const doubleTapDeadlineAt = this.pendingDictateDoubleTapDeadlineAt
      const isWithinDoubleTapWindow =
        this.dictationDoubleTapEnabled &&
        doubleTapDeadlineAt !== null &&
        nowMs < doubleTapDeadlineAt

      if (triggerPressCompleted && !isKeyRepeat && isWithinDoubleTapWindow && this.isActive) {
        const triggerTokens = [...this.pendingDictateTriggerTokens]
        this.clearPendingDictateRelease()
        this.enterHandsFreeMode({
          deadlineAt: doubleTapDeadlineAt,
          triggerTokens
        })
        return
      }

      if (handsFreeCompleted && !isKeyRepeat && this.isActive) {
        this.clearPendingDictateRelease()
        this.enterHandsFreeMode()
        return
      }

      if (triggerPressCompleted && !isKeyRepeat) {
        this.releaseShortcut(nowMs)
      } else if (
        !(isWithinHandsFreeGrace && this.isHandsFreeKey(canonicalKey)) &&
        !(isWithinDoubleTapWindow && this.pendingDictateTriggerTokens.includes(canonicalKey))
      ) {
        this.releaseShortcut(nowMs)
      }
    }

    if (this.provisionalAgentTokens !== null) {
      const provisionalTokens = this.provisionalAgentTokens
      const keydownMatchesProvisionalChord = provisionalTokens.includes(canonicalKey)
      if (event.type === 'keydown' && !keydownMatchesProvisionalChord) {
        const completedHandsFreeShortcut =
          this.isHandsFreeKey(canonicalKey) && this.hasAllCanonicalTokens(this.handsFreeTokens)
        if (completedHandsFreeShortcut && !this.agentActivationContaminated && this.isActive) {
          this.clearAgentCommitTimer()
          this.provisionalAgentTokens = null
        } else if (!this.agentActivationContaminated) {
          this.agentActivationContaminated = true
          this.rollbackAgentVoice({ preserveSelectedText: false })
        }
      }
      if (event.type === 'keyup' && provisionalTokens.includes(canonicalKey)) {
        const wasContaminated = this.agentActivationContaminated
        this.provisionalAgentTokens = null
        this.agentActivationContaminated = false
        if (!wasContaminated) {
          const pressedAt =
            this.agentTriggerGesture?.phase === 'held' ? this.agentTriggerGesture.pressedAt : null
          const holdDuration =
            pressedAt !== null && nowMs >= pressedAt ? nowMs - pressedAt : null
          this.clearAgentCommitTimer()
          if (holdDuration !== null && holdDuration >= AGENT_TRIGGER_TAP_WINDOW_MS) {
            this.releaseShortcut(nowMs, holdDuration)
          } else {
            this.scheduleAgentTapDecision(nowMs)
          }
        }
        return
      }
    }

    const allHandsFreeKeysPressed =
      this.handsFreeTokens.length > 0 && this.hasAllCanonicalTokens(this.handsFreeTokens)
    const handsFreeShortcutJustCompleted =
      this.isHandsFreeKey(canonicalKey) && allHandsFreeKeysPressed
    const modeShortcutJustCompleted = this.modeShortcuts.some(
      (shortcut) =>
        this.pressedKeysMatchTokens(shortcut.tokens, true) && shortcut.tokens.includes(canonicalKey)
    )

    if (
      handsFreeShortcutJustCompleted &&
      !isKeyRepeat &&
      event.type === 'keydown' &&
      this.isActive &&
      !this.isHandsFree
    ) {
      this.enterHandsFreeMode()
      return
    }

    if (this.isActive && this.isHandsFree && event.type === 'keydown' && !isKeyRepeat) {
      if (canonicalKey === 'enter') {
        return
      }
      const rapidTripleTapCompleted =
        this.handsFreeTripleTapCancelDeadlineAt !== null &&
        nowMs < this.handsFreeTripleTapCancelDeadlineAt &&
        this.handsFreeTripleTapTriggerTokens.length > 0 &&
        this.handsFreeTripleTapTriggerTokens.includes(canonicalKey) &&
        this.pressedKeysMatchTokens(this.handsFreeTripleTapTriggerTokens, true)
      if (rapidTripleTapCompleted) {
        this.handsFreeTripleTapCancelDeadlineAt = null
        this.handsFreeTripleTapTriggerTokens = []
        this.cancelHandsFreeRecording()
        return
      }
      if (handsFreeShortcutJustCompleted || modeShortcutJustCompleted) {
        this.stopHandsFreeRecording()
        this.suppressedTriggerKeys = [normalizedKey]
        return
      }
      if (canonicalKey === 'space' && this.mode === 'dictation') {
        this.maybeShowSpaceHandsFreeHint()
      }
      return
    }

    if (
      handsFreeShortcutJustCompleted &&
      this.pressedKeysMatchTokens(this.handsFreeTokens, true) &&
      chordHasAnchorKey(this.handsFreeTokens) &&
      !isKeyRepeat &&
      event.type === 'keydown' &&
      !this.isActive &&
      this.provisionalAgentTokens === null
    ) {
      if (this.callbacks.canStartDictation && !this.callbacks.canStartDictation()) {
        return
      }
      this.startIdleHandsFreeDictation(nowMs)
      return
    }

    const currentlyHeldShortcut = this.modeShortcuts.find((shortcut) =>
      this.pressedKeysMatchTokens(shortcut.tokens, true)
    )
    const shortcutKeysStillHeld = this.modeShortcuts.find((shortcut) =>
      this.pressedKeysMatchTokens(shortcut.tokens, false)
    )
    const isLiteralDictateRelease =
      event.type === 'keyup' &&
      this.mode === 'dictation' &&
      this.activeShortcutTokens !== null &&
      this.activeShortcutTokens.includes(canonicalKey) &&
      !this.hasAllCanonicalTokens(this.activeShortcutTokens)

    if (currentlyHeldShortcut && !this.isActive) {
      if (isKeyRepeat || event.type !== 'keydown') return
      if (currentlyHeldShortcut.mode === 'agent') {
        if (this.provisionalAgentTokens === null) {
          this.startProvisionalAgentVoice(currentlyHeldShortcut.tokens, nowMs)
        }
      } else {
        if (this.callbacks.canStartDictation && !this.callbacks.canStartDictation()) {
          return
        }
        this.activateDictationShortcut(currentlyHeldShortcut.tokens, nowMs)
      }
      return
    }

    if (
      currentlyHeldShortcut &&
      this.isActive &&
      this.activeShortcutTokens !== null &&
      !isLiteralDictateRelease
    ) {
      const currentTokens = this.activeShortcutTokens
      const newTokens = currentlyHeldShortcut.tokens
      const isLonger = newTokens.length > currentTokens.length
      const isSuperset = currentTokens.every((token) => newTokens.includes(token))
      const isDifferent = !sameTokenSet(currentTokens, newTokens)
      if (
        isLonger &&
        isSuperset &&
        isDifferent &&
        currentlyHeldShortcut.mode === 'agent' &&
        this.mode === 'dictation' &&
        this.pressedTimestamp !== null &&
        nowMs - this.pressedTimestamp < AGENT_COMMIT_WINDOW_MS
      ) {
        this.stopHandsFreeHintTimer()
        this.stopDictationDurationTimers()
        this.clearPendingDictateRelease()
        this.activeDictateTriggerPressedAt = null
        this.isActive = false
        this.mode = null
        this.activeShortcutTokens = null
        this.pressedTimestamp = null
        this.callbacks.onDictationCancel({ skipSound: true })
        this.startProvisionalAgentVoice(currentlyHeldShortcut.tokens, nowMs)
      }
      return
    }

    if (this.isActive && (!shortcutKeysStillHeld || isLiteralDictateRelease)) {
      if (this.isHandsFree) return
      if (
        this.mode === 'agent' &&
        this.agentTriggerGesture?.phase === 'held' &&
        nowMs >= this.agentTriggerGesture.pressedAt &&
        nowMs - this.agentTriggerGesture.pressedAt < AGENT_TRIGGER_TAP_WINDOW_MS
      ) {
        this.scheduleAgentTapDecision(nowMs)
      } else if (this.mode === 'dictation') {
        this.schedulePendingDictateRelease(nowMs)
      } else {
        this.releaseShortcut(nowMs)
      }
    }
  }

  /** Start hands-free dictation from a UI click (e.g. resting pill). */
  startDictationFromUi(): boolean {
    if (!this.enabled) return false
    if (
      this.isActive ||
      this.provisionalAgentTokens !== null ||
      this.agentTriggerGesture !== null
    ) {
      return false
    }
    if (this.callbacks.canStartDictation && !this.callbacks.canStartDictation()) {
      return false
    }
    this.beginHandsFreeDictation([], this.now())
    return true
  }

  stopFromUi(): void {
    if (!this.isActive || this.mode !== 'dictation') return
    this.clearPendingDictateRelease()
    this.stopHandsFreeHintTimer()
    this.stopDictationDurationTimers()
    this.activeDictateTriggerPressedAt = null
    this.handsFreeTripleTapCancelDeadlineAt = null
    this.handsFreeTripleTapTriggerTokens = []
    this.isActive = false
    this.mode = null
    this.activeShortcutTokens = null
    this.pressedTimestamp = null
    this.isHandsFree = false
    this.callbacks.onDictationStop()
  }

  cancelFromUi(): void {
    if (!this.isActive && this.provisionalAgentTokens === null && this.agentTriggerGesture === null) {
      return
    }
    const currentMode = this.mode
    this.clearActiveState()
    if (currentMode === 'dictation') {
      this.callbacks.onDictationCancel({ skipSound: true })
    } else if (currentMode === 'agent') {
      this.callbacks.onAgentCancel({ skipSound: true, preserveSelectedText: false })
    }
  }

  /** Clear active session/timers without touching `pressedKeys` or firing cancel callbacks. */
  clearActiveState(onlyMode?: ShortcutMode): void {
    if (onlyMode !== undefined && this.mode !== onlyMode) return
    this.activationGeneration += 1
    this.clearAgentCommitTimer()
    this.clearAgentTriggerGesture()
    this.clearPendingDictateRelease()
    this.stopHandsFreeHintTimer()
    this.stopDictationDurationTimers()
    this.provisionalAgentTokens = null
    this.agentActivationContaminated = false
    this.activeDictateTriggerPressedAt = null
    this.handsFreeTripleTapCancelDeadlineAt = null
    this.handsFreeTripleTapTriggerTokens = []
    this.isActive = false
    this.mode = null
    this.activeShortcutTokens = null
    this.pressedTimestamp = null
    this.isHandsFree = false
  }

  reset(): void {
    this.clearActiveState()
    this.suppressedTriggerKeys = []
    this.pressedKeys.clear()
    this.keyLastEventAt.clear()
    this.escapeDown = false
    this.escapeLastAt = 0
  }

  private handleEscape(): void {
    const activeNow =
      this.isActive ||
      this.provisionalAgentTokens !== null ||
      this.pendingDictateReleaseTimer !== null ||
      this.agentTriggerGesture !== null

    if (!activeNow) {
      this.callbacks.onEscapeIdle()
      return
    }

    const heldTriggerKeys = this.collectHeldTriggerKeysForSuppression()
    if (heldTriggerKeys.length > 0) {
      this.suppressedTriggerKeys = heldTriggerKeys
    }

    const currentMode = this.mode
    this.clearActiveState()
    if (currentMode === 'dictation') {
      this.callbacks.onDictationCancel({ skipSound: true })
    } else if (currentMode === 'agent') {
      this.callbacks.onAgentCancel({ skipSound: true, preserveSelectedText: false })
    }
  }

  private collectHeldTriggerKeysForSuppression(): string[] {
    const candidateTokens =
      this.activeShortcutTokens ??
      this.provisionalAgentTokens ??
      this.modeShortcuts.find((s) => this.hasAllCanonicalTokens(s.tokens))?.tokens ??
      null
    if (!candidateTokens) return []
    const tokenSet = new Set(candidateTokens)
    return Array.from(this.pressedKeys).filter((pk) => tokenSet.has(toCanonicalToken(pk)))
  }

  private isHandsFreeKey(canonicalKey: string): boolean {
    return this.handsFreeTokens.includes(canonicalKey)
  }

  private hasAllCanonicalTokens(tokens: readonly string[]): boolean {
    if (tokens.length === 0) return false
    const pressedCanonical = new Set<string>()
    for (const pk of this.pressedKeys) {
      pressedCanonical.add(toCanonicalToken(pk))
    }
    return tokens.every((token) => pressedCanonical.has(token))
  }

  private pressedKeysMatchTokens(tokens: readonly string[], exact: boolean): boolean {
    if (!this.hasAllCanonicalTokens(tokens)) return false
    if (!exact) return true
    const tokenSet = new Set(tokens)
    for (const pk of this.pressedKeys) {
      if (pk === 'capslock') continue
      if (!tokenSet.has(toCanonicalToken(pk))) return false
    }
    return true
  }

  private activateDictationShortcut(tokens: readonly string[], nowMs: number): void {
    this.clearPendingDictateRelease()
    this.activationGeneration += 1
    this.isActive = true
    this.mode = 'dictation'
    this.activeShortcutTokens = [...tokens]
    this.pressedTimestamp = nowMs
    this.activeDictateTriggerPressedAt = nowMs
    this.isHandsFree = false
    this.startHandsFreeHintTimer()
    this.startDictationDurationTimers()
    this.callbacks.onDictationStart({ handsFree: false })
  }

  private startIdleHandsFreeDictation(nowMs: number): void {
    this.beginHandsFreeDictation(this.handsFreeTokens, nowMs)
  }

  private beginHandsFreeDictation(shortcutTokens: readonly string[], nowMs: number): void {
    this.clearPendingDictateRelease()
    this.activationGeneration += 1
    this.isActive = true
    this.mode = 'dictation'
    this.activeShortcutTokens = [...shortcutTokens]
    this.pressedTimestamp = nowMs
    this.activeDictateTriggerPressedAt = null
    this.isHandsFree = true
    this.stopHandsFreeHintTimer()
    this.startDictationDurationTimers()
    this.callbacks.onDictationStart({ handsFree: true })
  }

  private startProvisionalAgentVoice(tokens: readonly string[], nowMs: number): void {
    this.clearPendingDictateRelease()
    this.clearAgentCommitTimer()
    this.clearAgentTriggerGesture()
    this.activationGeneration += 1
    this.provisionalAgentTokens = [...tokens]
    this.agentActivationContaminated = false
    this.isActive = true
    this.mode = 'agent'
    this.activeShortcutTokens = [...tokens]
    this.pressedTimestamp = nowMs
    this.isHandsFree = false
    this.agentTriggerGesture = {
      phase: 'held',
      pressedAt: nowMs
    }
    const generation = this.activationGeneration
    this.callbacks.onAgentCaptureSelection()
    this.callbacks.onAgentStart({ handsFree: false })
    if (!this.isActive || this.activationGeneration !== generation) return
    this.agentCommitTimer = this.scheduleTimeout(() => {
      this.agentCommitTimer = null
      if (this.activationGeneration !== generation) return
      this.provisionalAgentTokens = null
    }, AGENT_COMMIT_WINDOW_MS)
  }

  private rollbackAgentVoice(options: { preserveSelectedText: boolean }): void {
    if (!options.preserveSelectedText) {
      this.activationGeneration += 1
    }
    this.clearAgentTriggerGesture()
    this.clearAgentCommitTimer()
    this.provisionalAgentTokens = null
    this.isActive = false
    this.mode = null
    this.activeShortcutTokens = null
    this.pressedTimestamp = null
    this.isHandsFree = false
    if (!options.preserveSelectedText) {
      this.callbacks.onAgentCancel({ skipSound: true, preserveSelectedText: false })
    }
  }

  private finishAgentTap(openComposer: boolean): void {
    const gesture = this.agentTriggerGesture
    const ownsActivation =
      gesture?.phase === 'released' &&
      this.isActive &&
      this.mode === 'agent' &&
      this.activationGeneration === gesture.activationGeneration
    this.clearAgentTriggerGesture()
    if (!ownsActivation) return
    this.rollbackAgentVoice({ preserveSelectedText: openComposer })
    if (openComposer) {
      this.callbacks.onAgentOpenComposer()
    }
  }

  private scheduleAgentTapDecision(releasedAt: number): void {
    const pressedAt =
      this.agentTriggerGesture?.phase === 'held' ? this.agentTriggerGesture.pressedAt : undefined
    const triggerTokens = this.activeShortcutTokens
    if (pressedAt === undefined || !triggerTokens) return

    this.clearAgentCommitTimer()
    this.provisionalAgentTokens = null
    this.agentActivationContaminated = false
    this.clearAgentTriggerGesture()

    const gesture: AgentTriggerGestureReleased = {
      phase: 'released',
      pressedAt,
      releasedAt,
      deadlineAt: pressedAt + AGENT_TRIGGER_TAP_WINDOW_MS,
      triggerTokens: [...triggerTokens],
      activationGeneration: this.activationGeneration,
      sawNonTriggerHandsFreePrefix: false
    }
    this.agentTriggerGesture = gesture

    if (!this.agentDoubleTapEnabled) {
      this.finishAgentTap(true)
      return
    }

    const delayMs = Math.max(0, gesture.deadlineAt - this.now())
    this.agentTapDecisionTimer = this.scheduleTimeout(() => {
      if (this.agentTriggerGesture === gesture) {
        this.finishAgentTap(!gesture.sawNonTriggerHandsFreePrefix)
      }
    }, delayMs)
  }

  private schedulePendingDictateRelease(releaseEventAt: number): void {
    if (this.pendingDictateReleaseTimer !== null) return
    const triggerTokens =
      this.mode === 'dictation' && this.activeShortcutTokens ? [...this.activeShortcutTokens] : []
    const pressStartedAt = this.activeDictateTriggerPressedAt
    const pressDuration = pressStartedAt !== null ? releaseEventAt - pressStartedAt : Infinity

    this.pendingDictateReleaseIsAccidentalTap =
      triggerTokens.length > 0 && pressDuration >= 0 && pressDuration < DICTATE_ACCIDENTAL_TAP_MS
    const isShortFirstTap =
      this.dictationDoubleTapEnabled &&
      pressStartedAt !== null &&
      triggerTokens.length > 0 &&
      pressDuration >= 0 &&
      pressDuration < DICTATE_TRIGGER_MULTI_TAP_WINDOW_MS

    this.pendingDictateHandsFreeGraceDeadlineAt =
      releaseEventAt + DICTATE_RELEASE_HANDS_FREE_GRACE_MS
    this.pendingDictateDoubleTapDeadlineAt = isShortFirstTap
      ? pressStartedAt + DICTATE_TRIGGER_MULTI_TAP_WINDOW_MS
      : null
    this.pendingDictateTriggerTokens = triggerTokens

    const scheduledAt = this.now()
    const handsFreeGraceRemainingMs =
      this.pendingDictateHandsFreeGraceDeadlineAt !== null
        ? Math.max(0, this.pendingDictateHandsFreeGraceDeadlineAt - scheduledAt)
        : 0
    const doubleTapRemainingMs =
      this.pendingDictateDoubleTapDeadlineAt !== null
        ? Math.max(0, this.pendingDictateDoubleTapDeadlineAt - scheduledAt)
        : 0
    const releaseDelayMs = Math.max(handsFreeGraceRemainingMs, doubleTapRemainingMs)

    const generation = this.activationGeneration
    const timer = this.scheduleTimeout(() => {
      if (
        this.pendingDictateReleaseTimer !== timer ||
        this.activationGeneration !== generation
      ) {
        return
      }
      this.pendingDictateReleaseTimer = null
      this.releaseShortcut(this.now())
    }, releaseDelayMs)
    this.pendingDictateReleaseTimer = timer
  }

  private releaseShortcut(nowMs: number, _pressDurationMs?: number): void {
    const shouldDiscardTap =
      this.pendingDictateReleaseIsAccidentalTap &&
      this.mode === 'dictation' &&
      !this.isHandsFree

    this.clearPendingDictateRelease()
    this.clearAgentTriggerGesture()
    this.activeDictateTriggerPressedAt = null
    this.handsFreeTripleTapCancelDeadlineAt = null
    this.handsFreeTripleTapTriggerTokens = []

    if (!this.isActive) return

    this.stopHandsFreeHintTimer()
    this.stopDictationDurationTimers()
    const activeMode = this.mode

    this.isActive = false
    this.mode = null
    this.activeShortcutTokens = null
    this.pressedTimestamp = null
    this.isHandsFree = false
    this.provisionalAgentTokens = null
    this.agentActivationContaminated = false

    if (shouldDiscardTap) {
      this.callbacks.onDictationCancel({ skipSound: true })
      return
    }

    if (activeMode === 'dictation') {
      this.callbacks.onDictationStop()
    } else if (activeMode === 'agent') {
      this.callbacks.onAgentStop()
    }
    void nowMs
  }

  private enterHandsFreeMode(triggerMultiTap?: {
    deadlineAt: number
    triggerTokens: string[]
  }): void {
    this.clearPendingDictateRelease()
    this.clearAgentCommitTimer()
    this.provisionalAgentTokens = null
    this.agentActivationContaminated = false
    this.isHandsFree = true
    this.activeDictateTriggerPressedAt = null
    this.clearAgentTriggerGesture()
    this.handsFreeTripleTapCancelDeadlineAt = triggerMultiTap?.deadlineAt ?? null
    this.handsFreeTripleTapTriggerTokens = triggerMultiTap ? [...triggerMultiTap.triggerTokens] : []
    this.stopHandsFreeHintTimer()

    if (this.mode === 'dictation') {
      this.callbacks.onDictationEnterHandsFree()
    } else if (this.mode === 'agent') {
      this.callbacks.onAgentEnterHandsFree()
      this.startDictationDurationTimers()
    }
  }

  private stopHandsFreeRecording(): void {
    if (!this.isActive || !this.isHandsFree) return
    const activeMode = this.mode
    this.activationGeneration += 1
    this.activeDictateTriggerPressedAt = null
    this.handsFreeTripleTapCancelDeadlineAt = null
    this.handsFreeTripleTapTriggerTokens = []
    this.stopHandsFreeHintTimer()
    this.stopDictationDurationTimers()
    this.isActive = false
    this.mode = null
    this.activeShortcutTokens = null
    this.pressedTimestamp = null
    this.isHandsFree = false

    if (activeMode === 'dictation') {
      this.callbacks.onDictationStop()
    } else if (activeMode === 'agent') {
      this.callbacks.onAgentStop()
    }
  }

  private cancelHandsFreeRecording(): void {
    if (!this.isActive || !this.isHandsFree) return
    const activeMode = this.mode
    this.activationGeneration += 1
    this.activeDictateTriggerPressedAt = null
    this.handsFreeTripleTapCancelDeadlineAt = null
    this.handsFreeTripleTapTriggerTokens = []
    this.stopHandsFreeHintTimer()
    this.stopDictationDurationTimers()
    this.isActive = false
    this.mode = null
    this.activeShortcutTokens = null
    this.pressedTimestamp = null
    this.isHandsFree = false

    if (activeMode === 'dictation') {
      this.callbacks.onDictationCancel({ skipSound: true })
    } else if (activeMode === 'agent') {
      this.callbacks.onAgentCancel({ skipSound: true, preserveSelectedText: false })
    }
  }

  private maybeShowSpaceHandsFreeHint(): void {
    if (this.spaceHandsFreeHintCount >= SPACE_HANDS_FREE_HINT_MAX_SHOWS) return
    this.spaceHandsFreeHintCount += 1
    this.callbacks.onSpaceHandsFreeHint?.(this.spaceHandsFreeHintCount)
  }

  private startHandsFreeHintTimer(): void {
    this.stopHandsFreeHintTimer()
    const generation = this.activationGeneration
    this.handsFreeHintTimer = this.scheduleTimeout(() => {
      this.handsFreeHintTimer = null
      if (this.isActive && !this.isHandsFree && this.activationGeneration === generation) {
        this.callbacks.onHandsFreeHint?.({
          currentShortcutTokens: [...(this.activeShortcutTokens ?? [])],
          handsFreeShortcutTokens: [...this.handsFreeTokens]
        })
      }
    }, HANDS_FREE_HINT_DELAY_MS)
  }

  private stopHandsFreeHintTimer(): void {
    this.cancelTimeout(this.handsFreeHintTimer)
    this.handsFreeHintTimer = null
  }

  private startDictationDurationTimers(): void {
    this.stopDictationDurationTimers()
    const generation = this.activationGeneration
    this.dictationWarningTimer = this.scheduleTimeout(() => {
      this.dictationWarningTimer = null
      if (this.isActive && this.mode !== null && this.activationGeneration === generation) {
        this.callbacks.onTimeLimitWarning?.(60, this.mode)
      }
    }, DICTATION_WARNING_DELAY_MS)

    this.dictationMaxDurationTimer = this.scheduleTimeout(() => {
      this.dictationMaxDurationTimer = null
      if (!this.isActive || this.mode === null || this.activationGeneration !== generation) return
      const activeMode = this.mode
      if (this.isHandsFree) {
        this.stopHandsFreeRecording()
      } else {
        this.releaseShortcut(this.now())
      }
      this.callbacks.onAutoEnded?.(activeMode)
    }, DICTATION_MAX_DURATION_MS)
  }

  private stopDictationDurationTimers(): void {
    this.cancelTimeout(this.dictationWarningTimer)
    this.dictationWarningTimer = null
    this.cancelTimeout(this.dictationMaxDurationTimer)
    this.dictationMaxDurationTimer = null
  }

  private clearPendingDictateRelease(): void {
    this.cancelTimeout(this.pendingDictateReleaseTimer)
    this.pendingDictateReleaseTimer = null
    this.pendingDictateHandsFreeGraceDeadlineAt = null
    this.pendingDictateDoubleTapDeadlineAt = null
    this.pendingDictateTriggerTokens = []
    this.pendingDictateReleaseIsAccidentalTap = false
  }

  private clearAgentCommitTimer(): void {
    this.cancelTimeout(this.agentCommitTimer)
    this.agentCommitTimer = null
  }

  private clearAgentTriggerGesture(): void {
    this.cancelTimeout(this.agentTapDecisionTimer)
    this.agentTapDecisionTimer = null
    this.agentTriggerGesture = null
  }
}
