import { afterEach, describe, expect, it, vi } from 'vitest'
import { AUTH_ERROR_CODES, refreshSupabaseSession, verifySupabaseUser } from './supabase'

vi.mock('../../shared/supabase-config', () => ({
  supabaseConfig: { url: 'https://project.supabase.co', publishableKey: 'sb_publishable_test' }
}))

describe('verifySupabaseUser', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('loads the signed-in profile from Supabase using the callback bearer token', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({
      id: 'user-1',
      email: 'user@example.com',
      user_metadata: { full_name: 'Test User', avatar_url: 'https://example.com/me.png' }
    }))
    vi.stubGlobal('fetch', request)

    await expect(verifySupabaseUser({ accessToken: 'session-token' })).resolves.toEqual({
      id: 'user-1',
      email: 'user@example.com',
      name: 'Test User',
      avatarUrl: 'https://example.com/me.png'
    })
    expect(request).toHaveBeenCalledWith(
      'https://project.supabase.co/auth/v1/user',
      expect.objectContaining({
        headers: expect.objectContaining({
          apikey: 'sb_publishable_test',
          Authorization: 'Bearer session-token'
        })
      })
    )
  })
})

describe('refreshSupabaseSession', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('posts grant_type=refresh_token and returns refreshed tokens and user', async () => {
    const request = vi.fn().mockResolvedValue(Response.json({
      access_token: 'new-access',
      refresh_token: 'new-refresh',
      expires_in: 3600,
      expires_at: 1800003600,
      token_type: 'bearer',
      user: {
        id: 'user-1',
        email: 'user@example.com',
        user_metadata: { name: 'Updated User', picture: 'https://example.com/pic.png' }
      }
    }))
    vi.stubGlobal('fetch', request)

    await expect(refreshSupabaseSession('old-refresh')).resolves.toEqual({
      ok: true,
      httpStatus: 200,
      tokens: {
        accessToken: 'new-access',
        refreshToken: 'new-refresh',
        expiresIn: 3600,
        expiresAt: 1800003600,
        tokenType: 'bearer'
      },
      user: {
        id: 'user-1',
        email: 'user@example.com',
        name: 'Updated User',
        avatarUrl: 'https://example.com/pic.png'
      }
    })
    expect(request).toHaveBeenCalledWith(
      'https://project.supabase.co/auth/v1/token?grant_type=refresh_token',
      expect.objectContaining({
        method: 'POST',
        headers: expect.objectContaining({
          'Content-Type': 'application/json',
          apikey: 'sb_publishable_test'
        }),
        body: JSON.stringify({ refresh_token: 'old-refresh' })
      })
    )
  })

  it('keeps the previous refresh token and derives expiresAt from expires_in when omitted', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      access_token: 'new-access',
      expires_in: 1800
    })))

    await expect(refreshSupabaseSession('old-refresh')).resolves.toEqual({
      ok: true,
      httpStatus: 200,
      tokens: {
        accessToken: 'new-access',
        refreshToken: 'old-refresh',
        expiresIn: 1800,
        expiresAt: Math.floor(Date.parse('2026-01-01T00:00:00.000Z') / 1000) + 1800,
        tokenType: 'bearer'
      }
    })
  })

  it.each([400, 401, 403, 404])('classifies HTTP %i as a definitive refresh failure', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error_code: 'refresh_token_already_used' }), { status })
    ))

    await expect(refreshSupabaseSession('bad-refresh')).resolves.toMatchObject({
      ok: false,
      definitive: true,
      httpStatus: status,
      authErrorCode: 'refresh_token_already_used'
    })
  })

  it.each(AUTH_ERROR_CODES)('classifies Supabase error code %s as definitive even on HTTP 422', async (code) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ code }), { status: 422 })
    ))

    await expect(refreshSupabaseSession('bad-refresh')).resolves.toMatchObject({
      ok: false,
      definitive: true,
      httpStatus: 422,
      authErrorCode: code
    })
  })

  it.each([429, 500, 502, 503])('classifies HTTP %i without auth error code as transient', async (status) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ message: 'temporary outage' }), { status })
    ))

    await expect(refreshSupabaseSession('good-refresh')).resolves.toMatchObject({
      ok: false,
      definitive: false,
      httpStatus: status
    })
  })

  it('classifies network errors and invalid success payloads as transient', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network down')))
    await expect(refreshSupabaseSession('good-refresh')).resolves.toMatchObject({
      ok: false,
      definitive: false
    })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not-json', { status: 200 })))
    await expect(refreshSupabaseSession('good-refresh')).resolves.toMatchObject({
      ok: false,
      definitive: false
    })

    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({ token_type: 'bearer' })))
    await expect(refreshSupabaseSession('good-refresh')).resolves.toMatchObject({
      ok: false,
      definitive: false,
      httpStatus: 200
    })
  })

  it('classifies empty refresh token as definitive without making a network call', async () => {
    const request = vi.fn()
    vi.stubGlobal('fetch', request)

    await expect(refreshSupabaseSession('')).resolves.toMatchObject({
      ok: false,
      definitive: true
    })
    expect(request).not.toHaveBeenCalled()
  })
})
