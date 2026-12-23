import { describe, expect, it, vi } from 'vitest'
import {
  AuthService,
  type AuthStore,
  type AuthTokens,
  type AuthUser
} from './auth-service'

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
      tokenVerifier
    })

    const callbackUrl =
      'voicedesk://auth/callback#access_token=xyz987&refresh_token=ref123&expires_in=3600'
    const success = await service.handleDeepLink(callbackUrl)

    expect(success).toBe(true)
    expect(service.getState()).toEqual({
      status: 'authenticated',
      user: dummyUser,
      tokens: {
        accessToken: 'xyz987',
        refreshToken: 'ref123',
        expiresIn: 3600,
        tokenType: undefined
      }
    })
    expect(store.load()).toEqual({
      tokens: {
        accessToken: 'xyz987',
        refreshToken: 'ref123',
        expiresIn: 3600,
        tokenType: undefined
      },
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

