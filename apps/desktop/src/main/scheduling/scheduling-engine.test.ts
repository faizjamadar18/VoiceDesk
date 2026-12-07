import { afterEach, describe, expect, it, vi } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDatabase } from '../db/connection'
import { runMigrations } from '../db/migrations'
import { SchedulingStore } from './scheduling-store'
import {
  OVERDUE_LABEL_THRESHOLD_MS,
  PRECISE_TIMER_WINDOW_MS,
  SWEEP_INTERVAL_MS,
  SchedulingEngine,
  advanceReminderSchedule,
  createReminderHandler,
  createSnoozeReminder
} from './scheduling-engine'

const databases: DatabaseSync[] = []

function setupStore() {
  const db = openDatabase(':memory:')
  runMigrations(db)
  databases.push(db)
  return new SchedulingStore(db)
}

afterEach(() => {
  vi.useRealTimers()
  for (const db of databases.splice(0)) {
    try {
      db.close()
    } catch {
      // already closed
    }
  }
})

describe('SchedulingEngine', () => {
  it('exports VoiceOS interval and threshold constants', () => {
    expect(SWEEP_INTERVAL_MS).toBe(30_000)
    expect(PRECISE_TIMER_WINDOW_MS).toBe(90_000)
    expect(OVERDUE_LABEL_THRESHOLD_MS).toBe(120_000)
  })

  it('fires due one-shot and recurring reminders, enforces overdue threshold, and advances schedules', async () => {
    const store = setupStore()
    let currentMs = Date.UTC(2026, 6, 18, 12, 0, 0)

    // One-shot overdue by 180s (> 120s threshold) with URL
    const oneShot = store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: Join standup',
        payload: {
          message: 'Join standup',
          recurrence: null,
          url: 'https://meet.example.com/standup'
        },
        timezone: 'UTC',
        nextFireAtMs: currentMs - 180_000
      },
      currentMs - 300_000,
      { id: 'rem-oneshot' }
    )

    // Daily recurring reminder due right now (overdue 0ms <= 120s threshold)
    const recurring = store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: Take vitamins',
        payload: {
          message: 'Take vitamins',
          recurrence: { type: 'daily', hour: 12, minute: 0 },
          url: null
        },
        timezone: 'UTC',
        nextFireAtMs: currentMs
      },
      currentMs - 60_000,
      { id: 'rem-daily' }
    )

    const engine = new SchedulingEngine({
      db: store,
      now: () => currentMs,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h),
      handlers: {
        reminder: createReminderHandler({
          db: store,
          enqueueNotification: (input) => store.enqueueNotification(input, currentMs),
          getTimezone: () => 'UTC'
        })
      }
    })

    engine.start('user-1')
    expect(engine.isRunning()).toBe(true)

    await engine.sweep('startup')

    const notifications = store.listPendingNotifications('user-1')
    expect(notifications).toHaveLength(2)

    const oneShotNotif = notifications.find((n) => n.itemId === oneShot.id)
    expect(oneShotNotif?.body).toBe('Join standup')
    expect(oneShotNotif?.spokenText).toBe('Hey, just a reminder: Join standup.')
    expect(oneShotNotif?.meta).toEqual({
      overdueMs: 180_000,
      url: 'https://meet.example.com/standup'
    })

    const dailyNotif = notifications.find((n) => n.itemId === recurring.id)
    expect(dailyNotif?.meta).toBeNull()

    // One-shot completed; daily advanced to tomorrow at 12:00 UTC
    const freshOneShot = store.getItem(oneShot.id)
    expect(freshOneShot?.status).toBe('completed')
    expect(freshOneShot?.nextFireAtMs).toBeNull()

    const freshRecurring = store.getItem(recurring.id)
    expect(freshRecurring?.status).toBe('active')
    expect(freshRecurring?.nextFireAtMs).toBe(Date.UTC(2026, 6, 19, 12, 0, 0))

    // Re-running fireReminder on already-done fire is idempotent (no second notification)
    const fire = store.getFireForOccurrence(oneShot.id, String(currentMs - 180_000))!
    expect(fire.state).toBe('done')
    const handler = createReminderHandler({
      db: store,
      enqueueNotification: (input) => store.enqueueNotification(input, currentMs),
      getTimezone: () => 'UTC'
    })
    await handler(oneShot, fire, { nowMs: currentMs, overdueMs: 180_000 })
    expect(store.listPendingNotifications('user-1')).toHaveLength(2)

    engine.stop()
    expect(engine.isRunning()).toBe(false)
  })

  it('arms precise timer within 90s window and fires periodic sweeps every 30s', async () => {
    vi.useFakeTimers()
    const store = setupStore()
    const baseMs = Date.UTC(2026, 6, 18, 12, 0, 0)
    vi.setSystemTime(baseMs)

    // Reminder 45s in the future (inside PRECISE_TIMER_WINDOW_MS = 90_000)
    store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: Precise',
        payload: { message: 'Precise', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: baseMs + 45_000
      },
      baseMs,
      { id: 'rem-precise' }
    )

    const engine = new SchedulingEngine({
      db: store,
      now: () => Date.now(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h),
      handlers: {
        reminder: createReminderHandler({
          db: store,
          enqueueNotification: (input) => store.enqueueNotification(input, Date.now()),
          getTimezone: () => 'UTC'
        })
      }
    })

    engine.start('user-1')
    await engine.sweep('initial')
    expect(store.listPendingNotifications('user-1')).toHaveLength(0)

    // Periodic sweep at +30s runs, still not due
    await vi.advanceTimersByTimeAsync(30_000)
    expect(store.listPendingNotifications('user-1')).toHaveLength(0)

    // Precise timer at +45s fires reminder immediately before the +60s periodic sweep
    await vi.advanceTimersByTimeAsync(15_000)
    expect(store.listPendingNotifications('user-1')).toHaveLength(1)
    expect(store.getItem('rem-precise')?.status).toBe('completed')

    engine.stop()
  })

  it('coalesces overlapping sweep requests and drains on stopAndDrain', async () => {
    const store = setupStore()
    let nowMs = 1_700_000_000_000

    store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: First',
        payload: { message: 'First', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: nowMs
      },
      nowMs,
      { id: 'rem-1' }
    )

    let releaseHandler!: () => void
    let handlerCalls = 0
    const handlerStarted = new Promise<void>((resolve) => {
      releaseHandler = resolve
    })

    let unblockFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      unblockFirst = resolve
    })

    const engine = new SchedulingEngine({
      db: store,
      now: () => nowMs,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h),
      handlers: {
        reminder: async (item, fire, ctx) => {
          handlerCalls++
          if (handlerCalls === 1) {
            releaseHandler()
            await firstGate
          }
          await createReminderHandler({
            db: store,
            enqueueNotification: (input) => store.enqueueNotification(input, ctx.nowMs),
            getTimezone: () => 'UTC'
          })(item, fire, ctx)
        }
      }
    })

    engine.start('user-1')
    const firstSweep = engine.sweep('initial')
    await handlerStarted

    // Insert a second due reminder while sweep is mid-flight and request overlapping sweeps
    store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: Second',
        payload: { message: 'Second', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: nowMs
      },
      nowMs,
      { id: 'rem-2' }
    )
    engine.requestSweep('overlap-1')
    engine.requestSweep('overlap-2')

    const drainPromise = engine.stopAndDrain()
    let drained = false
    void drainPromise.then(() => {
      drained = true
    })
    await Promise.resolve()
    expect(drained).toBe(false)

    unblockFirst()
    await firstSweep
    await drainPromise
    expect(drained).toBe(true)
    expect(handlerCalls).toBe(1) // stopped before queued follow-up ran
  })

  it('runs a single coalesced follow-up sweep after an in-flight sweep completes', async () => {
    const store = setupStore()
    const nowMs = 1_700_000_000_000

    store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: First',
        payload: { message: 'First', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: nowMs
      },
      nowMs,
      { id: 'rem-a' }
    )

    let signalFirstStarted!: () => void
    const firstStarted = new Promise<void>((resolve) => {
      signalFirstStarted = resolve
    })
    let releaseFirst!: () => void
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve
    })

    const firedIds: string[] = []
    const reminderHandler = createReminderHandler({
      db: store,
      enqueueNotification: (input) => store.enqueueNotification(input, nowMs),
      getTimezone: () => 'UTC'
    })

    const engine = new SchedulingEngine({
      db: store,
      now: () => nowMs,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (h) => clearTimeout(h),
      handlers: {
        reminder: async (item, fire, ctx) => {
          if (item.id === 'rem-a') {
            signalFirstStarted()
            await firstGate
          }
          firedIds.push(item.id)
          await reminderHandler(item, fire, ctx)
        }
      }
    })

    engine.start('user-1')
    const sweepPromise = engine.sweep('initial')
    await firstStarted

    store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: Follow-up',
        payload: { message: 'Follow-up', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: nowMs
      },
      nowMs,
      { id: 'rem-b' }
    )
    engine.requestSweep('follow-up-1')
    engine.requestSweep('follow-up-2')

    releaseFirst()
    await sweepPromise
    // Let the coalesced follow-up sweep tick settle
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(firedIds).toEqual(['rem-a', 'rem-b'])
    expect(store.listPendingNotifications('user-1')).toHaveLength(2)

    engine.stop()
  })

  it('creates deterministic snooze reminders, cancels prior snoozes for other durations, and rejects re-snooze of completed snooze', async () => {
    const store = setupStore()
    let nowMs = 1_700_000_000_000
    const sweeps: string[] = []

    const notif = store.enqueueNotification(
      {
        userId: 'user-1',
        itemId: 'rem-orig',
        fireId: 'fire-orig',
        kind: 'reminder',
        title: 'Reminder',
        body: 'Review PR',
        spokenText: 'Hey, just a reminder: Review PR.',
        meta: { url: 'https://github.com/org/repo/pull/1' }
      },
      nowMs
    )

    const snooze10 = createSnoozeReminder(notif, 10, {
      db: store,
      now: () => nowMs,
      getTimezone: () => 'UTC',
      requestSweep: (reason) => sweeps.push(reason)
    })
    expect(snooze10.id).toBe(`snooze:${notif.id}:10`)
    expect(snooze10.nextFireAtMs).toBe(nowMs + 10 * 60_000)
    if (snooze10.kind === 'reminder') {
      expect(snooze10.payload.url).toBe('https://github.com/org/repo/pull/1')
    }
    expect(sweeps).toEqual(['reminder snoozed'])

    // Snoozing same notification for 30 minutes cancels the 10-minute snooze
    nowMs += 5000
    const snooze30 = createSnoozeReminder(notif, 30, {
      db: store,
      now: () => nowMs,
      getTimezone: () => 'UTC'
    })
    expect(snooze30.id).toBe(`snooze:${notif.id}:30`)
    expect(store.getItem(snooze10.id)?.status).toBe('cancelled')
    expect(store.getItem(snooze30.id)?.status).toBe('active')

    // Complete the 30-min snooze and verify snoozing again for 30 min throws
    await advanceReminderSchedule(
      store,
      snooze30 as Extract<typeof snooze30, { kind: 'reminder' }>,
      nowMs + 30 * 60_000,
      'UTC'
    )
    expect(() =>
      createSnoozeReminder(notif, 30, {
        db: store,
        now: () => nowMs + 31 * 60_000,
        getTimezone: () => 'UTC'
      })
    ).toThrow(/already snoozed/i)
  })
})
