import type { AuthErrorCode, RefreshSupabaseSessionResult } from './supabase'
import { parseAuthDeepLink, type AuthTokens } from './url-parser'

export { type AuthTokens }

export const REFRESH_MARGIN_MS = 30 * 60 * 1000
export const WAKE_REFRESH_MARGIN_MS = 45 * 60 * 1000
export const MAX_REFRESH_INTERVAL_MS = 24 * 60 * 60 * 1000
export const MIN_REFRESH_DELAY_MS = 60 * 1000
export const WAKE_DEBOUNCE_MS = 5 * 1000

export interface AuthUser {
  id: string
  email: string
  name?: string
  avatarUrl?: string
}

export type AuthState =
  | { status: 'unauthenticated' }
  | { status: 'authenticating'; startedAt: number }
  | { status: 'authenticated'; user: AuthUser; tokens: AuthTokens }
  | { status: 'error'; message: string }

export type RefreshSessionResult =
  | {
      ok: true
      tokens: AuthTokens
      user: AuthUser
    }
  | {
      ok: false
      definitive: boolean
      error: string
      httpStatus?: number
      authErrorCode?: AuthErrorCode
    }

type StoredSession = { tokens: AuthTokens; user: AuthUser }

export interface AuthStore {
  save(session: StoredSession): Promise<void> | void
  load(): Promise<StoredSession | null> | StoredSession | null
  clear(): Promise<void> | void
}

/** Older builds saved demo sessions when Supabase was not configured. */
function canRestoreSession(session: StoredSession | null): session is StoredSession {
  const token = session?.tokens?.accessToken
  return !!session?.user && typeof token === 'string' && token.length > 0 && !token.startsWith('dev-')
}

function decodeJwtExpiresAt(accessToken: string): number | undefined {
  const parts = accessToken.split('.')
  if (parts.length !== 3 || !parts[1]) return undefined
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      exp?: unknown
    } | null
    if (typeof payload?.exp === 'number' && Number.isFinite(payload.exp) && payload.exp > 0) {
      return payload.exp
    }
  } catch {
    return undefined
  }
  return undefined
}

function resolveTokenExpiresAt(tokens: AuthTokens, nowMs: number): number | undefined {
  if (typeof tokens.expiresAt === 'number' && Number.isFinite(tokens.expiresAt) && tokens.expiresAt > 0) {
    return tokens.expiresAt
  }
  if (typeof tokens.expiresIn === 'number' && Number.isFinite(tokens.expiresIn) && tokens.expiresIn > 0) {
    return Math.floor(nowMs / 1000) + Math.floor(tokens.expiresIn)
  }
  return decodeJwtExpiresAt(tokens.accessToken)
}

function normalizeTokens(tokens: AuthTokens, nowMs: number): AuthTokens {
  const expiresAt = resolveTokenExpiresAt(tokens, nowMs)
  if (expiresAt !== undefined && tokens.expiresAt !== expiresAt) {
    return { ...tokens, expiresAt }
  }
  return tokens
}

export function computeNextRefreshDelayMs(
  expiresAtSec: number | undefined,
  nowMs: number
): number {
  if (!expiresAtSec) return MIN_REFRESH_DELAY_MS
  const untilExpiry = expiresAtSec * 1000 - nowMs
  const target = untilExpiry - REFRESH_MARGIN_MS
  return Math.max(MIN_REFRESH_DELAY_MS, Math.min(target, MAX_REFRESH_INTERVAL_MS))
}

function expiresWithin(
  expiresAtSec: number | undefined,
  marginMs: number,
  nowMs: number
): boolean {
  if (!expiresAtSec) return true
  return expiresAtSec * 1000 - nowMs <= marginMs
}

export interface AuthServiceOptions {
  store?: AuthStore
  onStateChanged?: (state: AuthState) => void
  tokenVerifier?: (tokens: AuthTokens) => Promise<AuthUser>
  tokenRefresher?: (refreshToken: string) => Promise<RefreshSupabaseSessionResult>
  now?: () => number
}

