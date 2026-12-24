import { describe, expect, it } from 'vitest'
import {
  DEV_PROTOCOL_SCHEME,
  PROD_PROTOCOL_SCHEME,
  getProtocolScheme,
  normalizeProtocolUrl,
  parseAuthDeepLink,
  redactUrlForLog
} from './url-parser'

describe('protocol helpers', () => {
  it('selects voicedesk for packaged builds and voicedesk-dev for dev builds', () => {
    expect(PROD_PROTOCOL_SCHEME).toBe('voicedesk')
    expect(DEV_PROTOCOL_SCHEME).toBe('voicedesk-dev')
    expect(getProtocolScheme(true)).toBe('voicedesk')
    expect(getProtocolScheme(false)).toBe('voicedesk-dev')
  })

  it('normalizes voicedesk-dev:// to voicedesk:// only for dev builds', () => {
    expect(
      normalizeProtocolUrl('voicedesk-dev://auth/callback#access_token=abc', true)
    ).toBe('voicedesk://auth/callback#access_token=abc')
    expect(
      normalizeProtocolUrl('voicedesk-dev://composio/callback?status=ok', true)
    ).toBe('voicedesk://composio/callback?status=ok')
    expect(
      normalizeProtocolUrl('voicedesk-dev://auth/callback#access_token=abc', false)
    ).toBe('voicedesk-dev://auth/callback#access_token=abc')
    expect(
      normalizeProtocolUrl('voicedesk://auth/callback#access_token=abc', true)
    ).toBe('voicedesk://auth/callback#access_token=abc')
    expect(
      normalizeProtocolUrl('https://www.voicedesk.studio/callback?code=1', true)
    ).toBe('https://www.voicedesk.studio/callback?code=1')
  })

  it('redacts sensitive query and hash values while keeping error fields', () => {
    expect(redactUrlForLog('voicedesk://auth/callback')).toBe('voicedesk://auth/callback')
    expect(
      redactUrlForLog(
        'voicedesk://auth/callback#access_token=secret1&refresh_token=secret2&expires_in=3600&empty='
      )
    ).toBe(
      'voicedesk://auth/callback#access_token=[REDACTED]&refresh_token=[REDACTED]&expires_in=[REDACTED]&empty='
    )
    expect(
      redactUrlForLog(
        'voicedesk-dev://auth/callback?code=pkce123&error=access_denied&error_code=otp_expired&error_description=User+denied'
      )
    ).toBe(
      'voicedesk-dev://auth/callback?code=[REDACTED]&error=access_denied&error_code=otp_expired&error_description=User+denied'
    )
    expect(redactUrlForLog('voicedesk://auth/callback#rawtoken')).toBe(
      'voicedesk://auth/callback#[REDACTED]'
    )
  })

  it('parses voicedesk:// callbacks and rejects unnormalized voicedesk-dev:// callbacks', () => {
    expect(parseAuthDeepLink('voicedesk://auth/callback#access_token=tok123')).toEqual({
      ok: true,
      kind: 'tokens',
      tokens: {
        accessToken: 'tok123',
        refreshToken: undefined,
        expiresIn: undefined,
        tokenType: undefined
      }
    })
    expect(parseAuthDeepLink('voicedesk-dev://auth/callback#access_token=tok123')).toMatchObject({
      ok: false,
      code: 'UNSUPPORTED_SCHEME'
    })
  })
})
