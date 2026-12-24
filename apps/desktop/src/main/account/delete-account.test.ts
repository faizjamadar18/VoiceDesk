import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { openDatabase, runMigrations } from '../db'
import { deleteAccount } from './delete-account'

let db: ReturnType<typeof openDatabase>

beforeEach(() => {
  db = openDatabase(':memory:')
  runMigrations(db)
  db.exec(`INSERT INTO sessions(id,user_id,created_at,updated_at) VALUES
    ('s','user-1','now','now'), ('other','user-2','now','now')`)
})

afterEach(() => db.close())

function session(id: string) {
  return {
    status: 'authenticated' as const,
    user: { id, email: 'test@example.com' },
    tokens: { accessToken: 'test-token' }
  }
}

function dependencies(status = 204) {
  return {
    db,
    userId: 'user-1',
    auth: { getState: vi.fn(() => session('user-1')), signOut: vi.fn() },
    supabase: { url: 'https://project.supabase.co/', publishableKey: 'public-key' },
    fetch: vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status })),
    beforeLocalDelete: vi.fn()
  }
}

function sessions() {
  return db.prepare('SELECT id FROM sessions ORDER BY id').all()
}

it.each([404, 403, 500, 200])('keeps data and stays signed in on status %i', async (status) => {
  const deps = dependencies(status)
  expect((await deleteAccount(deps)).ok).toBe(false)
  expect(deps.fetch).toHaveBeenCalledOnce()
  expect(deps.auth.signOut).not.toHaveBeenCalled()
  expect(deps.beforeLocalDelete).not.toHaveBeenCalled()
  expect(sessions()).toHaveLength(2)
})

it('sends the active Supabase session and only removes that account after confirmation', async () => {
  const deps = dependencies()
  expect(await deleteAccount(deps)).toEqual({ ok: true })
  expect(deps.fetch).toHaveBeenCalledWith('https://project.supabase.co/functions/v1/delete-account', {
    method: 'DELETE',
    redirect: 'error',
    headers: {
      apikey: 'public-key',
      Authorization: 'Bearer test-token',
      'x-user-id': 'user-1'
    }
  })
  expect(deps.beforeLocalDelete).toHaveBeenCalledOnce()
  expect(deps.auth.signOut).toHaveBeenCalledOnce()
  expect(sessions()).toEqual([{ id: 'other' }])
})

it('requires a fresh sign-in if Supabase rejects the session', async () => {
  const deps = dependencies(401)
  expect(await deleteAccount(deps)).toMatchObject({ ok: false, error: expect.stringMatching(/sign in again/i) })
  expect(deps.auth.signOut).not.toHaveBeenCalled()
  expect(sessions()).toHaveLength(2)
})

it('does not submit a request for a different account', async () => {
  const deps = dependencies()
  deps.auth.getState.mockReturnValue(session('user-2'))
  expect((await deleteAccount(deps)).ok).toBe(false)
  expect(deps.fetch).not.toHaveBeenCalled()
  expect(sessions()).toHaveLength(2)
})

it('does not disturb another account that signed in during the request', async () => {
  const deps = dependencies()
  deps.fetch.mockImplementation(async () => {
    deps.auth.getState.mockReturnValue(session('user-2'))
    return new Response(null, { status: 204 })
  })
  expect(await deleteAccount(deps)).toEqual({ ok: true })
  expect(deps.beforeLocalDelete).not.toHaveBeenCalled()
  expect(deps.auth.signOut).not.toHaveBeenCalled()
  expect(sessions()).toEqual([{ id: 'other' }])
})

it('reports local cleanup failure separately from confirmed account deletion', async () => {
  const deps = dependencies()
  deps.beforeLocalDelete.mockRejectedValue(new Error('Cleanup failed'))
  expect(await deleteAccount(deps)).toMatchObject({
    ok: false,
    error: expect.stringMatching(/account was deleted/i)
  })
  expect(deps.auth.signOut).toHaveBeenCalledOnce()
})

it('proactively refreshes the session before calling delete-account', async () => {
  const refreshSession = vi.fn().mockResolvedValue({
    ok: true,
    user: { id: 'user-1', email: 'test@example.com' },
    tokens: { accessToken: 'fresh-token', refreshToken: 'fresh-ref' }
  })
  const deps = {
    ...dependencies(204),
    auth: {
      getState: vi.fn(() => session('user-1')),
      signOut: vi.fn(),
      refreshSession
    }
  }

  expect(await deleteAccount(deps)).toEqual({ ok: true })
  expect(refreshSession).toHaveBeenCalledOnce()
  expect(deps.fetch).toHaveBeenCalledWith(
    'https://project.supabase.co/functions/v1/delete-account',
    expect.objectContaining({
      headers: expect.objectContaining({
        Authorization: 'Bearer fresh-token'
      })
    })
  )
})

