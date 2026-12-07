import type {
  NotificationMeta,
  ScheduledFireRecord,
  ScheduledItemRecord,
  UserNotificationRecord
} from '../../shared/types'
import type {
  NewNotificationInput,
  NewScheduledItemInput,
  SchedulingStore,
  UpdateItemScheduleFields
} from './scheduling-store'
import { currentTimezone, naturalReminderSpeech, nextOccurrence } from './timezone'

export const SWEEP_INTERVAL_MS = 30_000
export const PRECISE_TIMER_WINDOW_MS = 90_000
export const OVERDUE_LABEL_THRESHOLD_MS = 120_000

export interface DueItemContext {
  nowMs: number
  overdueMs: number
}

export type ReminderItem = Extract<ScheduledItemRecord, { kind: 'reminder' }>
export type NonReminderItem = Exclude<ScheduledItemRecord, { kind: 'reminder' }>

export interface SchedulingHandlers {
  reminder: (
    item: ReminderItem,
    fire: ScheduledFireRecord,
    ctx: DueItemContext
  ) => void | Promise<void>
  action?: (
    item: NonReminderItem,
    fire: ScheduledFireRecord,
    ctx: DueItemContext
  ) => void | Promise<void>
  monitor?: (item: NonReminderItem, ctx: DueItemContext) => void | Promise<void>
  replyWatch?: (item: NonReminderItem, ctx: DueItemContext) => void | Promise<void>
}

export interface SchedulingEngineDb {
  listDueItems: (
    userId: string,
    nowMs: number
  ) => ScheduledItemRecord[] | Promise<ScheduledItemRecord[]>
  minNextFireAt: (userId: string) => number | null | Promise<number | null>
  getItem: (id: string) => ScheduledItemRecord | null | Promise<ScheduledItemRecord | null>
  claimFire: (
    itemId: string,
    occurrenceKey: string,
    nowMs: number
  ) =>
    | { claimed: boolean; fire: ScheduledFireRecord }
    | Promise<{ claimed: boolean; fire: ScheduledFireRecord }>
  updateItemSchedule: (
    id: string,
    fields: UpdateItemScheduleFields,
    nowMs: number
  ) => void | Promise<void>
}

export interface SchedulingEngineDeps<TTimer = ReturnType<typeof setTimeout>> {
  db: SchedulingEngineDb
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => TTimer
  clearTimer?: (handle: TTimer) => void
  handlers: SchedulingHandlers
}

/**
 * Coalescing due-item sweep loop + near-term one-shot precise timer for
 * scheduled reminders, actions, and pollers.
 */
export class SchedulingEngine<TTimer = ReturnType<typeof setTimeout>> {
  private readonly deps: SchedulingEngineDeps<TTimer>
  private readonly db: SchedulingEngineDb
  private readonly now: () => number
  private readonly setTimer: (fn: () => void, ms: number) => TTimer
  private readonly clearTimer: (handle: TTimer) => void

  private userId: string | null = null
  private sweepTimer: TTimer | null = null
  private preciseTimer: TTimer | null = null
  private sweeping = false
  private sweepQueued = false
  private readonly idleWaiters = new Set<() => void>()

  constructor(deps: SchedulingEngineDeps<TTimer>) {
    this.deps = deps
    this.db = deps.db
    this.now = deps.now ?? (() => Date.now())
    this.setTimer =
      deps.setTimer ?? ((fn, ms) => setTimeout(fn, ms) as unknown as TTimer)
    this.clearTimer =
      deps.clearTimer ?? ((handle) => clearTimeout(handle as unknown as ReturnType<typeof setTimeout>))
  }

  /** Begin scheduling for a user by arming the periodic 30s sweep timer. */
  start(userId: string): void {
    this.stop()
    this.userId = userId
    this.scheduleNextPeriodicSweep()
  }

  /** Stop all timers (logout/quit). Safe to call repeatedly. */
  stop(): void {
    this.userId = null
    if (this.sweepTimer !== null) {
      this.clearTimer(this.sweepTimer)
      this.sweepTimer = null
    }
    this.clearPreciseTimer()
  }

  /**
   * Stop accepting work and wait for any in-flight handler to settle before
   * account deletion removes rows.
   */
  async stopAndDrain(): Promise<void> {
    this.stop()
    if (!this.sweeping) return
    await new Promise<void>((resolve) => {
      this.idleWaiters.add(resolve)
    })
  }

  isRunning(): boolean {
    return this.userId !== null
  }

  /** Ask for a sweep as soon as possible, coalescing with an active sweep. */
  requestSweep(reason: string): void {
    if (!this.userId) return
    void this.sweep(reason)
  }

