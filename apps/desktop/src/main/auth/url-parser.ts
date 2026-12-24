export interface AuthTokens {
  accessToken: string
  refreshToken?: string
  expiresIn?: number
  /** Unix timestamp in seconds when the access token expires. */
  expiresAt?: number
  tokenType?: string
}

export type AuthParseSuccess =
  | {
      ok: true
      kind: 'tokens'
      tokens: AuthTokens
    }
  | {
      ok: true
      kind: 'code'
      code: string
    }

export type AuthParseFailure = {
  ok: false
  code:
    | 'INVALID_URL'
    | 'UNSUPPORTED_SCHEME'
    | 'WRONG_PATH'
    | 'AUTH_ERROR'
    | 'MISSING_PAYLOAD'
  error: string
}

export type AuthParseResult = AuthParseSuccess | AuthParseFailure

export const PROD_PROTOCOL_SCHEME = 'voicedesk'
export const DEV_PROTOCOL_SCHEME = 'voicedesk-dev'

const PROTOCOL_PREFIX = `${PROD_PROTOCOL_SCHEME}://`
const EXPECTED_ROUTE = 'auth/callback'
const REDACTED = '[REDACTED]'
const LOGGABLE_PARAMS = new Set(['error', 'error_code', 'error_description'])

/** Select the custom URL scheme registered by this build. */
export function getProtocolScheme(isPackaged: boolean): string {
  return isPackaged ? PROD_PROTOCOL_SCHEME : DEV_PROTOCOL_SCHEME
}

/** Rewrite `voicedesk-dev://` deep links to `voicedesk://` inside dev builds only. */
export function normalizeProtocolUrl(url: string, isDevApp: boolean): string {
  const devPrefix = `${DEV_PROTOCOL_SCHEME}://`
  return isDevApp && url.startsWith(devPrefix)
    ? `${PROD_PROTOCOL_SCHEME}://${url.slice(devPrefix.length)}`
    : url
}

/** Redact query and hash parameter values for logging except non-secret error fields. */
export function redactUrlForLog(url: string): string {
  const paramsStart = url.search(/[?#]/)
  if (paramsStart === -1) return url
  const params = url.slice(paramsStart).replace(
    /([?#&])([^?#&]*)/g,
    (segment, separator: string, param: string) => {
      if (!param) return segment
      const equals = param.indexOf('=')
      if (equals === -1) return `${separator}${REDACTED}`
      const key = param.slice(0, equals)
      const value = param.slice(equals + 1)
      return !value || LOGGABLE_PARAMS.has(key) ? segment : `${separator}${key}=${REDACTED}`
    }
  )
  return url.slice(0, paramsStart) + params
}

function parsePositiveNumber(raw: string | null): number | undefined {
  if (!raw) return undefined
  const num = Number(raw)
  return Number.isFinite(num) && num > 0 ? num : undefined
}

function extractTokens(params: URLSearchParams, accessToken: string): AuthTokens {
  const expiresAt = parsePositiveNumber(params.get('expires_at'))
  return {
    accessToken,
    refreshToken: params.get('refresh_token') || undefined,
    expiresIn: parsePositiveNumber(params.get('expires_in')),
    ...(expiresAt !== undefined ? { expiresAt } : {}),
    tokenType: params.get('token_type') || undefined
  }
}

/**
 * Parses a voicedesk://auth/callback URL from a custom protocol deep link,
 * extracting either direct OAuth tokens (from hash or query), an authorization
 * code, or returning structured error diagnostics.
 */
export function parseAuthDeepLink(rawUrl: string): AuthParseResult {
  if (!rawUrl || typeof rawUrl !== 'string') {
    return {
      ok: false,
      code: 'INVALID_URL',
      error: 'Invalid or empty URL'
    }
  }

  const trimmed = rawUrl.trim()
  if (!trimmed.startsWith(PROTOCOL_PREFIX)) {
    // Check if it's not even a URI with that protocol
    return {
      ok: false,
      code: trimmed.includes('://') ? 'UNSUPPORTED_SCHEME' : 'INVALID_URL',
      error: trimmed.includes('://')
        ? `Expected URL to start with ${PROTOCOL_PREFIX}`
        : 'Invalid or empty URL'
    }
  }

  // Strip prefix and parse path, search, and hash
  const remainder = trimmed.slice(PROTOCOL_PREFIX.length)
  const hashIndex = remainder.indexOf('#')
  const queryIndex = remainder.indexOf('?')

  let pathPart = remainder
  let queryPart = ''
  let hashPart = ''

  if (queryIndex !== -1 && (hashIndex === -1 || queryIndex < hashIndex)) {
    pathPart = remainder.slice(0, queryIndex)
    if (hashIndex !== -1) {
      queryPart = remainder.slice(queryIndex + 1, hashIndex)
      hashPart = remainder.slice(hashIndex + 1)
    } else {
      queryPart = remainder.slice(queryIndex + 1)
    }
  } else if (hashIndex !== -1) {
    pathPart = remainder.slice(0, hashIndex)
    hashPart = remainder.slice(hashIndex + 1)
  }

  // Normalize path
  const normalizedPath = pathPart.replace(/\/+$/, '')
  if (normalizedPath !== EXPECTED_ROUTE) {
    return {
      ok: false,
      code: 'WRONG_PATH',
      error: `Expected callback host and path to be ${EXPECTED_ROUTE}`
    }
  }

  // Combine query and hash parameters for token/error lookup
  const queryParams = new URLSearchParams(queryPart)
  const hashParams = new URLSearchParams(hashPart)

  // 1. Check for OAuth errors
  const error = queryParams.get('error') || hashParams.get('error')
  if (error) {
    const errorDescription =
      queryParams.get('error_description') ||
      hashParams.get('error_description') ||
      error
    return {
      ok: false,
      code: 'AUTH_ERROR',
      error: errorDescription
    }
  }

  // 2. Check for tokens in hash (standard Supabase / implicit OAuth callback)
  const hashAccessToken = hashParams.get('access_token')
  if (hashAccessToken) {
    return {
      ok: true,
      kind: 'tokens',
      tokens: extractTokens(hashParams, hashAccessToken)
    }
  }

  // 3. Check for tokens in query params
  const queryAccessToken = queryParams.get('access_token')
  if (queryAccessToken) {
    return {
      ok: true,
      kind: 'tokens',
      tokens: extractTokens(queryParams, queryAccessToken)
    }
  }

  // 4. Check for authorization code (PKCE flow)
  const code = queryParams.get('code') || hashParams.get('code')
  if (code) {
    return {
      ok: true,
      kind: 'code',
      code
    }
  }

  return {
    ok: false,
    code: 'MISSING_PAYLOAD',
    error: 'No tokens, auth code, or error found in callback URL'
  }
}

