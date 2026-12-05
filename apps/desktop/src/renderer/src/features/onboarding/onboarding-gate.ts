/**
 * Per-account onboarding gate.
 *
 * Onboarding completion used to be a single device-wide localStorage flag.
 * It is now keyed by user id so a different Google account always starts at
 * screen 1. The old global flag is migrated to the first signed-in user once,
 * then removed so it can never complete another account.
 */

export const LEGACY_ONBOARDING_KEY = 'onboarding_completed'

export interface OnboardingStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function onboardingStorageKey(userId: string): string {
  return `onboarding_completed_${userId}`
}

export function completeOnboarding(
  storage: OnboardingStorage,
  userId: string | null | undefined
): void {
  if (!userId) return
  storage.setItem(onboardingStorageKey(userId), 'true')
}

/**
 * True only when this exact signed-in user has completed onboarding.
 * A missing user id never counts as completed.
 */
export function resolveOnboardingCompleted(
  storage: OnboardingStorage,
  userId: string | null | undefined
): boolean {
  if (!userId) return false

  if (storage.getItem(LEGACY_ONBOARDING_KEY) === 'true') {
    const userKey = onboardingStorageKey(userId)
    if (storage.getItem(userKey) !== 'true') {
      storage.setItem(userKey, 'true')
    }
    storage.removeItem(LEGACY_ONBOARDING_KEY)
  }

  return storage.getItem(onboardingStorageKey(userId)) === 'true'
}
