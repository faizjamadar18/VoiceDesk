import type { DatabaseSync } from 'node:sqlite'
import type { DeleteAccountResult } from '../../shared/types'
import type { AuthService } from '../auth/auth-service'
import { deleteLocalData } from './delete-local-data'

export interface DeleteAccountDeps {
  userId: string
  auth: Pick<AuthService, 'getState' | 'signOut'>
  supabase: { url: string; publishableKey: string }
  /** Cleanup for the account being deleted, before removing its local SQLite rows. */
  beforeLocalDelete?: () => Promise<void> | void
  /** Test seam; production callers leave it unset. */
  db?: DatabaseSync
  fetch?: typeof fetch
}

export async function deleteAccount(deps: DeleteAccountDeps): Promise<DeleteAccountResult> {
  const session = deps.auth.getState()
  if (
    session.status !== 'authenticated' ||
    session.user.id !== deps.userId ||
    !session.tokens.accessToken
  ) {
    return { ok: false, error: 'Sign in again before deleting your account.' }
  }
  const baseUrl = deps.supabase.url.trim().replace(/\/+$/, '')
  const key = deps.supabase.publishableKey.trim()
  if (!baseUrl || !key) {
    return { ok: false, error: 'Supabase is not configured. Your account was not deleted.' }
  }
  const fetchImpl = deps.fetch ?? fetch

  let response: Response
  try {
    response = await fetchImpl(`${baseUrl}/functions/v1/delete-account`, {
      method: 'DELETE',
      redirect: 'error',
      headers: {
        apikey: key,
        Authorization: `Bearer ${session.tokens.accessToken}`,
        'x-user-id': deps.userId
      }
    })
  } catch {
    return { ok: false, error: 'Could not confirm account deletion. Your local data was kept.' }
  }

  if (response.status === 401) {
    return { ok: false, error: 'Sign in again before deleting your account.' }
  }
  // A 404 can mean the Edge Function was never deployed.
  if (response.status !== 204) {
    return {
      ok: false,
      error: `Could not confirm account deletion (${response.status}). Your local data was kept.`
    }
  }

  // Each await may give another account time to sign in on this PC.
  const isCurrentAccount = (): boolean => {
    const current = deps.auth.getState()
    return current.status === 'authenticated' && current.user.id === deps.userId
  }
  let cleanupFailed = false
  try {
    if (isCurrentAccount()) await deps.beforeLocalDelete?.()
    deleteLocalData(deps.userId, deps.db)
  } catch {
    cleanupFailed = true
  }

  if (isCurrentAccount()) {
    try {
      await deps.auth.signOut()
    } catch {
      return { ok: false, error: 'Your account was deleted, but this PC could not sign out.' }
    }
  }

  if (cleanupFailed) {
    return { ok: false, error: 'Your account was deleted, but some data remains on this PC.' }
  }
  return { ok: true }
}
