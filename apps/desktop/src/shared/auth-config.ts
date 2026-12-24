export const PROD_AUTH_REDIRECT_URL = 'https://www.voicedesk.studio/callback'
export const DEV_AUTH_REDIRECT_URL = 'http://127.0.0.1:8765/callback'

/**
 * Resolve the Supabase OAuth and magic-link redirect URL for the current build.
 * Packaged builds bounce through the hosted callback page; dev and preview runs
 * stay on the local assistant server so they pair with `voicedesk-dev://`.
 */
export function getAuthRedirectUrl(isPackaged: boolean): string {
  return isPackaged ? PROD_AUTH_REDIRECT_URL : DEV_AUTH_REDIRECT_URL
}
