import { describe, expect, it } from 'vitest'
import {
  LEGACY_ONBOARDING_KEY,
  completeOnboarding,
  resolveOnboardingCompleted
} from './onboarding-gate'

class MemoryStorage {
  private readonly values = new Map<string, string>()

  getItem(key: string): string | null {
    return this.values.get(key) ?? null
  }

  setItem(key: string, value: string): void {
    this.values.set(key, value)
  }

  removeItem(key: string): void {
    this.values.delete(key)
  }
}

describe('onboarding gate', () => {
  it('skips onboarding for a user who already completed it', () => {
    const storage = new MemoryStorage()
    completeOnboarding(storage, 'user-a')

    expect(resolveOnboardingCompleted(storage, 'user-a')).toBe(true)
  })

  it('returns false for a different or new user', () => {
    const storage = new MemoryStorage()
    completeOnboarding(storage, 'user-a')

    expect(resolveOnboardingCompleted(storage, 'user-b')).toBe(false)
    expect(resolveOnboardingCompleted(storage, 'brand-new-user')).toBe(false)
  })

  it('never counts an undefined user id as completed', () => {
    const storage = new MemoryStorage()
    storage.setItem(LEGACY_ONBOARDING_KEY, 'true')

    expect(resolveOnboardingCompleted(storage, undefined)).toBe(false)
    expect(resolveOnboardingCompleted(storage, '')).toBe(false)
  })

  it('migrates the legacy global flag to the first signed-in user only', () => {
    const storage = new MemoryStorage()
    storage.setItem(LEGACY_ONBOARDING_KEY, 'true')

    expect(resolveOnboardingCompleted(storage, 'first-user')).toBe(true)
    expect(storage.getItem(LEGACY_ONBOARDING_KEY)).toBeNull()

    expect(resolveOnboardingCompleted(storage, 'second-user')).toBe(false)
  })

  it('leaves the legacy global flag out of the decision once per-user flags exist', () => {
    const storage = new MemoryStorage()
    completeOnboarding(storage, 'user-a')
    storage.setItem(LEGACY_ONBOARDING_KEY, 'true')

    expect(resolveOnboardingCompleted(storage, 'first-user')).toBe(true)
    expect(resolveOnboardingCompleted(storage, 'second-user')).toBe(false)
    expect(storage.getItem(LEGACY_ONBOARDING_KEY)).toBeNull()
  })
})