it('returns sign-in error and keeps local data when pre-refresh fails definitively', async () => {
  const deps = {
    ...dependencies(204),
    auth: {
      getState: vi.fn(() => session('user-1')),
      signOut: vi.fn(),
      refreshSession: vi.fn().mockResolvedValue({
        ok: false,
        definitive: true,
        error: 'Supabase token refresh 400: refresh_token_already_used'
      })
    }
  }

  expect(await deleteAccount(deps)).toEqual({
    ok: false,
    error: 'Sign in again before deleting your account.'
  })
  expect(deps.fetch).not.toHaveBeenCalled()
  expect(deps.beforeLocalDelete).not.toHaveBeenCalled()
  expect(deps.auth.signOut).not.toHaveBeenCalled()
  expect(sessions()).toHaveLength(2)
})

it('returns safe error and keeps local data when pre-refresh fails transiently', async () => {
  const deps = {
    ...dependencies(204),
    auth: {
      getState: vi.fn(() => session('user-1')),
      signOut: vi.fn(),
      refreshSession: vi.fn().mockResolvedValue({
        ok: false,
        definitive: false,
        error: 'offline'
      })
    }
  }

  expect(await deleteAccount(deps)).toEqual({
    ok: false,
    error: 'Could not confirm account deletion. Your local data was kept.'
  })
  expect(deps.fetch).not.toHaveBeenCalled()
  expect(deps.beforeLocalDelete).not.toHaveBeenCalled()
  expect(deps.auth.signOut).not.toHaveBeenCalled()
  expect(sessions()).toHaveLength(2)
})

it('aborts deletion without calling fetch if another account signs in during pre-refresh', async () => {
  const getState = vi.fn(() => session('user-1'))
  const deps = {
    ...dependencies(204),
    auth: {
      getState,
      signOut: vi.fn(),
      refreshSession: vi.fn().mockImplementation(async () => {
        getState.mockReturnValue(session('user-2'))
        return {
          ok: true,
          user: { id: 'user-2', email: 'other@example.com' },
          tokens: { accessToken: 'other-token' }
        }
      })
    }
  }

  expect(await deleteAccount(deps)).toEqual({
    ok: false,
    error: 'Sign in again before deleting your account.'
  })
  expect(deps.fetch).not.toHaveBeenCalled()
  expect(deps.beforeLocalDelete).not.toHaveBeenCalled()
  expect(deps.auth.signOut).not.toHaveBeenCalled()
  expect(sessions()).toHaveLength(2)
})

it('retries delete-account once after a 401 by refreshing the token', async () => {
  const refreshSession = vi
    .fn()
    .mockResolvedValueOnce({
      ok: true,
      user: { id: 'user-1', email: 'test@example.com' },
      tokens: { accessToken: 'stale-token' }
    })
    .mockResolvedValueOnce({
      ok: true,
      user: { id: 'user-1', email: 'test@example.com' },
      tokens: { accessToken: 'retried-token' }
    })
  const deps = {
    ...dependencies(204),
    auth: {
      getState: vi.fn(() => session('user-1')),
      signOut: vi.fn(),
      refreshSession
    }
  }
  deps.fetch
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))

  expect(await deleteAccount(deps)).toEqual({ ok: true })
  expect(refreshSession).toHaveBeenCalledTimes(2)
  expect(deps.fetch).toHaveBeenCalledTimes(2)
  expect(deps.fetch).toHaveBeenNthCalledWith(
    2,
    'https://project.supabase.co/functions/v1/delete-account',
    expect.objectContaining({
      headers: expect.objectContaining({
        Authorization: 'Bearer retried-token'
      })
    })
  )
  expect(deps.beforeLocalDelete).toHaveBeenCalledOnce()
  expect(deps.auth.signOut).toHaveBeenCalledOnce()
  expect(sessions()).toEqual([{ id: 'other' }])
})

it('stops after one 401 retry and keeps local data if the retry also returns 401', async () => {
  const refreshSession = vi.fn().mockResolvedValue({
    ok: true,
    user: { id: 'user-1', email: 'test@example.com' },
    tokens: { accessToken: 'still-bad-token' }
  })
  const deps = {
    ...dependencies(401),
    auth: {
      getState: vi.fn(() => session('user-1')),
      signOut: vi.fn(),
      refreshSession
    }
  }
  deps.fetch
    .mockResolvedValueOnce(new Response(null, { status: 401 }))
    .mockResolvedValueOnce(new Response(null, { status: 401 }))

  expect(await deleteAccount(deps)).toEqual({
    ok: false,
    error: 'Sign in again before deleting your account.'
  })
  expect(refreshSession).toHaveBeenCalledTimes(2)
  expect(deps.fetch).toHaveBeenCalledTimes(2)
  expect(deps.beforeLocalDelete).not.toHaveBeenCalled()
  expect(deps.auth.signOut).not.toHaveBeenCalled()
  expect(sessions()).toHaveLength(2)
})
