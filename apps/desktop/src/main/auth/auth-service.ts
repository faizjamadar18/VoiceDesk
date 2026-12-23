import { parseAuthDeepLink, type AuthTokens } from './url-parser'

export { type AuthTokens }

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

export interface AuthServiceOptions {
  store?: AuthStore
  onStateChanged?: (state: AuthState) => void
  tokenVerifier?: (tokens: AuthTokens) => Promise<AuthUser>
}

export class AuthService {
  private state: AuthState = { status: 'unauthenticated' }
  private readonly store?: AuthStore
  private readonly onStateChanged?: (state: AuthState) => void
  private readonly tokenVerifier?: (tokens: AuthTokens) => Promise<AuthUser>

  constructor(options: AuthServiceOptions = {}) {
    this.store = options.store
    this.onStateChanged = options.onStateChanged
    this.tokenVerifier = options.tokenVerifier

    if (this.store) {
      const stored = this.store.load()
      if (stored && 'then' in stored) {
        // Promise
        void stored.then((data) => {
          if (canRestoreSession(data)) {
            this.setState({
              status: 'authenticated',
              user: data.user,
              tokens: data.tokens
            })
          }
        })
      } else if (canRestoreSession(stored)) {
        this.state = {
          status: 'authenticated',
          user: stored.user,
          tokens: stored.tokens
        }
      }
    }
  }

  private setState(next: AuthState): void {
    this.state = next
    this.onStateChanged?.(next)
  }

  getState(): AuthState {
    return this.state
  }

  startLogin(): void {
    this.setState({
      status: 'authenticating',
      startedAt: Date.now()
    })
  }

  async handleDeepLink(url: string): Promise<boolean> {
    const parsed = parseAuthDeepLink(url)

    if (!parsed.ok) {
      this.setState({
        status: 'error',
        message: parsed.error
      })
      return false
    }

    if (parsed.kind === 'tokens') {
      const tokens = parsed.tokens
      if (!this.tokenVerifier) {
        this.setState({ status: 'error', message: 'Authentication is not configured.' })
        return false
      }

      let user: AuthUser
      try {
        user = await this.tokenVerifier(tokens)
      } catch (error) {
        this.setState({
          status: 'error',
          message: error instanceof Error ? error.message : 'Authentication verification failed'
        })
        return false
      }

      await this.setSession(tokens, user)
      return true
    }

    this.setState({ status: 'error', message: 'Sign-in did not return a session. Please try again.' })
    return false
  }

  async setSession(tokens: AuthTokens, user: AuthUser): Promise<void> {
    const nextState: AuthState = {
      status: 'authenticated',
      user,
      tokens
    }
    if (this.store) {
      await this.store.save({ tokens, user })
    }
    this.setState(nextState)
  }

  async signOut(): Promise<void> {
    if (this.store) {
      await this.store.clear()
    }
    this.setState({ status: 'unauthenticated' })
  }
}

