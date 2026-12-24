import type { DatabaseSync } from 'node:sqlite'
import type { DeleteAccountResult } from '../../shared/types'
import type { AuthService } from '../auth/auth-service'
import { deleteLocalData } from './delete-local-data'

const SIGN_IN_AGAIN_ERROR = 'Sign in again before deleting your account.'
const COULD_NOT_CONFIRM_ERROR = 'Could not confirm account deletion. Your local data was kept.'

export interface DeleteAccountDeps {
  userId: string
  auth: Pick<AuthService, 'getState' | 'signOut'> &
    Partial<Pick<AuthService, 'refreshSession'>>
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
    return { ok: false, error: SIGN_IN_AGAIN_ERROR }
  }
  const baseUrl = deps.supabase.url.trim().replace(/\/+$/, '')
  const key = deps.supabase.publishableKey.trim()
  if (!baseUrl || !key) {
    return { ok: false, error: 'Supabase is not configured. Your account was not deleted.' }
  }
  const fetchImpl = deps.fetch ?? fetch

  // Each await may give another account time to sign in on this PC.
  const isCurrentAccount = (): boolean => {
    const current = deps.auth.getState()
    return current.status === 'authenticated' && current.user.id === deps.userId
  }

  const refreshActiveToken = async (): Promise<
    { ok: true; accessToken: string } | { ok: false; error: string }
  > => {
    if (!deps.auth.refreshSession) {
      return { ok: false, error: SIGN_IN_AGAIN_ERROR }
    }
    let refreshed: Awaited<ReturnType<AuthService['refreshSession']>>
    try {
      refreshed = await deps.auth.refreshSession()
    } catch {
      return { ok: false, error: COULD_NOT_CONFIRM_ERROR }
    }
    if (!refreshed.ok) {
      return {
        ok: false,
        error: refreshed.definitive ? SIGN_IN_AGAIN_ERROR : COULD_NOT_CONFIRM_ERROR
      }
    }
    const current = deps.auth.getState()
    if (current.status !== 'authenticated' || current.user.id !== deps.userId) {
      return { ok: false, error: SIGN_IN_AGAIN_ERROR }
    }
    const accessToken = refreshed.tokens?.accessToken || current.tokens.accessToken
    if (!accessToken) {
      return { ok: false, error: SIGN_IN_AGAIN_ERROR }
    }
    return { ok: true, accessToken }
  }

  let accessToken = session.tokens.accessToken
  if (deps.auth.refreshSession) {
    const preRefresh = await refreshActiveToken()
    if (!preRefresh.ok) {
      return { ok: false, error: preRefresh.error }
    }
    accessToken = preRefresh.accessToken
  }

  const sendDeleteRequest = (token: string): Promise<Response> =>
    fetchImpl(`${baseUrl}/functions/v1/delete-account`, {
      method: 'DELETE',
      redirect: 'error',
      headers: {
        apikey: key,
        Authorization: `Bearer ${token}`,
        'x-user-id': deps.userId
      }
    })

  let response: Response
  try {
    response = await sendDeleteRequest(accessToken)
  } catch {
    return { ok: false, error: COULD_NOT_CONFIRM_ERROR }
  }

  if (response.status === 401 && deps.auth.refreshSession) {
    await response.arrayBuffer().catch(() => undefined)
    if (!isCurrentAccount()) {
      return { ok: false, error: SIGN_IN_AGAIN_ERROR }
    }
    const retriedRefresh = await refreshActiveToken()
    if (!retriedRefresh.ok) {
      return { ok: false, error: retriedRefresh.error }
    }
    try {
      response = await sendDeleteRequest(retriedRefresh.accessToken)
    } catch {
      return { ok: false, error: COULD_NOT_CONFIRM_ERROR }
    }
  }

  if (response.status === 401) {
    return { ok: false, error: SIGN_IN_AGAIN_ERROR }
  }
  // A 404 can mean the Edge Function was never deployed.
  if (response.status !== 204) {
    return {
      ok: false,
      error: `Could not confirm account deletion (${response.status}). Your local data was kept.`
    }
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
