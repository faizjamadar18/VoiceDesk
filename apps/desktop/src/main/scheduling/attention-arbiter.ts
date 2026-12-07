export type AttentionSignal =
  | 'recording'
  | 'transcriptionProcessing'
  | 'handsFreeBusy'
  | 'agentModeBusy'
  | 'agentVoiceSpeaking'
  | 'screenLocked'

export const SIGNAL_STALENESS_MS: Record<AttentionSignal, number> = {
  recording: 25 * 60_000,
  transcriptionProcessing: 5 * 60_000,
  handsFreeBusy: 5 * 60_000,
  agentModeBusy: 15 * 60_000,
  agentVoiceSpeaking: 60_000,
  screenLocked: Number.POSITIVE_INFINITY
}

interface SignalState {
  active: boolean
  sinceMs: number
}

/**
 * Coordinates when it is safe to present or speak a notification without
 * interrupting active dictation, hands-free mode, agent speech, or lock screen.
 */
export class AttentionArbiter {
  private readonly now: () => number
  private readonly signals: Record<AttentionSignal, SignalState> = {
    recording: { active: false, sinceMs: 0 },
    transcriptionProcessing: { active: false, sinceMs: 0 },
    handsFreeBusy: { active: false, sinceMs: 0 },
    agentModeBusy: { active: false, sinceMs: 0 },
    agentVoiceSpeaking: { active: false, sinceMs: 0 },
    screenLocked: { active: false, sinceMs: 0 }
  }
  private readonly busyChecks = new Map<string, () => boolean>()
  private readonly safeListeners = new Set<() => void>()
  private readonly busyListeners = new Set<() => void>()
  private readonly signalListeners = new Set<(signal: AttentionSignal, active: boolean) => void>()
  private lastSafe: boolean | null = null

  constructor(now: () => number = () => Date.now()) {
    this.now = now
  }

  setSignal(signal: AttentionSignal, active: boolean): void {
    const state = this.signals[signal]
    if (state.active === active) return
    state.active = active
    state.sinceMs = this.now()
    for (const listener of this.signalListeners) {
      try {
        listener(signal, active)
      } catch (err) {
        console.error('[AttentionArbiter] Signal listener failed:', err)
      }
    }
    this.evaluate()
  }

  /** Staleness-aware read of one pushed signal (never mutates listeners). */
  isSignalActive(signal: AttentionSignal): boolean {
    const state = this.signals[signal]
    if (!state.active) return false
    if (this.now() - state.sinceMs > SIGNAL_STALENESS_MS[signal]) return false
    return true
  }

  /** Register a polled busy check (e.g., agent notch visible/expanded). */
  registerBusyCheck(name: string, check: () => boolean): void {
    this.busyChecks.set(name, check)
  }

  unregisterBusyCheck(name: string): boolean {
    return this.busyChecks.delete(name)
  }

  /** Re-run polled checks and emit safe/busy edge callbacks when state flips. */
  evaluate(): void {
    const safe = this.isSafeToPresent()
    if (this.lastSafe === safe) return
    this.lastSafe = safe
    const listeners = safe ? this.safeListeners : this.busyListeners
    for (const listener of listeners) {
      try {
        listener()
      } catch (err) {
        console.error('[AttentionArbiter] Listener failed:', err)
      }
    }
  }

  isSafeToPresent(): boolean {
    const nowMs = this.now()
    for (const key of Object.keys(this.signals) as AttentionSignal[]) {
      const state = this.signals[key]
      if (!state.active) continue
      const age = nowMs - state.sinceMs
      if (age > SIGNAL_STALENESS_MS[key]) {
        console.warn(
          `[AttentionArbiter] Signal '${key}' stale after ${Math.round(age / 1000)}s — treating as cleared`
        )
        state.active = false
        continue
      }
      return false
    }
    for (const [name, check] of this.busyChecks) {
      try {
        if (check()) return false
      } catch (err) {
        console.error(`[AttentionArbiter] Busy check '${name}' threw:`, err)
      }
    }
    return true
  }

  /** Describe active blocking reasons for logs, or `null` when safe to present. */
  describeBusy(): string | null {
    if (this.isSafeToPresent()) return null
    const reasons: string[] = []
    for (const key of Object.keys(this.signals) as AttentionSignal[]) {
      if (this.isSignalActive(key)) reasons.push(key)
    }
    for (const [name, check] of this.busyChecks) {
      try {
        if (check()) reasons.push(name)
      } catch {
        // already logged by isSafeToPresent
      }
    }
    return reasons.join(',') || 'unknown'
  }

  /** Subscribe to each busy -> safe transition. Returns an unsubscribe callback. */
  onBecameSafe(listener: () => void): () => void {
    this.safeListeners.add(listener)
    return () => {
      this.safeListeners.delete(listener)
    }
  }

  /** Alias for `onBecameSafe`. */
  onSafe(listener: () => void): () => void {
    return this.onBecameSafe(listener)
  }

  /** Subscribe to each safe -> busy transition (the presenter yield trigger). */
  onBecameBusy(listener: () => void): () => void {
    this.busyListeners.add(listener)
    return () => {
      this.busyListeners.delete(listener)
    }
  }

  /** Subscribe to pushed signal changes, including changes while already busy. */
  onSignalChanged(listener: (signal: AttentionSignal, active: boolean) => void): () => void {
    this.signalListeners.add(listener)
    return () => {
      this.signalListeners.delete(listener)
    }
  }
}

export const attentionArbiter = new AttentionArbiter()
