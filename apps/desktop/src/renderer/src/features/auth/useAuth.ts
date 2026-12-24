import { useCallback, useEffect, useState } from 'react'
import { getAuthRedirectUrl } from '../../../../shared/auth-config'
import type { AuthState, AuthUser } from '../../../../shared/types'
import { supabase } from '../../lib/supabase'

async function resolveAuthRedirectUrl(): Promise<string> {
  if (window.kestrel?.getState) {
    const state = await window.kestrel.getState()
    if (state?.authRedirectUrl) {
      return state.authRedirectUrl
    }
  }
  return getAuthRedirectUrl(Boolean(import.meta.env.PROD))
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase sign-in is not configured for this build.')
  return supabase
}

export function useAuth(): {
  authState: AuthState
  user: AuthUser | null
  isAuthenticated: boolean
  isLoading: boolean
  loginWithGoogle: () => Promise<void>
  loginWithEmail: (email: string) => Promise<void>
  signOut: () => Promise<void>
} {
  const [authState, setAuthState] = useState<AuthState>({ status: 'unauthenticated' })
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let mounted = true

    if (window.kestrel?.getAuthState) {
      window.kestrel
        .getAuthState()
        .then((state) => {
          if (mounted) {
            setAuthState(state)
            setIsLoading(false)
          }
        })
        .catch((err) => {
          console.error('[useAuth] failed to get initial auth state:', err)
          if (mounted) setIsLoading(false)
        })
    } else {
      setIsLoading(false)
    }

    const unsubscribe = window.kestrel?.onAuthStateChanged?.((state) => {
      if (mounted) {
        setAuthState(state)
        setIsLoading(false)
      }
    })

    return () => {
      mounted = false
      unsubscribe?.()
    }
  }, [])

  const user = authState.status === 'authenticated' ? authState.user : null
  const isAuthenticated = authState.status === 'authenticated'

  const loginWithGoogle = useCallback(async () => {
    const client = requireSupabase()
    const redirectTo = await resolveAuthRedirectUrl()
    const { data, error } = await client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo, skipBrowserRedirect: true }
    })
    if (error) throw error
    if (!data.url) throw new Error('Supabase did not return a Google sign-in URL.')
    await window.kestrel.openOAuthUrl(data.url)
  }, [])

  const loginWithEmail = useCallback(async (email: string) => {
    const client = requireSupabase()
    const redirectTo = await resolveAuthRedirectUrl()
    const { error } = await client.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: redirectTo }
    })
    if (error) throw error
  }, [])

  const signOut = useCallback(async () => {
    await window.kestrel?.signOut()
  }, [])

  return {
    authState,
    user,
    isAuthenticated,
    isLoading,
    loginWithGoogle,
    loginWithEmail,
    signOut
  }
}