  private clearPreciseTimer(): void {
    if (this.preciseTimer !== null) {
      this.clearTimer(this.preciseTimer)
      this.preciseTimer = null
    }
  }

  private scheduleNextPeriodicSweep(): void {
    if (this.sweepTimer !== null) this.clearTimer(this.sweepTimer)
    this.sweepTimer = this.setTimer(() => {
      this.sweepTimer = null
      this.scheduleNextPeriodicSweep()
      void this.sweep('periodic')
    }, SWEEP_INTERVAL_MS)
  }

  /**
   * Execute one sweep pass over all due items and re-arm the precise timer for
   * the next upcoming fire. Reentrancy-guarded.
   */
  async sweep(reason: string): Promise<void> {
    if (!this.userId) return
    if (this.sweeping) {
      this.sweepQueued = true
      return
    }
    this.sweeping = true
    const userId = this.userId
    try {
      const nowMs = this.now()
      const due = await this.db.listDueItems(userId, nowMs)
      if (due.length > 0) {
        console.info(`[SchedulingEngine] Sweep (${reason}): ${due.length} due item(s)`)
      }
      for (const item of due) {
        if (this.userId !== userId) return
        await this.handleDueItem(item)
      }
      await this.armPreciseTimer(userId)
    } catch (err) {
      console.error('[SchedulingEngine] Sweep failed:', err)
    } finally {
      this.sweeping = false
      for (const resolve of this.idleWaiters) resolve()
      this.idleWaiters.clear()
      if (this.sweepQueued) {
        this.sweepQueued = false
        if (this.userId !== null) {
          void this.sweep('queued follow-up')
        }
      }
    }
  }

  async handleDueItem(item: ScheduledItemRecord): Promise<void> {
    const nowMs = this.now()
    const nominal = item.nextFireAtMs ?? nowMs
    const ctx: DueItemContext = {
      nowMs,
      overdueMs: Math.max(0, nowMs - nominal)
    }
    try {
      if (item.kind === 'monitor' || item.kind === 'reply_watch') {
        const pollIntervalMs =
          typeof item.payload.pollIntervalMs === 'number' ? item.payload.pollIntervalMs : 120_000
        if (item.kind === 'monitor') {
          await this.deps.handlers.monitor?.(item, ctx)
        } else {
          await this.deps.handlers.replyWatch?.(item, ctx)
        }
        await this.ensurePollerRescheduled(item.id, pollIntervalMs, nowMs)
        return
      }

      const occurrenceKey = item.kind === 'action' ? 'once' : String(nominal)
      const { fire } = await this.db.claimFire(item.id, occurrenceKey, nowMs)
      if (item.kind === 'reminder') {
        await this.deps.handlers.reminder(item, fire, ctx)
      } else {
        await this.deps.handlers.action?.(item, fire, ctx)
      }
    } catch (err) {
      console.error(`[SchedulingEngine] Handler failed for ${item.kind} ${item.id}:`, err)
      if (item.kind === 'monitor' || item.kind === 'reply_watch') {
        const pollIntervalMs =
          typeof item.payload.pollIntervalMs === 'number' ? item.payload.pollIntervalMs : 120_000
        await this.ensurePollerRescheduled(item.id, pollIntervalMs, nowMs).catch((e) =>
          console.error('[SchedulingEngine] Poller reschedule safety net failed:', e)
        )
      }
    }
  }

  /**
   * Safety net ensuring a crashed monitor/reply_watch poller does not stay
   * perpetually due and loop every sweep.
   */
  async ensurePollerRescheduled(
    itemId: string,
    pollIntervalMs: number,
    nowMs: number
  ): Promise<void> {
    const fresh = await this.db.getItem(itemId)
    if (!fresh || fresh.status !== 'active') return
    if (fresh.nextFireAtMs !== null && fresh.nextFireAtMs > nowMs) return
    const interval = Math.max(60_000, pollIntervalMs)
    await this.db.updateItemSchedule(itemId, { nextFireAtMs: nowMs + interval }, nowMs)
  }

  /** Arm a one-shot timer when the next fire lands inside the 90s precise window. */
  async armPreciseTimer(userId: string): Promise<void> {
    this.clearPreciseTimer()
    const next = await this.db.minNextFireAt(userId)
    if (next === null || this.userId !== userId) return
    const delay = next - this.now()
    if (delay > PRECISE_TIMER_WINDOW_MS) return
    this.preciseTimer = this.setTimer(() => {
      this.preciseTimer = null
      void this.sweep('precise timer')
    }, Math.max(0, delay))
  }
}

