import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type {
  NotificationMeta,
  ReminderPayload,
  ReminderRecurrenceRule,
  ScheduledFireRecord,
  ScheduledFireState,
  ScheduledItemKind,
  ScheduledItemRecord,
  ScheduledItemStatus,
  UserNotificationKind,
  UserNotificationRecord
} from '../../shared/types'
import { getDatabase } from '../db'

export type NewScheduledItemInput =
  | {
      userId: string
      kind: 'reminder'
      title: string
      payload: ReminderPayload
      timezone: string
      nextFireAtMs: number | null
    }
  | {
      userId: string
      kind: Exclude<ScheduledItemKind, 'reminder'>
      title: string
      payload: Record<string, unknown>
      timezone: string
      nextFireAtMs: number | null
    }

export interface UpdateReminderItemPatch {
  message?: string
  recurrence?: ReminderRecurrenceRule | null
  url?: string | null
  nextFireAtMs?: number | null
  title?: string
}

export interface UpdateItemScheduleFields {
  payload?: ReminderPayload | Record<string, unknown>
  title?: string
  nextFireAtMs?: number | null
  status?: ScheduledItemStatus
}

export interface NewNotificationInput {
  userId: string
  itemId: string | null
  fireId: string | null
  kind: UserNotificationKind
  title: string
  body: string
  spokenText: string | null
  meta: NotificationMeta | null
}

/**
 * SQLite persistence store for scheduled reminders/items, idempotent fire logs,
 * and user notifications over `node:sqlite`'s `DatabaseSync`.
 */
export class SchedulingStore {
  private readonly db: DatabaseSync
  private readonly deletionTombstones = new Set<string>()

  constructor(db: DatabaseSync = getDatabase()) {
    this.db = db
  }

  /** Prevent subsequent writes for a user whose local scheduling data is being wiped. */
  tombstoneUserScheduling(userId: string): void {
    this.deletionTombstones.add(userId)
  }

  isUserSchedulingTombstoned(userId: string): boolean {
    return this.deletionTombstones.has(userId)
  }

  private assertUserSchedulingWritable(userId: string): void {
    if (this.deletionTombstones.has(userId)) {
      throw new Error('Scheduling data is being deleted for this account')
    }
  }

  insertItem(
    input: Extract<NewScheduledItemInput, { kind: 'reminder' }>,
    nowMs?: number,
    options?: { id?: string }
  ): Extract<ScheduledItemRecord, { kind: 'reminder' }>
  insertItem(
    input: Exclude<NewScheduledItemInput, { kind: 'reminder' }>,
    nowMs?: number,
    options?: { id?: string }
  ): Exclude<ScheduledItemRecord, { kind: 'reminder' }>
  insertItem(
    input: NewScheduledItemInput,
    nowMs?: number,
    options?: { id?: string }
  ): ScheduledItemRecord
  insertItem(
    input: NewScheduledItemInput,
    nowMs: number = Date.now(),
    options?: { id?: string }
  ): ScheduledItemRecord {
    this.assertUserSchedulingWritable(input.userId)
    const id = options?.id ?? randomUUID()
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO scheduled_items
           (id, user_id, kind, status, title, payload_json, timezone,
            next_fire_at, created_at, updated_at)
         VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.userId,
        input.kind,
        input.title,
        JSON.stringify(input.payload),
        input.timezone,
        input.nextFireAtMs,
        nowMs,
        nowMs
      )

    if (Number(result.changes) === 0) {
      const existing = this.getItem(id)
      if (!existing || existing.userId !== input.userId || existing.kind !== input.kind) {
        throw new Error('scheduled item idempotency key conflict')
      }
      return existing
    }

    if (input.kind === 'reminder') {
      return {
        id,
        userId: input.userId,
        kind: 'reminder',
        status: 'active',
        title: input.title,
        payload: input.payload,
        timezone: input.timezone,
        nextFireAtMs: input.nextFireAtMs,
        createdAtMs: nowMs,
        updatedAtMs: nowMs
      }
    }

