import type { User } from '@supabase/supabase-js'
import { supabaseConfig } from '../../shared/supabase-config'
import type { AuthTokens, AuthUser } from './auth-service'

export const AUTH_ERROR_CODES = [
  'refresh_token_not_found',
  'refresh_token_already_used',
  'session_not_found',
  'session_expired',
  'user_banned',
  'user_not_found',
  'bad_jwt',
  'invalid_grant',
  'invalid_credentials'
] as const

export type AuthErrorCode = (typeof AUTH_ERROR_CODES)[number]

export type RefreshSupabaseSessionResult =
  | {
      ok: true
      tokens: AuthTokens
      user?: AuthUser
      httpStatus: number
    }
  | {
      ok: false
      definitive: boolean
      error: string
      httpStatus?: number
      authErrorCode?: AuthErrorCode
    }

const DEFINITIVE_REFRESH_STATUSES = new Set([400, 401, 403, 404])

function classifyAuthErrorCode(body: unknown): AuthErrorCode | undefined {
  if (!body || typeof body !== 'object') return undefined
  const fields = body as Record<string, unknown>
  return AUTH_ERROR_CODES.find(
    (code) => fields.error_code === code || fields.code === code || fields.error === code
  )
}

function mapSupabaseUser(user: Partial<User> | null | undefined): AuthUser | undefined {
  if (typeof user?.id !== 'string' || !user.id || typeof user.email !== 'string' || !user.email) {
    return undefined
  }
  const metadata = user.user_metadata
  const name = metadata?.full_name ?? metadata?.name
  const avatarUrl = metadata?.avatar_url ?? metadata?.picture
  return {
    id: user.id,
    email: user.email,
    name: typeof name === 'string' ? name : undefined,
    avatarUrl: typeof avatarUrl === 'string' ? avatarUrl : undefined
  }
}

/** Use Supabase Auth's verified identity rather than claims supplied by the callback. */
export async function verifySupabaseUser(tokens: AuthTokens): Promise<AuthUser> {
  const { url, publishableKey } = supabaseConfig
  if (!url || !publishableKey) throw new Error('Supabase sign-in is not configured.')

  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: publishableKey, Authorization: `Bearer ${tokens.accessToken}` },
    signal: AbortSignal.timeout(15_000)
  })
  if (!response.ok) throw new Error('Could not verify your Supabase session. Please sign in again.')

  const user = mapSupabaseUser((await response.json()) as Partial<User> | null)
  if (!user) {
    throw new Error('Supabase did not return a complete user profile.')
  }
  return user
}

interface SupabaseRefreshPayload {
  access_token?: unknown
  refresh_token?: unknown
  expires_in?: unknown
  expires_at?: unknown
  token_type?: unknown
  user?: Partial<User> | null
}

/** Exchange a refresh token for a fresh Supabase session and classify failures. */
export async function refreshSupabaseSession(
  refreshToken: string
): Promise<RefreshSupabaseSessionResult> {
  if (typeof refreshToken !== 'string' || !refreshToken) {
    return {
      ok: false,
      definitive: true,
      error: 'No refresh token in stored session'
    }
  }
  const { url, publishableKey } = supabaseConfig
  if (!url || !publishableKey) {
    return {
      ok: false,
      definitive: false,
      error: 'Supabase sign-in is not configured.'
    }
  }

  try {
    const response = await fetch(`${url}/auth/v1/token?grant_type=refresh_token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: publishableKey
      },
      body: JSON.stringify({ refresh_token: refreshToken }),
      signal: AbortSignal.timeout(15_000)
    })

    if (!response.ok) {
      const authErrorCode = classifyAuthErrorCode(await response.json().catch(() => null))
      const definitive =
        DEFINITIVE_REFRESH_STATUSES.has(response.status) || authErrorCode !== undefined
      return {
        ok: false,
        definitive,
        // Response bodies are untrusted and may contain credentials.
        error: `Supabase token refresh ${response.status}${authErrorCode ? `: ${authErrorCode}` : ''}`,
        httpStatus: response.status,
        ...(authErrorCode ? { authErrorCode } : {})
      }
    }

    const data = (await response.json()) as SupabaseRefreshPayload | null
    const accessToken = typeof data?.access_token === 'string' ? data.access_token : ''
    if (!accessToken) {
      return {
        ok: false,
        definitive: false,
        error: 'No access_token in refresh response',
        httpStatus: response.status
      }
    }

    const expiresIn =
      typeof data?.expires_in === 'number' && Number.isFinite(data.expires_in)
        ? data.expires_in
        : undefined
    const expiresAt =
      typeof data?.expires_at === 'number' && Number.isFinite(data.expires_at)
        ? data.expires_at
        : expiresIn !== undefined && expiresIn > 0
          ? Math.floor(Date.now() / 1000) + Math.floor(expiresIn)
          : undefined
    const nextRefreshToken =
      typeof data?.refresh_token === 'string' && data.refresh_token
        ? data.refresh_token
        : refreshToken
    const tokenType =
      typeof data?.token_type === 'string' && data.token_type ? data.token_type : 'bearer'
    const user = mapSupabaseUser(data?.user)

    return {
      ok: true,
      httpStatus: response.status,
      tokens: {
        accessToken,
        refreshToken: nextRefreshToken,
        ...(expiresIn !== undefined ? { expiresIn } : {}),
        ...(expiresAt !== undefined ? { expiresAt } : {}),
        tokenType
      },
      ...(user ? { user } : {})
    }
  } catch {
    return {
      ok: false,
      definitive: false,
      error: 'Failed to refresh Supabase session.'
    }
  }
}