/** Construct a `SchedulingEngine` wired to standard wall-clock timers. */
export function createSchedulingEngine(
  db: SchedulingEngineDb,
  handlers: SchedulingHandlers
): SchedulingEngine {
  return new SchedulingEngine({
    db,
    now: () => Date.now(),
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (handle) => clearTimeout(handle),
    handlers
  })
}

/** Advance a fired reminder either to `completed` (one-shot) or its next DST-safe occurrence. */
export async function advanceReminderSchedule(
  db: Pick<SchedulingEngineDb, 'updateItemSchedule'>,
  item: ReminderItem,
  nowMs: number,
  timeZone: string = currentTimezone()
): Promise<void> {
  const rule = item.payload.recurrence
  if (!rule) {
    await db.updateItemSchedule(
      item.id,
      { status: 'completed', nextFireAtMs: null },
      nowMs
    )
    return
  }
  const next = nextOccurrence(rule, nowMs, timeZone)
  await db.updateItemSchedule(item.id, { nextFireAtMs: next }, nowMs)
}

export interface ReminderHandlerDeps {
  db: {
    markFireDone: (fireId: string, nowMs: number) => void | Promise<void>
    updateItemSchedule: SchedulingEngineDb['updateItemSchedule']
  }
  enqueueNotification: (
    input: NewNotificationInput
  ) => UserNotificationRecord | Promise<UserNotificationRecord>
  getTimezone?: () => string
}

/** Create the VoiceOS `fireReminder` handler bound to `deps`. */
export function createReminderHandler(deps: ReminderHandlerDeps) {
  return async function fireReminder(
    item: ReminderItem,
    fire: ScheduledFireRecord,
    ctx: DueItemContext
  ): Promise<void> {
    const timeZone = deps.getTimezone?.() ?? currentTimezone()
    if (fire.state !== 'pending') {
      await advanceReminderSchedule(deps.db, item, ctx.nowMs, timeZone)
      return
    }
    const overdue = ctx.overdueMs > OVERDUE_LABEL_THRESHOLD_MS
    const meta: NotificationMeta = {}
    if (overdue) meta.overdueMs = ctx.overdueMs
    if (item.payload.url) meta.url = item.payload.url

    await deps.enqueueNotification({
      userId: item.userId,
      itemId: item.id,
      fireId: fire.id,
      kind: 'reminder',
      title: 'Reminder',
      body: item.payload.message,
      spokenText: naturalReminderSpeech(item.payload.message),
      meta: Object.keys(meta).length > 0 ? meta : null
    })
    await deps.db.markFireDone(fire.id, ctx.nowMs)
    await advanceReminderSchedule(deps.db, item, ctx.nowMs, timeZone)
    console.info(`[Scheduling] Reminder fired${overdue ? ' (overdue)' : ''}: ${item.id}`)
  }
}

export interface SnoozeReminderDeps {
  db: Pick<SchedulingStore, 'listItemsForUser' | 'transitionItemStatus' | 'insertItem'>
  now?: () => number
  getTimezone?: () => string
  requestSweep?: (reason: string) => void
}

/**
 * Create a deterministic snooze reminder (`snooze:<notificationId>:<minutes>`),
 * cancelling any earlier active/paused snooze for a different duration.
 */
export function createSnoozeReminder(
  notification: UserNotificationRecord,
  minutes: number,
  deps: SnoozeReminderDeps
): ScheduledItemRecord {
  const nowMs = (deps.now ?? Date.now)()
  const snoozeId = `snooze:${notification.id}:${minutes}`
  const existing = deps.db.listItemsForUser(notification.userId, ['active', 'paused'])
  for (const prior of existing) {
    if (prior.id.startsWith(`snooze:${notification.id}:`) && prior.id !== snoozeId) {
      deps.db.transitionItemStatus(
        prior.id,
        ['active', 'paused'],
        'cancelled',
        nowMs,
        null
      )
    }
  }

  const input: NewScheduledItemInput = {
    userId: notification.userId,
    kind: 'reminder',
    title: `Reminder: ${notification.body.slice(0, 80)}`,
    payload: {
      message: notification.body,
      recurrence: null,
      url: notification.meta?.url ?? null
    },
    timezone: deps.getTimezone?.() ?? currentTimezone(),
    nextFireAtMs: nowMs + minutes * 60_000
  }

  const item = deps.db.insertItem(input, nowMs, { id: snoozeId })
  if (item.status !== 'active' || item.nextFireAtMs === null) {
    throw new Error(
      'This notification was already snoozed for that duration and that snooze has since fired or been cancelled. Create a fresh reminder instead.'
    )
  }
  deps.requestSweep?.('reminder snoozed')
  return item
}
