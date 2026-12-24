import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties, JSX } from 'react'
import type { OnboardingStep, OnboardingFlowProps } from './types'
import { OnboardingProgress } from './OnboardingProgress'
import { Screen1Permissions } from './Screen1Permissions'
import { Screen2LocalModel } from './Screen2LocalModel'
import { Screen2AgentKeyTester } from './Screen2AgentKeyTester'
import { Screen3DictationIntro } from './Screen3DictationIntro'
import { Screen4DictationKeyTester } from './Screen4DictationKeyTester'
import { useDocumentThemeOverride } from '../../context/ThemeContext'
import { useAuth } from '../auth/useAuth'
import { completeOnboarding } from './onboarding-gate'

function clampOnboardingStep(step: unknown): OnboardingStep {
  if (typeof step !== 'number' || !Number.isFinite(step)) {
    return 1
  }
  const rounded = Math.floor(step)
  if (rounded <= 1) return 1
  if (rounded >= 5) return 5
  return rounded as OnboardingStep
}

export function OnboardingFlow({ onComplete }: OnboardingFlowProps): JSX.Element {
  useDocumentThemeOverride('light')
  const [currentStep, setCurrentStep] = useState<OnboardingStep>(() =>
    clampOnboardingStep(window.kestrel?.getSettingsSync?.()?.onboardingStep)
  )
  const [screenPermissionGranted, setScreenPermissionGranted] = useState(false)
  const modelBackHandlerRef = useRef<(() => boolean) | null>(null)
  const hasUserNavigatedRef = useRef(false)
  const waitingForHistorySpotlightRef = useRef(false)
  const spotlightEndedUnsubscribeRef = useRef<(() => void) | null>(null)
  const { signOut, user } = useAuth()

  useEffect(() => {
    return () => {
      waitingForHistorySpotlightRef.current = false
      spotlightEndedUnsubscribeRef.current?.()
      spotlightEndedUnsubscribeRef.current = null
    }
  }, [])

  useEffect(() => {
    const syncStep = window.kestrel?.getSettingsSync?.()?.onboardingStep
    if (typeof syncStep === 'number') {
      return
    }
    const getSettings = window.kestrel?.getSettings
    if (typeof getSettings !== 'function') return

    let active = true
    void Promise.resolve(getSettings())
      .then((settings) => {
        if (!active || hasUserNavigatedRef.current) return
        if (typeof settings?.onboardingStep === 'number') {
          setCurrentStep(clampOnboardingStep(settings.onboardingStep))
        }
      })
      .catch(() => {})

    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (currentStep !== 3) return
    try {
      void Promise.resolve(window.kestrel?.prepareHistorySpotlight?.()).catch(() => {})
    } catch {
      // ignore missing IPC in tests
    }
  }, [currentStep])

  const handleGrantScreenPermission = useCallback(() => {
    setScreenPermissionGranted(true)
  }, [])

  const goToStep = useCallback((nextStep: OnboardingStep): void => {
    hasUserNavigatedRef.current = true
    setCurrentStep(nextStep)
    try {
      void window.kestrel?.saveSettings?.({ onboardingStep: nextStep })
    } catch {
      // ignore missing IPC in tests
    }
  }, [])

  const handleAgentKeyNext = useCallback((): void => {
    if (waitingForHistorySpotlightRef.current) return
    const startHistorySpotlight = window.kestrel?.startHistorySpotlight
    const onSpotlightEnded = window.kestrel?.onSpotlightEnded
    if (!startHistorySpotlight || !onSpotlightEnded) {
      goToStep(4)
      return
    }

    waitingForHistorySpotlightRef.current = true
    let settled = false

    const finishWait = (): void => {
      if (settled || !waitingForHistorySpotlightRef.current) return
      settled = true
      waitingForHistorySpotlightRef.current = false
      const unsubscribe = spotlightEndedUnsubscribeRef.current
      spotlightEndedUnsubscribeRef.current = null
      unsubscribe?.()
      goToStep(4)
    }

    const unsubscribe = onSpotlightEnded((payload) => {
      if (payload?.reason === 'finished' || payload?.reason === 'dismissed') {
        finishWait()
      }
    })
    spotlightEndedUnsubscribeRef.current = unsubscribe

    try {
      void Promise.resolve(startHistorySpotlight())
        .then((started) => {
          if (started === false) {
            finishWait()
          }
        })
        .catch(() => {
          finishWait()
        })
    } catch {
      finishWait()
    }
  }, [goToStep])

  // Calculate progress
  // Step 1: 15% before screen permission, 25% after
  // Step 2: 40% local AI model
  // Step 3: 60% agent key tester
  // Step 4: 80% dictation intro
  // Step 5: 100% dictation key tester
  let progress = 15
  if (currentStep === 1) {
    progress = screenPermissionGranted ? 25 : 15
  } else if (currentStep === 2) {
    progress = 40
  } else if (currentStep === 3) {
    progress = 60
  } else if (currentStep === 4) {
    progress = 80
  } else if (currentStep === 5) {
    progress = 100
  }

  const handleBack = (): void => {
    if (currentStep === 2 && modelBackHandlerRef.current?.()) {
      return
    }
    if (currentStep > 1) {
      goToStep((currentStep - 1) as OnboardingStep)
    }
  }

  const handleSkipDictation = (): void => {
    try {
      void window.kestrel?.saveSettings?.({
        skippedDictation: true,
        onboardingCompleted: true
      })
    } catch {
      // ignore missing IPC in tests
    }
    try {
      completeOnboarding(localStorage, user?.id)
    } catch (e) {
      console.warn('Failed to save onboarding completion to localStorage', e)
    }
    onComplete()
  }

  const handleFinishOnboarding = (): void => {
    try {
      void window.kestrel?.saveSettings?.({
        onboardingCompleted: true
      })
    } catch {
      // ignore missing IPC in tests
    }
    try {
      completeOnboarding(localStorage, user?.id)
    } catch (e) {
      console.warn('Failed to save onboarding completion to localStorage', e)
    }
    onComplete()
  }

  return (
    <main className="w-full h-full relative overflow-clip bg-[var(--vowen-page)] app-window-root onboarding-force-light text-neutral-900 select-none">
      {/* Top drag strip */}
      <div
        className="fixed top-0 left-0 right-0 h-10 z-40 pointer-events-auto"
        style={{ WebkitAppRegion: 'drag' } as CSSProperties}
      />

      {/* Top progress bar */}
      <OnboardingProgress progress={progress} topOffset={4} />

      {/* Main step content */}
      <div className="w-full h-full">
        {currentStep === 1 && (
          <Screen1Permissions
            onNext={() => goToStep(2)}
            screenPermissionGranted={screenPermissionGranted}
            onGrantScreenPermission={handleGrantScreenPermission}
          />
        )}

        {currentStep === 2 && (
          <Screen2LocalModel
            onNext={() => goToStep(3)}
            backHandlerRef={modelBackHandlerRef}
          />
        )}

        {currentStep === 3 && (
          <Screen2AgentKeyTester
            onNext={handleAgentKeyNext}
            onSignOut={signOut}
          />
        )}

        {currentStep === 4 && (
          <Screen3DictationIntro
            onNext={() => goToStep(5)}
            onSkip={handleSkipDictation}
          />
        )}

        {currentStep === 5 && (
          <Screen4DictationKeyTester
            onComplete={handleFinishOnboarding}
            onSignOut={signOut}
          />
        )}
      </div>

      {/* Bottom-left Back button (visible on steps 2–5) */}
      {currentStep > 1 && (
        <button
          type="button"
          onClick={handleBack}
          aria-label="Back"
          className="onboarding-back-button onboarding-navigation-back-button fixed bottom-6 left-6 z-[70]"
          style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
        >
          Back
        </button>
      )}
    </main>
  )
}
