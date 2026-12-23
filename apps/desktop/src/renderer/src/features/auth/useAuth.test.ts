import { afterEach, expect, it, vi } from 'vitest'
import { useAuth } from './useAuth'

vi.mock('react', () => ({
  useCallback: (callback: unknown) => callback,
  useState: (initial: unknown) => [initial, vi.fn()],
  useEffect: vi.fn()
}))

vi.mock('../../../../shared/supabase-config', () => ({
  supabaseConfig: { url: '', publishableKey: '' }
}))

afterEach(() => { vi.unstubAllGlobals() })

it('rejects Google and email login without Supabase configuration instead of creating a demo session', async () => {
  const setAuthSession = vi.fn()
  vi.stubGlobal('window', { kestrel: { setAuthSession } })
  const auth = useAuth()
  await expect(auth.loginWithGoogle()).rejects.toThrow(/Supabase/)
  await expect(auth.loginWithEmail('tester@example.com')).rejects.toThrow(/Supabase/)
  expect(setAuthSession).not.toHaveBeenCalled()
})
