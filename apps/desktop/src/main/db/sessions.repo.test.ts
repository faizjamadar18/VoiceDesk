import { afterEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDatabase } from './connection'
import { runMigrations } from './migrations'
import {
  countSessions,
  getSession,
  insertSession,
  listAppIconsByName,
  listSessions,
  listSessionsForInsights,
  listUsedAppNames,
  softDeleteSession,
  updateSession,
  type NewSessionRecord
} from './sessions.repo'

const databases: DatabaseSync[] = []

function setup(): DatabaseSync {
  const db = openDatabase(':memory:')
  runMigrations(db)
  databases.push(db)
  return db
}

function session(overrides: Partial<NewSessionRecord> = {}): NewSessionRecord {
  return {
    id: 'session-1',
    userId: 'user-1',
    prompt: 'what time is it',
    reply: 'it is noon',
    createdAt: '2026-01-01T10:00:00.000Z',
    updatedAt: '2026-01-01T10:00:00.000Z',
    ...overrides
  }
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

describe('sessions repository', () => {
  it('round-trips a session with a null user id', () => {
    const db = setup()

    insertSession(session({ userId: null }), db)

    const found = getSession('session-1', db)
    expect(found).toEqual({
      id: 'session-1',
      userId: null,
      mode: 'dictate',
      appName: null,
      appIcon: null,
      prompt: 'what time is it',
      reply: 'it is noon',
      tool: null,
      durationSeconds: null,
      wordCount: 0,
      language: null,
      createdAt: '2026-01-01T10:00:00.000Z',
      updatedAt: '2026-01-01T10:00:00.000Z',
      deletedAt: null
    })
    expect(countSessions(undefined, db)).toBe(1)
    expect(countSessions(null, db)).toBe(1)
    expect(countSessions('user-1', db)).toBe(0)
    expect(getSession('missing', db)).toBeNull()
  })

  it('lists the newest sessions first and honours the limit', () => {
    const db = setup()
    insertSession(session({ id: 'a', createdAt: '2026-01-01T10:00:00.000Z' }), db)
    insertSession(session({ id: 'b', createdAt: '2026-01-02T10:00:00.000Z' }), db)
    insertSession(session({ id: 'c', createdAt: '2026-01-03T10:00:00.000Z' }), db)
    insertSession(session({ id: 'other', userId: 'user-2' }), db)

    expect(listSessions({ userId: 'user-1' }, db).map((row) => row.id)).toEqual(['c', 'b', 'a'])
    expect(listSessions({ userId: 'user-1', limit: 2 }, db).map((row) => row.id)).toEqual([
      'c',
      'b'
    ])
    expect(countSessions('user-1', db)).toBe(3)
  })

  it('updates fields and bumps the timestamp', () => {
    const db = setup()
    insertSession(session(), db)

    const updated = updateSession(
      'session-1',
      { reply: 'it is midnight', wordCount: 4, tool: null, appName: 'Slack' },
      db
    )

    expect(updated?.reply).toBe('it is midnight')
    expect(updated?.wordCount).toBe(4)
    expect(updated?.tool).toBeNull()
    expect(updated?.appName).toBe('Slack')
    expect(updated?.updatedAt).not.toBe('2026-01-01T10:00:00.000Z')
    expect(updateSession('missing', { reply: 'x' }, db)).toBeNull()
  })

  it('hides soft-deleted sessions from lists and insights', () => {
    const db = setup()
    insertSession(session({ id: 'a' }), db)
    insertSession(session({ id: 'b' }), db)
    insertSession(session({ id: 'empty-prompt', prompt: '' }), db)

    expect(softDeleteSession('a', db)).toBe(true)
    expect(softDeleteSession('missing', db)).toBe(false)

    expect(listSessions({ userId: 'user-1' }, db).map((row) => row.id)).toEqual([
      'empty-prompt',
      'b'
    ])
    expect(listSessionsForInsights('user-1', db).map((row) => row.id)).toEqual(['b'])
    expect(getSession('a', db)?.deletedAt).not.toBeNull()
  })

  it('lists distinct non-empty used app names scoped by user_id and sorted lexicographically', () => {
    const db = setup()
    insertSession(session({ id: '1', userId: 'user-1', appName: 'Slack' }), db)
    insertSession(session({ id: '2', userId: 'user-1', appName: 'Cursor' }), db)
    insertSession(session({ id: '3', userId: 'user-1', appName: 'Slack' }), db)
    insertSession(session({ id: '4', userId: 'user-1', appName: 'github.com' }), db)
    insertSession(session({ id: '5', userId: 'user-1', appName: '' }), db)
    insertSession(session({ id: '6', userId: 'user-1', appName: '   ' }), db)
    insertSession(session({ id: '7', userId: 'user-1', appName: null }), db)
    insertSession(session({ id: '8', userId: 'user-1', appName: 'DeletedApp' }), db)
    insertSession(session({ id: '9', userId: 'user-2', appName: 'OtherUserApp' }), db)
    insertSession(session({ id: '10', userId: null, appName: 'LocalApp' }), db)
    softDeleteSession('8', db)

    // JS Array.prototype.sort() puts uppercase ASCII before lowercase ('Cursor' < 'Slack' < 'github.com')
    expect(listUsedAppNames('user-1', db)).toEqual(['Cursor', 'Slack', 'github.com'])
    expect(listUsedAppNames(null, db)).toEqual(['LocalApp'])
  })

  it('lists the latest non-empty app icon per app name scoped by user_id', () => {
    const db = setup()
    insertSession(
      session({
        id: '1',
        userId: 'user-1',
        appName: 'Slack',
        appIcon: 'data:image/png;base64,old-slack',
        createdAt: '2026-01-01T10:00:00.000Z'
      }),
      db
    )
    insertSession(
      session({
        id: '2',
        userId: 'user-1',
        appName: 'Slack',
        appIcon: 'data:image/png;base64,new-slack',
        createdAt: '2026-01-02T10:00:00.000Z'
      }),
      db
    )
    insertSession(
      session({
        id: '3',
        userId: 'user-1',
        appName: 'Slack',
        appIcon: '',
        createdAt: '2026-01-03T10:00:00.000Z'
      }),
      db
    )
    insertSession(
      session({
        id: '4',
        userId: 'user-1',
        appName: 'Cursor',
        appIcon: 'data:image/png;base64,cursor-first',
        createdAt: '2026-01-04T10:00:00.000Z'
      }),
      db
    )
    insertSession(
      session({
        id: '5',
        userId: 'user-1',
        appName: 'Cursor',
        appIcon: 'data:image/png;base64,cursor-second-same-ts',
        createdAt: '2026-01-04T10:00:00.000Z'
      }),
      db
    )
    insertSession(
      session({
        id: '6',
        userId: 'user-1',
        appName: 'Cursor',
        appIcon: 'data:image/png;base64,cursor-deleted',
        createdAt: '2026-01-05T10:00:00.000Z'
      }),
      db
    )
    softDeleteSession('6', db)
    insertSession(
      session({
        id: '7',
        userId: 'user-1',
        appName: 'NoIcon',
        appIcon: null,
        createdAt: '2026-01-05T10:00:00.000Z'
      }),
      db
    )
    insertSession(
      session({
        id: '8',
        userId: 'user-1',
        appName: 'toString',
        appIcon: 'data:image/png;base64,proto-safe',
        createdAt: '2026-01-05T10:00:00.000Z'
      }),
      db
    )
    insertSession(
      session({
        id: '9',
        userId: 'user-2',
        appName: 'OtherUserApp',
        appIcon: 'data:image/png;base64,other-user',
        createdAt: '2026-01-05T10:00:00.000Z'
      }),
      db
    )
    insertSession(
      session({
        id: '10',
        userId: null,
        appName: 'LocalApp',
        appIcon: 'data:image/png;base64,local-icon',
        createdAt: '2026-01-05T10:00:00.000Z'
      }),
      db
    )

    expect(listAppIconsByName('user-1', db)).toEqual({
      Slack: 'data:image/png;base64,new-slack',
      Cursor: 'data:image/png;base64,cursor-second-same-ts',
      toString: 'data:image/png;base64,proto-safe'
    })
    expect(listAppIconsByName(null, db)).toEqual({
      LocalApp: 'data:image/png;base64,local-icon'
    })
  })
})
