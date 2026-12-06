import { useEffect, useState } from 'react'
import type { JSX } from 'react'
import type { SystemPermissionSnapshot } from '../../../../shared/types'
import { OnboardingLayout } from './OnboardingLayout'
import { PermissionCard } from './PermissionCard'
import { LiquidGlassButton } from './LiquidGlassButton'
import screenPermissionVideo from '../../assets/screenPermission.webm'

export interface Screen1PermissionsProps {
  onNext: () => void
  screenPermissionGranted: boolean
  onGrantScreenPermission: () => void
}

export function Screen1Permissions({
  onNext,
  screenPermissionGranted,
  onGrantScreenPermission
}: Screen1PermissionsProps): JSX.Element {
  const [status, setStatus] = useState<SystemPermissionSnapshot | null>(null)
  const [checkingMicrophone, setCheckingMicrophone] = useState(false)
  const [checkingAccessibility, setCheckingAccessibility] = useState(false)
  const [checkingScreen, setCheckingScreen] = useState(false)
  const [errorMessage, setErrorMessage] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false

    const readStatus = async (): Promise<void> => {
      const read = window.kestrel?.getSystemPermissions
      if (typeof read !== 'function') return
      try {
        const next = await read()
        if (cancelled) return
        setStatus(next)
        if (next.screen === 'granted') {
          onGrantScreenPermission()
        }
      } catch (error) {
        console.warn('Failed to read system permissions:', error)
      }
    }

    void readStatus()
    const interval = window.setInterval(() => {
      void readStatus()
    }, 2000)
    const handleFocus = (): void => {
      void readStatus()
    }
    window.addEventListener('focus', handleFocus)

    return () => {
      cancelled = true
      window.clearInterval(interval)
      window.removeEventListener('focus', handleFocus)
    }
  }, [onGrantScreenPermission])

  const microphoneGranted = status ? status.microphone === 'granted' : true
  const accessibilityGranted = status ? status.accessibility === 'granted' : true
  const screenGranted = screenPermissionGranted || status?.screen === 'granted'
  const allGranted = microphoneGranted && accessibilityGranted && screenGranted

  const requestPermission = async (
    kind: 'microphone' | 'accessibility' | 'screen'
  ): Promise<void> => {
    const api = window.kestrel
    const request =
      kind === 'microphone'
        ? api?.requestMicrophonePermission
        : kind === 'accessibility'
          ? api?.requestAccessibilityPermission
          : api?.requestScreenPermission

    if (typeof request !== 'function') {
      if (kind === 'screen') onGrantScreenPermission()
      return
    }

    const setChecking =
      kind === 'microphone'
        ? setCheckingMicrophone
        : kind === 'accessibility'
          ? setCheckingAccessibility
          : setCheckingScreen
    setChecking(true)
    setErrorMessage(null)
    try {
      const result = await request()
      setStatus(result.status)
      if (kind === 'screen' && result.granted) {
        onGrantScreenPermission()
      }
      if (!result.granted && result.message) {
        setErrorMessage(result.message)
      }
    } catch (error) {
      setErrorMessage(
        error instanceof Error ? error.message : 'Could not check permission.'
      )
    } finally {
      setChecking(false)
    }
  }

  return (
    <OnboardingLayout
      leftContent={
        <div className="flex min-h-[400px] w-full max-w-[600px] flex-col pt-16 pb-8">
          <div>
            <h1 className="text-2xl font-normal text-gray-900 tracking-tight">
              Enable core features
            </h1>
            <div className="mt-8 flex flex-col gap-3">
              {/* 1. Microphone */}
              <PermissionCard
                isGranted={microphoneGranted}
                grantedTitle="Microphone permission granted."
                pendingTitle="Allow VoiceDesk to use your microphone."
                grantedDescription="Your speech will be transcribed."
                pendingDescription="Let VoiceDesk transcribe your speech. Only active during dictation."
                isExpanded={!microphoneGranted}
              >
                <LiquidGlassButton
                  onClick={() => void requestPermission('microphone')}
                  disabled={checkingMicrophone}
                >
                  {checkingMicrophone ? 'Checking...' : 'Allow'}
                </LiquidGlassButton>
              </PermissionCard>

              {/* 2. Accessibility */}
              <PermissionCard
                isGranted={accessibilityGranted}
                grantedTitle="Accessibility permission granted."
                pendingTitle="Allow VoiceDesk to insert spoken words."
                grantedDescription="VoiceDesk can insert and edit text."
                pendingDescription="Let VoiceDesk type your spoken words in the textbox."
                isExpanded={!accessibilityGranted}
              >
                <LiquidGlassButton
                  onClick={() => void requestPermission('accessibility')}
                  disabled={checkingAccessibility}
                >
                  {checkingAccessibility ? 'Checking...' : 'Allow'}
                </LiquidGlassButton>
              </PermissionCard>

              {/* 3. Screen Recording */}
              <PermissionCard
                isGranted={screenGranted}
                grantedTitle="Screen permission granted."
                pendingTitle="Allow VoiceDesk to see your screen."
                grantedDescription="Agent Mode can answer questions about your screen."
                pendingDescription="Only when you ask Agent Mode for help. Screenshots are never stored or shared."
                isExpanded={!screenGranted}
              >
                <div className="flex flex-col items-start gap-2">
                  <LiquidGlassButton
                    onClick={() => void requestPermission('screen')}
                    disabled={checkingScreen || screenGranted}
                  >
                    {checkingScreen ? 'Checking...' : 'Allow'}
                  </LiquidGlassButton>
                </div>
              </PermissionCard>
            </div>

            {errorMessage && (
              <p className="mt-3 text-xs text-red-600" role="alert">
                {errorMessage}
              </p>
            )}
          </div>

          <div className="mt-8 flex flex-col items-start gap-3">
            <div
              style={{
                opacity: allGranted ? 1 : 0,
                pointerEvents: allGranted ? 'auto' : 'none',
                transition: 'opacity 0.3s ease-in-out'
              }}
            >
              <LiquidGlassButton onClick={onNext} disabled={!allGranted}>
                Continue
              </LiquidGlassButton>
            </div>
          </div>
        </div>
      }
      rightContent={
        <div className="w-full max-w-[500px] h-[400px] rounded-2xl flex items-center justify-center overflow-hidden">
          <video
            src={screenPermissionVideo}
            autoPlay
            loop
            muted
            playsInline
            className="max-h-full max-w-full object-contain rounded-2xl shadow-lg"
          />
        </div>
      }
    />
  )
}
