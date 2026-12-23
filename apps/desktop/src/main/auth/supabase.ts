import type { User } from '@supabase/supabase-js'
import { supabaseConfig } from '../../shared/supabase-config'
import type { AuthTokens, AuthUser } from './auth-service'

/** Use Supabase Auth's verified identity rather than claims supplied by the callback. */
export async function verifySupabaseUser(tokens: AuthTokens): Promise<AuthUser> {
  const { url, publishableKey } = supabaseConfig
  if (!url || !publishableKey) throw new Error('Supabase sign-in is not configured.')

  const response = await fetch(`${url}/auth/v1/user`, {
    headers: { apikey: publishableKey, Authorization: `Bearer ${tokens.accessToken}` },
    signal: AbortSignal.timeout(15_000)
  })
  if (!response.ok) throw new Error('Could not verify your Supabase session. Please sign in again.')

  const user = (await response.json()) as Partial<User> | null
  if (typeof user?.id !== 'string' || !user.id || typeof user.email !== 'string' || !user.email) {
    throw new Error('Supabase did not return a complete user profile.')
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
