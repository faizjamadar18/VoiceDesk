import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { JSX } from 'react'
import type { KestrelRuntimeState, KestrelSettings } from '../../../../shared/types'
import { Tooltip, TooltipContent, TooltipTrigger } from '../../components/ui/tooltip'
import {
  acceleratorToDisplayKeys,
  detectShortcutPlatform,
  normalizeRawKeyName,
  sortOnboardingTriggerKeys,
  type ShortcutMode
} from '../profile/shortcut-keys'
import {
  acquireShortcutCapture,
  releaseShortcutCapture
} from '../profile/useShortcutEditingStore'
import { KeyboardKey, getKeyDisplayInfo } from './KeyboardKey'
import {
  KeyboardShortcutEditor,
  type ShortcutChangeResult
} from './KeyboardShortcutEditor'
import { LiquidGlassButton } from './LiquidGlassButton'
import { OnboardingLayout } from './OnboardingLayout'
import {
  TroubleshootModal,
  resolveModeHotkeys,
  saveModePrimaryShortcut
} from './TroubleshootModal'

export interface TestTriggerKeyContentProps {
  mode: ShortcutMode
  onNext: () => void
  onSignOut?: () => Promise<void> | void
}

function resolveHookError(state: Partial<KestrelRuntimeState> | null | undefined): string | null {
  if (!state) return null
  if (typeof state.hookError === 'string' && state.hookError.trim().length > 0) {
    return state.hookError
  }
  if (state.hookRunning === false) {
    return 'Global keyboard shortcut hook is unavailable.'
  }
  return null
}

