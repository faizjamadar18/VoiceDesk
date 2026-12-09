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

export function OnboardingFlow({ onComplete }: OnboardingFlowProps): JSX.Element {
  useDocumentThemeOverride('light')
  const [currentStep, setCurrentStep] = useState<OnboardingStep>(1)
  const [screenPermissionGranted, setScreenPermissionGranted] = useState(false)
  const modelBackHandlerRef = useRef<(() => boolean) | null>(null)
  const { signOut, user } = useAuth()
  const handleGrantScreenPermission = useCallback(() => {
    setScreenPermissionGranted(true)
  }, [])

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
      setCurrentStep((prev) => (prev - 1) as OnboardingStep)
    }
  }

  const handleFinishOnboarding = (): void => {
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
        style={{ WebkitAppRegion: 'drag' } as React.CSSProperties}
      />

      {/* Top progress bar */}
      <OnboardingProgress progress={progress} topOffset={4} />

      {/* Main step content */}
      <div className="w-full h-full">
        {currentStep === 1 && (
          <Screen1Permissions
            onNext={() => setCurrentStep(2)}
            screenPermissionGranted={screenPermissionGranted}
            onGrantScreenPermission={handleGrantScreenPermission}
          />
        )}

        {currentStep === 2 && (
          <Screen2LocalModel
            onNext={() => setCurrentStep(3)}
            backHandlerRef={modelBackHandlerRef}
          />
        )}

        {currentStep === 3 && (
          <Screen2AgentKeyTester
            onNext={() => setCurrentStep(4)}
            onSignOut={signOut}
          />
        )}

        {currentStep === 4 && (
          <Screen3DictationIntro
            onNext={() => setCurrentStep(5)}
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
          className="fixed bottom-6 left-6 z-[70] cursor-pointer bg-transparent p-0 text-[10px] font-medium text-gray-500 transition-colors hover:text-gray-900"
        >
          Back
        </button>
      )}
    </main>
  )
}
