import { afterEach, describe, expect, it, vi } from 'vitest'
import { verifySupabaseUser } from './supabase'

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
