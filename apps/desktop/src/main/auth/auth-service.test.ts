import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  AuthService,
  REFRESH_MARGIN_MS,
  WAKE_REFRESH_MARGIN_MS,
  type AuthStore,
  type AuthTokens,
  type AuthUser
} from './auth-service'

function jwtWithExp(expSec: number): string {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')
  const payload = Buffer.from(JSON.stringify({ exp: expSec })).toString('base64url')
  return `${header}.${payload}.sig`
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

class MemoryAuthStore implements AuthStore {
  private data: { tokens: AuthTokens; user: AuthUser } | null = null

  constructor(initial?: { tokens: AuthTokens; user: AuthUser }) {
    this.data = initial ?? null
  }

  save(session: { tokens: AuthTokens; user: AuthUser }): void {
    this.data = session
  }

  load(): { tokens: AuthTokens; user: AuthUser } | null {
    return this.data
  }

  clear(): void {
    this.data = null
  }
}

describe('AuthService', () => {
  it('rejects a token callback without a verifier instead of trusting its user claims', async () => {
    const store = new MemoryAuthStore()
    const service = new AuthService({ store })
    const claims = Buffer.from(JSON.stringify({ sub: 'u1', email: 'user@example.com' })).toString('base64url')

    const accepted = await service.handleDeepLink(
      `voicedesk://auth/callback#access_token=header.${claims}.signature&refresh_token=ref123`
    )

    expect(accepted).toBe(false)
    expect(service.getState().status).toBe('error')
    expect(store.load()).toBeNull()
  })

  it('initializes to unauthenticated state when store is empty', () => {
    const store = new MemoryAuthStore()
    const service = new AuthService({ store })

    expect(service.getState()).toEqual({ status: 'unauthenticated' })
  })

  it('restores stored session on initialization if present', () => {
    const user: AuthUser = { id: 'u1', email: 'test@voiceos.com', name: 'Faiz' }
    const tokens: AuthTokens = { accessToken: 'token-123' }
    const store = new MemoryAuthStore({ user, tokens })

    const service = new AuthService({ store })
    expect(service.getState()).toEqual({
      status: 'authenticated',
      user,
      tokens
    })
  })

  it.each(['dev-access-token-faiz', 'dev-token-123'])(
    'does not restore a saved demo session with token %s',
    (accessToken) => {
      const store = new MemoryAuthStore({
        user: { id: 'usr-faiz', email: 'example@example.com' },
        tokens: { accessToken }
      })
      const service = new AuthService({ store })

      expect(service.getState()).toEqual({ status: 'unauthenticated' })
    }
  )

  it('transitions to authenticating when startLogin is called', () => {
    const store = new MemoryAuthStore()
    const onStateChanged = vi.fn()
    const service = new AuthService({ store, onStateChanged })

    service.startLogin()

    const state = service.getState()
    expect(state.status).toBe('authenticating')
    expect(onStateChanged).toHaveBeenCalledWith(state)
  })

  it('handles valid token deep link, updates state to authenticated, saves to store, and emits', async () => {
    const nowMs = Date.parse('2026-01-01T00:00:00.000Z')
    const store = new MemoryAuthStore()
    const onStateChanged = vi.fn()
    const dummyUser: AuthUser = {
      id: 'usr_abc',
      email: 'user@example.com',
      name: 'Test User'
    }
    const tokenVerifier = vi.fn().mockResolvedValue(dummyUser)

    const service = new AuthService({
      store,
      onStateChanged,
      tokenVerifier,
      now: () => nowMs
    })

    const callbackUrl =
      'voicedesk://auth/callback#access_token=xyz987&refresh_token=ref123&expires_in=3600'
    const success = await service.handleDeepLink(callbackUrl)
    const expectedTokens: AuthTokens = {
      accessToken: 'xyz987',
      refreshToken: 'ref123',
      expiresIn: 3600,
      expiresAt: Math.floor(nowMs / 1000) + 3600,
      tokenType: undefined
    }

    expect(success).toBe(true)
    expect(service.getState()).toEqual({
      status: 'authenticated',
      user: dummyUser,
      tokens: expectedTokens
    })
    expect(store.load()).toEqual({
      tokens: expectedTokens,
      user: dummyUser
    })
    expect(onStateChanged).toHaveBeenCalledWith(service.getState())
  })

  it('handles auth error deep link, updates state to error, and does not save to store', async () => {
    const store = new MemoryAuthStore()
    const onStateChanged = vi.fn()

    const service = new AuthService({ store, onStateChanged })

    const errorUrl =
      'voicedesk://auth/callback?error=access_denied&error_description=Access+denied'
    const success = await service.handleDeepLink(errorUrl)

    expect(success).toBe(false)
    expect(service.getState()).toEqual({
      status: 'error',
      message: 'Access denied'
    })
    expect(store.load()).toBeNull()
    expect(onStateChanged).toHaveBeenCalledWith({
      status: 'error',
      message: 'Access denied'
    })
  })

  it('signOut clears store, sets status to unauthenticated, and notifies listener', async () => {
    const user: AuthUser = { id: 'u1', email: 'test@voiceos.com' }
    const tokens: AuthTokens = { accessToken: 'token-123' }
    const store = new MemoryAuthStore({ user, tokens })
    const onStateChanged = vi.fn()

    const service = new AuthService({ store, onStateChanged })
    expect(service.getState().status).toBe('authenticated')

    await service.signOut()

    expect(service.getState()).toEqual({ status: 'unauthenticated' })
    expect(store.load()).toBeNull()
    expect(onStateChanged).toHaveBeenCalledWith({ status: 'unauthenticated' })
  })

  it('allows manual setSession to update authenticated state and persist', async () => {
    const store = new MemoryAuthStore()
    const onStateChanged = vi.fn()
    const service = new AuthService({ store, onStateChanged })

    const user: AuthUser = { id: 'u2', email: 'alex@example.com', name: 'Alex' }
    const tokens: AuthTokens = { accessToken: 'tok-abc' }

    await service.setSession(tokens, user)

    expect(service.getState()).toEqual({
      status: 'authenticated',
      user,
      tokens
    })
    expect(store.load()).toEqual({ tokens, user })
    expect(onStateChanged).toHaveBeenCalledWith({
      status: 'authenticated',
      user,
      tokens
    })
  })

  it('keeps rejected credentials out of the session store', async () => {
    const store = new MemoryAuthStore()
    const tokenVerifier = vi.fn().mockRejectedValue(new Error('Invalid session'))
    const service = new AuthService({ store, tokenVerifier })

    expect(await service.handleDeepLink('voicedesk://auth/callback#access_token=expired')).toBe(false)
    expect(tokenVerifier).toHaveBeenCalledOnce()
    expect(service.getState()).toEqual({ status: 'error', message: 'Invalid session' })
    expect(store.load()).toBeNull()
  })

  it('rejects a callback containing only an unexchanged authorization code', async () => {
    const store = new MemoryAuthStore()
    const service = new AuthService({ store })

    expect(await service.handleDeepLink('voicedesk://auth/callback?code=abc')).toBe(false)
    expect(service.getState().status).toBe('error')
    expect(store.load()).toBeNull()
  })
})

describe('AuthService token refresh lifecycle', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('clears a zombie session without refreshToken when expired or missing expiry', async () => {
    const nowMs = Date.parse('2026-01-01T12:00:00.000Z')
    const expiredJwt = jwtWithExp(Math.floor(nowMs / 1000) - 10)
    const store = new MemoryAuthStore({
      user: { id: 'u1', email: 'user@example.com' },
      tokens: { accessToken: expiredJwt }
    })
    const onStateChanged = vi.fn()
    const service = new AuthService({ store, onStateChanged, now: () => nowMs })

    await expect(service.initializeSession()).resolves.toBe(false)
    expect(service.getState()).toEqual({ status: 'unauthenticated' })
    expect(store.load()).toBeNull()
    expect(onStateChanged).toHaveBeenCalledWith({ status: 'unauthenticated' })
  })

  it('refreshes immediately on startup when expiring within 30 minutes', async () => {
    const nowMs = Date.parse('2026-01-01T12:00:00.000Z')
    const nowSec = Math.floor(nowMs / 1000)
    const expiringJwt = jwtWithExp(nowSec + Math.floor(REFRESH_MARGIN_MS / 1000) - 60)
    const user: AuthUser = { id: 'u1', email: 'user@example.com' }
    const store = new MemoryAuthStore({
      user,
      tokens: { accessToken: expiringJwt, refreshToken: 'ref-old' }
    })
    const tokenRefresher = vi.fn().mockResolvedValue({
      ok: true,
      httpStatus: 200,
      tokens: {
        accessToken: 'acc-new',
        refreshToken: 'ref-new',
        expiresIn: 3600,
        expiresAt: nowSec + 3600,
        tokenType: 'bearer'
      }
    })
    const service = new AuthService({ store, tokenRefresher, now: () => nowMs })

    await expect(service.initializeSession()).resolves.toBe(true)
    expect(tokenRefresher).toHaveBeenCalledOnce()
    expect(tokenRefresher).toHaveBeenCalledWith('ref-old')
    expect(service.getState()).toEqual({
      status: 'authenticated',
      user,
      tokens: {
        accessToken: 'acc-new',
        refreshToken: 'ref-new',
        expiresIn: 3600,
        expiresAt: nowSec + 3600,
        tokenType: 'bearer'
      }
    })
    expect(store.load()?.tokens.accessToken).toBe('acc-new')
    service.dispose()
  })

  it('schedules proactive refresh clamped to [60s, 24h] and cancels it on signOut/dispose', async () => {
    vi.useFakeTimers()
    const startMs = Date.parse('2026-01-01T12:00:00.000Z')
    vi.setSystemTime(startMs)
    const nowSec = Math.floor(startMs / 1000)
    const user: AuthUser = { id: 'u1', email: 'user@example.com' }
    const store = new MemoryAuthStore({
      user,
      tokens: {
        accessToken: 'acc-1',
        refreshToken: 'ref-1',
        expiresAt: nowSec + 90 * 60 // 90m left -> refresh in 60m
      }
    })
    const tokenRefresher = vi.fn().mockResolvedValue({
      ok: true,
      httpStatus: 200,
      tokens: {
        accessToken: 'acc-2',
        refreshToken: 'ref-2',
        expiresIn: 3600,
        expiresAt: nowSec + 120 * 60,
        tokenType: 'bearer'
      }
    })
    const service = new AuthService({ store, tokenRefresher })

    await expect(service.initializeSession()).resolves.toBe(true)
    expect(tokenRefresher).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(59 * 60 * 1000)
    expect(tokenRefresher).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(60 * 1000)
    expect(tokenRefresher).toHaveBeenCalledOnce()
    expect(service.getState()).toMatchObject({
      status: 'authenticated',
      tokens: { accessToken: 'acc-2', refreshToken: 'ref-2' }
    })

    await service.signOut()
    await vi.advanceTimersByTimeAsync(24 * 60 * 60 * 1000)
    expect(tokenRefresher).toHaveBeenCalledOnce()
  })

  it('deduplicates concurrent refreshSession calls (single-flight)', async () => {
    const refreshDeferred = deferred<{
      ok: true
      httpStatus: number
      tokens: AuthTokens
    }>()
    const user: AuthUser = { id: 'u1', email: 'user@example.com' }
    const store = new MemoryAuthStore({
      user,
      tokens: { accessToken: 'acc-1', refreshToken: 'ref-1' }
    })
    const tokenRefresher = vi.fn().mockReturnValue(refreshDeferred.promise)
    const service = new AuthService({ store, tokenRefresher })

    const p1 = service.refreshSession()
    const p2 = service.refreshSession()
    expect(p1).toBe(p2)

    refreshDeferred.resolve({
      ok: true,
      httpStatus: 200,
      tokens: { accessToken: 'acc-2', refreshToken: 'ref-2', expiresAt: 1800003600 }
    })
    const [r1, r2] = await Promise.all([p1, p2])
    expect(tokenRefresher).toHaveBeenCalledOnce()
    expect(r1).toEqual(r2)
    expect(r1).toMatchObject({ ok: true, tokens: { accessToken: 'acc-2' } })
    service.dispose()
  })

  it('signs out on definitive refresh rejection and preserves session on transient failure', async () => {
    const user: AuthUser = { id: 'u1', email: 'user@example.com' }
    const initialTokens: AuthTokens = { accessToken: 'acc-1', refreshToken: 'ref-1' }
    const store = new MemoryAuthStore({ user, tokens: initialTokens })
    const onStateChanged = vi.fn()
    const tokenRefresher = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, definitive: false, error: 'offline', httpStatus: 503 })
      .mockResolvedValueOnce({ ok: false, definitive: true, error: 'revoked', httpStatus: 400 })
    const service = new AuthService({ store, onStateChanged, tokenRefresher })

    await expect(service.refreshSession()).resolves.toMatchObject({ ok: false, definitive: false })
    expect(service.getState()).toEqual({ status: 'authenticated', user, tokens: initialTokens })
    expect(store.load()).toEqual({ user, tokens: initialTokens })

    await expect(service.refreshSession()).resolves.toMatchObject({ ok: false, definitive: true })
    expect(service.getState()).toEqual({ status: 'unauthenticated' })
    expect(store.load()).toBeNull()
    expect(onStateChanged).toHaveBeenLastCalledWith({ status: 'unauthenticated' })
  })

  it('serializes identity transitions so an outgoing refresh cannot overwrite a newly signed-in account', async () => {
    const refreshDeferred = deferred<{
      ok: true
      httpStatus: number
      tokens: AuthTokens
      user: AuthUser
    }>()
    const user1: AuthUser = { id: 'u1', email: 'one@example.com' }
    const user2: AuthUser = { id: 'u2', email: 'two@example.com' }
    const store = new MemoryAuthStore({
      user: user1,
      tokens: { accessToken: 'acc-1', refreshToken: 'ref-1' }
    })
    const tokenRefresher = vi.fn().mockReturnValue(refreshDeferred.promise)
    const service = new AuthService({ store, tokenRefresher })

    const refreshPromise = service.refreshSession()
    const switchPromise = service.setSession(
      { accessToken: 'acc-u2', refreshToken: 'ref-u2', expiresAt: 1900000000 },
      user2
    )

    refreshDeferred.resolve({
      ok: true,
      httpStatus: 200,
      tokens: { accessToken: 'acc-u1-new', refreshToken: 'ref-u1-new' },
      user: user1
    })
    await Promise.all([refreshPromise, switchPromise])

    expect(service.getState()).toEqual({
      status: 'authenticated',
      user: user2,
      tokens: { accessToken: 'acc-u2', refreshToken: 'ref-u2', expiresAt: 1900000000 }
    })
    expect(store.load()?.user).toEqual(user2)
    service.dispose()
  })

  it('debounces handleSystemWake by 5s and refreshes when within the 45-minute wake margin', async () => {
    vi.useFakeTimers()
    const startMs = Date.parse('2026-01-01T12:00:00.000Z')
    vi.setSystemTime(startMs)
    const nowSec = Math.floor(startMs / 1000)
    const store = new MemoryAuthStore({
      user: { id: 'u1', email: 'user@example.com' },
      tokens: {
        accessToken: 'acc-1',
        refreshToken: 'ref-1',
        expiresAt: nowSec + Math.floor(WAKE_REFRESH_MARGIN_MS / 1000) - 60
      }
    })
    const tokenRefresher = vi.fn().mockResolvedValue({
      ok: true,
      httpStatus: 200,
      tokens: {
        accessToken: 'acc-2',
        refreshToken: 'ref-2',
        expiresAt: nowSec + 3600
      }
    })
    const service = new AuthService({ store, tokenRefresher })

    service.handleSystemWake()
    await vi.advanceTimersByTimeAsync(3000)
    service.handleSystemWake()
    await vi.advanceTimersByTimeAsync(4999)
    expect(tokenRefresher).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(tokenRefresher).toHaveBeenCalledOnce()
    service.dispose()
  })
})