    return {
      id,
      userId: input.userId,
      kind: input.kind,
      status: 'active',
      title: input.title,
      payload: input.payload,
      timezone: input.timezone,
      nextFireAtMs: input.nextFireAtMs,
      createdAtMs: nowMs,
      updatedAtMs: nowMs
    }
  }

  getItem(id: string): ScheduledItemRecord | null {
    const row = this.db.prepare('SELECT * FROM scheduled_items WHERE id = ?').get(id)
    return row === undefined ? null : itemFromRow(row)
  }

  /** Update a reminder item in place by full UUID or unique >=6-char prefix. */
  updateReminderItem(
    idArg: string,
    userId: string,
    patch: UpdateReminderItemPatch,
    nowMs: number = Date.now()
  ): ScheduledItemRecord {
    const item = this.findItemByIdArg(userId, idArg)
    this.assertUserSchedulingWritable(item.userId)

    if (item.kind !== 'reminder') {
      throw new Error(
        `"${item.title}" is a ${item.kind}, not a reminder — only reminders can be updated. Cancel and recreate it instead.`
      )
    }
    if (item.status !== 'active' && item.status !== 'paused') {
      throw new Error(
        `"${item.title}" is ${item.status} and can no longer be updated. Create a new reminder instead.`
      )
    }

    const trimmedMessage = typeof patch.message === 'string' ? patch.message.trim() : ''
    const newMessage = trimmedMessage || item.payload.message
    const nextPayload: ReminderPayload = {
      message: newMessage,
      recurrence: patch.recurrence !== undefined ? patch.recurrence : item.payload.recurrence,
      url: patch.url !== undefined ? patch.url : (item.payload.url ?? null)
    }
    const nextTitle = patch.title ?? `Reminder: ${newMessage.slice(0, 80)}`
    const nextFireAtMs = patch.nextFireAtMs !== undefined ? patch.nextFireAtMs : item.nextFireAtMs

    this.updateItemSchedule(
      item.id,
      {
        title: nextTitle,
        payload: nextPayload,
        nextFireAtMs
      },
      nowMs
    )

    return {
      ...item,
      title: nextTitle,
      payload: nextPayload,
      nextFireAtMs,
      updatedAtMs: nowMs
    }
  }

  /** Resolve a scheduled item by full ID or unique >=6-char prefix scoped to `userId`. */
  findItemByIdArg(userId: string, idArg: string): ScheduledItemRecord {
    const trimmed = idArg.trim()
    if (!trimmed) {
      throw new Error('id is required. List scheduled items first to find the item id.')
    }
    const items = this.listItemsForUser(userId)
    const exact = items.find((i) => i.id === trimmed)
    if (exact) return exact

    if (trimmed.length >= 6) {
      const prefixMatches = items.filter((i) => i.id.startsWith(trimmed))
      if (prefixMatches.length === 1) return prefixMatches[0]
      if (prefixMatches.length > 1) {
        throw new Error(`The id "${trimmed}" is ambiguous — use the full id.`)
      }
    }

    throw new Error(`No scheduled item with id "${trimmed}".`)
  }

  listItemsForUser(
    userId: string,
    statuses?: readonly ScheduledItemStatus[]
  ): ScheduledItemRecord[] {
    const filter = statuses?.length
      ? ` AND status IN (${statuses.map(() => '?').join(',')})`
      : ''
    const rows = this.db
      .prepare(
        `SELECT * FROM scheduled_items WHERE user_id = ?${filter}
         ORDER BY created_at DESC, rowid DESC`
      )
      .all(userId, ...(statuses ?? []))
    return rows.map(itemFromRow)
  }

  listDueItems(userId: string, nowMs: number = Date.now()): ScheduledItemRecord[] {
    const interruptedBeforeMs = nowMs - 5_000
    const rows = this.db
      .prepare(
        `SELECT * FROM scheduled_items
         WHERE user_id = ? AND (
           (status = 'active' AND next_fire_at IS NOT NULL AND next_fire_at <= ?)
           OR
           (kind = 'action' AND status = 'executing' AND updated_at <= ?)
         )
         ORDER BY COALESCE(next_fire_at, updated_at) ASC`
      )
      .all(userId, nowMs, interruptedBeforeMs)
    return rows.map(itemFromRow)
  }

  minNextFireAt(userId: string): number | null {
    const row = this.db
      .prepare(
        `SELECT MIN(next_fire_at) AS min_fire FROM scheduled_items
         WHERE user_id = ? AND status = 'active' AND next_fire_at IS NOT NULL`
      )
      .get(userId)
    return asNullableNumber(row?.min_fire)
  }

  transitionItemStatus(
    id: string,
    from: readonly ScheduledItemStatus[],
    to: ScheduledItemStatus,
    nowMs: number = Date.now(),
    nextFireAtMs?: number | null
  ): ScheduledItemRecord | null {
    if (from.length === 0) return null
    const current = this.getItem(id)
    if (!current || !from.includes(current.status)) return null
    this.assertUserSchedulingWritable(current.userId)

    const placeholders = from.map(() => '?').join(',')
    const setNextFire = nextFireAtMs !== undefined ? ', next_fire_at = ?' : ''
    const params: Array<string | number | null> = [to, nowMs]
    if (nextFireAtMs !== undefined) params.push(nextFireAtMs)
    params.push(id, ...from)

    const result = this.db
      .prepare(
        `UPDATE scheduled_items SET status = ?, updated_at = ?${setNextFire}
         WHERE id = ? AND status IN (${placeholders})`
      )
      .run(...params)

    if (Number(result.changes) === 0) return null
    return {
      ...current,
      status: to,
      nextFireAtMs: nextFireAtMs !== undefined ? nextFireAtMs : current.nextFireAtMs,
      updatedAtMs: nowMs
    }
  }

  updateItemSchedule(
    id: string,
    fields: UpdateItemScheduleFields,
    nowMs: number = Date.now()
  ): void {
    const sets = ['updated_at = ?']
    const params: Array<string | number | null> = [nowMs]

    if (fields.payload !== undefined) {
      sets.push('payload_json = ?')
      params.push(JSON.stringify(fields.payload))
    }
    if (fields.title !== undefined) {
      sets.push('title = ?')
      params.push(fields.title)
    }
    if (fields.nextFireAtMs !== undefined) {
      sets.push('next_fire_at = ?')
      params.push(fields.nextFireAtMs)
    }
    if (fields.status !== undefined) {
      sets.push('status = ?')
      params.push(fields.status)
    }

    params.push(id)
    this.db.prepare(`UPDATE scheduled_items SET ${sets.join(', ')} WHERE id = ?`).run(...params)
  }

  claimFire(
    itemId: string,
    occurrenceKey: string,
    nowMs: number = Date.now()
  ): { claimed: boolean; fire: ScheduledFireRecord } {
    const existing = this.db
      .prepare('SELECT * FROM scheduled_fires WHERE item_id = ? AND occurrence_key = ?')
      .get(itemId, occurrenceKey)
    if (existing !== undefined) {
      return { claimed: false, fire: fireFromRow(existing) }
    }

    const id = randomUUID()
    this.db
      .prepare(
        `INSERT OR IGNORE INTO scheduled_fires
           (id, item_id, occurrence_key, state, attempts, created_at, updated_at)
         VALUES (?, ?, ?, 'pending', 0, ?, ?)`
      )
      .run(id, itemId, occurrenceKey, nowMs, nowMs)

    const row = this.db
      .prepare('SELECT * FROM scheduled_fires WHERE item_id = ? AND occurrence_key = ?')
      .get(itemId, occurrenceKey)
    if (row === undefined) {
      throw new Error('fire row vanished after insert')
    }
    const fire = fireFromRow(row)
    return { claimed: fire.id === id, fire }
  }

  updateFireState(
    fireId: string,
    state: ScheduledFireState,
    nowMs: number = Date.now(),
    opts?: { attempts?: number; lastError?: string | null }
  ): void {
    const sets = ['state = ?', 'updated_at = ?']
    const params: Array<string | number | null> = [state, nowMs]

    if (opts?.attempts !== undefined) {
      sets.push('attempts = ?')
      params.push(opts.attempts)
    }
    if (opts?.lastError !== undefined) {
      sets.push('last_error = ?')
      params.push(opts.lastError)
    }

    params.push(fireId)
    this.db.prepare(`UPDATE scheduled_fires SET ${sets.join(', ')} WHERE id = ?`).run(...params)
  }

  markFireDone(fireId: string, nowMs: number = Date.now()): void {
    this.updateFireState(fireId, 'done', nowMs)
  }

  markFireFailed(
    fireId: string,
    nowMs: number = Date.now(),
    lastError?: string | null,
    attempts?: number
  ): void {
    this.updateFireState(fireId, 'failed', nowMs, {
      ...(lastError !== undefined ? { lastError } : {}),
      ...(attempts !== undefined ? { attempts } : {})
    })
  }

  listFiresInState(state: ScheduledFireState): ScheduledFireRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM scheduled_fires WHERE state = ? ORDER BY created_at ASC')
      .all(state)
    return rows.map(fireFromRow)
  }

  getFireForOccurrence(itemId: string, occurrenceKey: string): ScheduledFireRecord | null {
    const row = this.db
      .prepare('SELECT * FROM scheduled_fires WHERE item_id = ? AND occurrence_key = ?')
      .get(itemId, occurrenceKey)
    return row === undefined ? null : fireFromRow(row)
  }

  /**
   * Reconcile fires and items left in `executing` after an unexpected exit so
   * they do not remain stuck or silently re-run without idempotency.
   */
  recoverInterruptedFires(nowMs: number = Date.now(), userId?: string): ScheduledFireRecord[] {
    return this.withSavepoint('recover_interrupted_fires', () => {
      const executingFires = userId
        ? this.db
            .prepare(
              `SELECT f.* FROM scheduled_fires f
               JOIN scheduled_items i ON i.id = f.item_id
               WHERE f.state = 'executing' AND i.user_id = ?
               ORDER BY f.created_at ASC`
            )
            .all(userId)
        : this.db
            .prepare("SELECT * FROM scheduled_fires WHERE state = 'executing' ORDER BY created_at ASC")
            .all()

      const recovered: ScheduledFireRecord[] = []
      const defaultError = 'Interrupted before completion'

      for (const row of executingFires) {
        const fire = fireFromRow(row)
        const nextError = fire.lastError ?? defaultError
        this.db
          .prepare(
            `UPDATE scheduled_fires
             SET state = 'failed', last_error = COALESCE(last_error, ?), updated_at = ?
             WHERE id = ?`
          )
          .run(defaultError, nowMs, fire.id)
        recovered.push({
          ...fire,
          state: 'failed',
          lastError: nextError,
          updatedAtMs: nowMs
        })
      }

      if (userId) {
        this.db
          .prepare(
            `UPDATE scheduled_items
             SET status = 'failed', next_fire_at = NULL, updated_at = ?
             WHERE status = 'executing' AND user_id = ?`
          )
          .run(nowMs, userId)
      } else {
        this.db
          .prepare(
            `UPDATE scheduled_items
             SET status = 'failed', next_fire_at = NULL, updated_at = ?
             WHERE status = 'executing'`
          )
          .run(nowMs)
      }

      return recovered
    })
  }

  enqueueNotification(
    input: NewNotificationInput,
    nowMs: number = Date.now()
  ): UserNotificationRecord {
    this.assertUserSchedulingWritable(input.userId)
    if (input.fireId) {
      const existing = this.db
        .prepare('SELECT * FROM user_notifications WHERE fire_id = ?')
        .get(input.fireId)
      if (existing !== undefined) return notificationFromRow(existing)
    }

    const id = randomUUID()
    this.db
      .prepare(
        `INSERT OR IGNORE INTO user_notifications
           (id, user_id, item_id, fire_id, kind, title, body, spoken_text,
            meta_json, created_at, present_attempts)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
      )
      .run(
        id,
        input.userId,
        input.itemId,
        input.fireId,
        input.kind,
        input.title,
        input.body,
        input.spokenText,
        input.meta ? JSON.stringify(input.meta) : null,
        nowMs
      )

    const row = input.fireId
      ? this.db
          .prepare('SELECT * FROM user_notifications WHERE fire_id = ?')
          .get(input.fireId)
      : this.db.prepare('SELECT * FROM user_notifications WHERE id = ?').get(id)

    if (row === undefined) {
      throw new Error('notification vanished after insert')
    }
    return notificationFromRow(row)
  }

  listPendingNotifications(userId: string): UserNotificationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM user_notifications
         WHERE user_id = ? AND presented_at IS NULL AND kind != 'app_update'
         ORDER BY created_at DESC, rowid DESC`
      )
      .all(userId)
    return rows.map(notificationFromRow)
  }

  listNotifications(userId: string, limit: number = 100): UserNotificationRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM user_notifications WHERE user_id = ? AND kind != 'app_update'
         ORDER BY created_at DESC, rowid DESC LIMIT ?`
      )
      .all(userId, limit)
    return rows.map(notificationFromRow)
  }

  claimNotificationSpeech(id: string, userId: string, nowMs: number = Date.now()): boolean {
    const result = this.db
      .prepare(
        `UPDATE user_notifications SET spoken_at = ?
         WHERE id = ? AND user_id = ? AND spoken_at IS NULL`
      )
      .run(nowMs, id, userId)
    return Number(result.changes) === 1
  }

  claimNotificationBriefing(
    ids: readonly string[],
    userId: string,
    nowMs: number = Date.now()
  ): string[] {
    if (ids.length === 0) return []
    const rows = this.db
      .prepare(
        `UPDATE user_notifications SET spoken_at = ?
         WHERE user_id = ? AND spoken_at IS NULL AND presented_at IS NULL
           AND id IN (SELECT value FROM json_each(?))
         RETURNING id`
      )
      .all(nowMs, userId, JSON.stringify(ids))
    return rows.map((row) => asText(row.id))
  }

  markNotificationPresented(id: string, nowMs: number = Date.now()): void {
    this.db
      .prepare('UPDATE user_notifications SET presented_at = ? WHERE id = ?')
      .run(nowMs, id)
  }

  incrementPresentAttempts(id: string): number {
    this.db
      .prepare('UPDATE user_notifications SET present_attempts = present_attempts + 1 WHERE id = ?')
      .run(id)
    const row = this.db
      .prepare('SELECT present_attempts FROM user_notifications WHERE id = ?')
      .get(id)
    return asNumber(row?.present_attempts, 0)
  }

  markNotificationRead(id: string, userId: string, nowMs: number = Date.now()): void {
    this.db
      .prepare(
        `UPDATE user_notifications
         SET read_at = COALESCE(read_at, ?),
             presented_at = COALESCE(presented_at, ?)
         WHERE id = ? AND user_id = ?`
      )
      .run(nowMs, nowMs, id, userId)
  }

  markAllNotificationsRead(userId: string, nowMs: number = Date.now()): void {
    this.db
      .prepare(
        `UPDATE user_notifications
         SET read_at = COALESCE(read_at, ?),
             presented_at = COALESCE(presented_at, ?)
         WHERE user_id = ? AND read_at IS NULL`
      )
      .run(nowMs, nowMs, userId)
  }

  countUnreadNotifications(userId: string): number {
    const row = this.db
      .prepare(
        "SELECT COUNT(*) AS n FROM user_notifications WHERE user_id = ? AND read_at IS NULL AND kind != 'app_update'"
      )
      .get(userId)
    return asNumber(row?.n, 0)
  }

  getNotificationById(id: string): UserNotificationRecord | null {
    const row = this.db
      .prepare("SELECT * FROM user_notifications WHERE id = ? AND kind != 'app_update'")
      .get(id)
    return row === undefined ? null : notificationFromRow(row)
  }

  deleteAllUserSchedulingData(userId: string): void {
    this.tombstoneUserScheduling(userId)
    this.withSavepoint('delete_scheduling_data', () => {
      this.db.prepare('DELETE FROM user_notifications WHERE user_id = ?').run(userId)
      const hasMonitorSeen = this.db
        .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'monitor_seen_events'")
        .get()
      if (hasMonitorSeen !== undefined) {
        this.db
          .prepare(
            'DELETE FROM monitor_seen_events WHERE item_id IN (SELECT id FROM scheduled_items WHERE user_id = ?)'
          )
          .run(userId)
      }
      this.db
        .prepare(
          'DELETE FROM scheduled_fires WHERE item_id IN (SELECT id FROM scheduled_items WHERE user_id = ?)'
        )
        .run(userId)
      this.db.prepare('DELETE FROM scheduled_items WHERE user_id = ?').run(userId)
    })
  }

  private withSavepoint<T>(name: string, work: () => T): T {
    this.db.exec(`SAVEPOINT ${name}`)
    try {
      const result = work()
      this.db.exec(`RELEASE SAVEPOINT ${name}`)
      return result
    } catch (error) {
      try {
        this.db.exec(`ROLLBACK TO SAVEPOINT ${name}; RELEASE SAVEPOINT ${name};`)
      } catch {
        // savepoint already released or connection closed
      }
      throw error
    }
  }
}

function itemFromRow(row: Record<string, unknown>): ScheduledItemRecord {
  const kind = asText(row.kind) as ScheduledItemKind
  const parsedPayload = JSON.parse(asText(row.payload_json)) as Record<string, unknown>
  const base = {
    id: asText(row.id),
    userId: asText(row.user_id),
    status: asText(row.status) as ScheduledItemStatus,
    title: asText(row.title),
    timezone: asText(row.timezone),
    nextFireAtMs: asNullableNumber(row.next_fire_at),
    createdAtMs: asNumber(row.created_at, 0),
    updatedAtMs: asNumber(row.updated_at, 0)
  }
  if (kind === 'reminder') {
    return {
      ...base,
      kind: 'reminder',
      payload: parsedPayload as unknown as ReminderPayload
    }
  }
  return {
    ...base,
    kind,
    payload: parsedPayload
  }
}

function fireFromRow(row: Record<string, unknown>): ScheduledFireRecord {
  return {
    id: asText(row.id),
    itemId: asText(row.item_id),
    occurrenceKey: asText(row.occurrence_key),
    state: asText(row.state) as ScheduledFireState,
    attempts: asNumber(row.attempts, 0),
    lastError: asNullableText(row.last_error),
    createdAtMs: asNumber(row.created_at, 0),
    updatedAtMs: asNumber(row.updated_at, 0)
  }
}

function notificationFromRow(row: Record<string, unknown>): UserNotificationRecord {
  let meta: NotificationMeta | null = null
  const metaJson = asNullableText(row.meta_json)
  if (metaJson) {
    try {
      meta = JSON.parse(metaJson) as NotificationMeta
    } catch {
      meta = null
    }
  }
  return {
    id: asText(row.id),
    userId: asText(row.user_id),
    itemId: asNullableText(row.item_id),
    fireId: asNullableText(row.fire_id),
    kind: asText(row.kind) as UserNotificationKind,
    title: asText(row.title),
    body: asText(row.body),
    spokenText: asNullableText(row.spoken_text),
    meta,
    createdAtMs: asNumber(row.created_at, 0),
    spokenAtMs: asNullableNumber(row.spoken_at),
    presentedAtMs: asNullableNumber(row.presented_at),
    presentAttempts: asNumber(row.present_attempts, 0),
    readAtMs: asNullableNumber(row.read_at)
  }
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value : ''
}

function asNullableText(value: unknown): string | null {
  return typeof value === 'string' ? value : null
}

function asNumber(value: unknown, fallback: number): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'bigint') return Number(value)
  return fallback
}

function asNullableNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'bigint') return Number(value)
  return null
}
