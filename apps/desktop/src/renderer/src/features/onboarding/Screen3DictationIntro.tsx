import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties, JSX } from 'react'
import { createPortal } from 'react-dom'
import type { KestrelSettings } from '../../../../shared/types'
import { XIcon } from '../../components/dashboard-icons'
import { DashboardButton } from '../../components/ui/DashboardButton'
import { MicIcon } from '../profile/icons'
import { acceleratorToDisplayKeys, sortDisplayKeys } from '../profile/shortcut-keys'
import { DictationDemo } from './DictationDemo'
import { KeyboardKey } from './KeyboardKey'
import { LiquidGlassButton } from './LiquidGlassButton'
import { OnboardingLayout } from './OnboardingLayout'
import { resolveModeHotkeys } from './TroubleshootModal'

export interface Screen3DictationIntroProps {
  onNext: () => void
  onSkip?: () => void
}

export function Screen3DictationIntro({
  onNext,
  onSkip
}: Screen3DictationIntroProps): JSX.Element {
  const [settings, setSettings] = useState<KestrelSettings | null>(
    () => window.kestrel?.getSettingsSync?.() ?? null
  )
  const [isSkipConfirmOpen, setIsSkipConfirmOpen] = useState(false)
  const [isSkipConfirmVisible, setIsSkipConfirmVisible] = useState(false)

  useEffect(() => {
    let active = true

    const syncSettings = window.kestrel?.getSettingsSync?.()
    if (syncSettings) {
      setSettings(syncSettings)
    } else if (window.kestrel?.getSettings) {
      void window.kestrel
        .getSettings()
        .then((loaded) => {
          if (active) setSettings(loaded)
        })
        .catch(() => {})
    }

    const unsubscribe = window.kestrel?.onSettingsChanged?.((updated) => {
      if (active) setSettings(updated)
    })

    return () => {
      active = false
      unsubscribe?.()
    }
  }, [])

  useEffect(() => {
    if (isSkipConfirmOpen) {
      const frameId = requestAnimationFrame(() => setIsSkipConfirmVisible(true))
      return () => cancelAnimationFrame(frameId)
    }
    setIsSkipConfirmVisible(false)
    return undefined
  }, [isSkipConfirmOpen])

  const dictationKeys = useMemo(() => {
    const primaryAccelerator = resolveModeHotkeys(settings, 'dictation')[0]
    return sortDisplayKeys(acceleratorToDisplayKeys(primaryAccelerator))
  }, [settings])

  const handleConfirmSkip = (): void => {
    setIsSkipConfirmOpen(false)
    onSkip?.()
  }

  const renderTriggerKeys = (): JSX.Element[] => {
    const keyList = dictationKeys.length > 0 ? dictationKeys : ['fn']
    return keyList.map((key, idx) => (
      <KeyboardKey
        key={`skip-trigger-${idx}`}
        keyboardKey={key}
        variant="inline"
        isDarkMode={false}
        className="mx-0.5 px-2 py-0.5 align-middle"
      />
    ))
  }

  return (
    <>
      <OnboardingLayout
        leftContent={
          <div className="flex flex-col min-h-[400px] justify-between pt-16 pb-8 w-full max-w-[480px]">
            <div>
              <h1 className="text-3xl mb-4 font-light text-gray-900">Dictation Mode</h1>
              <p className="text-lg text-gray-700">
                VoiceDesk transcribes your words, removing filler words and correcting mistakes.
              </p>
            </div>

            <div className="flex items-center gap-4 mt-6">
              <LiquidGlassButton onClick={onNext}>Continue</LiquidGlassButton>
              {onSkip ? (
                <button
                  type="button"
                  onClick={() => setIsSkipConfirmOpen(true)}
                  className="text-sm font-medium text-gray-500 transition-colors hover:text-gray-900 cursor-pointer"
                >
                  Skip dictation
                </button>
              ) : null}
            </div>
          </div>
        }
        rightContent={
          <div className="flex items-center justify-center w-full h-full py-8">
            <DictationDemo shortcutKeys={dictationKeys} />
          </div>
        }
      />

      {isSkipConfirmOpen && (() => {
        const skipConfirmModal = (
          <div
            className="onboarding-force-light fixed inset-0 z-[100] flex items-center justify-center"
            style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
          >
          <div
            className="absolute inset-0 transition-all duration-300"
            style={{
              backgroundColor: `rgba(0, 0, 0, ${isSkipConfirmVisible ? 0.4 : 0})`
            }}
            onClick={() => setIsSkipConfirmOpen(false)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="skip-dictation-confirm-title"
            className="relative z-[110] mx-4 w-full max-w-[420px] overflow-hidden transition-all duration-300 ease-out"
            style={{
              backgroundColor: '#fafafa',
              border: '1px solid rgba(0, 0, 0, 0.08)',
              borderRadius: '20px',
              boxShadow:
                '0 25px 50px -12px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(255, 255, 255, 0.9)',
              transform: isSkipConfirmVisible
                ? 'scale(1) translateY(0)'
                : 'scale(0.95) translateY(10px)',
              opacity: isSkipConfirmVisible ? 1 : 0
            }}
          >
            <button
              type="button"
              aria-label="Close"
              onClick={() => setIsSkipConfirmOpen(false)}
              className="absolute top-4 right-4 z-10 rounded-xl p-2 text-gray-400 transition-all duration-200 hover:bg-black/5 hover:text-gray-600 cursor-pointer"
            >
              <XIcon size={20} className="h-5 w-5" />
            </button>

            <div
              className="pointer-events-none absolute top-0 left-0 right-0 h-32"
              style={{
                background:
                  'radial-gradient(ellipse 80% 50% at 50% 0%, rgba(18, 111, 246, 0.08), transparent)'
              }}
            />

            <div className="relative p-6">
              <div className="mb-5 flex items-center gap-3">
                <div className="liquid-glass-badge liquid-glass-badge--light">
                  <span className="liquid-glass-badge__icon">
                    <MicIcon size={20} className="h-5 w-5 text-gray-600" />
                  </span>
                </div>
                <div className="flex-1">
                  <h2
                    id="skip-dictation-confirm-title"
                    className="text-lg font-semibold tracking-tight text-gray-900"
                  >
                    Skip dictation setup?
                  </h2>
                  <p className="mt-0.5 text-xs text-gray-500">
                    Just making sure you know the basic gesture before moving on.
                  </p>
                </div>
              </div>

              <div
                className="mb-5 rounded-xl border border-gray-200 bg-white px-3.5 py-3 text-sm text-gray-600"
                style={{
                  boxShadow:
                    '0 1px 2px rgba(0, 0, 0, 0.03), inset 0 1px 0 rgba(255, 255, 255, 0.9)'
                }}
              >
                <p className="leading-relaxed">
                  In any app, click a text field, then hold {renderTriggerKeys()}, speak, and let
                  go. VoiceDesk writes it into the field for you.
                </p>
              </div>

              <div className="flex gap-3 pt-1">
                <DashboardButton
                  onClick={() => setIsSkipConfirmOpen(false)}
                  variant="ghost"
                  isDarkMode={false}
                  className="flex-1 px-4 py-2.5 text-sm"
                >
                  Go back
                </DashboardButton>
                <DashboardButton
                  onClick={handleConfirmSkip}
                  isDarkMode={false}
                  className="flex-1 px-4 py-2.5 text-sm font-semibold"
                >
                  Skip
                </DashboardButton>
              </div>
            </div>
          </div>
          </div>
        )
        return typeof document !== 'undefined' && document.body
          ? createPortal(skipConfirmModal, document.body)
          : skipConfirmModal
      })()}
    </>
  )
}