export function TestTriggerKeyContent({
  mode,
  onNext,
  onSignOut
}: TestTriggerKeyContentProps): JSX.Element {
  const platform = useMemo(() => detectShortcutPlatform(), [])
  const [settings, setSettings] = useState<KestrelSettings | null>(
    () => window.kestrel?.getSettingsSync?.() ?? null
  )
  const [hasPressedAllTriggerKeys, setHasPressedAllTriggerKeys] = useState(false)
  const [showIncompleteHint, setShowIncompleteHint] = useState(false)
  const [isTroubleshootModalOpen, setIsTroubleshootModalOpen] = useState(false)
  const [nativeBinaryError, setNativeBinaryError] = useState<string | null>(null)

  const pressedKeysRef = useRef(new Set<string>())

  useEffect(() => {
    acquireShortcutCapture()
    return () => {
      releaseShortcutCapture()
    }
  }, [])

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

    const unsubscribeSettings = window.kestrel?.onSettingsChanged?.((updated) => {
      if (active) setSettings(updated)
    })

    if (window.kestrel?.getState) {
      void window.kestrel
        .getState()
        .then((state) => {
          if (active) setNativeBinaryError(resolveHookError(state))
        })
        .catch(() => {})
    }

    const unsubscribeState = window.kestrel?.onState?.((state) => {
      if (active) setNativeBinaryError(resolveHookError(state))
    })

    return () => {
      active = false
      unsubscribeSettings?.()
      unsubscribeState?.()
    }
  }, [])

  const primaryAccelerator = useMemo(
    () => resolveModeHotkeys(settings, mode)[0],
    [mode, settings]
  )

  const requiredKeys = useMemo(
    () => sortOnboardingTriggerKeys(acceleratorToDisplayKeys(primaryAccelerator)),
    [primaryAccelerator]
  )

  const requiredKeysSignature = requiredKeys.join('|')

  const locationKey = requiredKeys.length === 1 ? requiredKeys[0] : null
  const locationKeyInfo = locationKey ? getKeyDisplayInfo(locationKey, platform) : null
  const showLocationDiagram = Boolean(
    platform === 'darwin' && locationKeyInfo?.side && locationKeyInfo?.isModifier
  )
  const sideLocation = locationKeyInfo?.side === 'left' ? 'left' : 'right'

  const holdSegments = useMemo(() => {
    if (!(showLocationDiagram && locationKey)) return null
    const text = `**Hold** the {key} key on the **${sideLocation}** side of the keyboard.`
    let bold = false
    return text
      .split(/(\{key\}|\*\*)/)
      .filter((token) => token !== '')
      .map((token, index) => {
        if (token === '**') {
          bold = !bold
          return null
        }
        if (token === '{key}') {
          return (
            <span key={index} className="inline-flex items-center align-middle mx-0.5">
              <KeyboardKey
                keyboardKey={locationKey}
                variant="inline"
                isDarkMode={false}
                className="px-3 py-0.5"
              />
            </span>
          )
        }
        return bold ? (
          <strong key={index} className="font-semibold">
            {token}
          </strong>
        ) : (
          <span key={index} className="font-normal">
            {token}
          </span>
        )
      })
  }, [locationKey, showLocationDiagram, sideLocation])

  const instructionTitle = useMemo(() => {
    if (showLocationDiagram) {
      return <>{holdSegments}</>
    }
    return (
      <>
        When pressing{' '}
        {requiredKeys.map((key, index) => (
          <span key={key} className="inline-flex items-center align-middle">
            <KeyboardKey
              keyboardKey={key}
              variant="inline"
              isDarkMode={false}
              className="px-3 py-0.5"
            />
            {index < requiredKeys.length - 1 && <span className="mx-1">+</span>}
          </span>
        ))}{' '}
        {requiredKeys.length > 1
          ? 'at the same time, do the keys light up blue?'
          : 'does the key light up blue?'}
      </>
    )
  }, [holdSegments, requiredKeys, showLocationDiagram])

  const instructionTitleText = useMemo(() => {
    if (showLocationDiagram && locationKeyInfo) {
      return `Hold the ${locationKeyInfo.label} key on the ${sideLocation} side of the keyboard. Does the below icon glow blue?`
    }
    const keyLabels = requiredKeys.join(' + ')
    return requiredKeys.length > 1
      ? `When pressing ${keyLabels} at the same time, do the keys light up blue?`
      : `When pressing ${keyLabels} does the key light up blue?`
  }, [locationKeyInfo, requiredKeys, showLocationDiagram, sideLocation])

  const incompleteHintText = useMemo(() => {
    if (showLocationDiagram && locationKeyInfo) {
      return `Press and hold the ${locationKeyInfo.label} key on the ${sideLocation} side of the keyboard until the icon below lights up blue.`
    }
    const keyLabels = requiredKeys
      .map((key) => getKeyDisplayInfo(key, platform).label)
      .join(' + ')
    if (requiredKeys.length > 1) {
      return `Press ${keyLabels} at the same time until they light up blue.`
    }
    return `Press and hold ${keyLabels} until it lights up blue.`
  }, [locationKeyInfo, platform, requiredKeys, showLocationDiagram, sideLocation])

  const checkAllKeysPressed = useCallback(() => {
    if (requiredKeys.length === 0) return
    const allPressed = requiredKeys.every((key) => pressedKeysRef.current.has(key))
    if (allPressed) {
      setHasPressedAllTriggerKeys(true)
    }
  }, [requiredKeys])

  useEffect(() => {
    if (isTroubleshootModalOpen) {
      pressedKeysRef.current.clear()
      return undefined
    }
    const handleKeyEvent = (event: { type: 'keydown' | 'keyup'; key: string }): void => {
      const normalizedKey = normalizeRawKeyName(event.key)
      if (event.type === 'keydown') {
        pressedKeysRef.current.add(normalizedKey)
        checkAllKeysPressed()
      } else if (event.type === 'keyup') {
        pressedKeysRef.current.delete(normalizedKey)
      }
    }

    const subscribeKeyEvent = typeof window !== 'undefined' ? window.kestrel?.onKeyEvent : undefined
    if (typeof subscribeKeyEvent === 'function') {
      const cleanup = subscribeKeyEvent(handleKeyEvent)
      return () => {
        cleanup?.()
      }
    }

    if (typeof window === 'undefined') return undefined

    const onDomKeyDown = (event: KeyboardEvent): void => {
      handleKeyEvent({ type: 'keydown', key: event.code || event.key })
    }
    const onDomKeyUp = (event: KeyboardEvent): void => {
      handleKeyEvent({ type: 'keyup', key: event.code || event.key })
    }

    window.addEventListener('keydown', onDomKeyDown)
    window.addEventListener('keyup', onDomKeyUp)
    return () => {
      window.removeEventListener('keydown', onDomKeyDown)
      window.removeEventListener('keyup', onDomKeyUp)
    }
  }, [checkAllKeysPressed, isTroubleshootModalOpen])

  useEffect(() => {
    setHasPressedAllTriggerKeys(false)
    setShowIncompleteHint(false)
    pressedKeysRef.current.clear()
  }, [requiredKeysSignature])

  useEffect(() => {
    if (hasPressedAllTriggerKeys) {
      setShowIncompleteHint(false)
    }
  }, [hasPressedAllTriggerKeys])

  useEffect(() => {
    if (!showIncompleteHint) return
    const timer = window.setTimeout(() => {
      setShowIncompleteHint(false)
    }, 4000)
    return () => window.clearTimeout(timer)
  }, [showIncompleteHint])

  const handleShortcutChange = useCallback(
    async (_shortcutId: string, newKeys: string[]): Promise<ShortcutChangeResult> => {
      return saveModePrimaryShortcut(mode, newKeys, settings, setSettings)
    },
    [mode, settings]
  )

  const handleYesClick = (): void => {
    if (hasPressedAllTriggerKeys) {
      onNext()
      return
    }
    setShowIncompleteHint(true)
  }

  return (
    <>
      <OnboardingLayout
        leftContent={
          <div className="flex flex-col min-h-[400px] justify-between pt-16 pb-8 w-full max-w-[480px]">
            <div>
              <h1 className="text-xl mb-4 font-normal text-gray-900 leading-relaxed">
                {instructionTitle}
              </h1>

              {nativeBinaryError && (
                <div className="w-full p-4 mb-2 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800">
                  <p className="font-semibold mb-1">Keyboard shortcuts are unavailable</p>
                  <p className="leading-relaxed">
                    {nativeBinaryError.includes('Visual C++') ? (
                      <>
                        Your system is missing the Microsoft Visual C++ Runtime. Please{' '}
                        <a
                          href="https://aka.ms/vs/17/release/vc_redist.x64.exe"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="underline font-medium text-red-900 hover:text-red-700"
                        >
                          download and install it
                        </a>
                        , then restart VoiceDesk.
                      </>
                    ) : (
                      nativeBinaryError
                    )}
                  </p>
                </div>
              )}

              <div className="flex w-full flex-col gap-5 rounded-[28px] border-[0.75px] border-gray-200 bg-white p-5 shadow-[0_10px_28px_rgba(15,23,42,0.05)]">
                {showLocationDiagram && (
                  <p className="text-base font-medium text-gray-800">
                    Does the below icon glow blue?
                  </p>
                )}

                <div className="flex w-full flex-row items-center justify-center gap-3 rounded-[20px] border border-gray-100 bg-gray-50 p-4">
                  <KeyboardShortcutEditor
                    shortcut={{
                      id: `onboarding-${mode}-trigger`,
                      keys: requiredKeys
                    }}
                    onShortcutChange={handleShortcutChange}
                    keySize={100}
                    showChangeButton={false}
                    editModeTitle="Press a key to add it to the shortcut, press it again to remove it"
                    viewModeTitle={instructionTitleText}
                    hideTitle
                    minHeight={84}
                    editButtonClassName="w-20"
                    className="p-4"
                    useSettingsStyle
                    isDarkMode={false}
                    sortDisplayKeys={sortOnboardingTriggerKeys}
                  />
                </div>

                <div className="flex flex-row items-center justify-end gap-4 w-full">
                  <button
                    type="button"
                    onClick={() => setIsTroubleshootModalOpen(true)}
                    className="text-sm text-gray-600 hover:text-gray-800 cursor-pointer"
                  >
                    No, change key
                  </button>

                  <Tooltip
                    open={showIncompleteHint}
                    onOpenChange={(open) => {
                      if (!open) setShowIncompleteHint(false)
                    }}
                  >
                    <TooltipTrigger asChild>
                      <div className="inline-block" onClick={handleYesClick}>
                        <LiquidGlassButton disabled={!hasPressedAllTriggerKeys}>
                          Yes
                        </LiquidGlassButton>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent
                      side="top"
                      sideOffset={12}
                      className="z-[100] max-w-sm border border-gray-800 bg-gray-900 px-4 py-3 text-sm font-medium leading-relaxed text-white shadow-xl"
                    >
                      <p>{incompleteHintText}</p>
                    </TooltipContent>
                  </Tooltip>
                </div>
              </div>
            </div>
          </div>
        }
      />

      <TroubleshootModal
        isOpen={isTroubleshootModalOpen}
        onClose={() => setIsTroubleshootModalOpen(false)}
        onSignOut={onSignOut}
        mode={mode}
        settings={settings}
        onSettingsUpdated={setSettings}
      />
    </>
  )
}
