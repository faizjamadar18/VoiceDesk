import { afterEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDatabase } from '../db/connection'
import { runMigrations } from '../db/migrations'
import { SchedulingStore } from './scheduling-store'

const databases: DatabaseSync[] = []

function setup() {
  const db = openDatabase(':memory:')
  runMigrations(db)
  databases.push(db)
  return { db, store: new SchedulingStore(db) }
}

afterEach(() => {
  for (const db of databases.splice(0)) {
    try {
      db.close()
    } catch {
      // already closed
    }
  }
})

describe('SchedulingStore', () => {
  it('inserts, reads, updates, and finds items by exact UUID or >=6-char unique prefix', () => {
    const { store } = setup()
    const now = 1_700_000_000_000

    const created = store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: Call mom',
        payload: { message: 'Call mom', recurrence: null, url: null },
        timezone: 'America/New_York',
        nextFireAtMs: now + 60_000
      },
      now,
      { id: '12345678-aaaa-bbbb-cccc-000000000001' }
    )
    expect(created.status).toBe('active')
    expect(store.findItemByIdArg('user-1', '12345678-aaaa-bbbb-cccc-000000000001').id).toBe(
      created.id
    )
    expect(store.findItemByIdArg('user-1', '123456').id).toBe(created.id)
    expect(() => store.findItemByIdArg('user-1', '12345')).toThrow(/no scheduled item/i)

    // Idempotent insert with same id + userId + kind returns existing
    const replay = store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Different title',
        payload: { message: 'Different', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: now + 120_000
      },
      now + 1000,
      { id: created.id }
    )
    expect(replay.title).toBe('Reminder: Call mom')

    // Conflict when id belongs to another user or kind
    expect(() =>
      store.insertItem(
        {
          userId: 'user-2',
          kind: 'reminder',
          title: 'Conflict',
          payload: { message: 'Conflict', recurrence: null, url: null },
          timezone: 'UTC',
          nextFireAtMs: now
        },
        now,
        { id: created.id }
      )
    ).toThrow(/conflict/i)

    // Ambiguous prefix detection
    store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: Call dad',
        payload: { message: 'Call dad', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: now + 120_000
      },
      now + 10,
      { id: '12345678-aaaa-bbbb-cccc-000000000002' }
    )
    expect(() => store.findItemByIdArg('user-1', '123456')).toThrow(/ambiguous/i)

    // Update reminder in place
    const updated = store.updateReminderItem(
      created.id,
      'user-1',
      {
        message: 'Call mom at home',
        url: 'https://meet.example.com',
        recurrence: { type: 'daily', hour: 9, minute: 30 },
        nextFireAtMs: now + 300_000
      },
      now + 5000
    )
    expect(updated.title).toBe('Reminder: Call mom at home')
    expect(updated.kind).toBe('reminder')
    if (updated.kind === 'reminder') {
      expect(updated.payload).toEqual({
        message: 'Call mom at home',
        url: 'https://meet.example.com',
        recurrence: { type: 'daily', hour: 9, minute: 30 }
      })
    }
    expect(updated.nextFireAtMs).toBe(now + 300_000)
  })

  it('lists due items, respects executing action cutoff, and transitions statuses', () => {
    const { store } = setup()
    const now = 1_700_000_000_000

    const due = store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: Due',
        payload: { message: 'Due', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: now - 1000
      },
      now - 10_000,
      { id: 'due-1' }
    )
    store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: Future',
        payload: { message: 'Future', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: now + 60_000
      },
      now - 10_000,
      { id: 'future-1' }
    )
    const staleAction = store.insertItem(
      {
        userId: 'user-1',
        kind: 'action',
        title: 'Stale executing action',
        payload: { summary: 'Send email' },
        timezone: 'UTC',
        nextFireAtMs: now - 10_000
      },
      now - 10_000,
      { id: 'act-stale' }
    )
    store.transitionItemStatus(staleAction.id, ['active'], 'executing', now - 6_000, null)

    const dueList = store.listDueItems('user-1', now)
    expect(dueList.map((i) => i.id)).toEqual(['act-stale', 'due-1'])
    expect(store.minNextFireAt('user-1')).toBe(now - 1000)

    const paused = store.transitionItemStatus(due.id, ['active'], 'paused', now + 100)
    expect(paused?.status).toBe('paused')
    expect(store.transitionItemStatus(due.id, ['active'], 'cancelled', now + 200)).toBeNull()
    expect(store.listItemsForUser('user-1', ['paused']).map((i) => i.id)).toEqual(['due-1'])
  })

  it('claims fires idempotently, marks done/failed, and recovers interrupted fires', () => {
    const { store, db } = setup()
    const now = 1_700_000_000_000

    store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: Test',
        payload: { message: 'Test', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: now
      },
      now,
      { id: 'item-1' }
    )

    const first = store.claimFire('item-1', String(now), now)
    expect(first.claimed).toBe(true)
    expect(first.fire.state).toBe('pending')

    const duplicate = store.claimFire('item-1', String(now), now + 500)
    expect(duplicate.claimed).toBe(false)
    expect(duplicate.fire.id).toBe(first.fire.id)

    store.markFireDone(first.fire.id, now + 1000)
    expect(store.getFireForOccurrence('item-1', String(now))?.state).toBe('done')

    const second = store.claimFire('item-1', String(now + 60_000), now + 60_000)
    store.markFireFailed(second.fire.id, now + 61_000, 'network error', 2)
    const failedFire = store.getFireForOccurrence('item-1', String(now + 60_000))
    expect(failedFire?.state).toBe('failed')
    expect(failedFire?.lastError).toBe('network error')
    expect(failedFire?.attempts).toBe(2)

    // Simulate crash leaving an item and fire in 'executing'
    store.insertItem(
      {
        userId: 'user-1',
        kind: 'action',
        title: 'Interrupted action',
        payload: { summary: 'Send Slack' },
        timezone: 'UTC',
        nextFireAtMs: now
      },
      now,
      { id: 'item-exec' }
    )
    const execClaim = store.claimFire('item-exec', 'once', now)
    store.updateFireState(execClaim.fire.id, 'executing', now, { attempts: 1 })
    db.prepare("UPDATE scheduled_items SET status = 'executing' WHERE id = ?").run('item-exec')

    const recovered = store.recoverInterruptedFires(now + 5000, 'user-1')
    expect(recovered).toHaveLength(1)
    expect(recovered[0].id).toBe(execClaim.fire.id)
    expect(recovered[0].state).toBe('failed')
    expect(store.getItem('item-exec')?.status).toBe('failed')
    expect(store.getItem('item-exec')?.nextFireAtMs).toBeNull()
  })

  it('enqueues, deduplicates by fireId, claims briefing once, presents, reads, and counts unread notifications', () => {
    const { store } = setup()
    const now = 1_700_000_000_000

    const n1 = store.enqueueNotification(
      {
        userId: 'user-1',
        itemId: 'item-1',
        fireId: 'fire-1',
        kind: 'reminder',
        title: 'Reminder',
        body: 'Drink water',
        spokenText: 'Hey, just a reminder: Drink water.',
        meta: { url: 'https://example.com' }
      },
      now
    )
    const n1Dup = store.enqueueNotification(
      {
        userId: 'user-1',
        itemId: 'item-1',
        fireId: 'fire-1',
        kind: 'reminder',
        title: 'Reminder',
        body: 'Duplicate',
        spokenText: 'Duplicate',
        meta: null
      },
      now + 100
    )
    expect(n1Dup.id).toBe(n1.id)

    const n2 = store.enqueueNotification(
      {
        userId: 'user-1',
        itemId: null,
        fireId: null,
        kind: 'system',
        title: 'System',
        body: 'Check update',
        spokenText: 'Check update.',
        meta: null
      },
      now + 200
    )
    // app_update is excluded from queue, unread counts, and getNotificationById
    const appUpdate = store.enqueueNotification(
      {
        userId: 'user-1',
        itemId: null,
        fireId: null,
        kind: 'app_update',
        title: 'Update',
        body: 'Ready',
        spokenText: null,
        meta: null
      },
      now + 300
    )

    expect(store.getNotificationById(n1.id)?.body).toBe('Drink water')
    expect(store.getNotificationById(appUpdate.id)).toBeNull()
    expect(store.listPendingNotifications('user-1').map((n) => n.id)).toEqual([n2.id, n1.id])
    expect(store.countUnreadNotifications('user-1')).toBe(2)

    // Claim briefing once: only un-presented & un-spoken ids get claimed
    store.markNotificationPresented(n2.id, now + 400)
    const claimed = store.claimNotificationBriefing([n1.id, n2.id], 'user-1', now + 500)
    expect(claimed).toEqual([n1.id])
    // Second briefing claim for n1 returns empty because spoken_at is now set
    expect(store.claimNotificationBriefing([n1.id], 'user-1', now + 600)).toEqual([])

    store.markNotificationRead(n1.id, 'user-1', now + 700)
    expect(store.getNotificationById(n1.id)?.readAtMs).toBe(now + 700)
    expect(store.getNotificationById(n1.id)?.presentedAtMs).toBe(now + 700)
    expect(store.countUnreadNotifications('user-1')).toBe(1)

    store.markAllNotificationsRead('user-1', now + 800)
    expect(store.countUnreadNotifications('user-1')).toBe(0)
  })

  it('deletes all user scheduling data atomically and tombstones the user against new writes', () => {
    const { store } = setup()
    const now = 1_700_000_000_000

    const item1 = store.insertItem(
      {
        userId: 'user-1',
        kind: 'reminder',
        title: 'Reminder: U1',
        payload: { message: 'U1', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: now
      },
      now
    )
    const fire1 = store.claimFire(item1.id, String(now), now).fire
    store.enqueueNotification(
      {
        userId: 'user-1',
        itemId: item1.id,
        fireId: fire1.id,
        kind: 'reminder',
        title: 'Reminder',
        body: 'U1',
        spokenText: 'U1',
        meta: null
      },
      now
    )

    const item2 = store.insertItem(
      {
        userId: 'user-2',
        kind: 'reminder',
        title: 'Reminder: U2',
        payload: { message: 'U2', recurrence: null, url: null },
        timezone: 'UTC',
        nextFireAtMs: now
      },
      now
    )
    store.claimFire(item2.id, String(now), now)
    store.enqueueNotification(
      {
        userId: 'user-2',
        itemId: item2.id,
        fireId: null,
        kind: 'reminder',
        title: 'Reminder',
        body: 'U2',
        spokenText: 'U2',
        meta: null
      },
      now
    )

    store.deleteAllUserSchedulingData('user-1')

    expect(store.listItemsForUser('user-1')).toEqual([])
    expect(store.listPendingNotifications('user-1')).toEqual([])
    expect(store.getFireForOccurrence(item1.id, String(now))).toBeNull()
    expect(store.isUserSchedulingTombstoned('user-1')).toBe(true)

    // User 2 data remains intact
    expect(store.listItemsForUser('user-2')).toHaveLength(1)
    expect(store.listPendingNotifications('user-2')).toHaveLength(1)

    // Tombstoned user cannot insert or enqueue
    expect(() =>
      store.insertItem(
        {
          userId: 'user-1',
          kind: 'reminder',
          title: 'Reminder: After delete',
          payload: { message: 'After delete', recurrence: null, url: null },
          timezone: 'UTC',
          nextFireAtMs: now
        },
        now
      )
    ).toThrow(/being deleted/i)
    expect(() =>
      store.enqueueNotification(
        {
          userId: 'user-1',
          itemId: null,
          fireId: null,
          kind: 'reminder',
          title: 'Reminder',
          body: 'After delete',
          spokenText: null,
          meta: null
        },
        now
      )
    ).toThrow(/being deleted/i)
  })
})
