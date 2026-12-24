import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAuth } from './useAuth'

const mockState = vi.hoisted(() => ({
  supabase: null as {
    auth: {
      signInWithOAuth: ReturnType<typeof vi.fn>
      signInWithOtp: ReturnType<typeof vi.fn>
    }
  } | null
}))

vi.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
  useState: (initial: unknown) => [initial, vi.fn()],
  useEffect: vi.fn()
}))

vi.mock('../../lib/supabase', () => ({
  get supabase() {
    return mockState.supabase
  }
}))

afterEach(() => {
  mockState.supabase = null
  vi.unstubAllGlobals()
})

it('rejects Google and email login without Supabase configuration instead of creating a demo session', async () => {
  const setAuthSession = vi.fn()
  vi.stubGlobal('window', { kestrel: { setAuthSession } })
  const auth = useAuth()
  await expect(auth.loginWithGoogle()).rejects.toThrow(/Supabase/)
  await expect(auth.loginWithEmail('tester@example.com')).rejects.toThrow(/Supabase/)
  expect(setAuthSession).not.toHaveBeenCalled()
})

describe('useAuth redirect URL selection', () => {
  it('uses https://www.voicedesk.studio/callback when runtime state reports production redirect URL', async () => {
    const signInWithOAuth = vi.fn().mockResolvedValue({
      data: { url: 'https://accounts.google.com/o/oauth2/auth' },
      error: null
    })
    const signInWithOtp = vi.fn().mockResolvedValue({ error: null })
    const openOAuthUrl = vi.fn().mockResolvedValue(undefined)
    const getState = vi.fn().mockResolvedValue({
      authRedirectUrl: 'https://www.voicedesk.studio/callback'
    })
    mockState.supabase = { auth: { signInWithOAuth, signInWithOtp } }
    vi.stubGlobal('window', { kestrel: { getState, openOAuthUrl } })

    const auth = useAuth()
    await auth.loginWithGoogle()
    await auth.loginWithEmail('tester@example.com')

    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        redirectTo: 'https://www.voicedesk.studio/callback',
        skipBrowserRedirect: true
      }
    })
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: 'tester@example.com',
      options: {
        emailRedirectTo: 'https://www.voicedesk.studio/callback'
      }
    })
    expect(openOAuthUrl).toHaveBeenCalledWith('https://accounts.google.com/o/oauth2/auth')
  })

  it('uses http://127.0.0.1:8765/callback when runtime state reports dev redirect URL', async () => {
    const signInWithOAuth = vi.fn().mockResolvedValue({
      data: { url: 'https://accounts.google.com/o/oauth2/auth' },
      error: null
    })
    const signInWithOtp = vi.fn().mockResolvedValue({ error: null })
    const openOAuthUrl = vi.fn().mockResolvedValue(undefined)
    const getState = vi.fn().mockResolvedValue({
      authRedirectUrl: 'http://127.0.0.1:8765/callback'
    })
    mockState.supabase = { auth: { signInWithOAuth, signInWithOtp } }
    vi.stubGlobal('window', { kestrel: { getState, openOAuthUrl } })

    const auth = useAuth()
    await auth.loginWithGoogle()
    await auth.loginWithEmail('tester@example.com')

    expect(signInWithOAuth).toHaveBeenCalledWith({
      provider: 'google',
      options: {
        redirectTo: 'http://127.0.0.1:8765/callback',
        skipBrowserRedirect: true
      }
    })
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: 'tester@example.com',
      options: {
        emailRedirectTo: 'http://127.0.0.1:8765/callback'
      }
    })
  })
})