export class AuthService {
  private state: AuthState = { status: 'unauthenticated' }
  private readonly store?: AuthStore
  private readonly onStateChanged?: (state: AuthState) => void
  private readonly tokenVerifier?: (tokens: AuthTokens) => Promise<AuthUser>
  private readonly tokenRefresher?: (refreshToken: string) => Promise<RefreshSupabaseSessionResult>
  private readonly now: () => number
  private readonly storeLoadPromise?: Promise<void>
  private transitionQueue: Promise<void> = Promise.resolve()
  private pendingRefresh: Promise<RefreshSessionResult> | null = null
  private sessionGeneration = 0
  private refreshTimer: ReturnType<typeof setTimeout> | null = null
  private wakeTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(options: AuthServiceOptions = {}) {
    this.store = options.store
    this.onStateChanged = options.onStateChanged
    this.tokenVerifier = options.tokenVerifier
    this.tokenRefresher = options.tokenRefresher
    this.now = options.now ?? (() => Date.now())

    if (this.store) {
      const stored = this.store.load()
      if (stored && 'then' in stored) {
        const expectedGeneration = this.sessionGeneration
        this.storeLoadPromise = stored.then((data) => {
          if (this.disposed || this.sessionGeneration !== expectedGeneration) return
          if (canRestoreSession(data)) {
            this.setState({
              status: 'authenticated',
              user: data.user,
              tokens: normalizeTokens(data.tokens, this.now())
            })
          }
        })
      } else if (canRestoreSession(stored)) {
        this.state = {
          status: 'authenticated',
          user: stored.user,
          tokens: normalizeTokens(stored.tokens, this.now())
        }
      }
    }
  }

  private setState(next: AuthState): void {
    this.state = next
    this.onStateChanged?.(next)
  }

  private runTransition<T>(operation: () => Promise<T>): Promise<T> {
    const current = this.transitionQueue.then(operation)
    this.transitionQueue = current.then(
      () => undefined,
      () => undefined
    )
    return current
  }

  private cancelScheduledRefresh(): void {
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer)
      this.refreshTimer = null
    }
  }

  private cancelWakeRefresh(): void {
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer)
      this.wakeTimer = null
    }
  }

  private scheduleProactiveRefresh(tokens: AuthTokens, expiresAtSec?: number): void {
    this.cancelScheduledRefresh()
    if (this.disposed || !tokens.refreshToken) return
    const nowMs = this.now()
    const resolvedExpiry = expiresAtSec ?? resolveTokenExpiresAt(tokens, nowMs)
    const delay = computeNextRefreshDelayMs(resolvedExpiry, nowMs)
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = null
      if (!this.disposed) {
        void this.refreshSession()
      }
    }, delay)
    this.refreshTimer.unref?.()
  }

  private async applyAuthenticatedSession(tokens: AuthTokens, user: AuthUser): Promise<void> {
    this.sessionGeneration += 1
    this.cancelWakeRefresh()
    const normalizedTokens = normalizeTokens(tokens, this.now())
    const nextState: AuthState = {
      status: 'authenticated',
      user,
      tokens: normalizedTokens
    }
    if (this.store) {
      await this.store.save({ tokens: normalizedTokens, user })
    }
    this.setState(nextState)
    this.scheduleProactiveRefresh(normalizedTokens)
  }

  private async performSignOut(): Promise<void> {
    this.sessionGeneration += 1
    this.cancelScheduledRefresh()
    this.cancelWakeRefresh()
    if (this.store) {
      await this.store.clear()
    }
    this.setState({ status: 'unauthenticated' })
  }

  private async performRefresh(): Promise<RefreshSessionResult> {
    if (this.disposed) {
      return { ok: false, definitive: false, error: 'Auth service is disposed.' }
    }
    const current = this.state
    if (current.status !== 'authenticated') {
      return { ok: false, definitive: true, error: 'No active session to refresh.' }
    }
    const expectedGeneration = this.sessionGeneration
    const expectedUserId = current.user.id
    const refreshToken = current.tokens.refreshToken
    if (!refreshToken) {
      await this.performSignOut()
      return { ok: false, definitive: true, error: 'No refresh token in stored session' }
    }
    if (!this.tokenRefresher) {
      return { ok: false, definitive: false, error: 'Token refresh is not configured.' }
    }

    let result: RefreshSupabaseSessionResult
    try {
      result = await this.tokenRefresher(refreshToken)
    } catch (error) {
      result = {
        ok: false,
        definitive: false,
        error: error instanceof Error ? error.message : 'Failed to refresh Supabase session.'
      }
    }

    if (
      this.disposed ||
      this.sessionGeneration !== expectedGeneration ||
      this.state.status !== 'authenticated' ||
      this.state.user.id !== expectedUserId
    ) {
      return { ok: false, definitive: false, error: 'Session changed during refresh.' }
    }

    if (!result.ok) {
      if (result.definitive) {
        await this.performSignOut()
      }
      return result
    }

    if (result.user && result.user.id !== expectedUserId) {
      await this.performSignOut()
      return {
        ok: false,
        definitive: true,
        error: 'Refreshed session user did not match active account.'
      }
    }

    const mergedTokens = normalizeTokens(
      {
        accessToken: result.tokens.accessToken,
        refreshToken: result.tokens.refreshToken || refreshToken,
        ...(result.tokens.expiresIn !== undefined ? { expiresIn: result.tokens.expiresIn } : {}),
        ...(result.tokens.expiresAt !== undefined ? { expiresAt: result.tokens.expiresAt } : {}),
        tokenType: result.tokens.tokenType || current.tokens.tokenType || 'bearer'
      },
      this.now()
    )
    const nextUser = result.user ?? current.user
    await this.applyAuthenticatedSession(mergedTokens, nextUser)
    return { ok: true, tokens: mergedTokens, user: nextUser }
  }

  getState(): AuthState {
    return this.state
  }

  startLogin(): void {
    this.sessionGeneration += 1
    this.cancelScheduledRefresh()
    this.cancelWakeRefresh()
    this.setState({
      status: 'authenticating',
      startedAt: this.now()
    })
  }

  async initializeSession(): Promise<boolean> {
    if (this.storeLoadPromise) {
      await this.storeLoadPromise
    }
    if (this.disposed || this.state.status !== 'authenticated') return false

    const nowMs = this.now()
    const { tokens } = this.state
    const expiresAt = resolveTokenExpiresAt(tokens, nowMs)
    if (!tokens.refreshToken) {
      if (expiresAt === undefined || expiresAt * 1000 <= nowMs) {
        await this.signOut()
        return false
      }
      return true
    }

    if (expiresWithin(expiresAt, REFRESH_MARGIN_MS, nowMs)) {
      const result = await this.refreshSession()
      return result.ok
    }

    this.scheduleProactiveRefresh(tokens, expiresAt)
    return true
  }

  refreshSession(): Promise<RefreshSessionResult> {
    if (this.pendingRefresh) {
      return this.pendingRefresh
    }
    const promise = this.runTransition(() => this.performRefresh())
    this.pendingRefresh = promise
    void promise.finally(() => {
      if (this.pendingRefresh === promise) {
        this.pendingRefresh = null
      }
    })
    return promise
  }

  handleSystemWake(): void {
    if (this.disposed) return
    this.cancelWakeRefresh()
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = null
      if (this.disposed || this.state.status !== 'authenticated') return
      const { tokens } = this.state
      if (!tokens.refreshToken) return
      const nowMs = this.now()
      const expiresAt = resolveTokenExpiresAt(tokens, nowMs)
      if (expiresWithin(expiresAt, WAKE_REFRESH_MARGIN_MS, nowMs)) {
        void this.refreshSession()
      }
    }, WAKE_DEBOUNCE_MS)
    this.wakeTimer.unref?.()
  }

  async handleDeepLink(url: string): Promise<boolean> {
    return this.runTransition(async () => {
      const parsed = parseAuthDeepLink(url)

      if (!parsed.ok) {
        this.sessionGeneration += 1
        this.cancelScheduledRefresh()
        this.cancelWakeRefresh()
        this.setState({
          status: 'error',
          message: parsed.error
        })
        return false
      }

      if (parsed.kind === 'tokens') {
        const tokens = parsed.tokens
        if (!this.tokenVerifier) {
          this.sessionGeneration += 1
          this.cancelScheduledRefresh()
          this.cancelWakeRefresh()
          this.setState({ status: 'error', message: 'Authentication is not configured.' })
          return false
        }

        let user: AuthUser
        try {
          user = await this.tokenVerifier(tokens)
        } catch (error) {
          this.sessionGeneration += 1
          this.cancelScheduledRefresh()
          this.cancelWakeRefresh()
          this.setState({
            status: 'error',
            message: error instanceof Error ? error.message : 'Authentication verification failed'
          })
          return false
        }

        await this.applyAuthenticatedSession(tokens, user)
        return true
      }

      this.sessionGeneration += 1
      this.cancelScheduledRefresh()
      this.cancelWakeRefresh()
      this.setState({ status: 'error', message: 'Sign-in did not return a session. Please try again.' })
      return false
    })
  }

  async setSession(tokens: AuthTokens, user: AuthUser): Promise<void> {
    return this.runTransition(() => this.applyAuthenticatedSession(tokens, user))
  }

  async signOut(): Promise<void> {
    return this.runTransition(() => this.performSignOut())
  }

  dispose(): void {
    this.disposed = true
    this.sessionGeneration += 1
    this.cancelScheduledRefresh()
    this.cancelWakeRefresh()
  }
}

