import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { UpdateButton } from '../../components/UpdateButton'
import type { JSX } from 'react'
import {
  DEFAULT_DICTATION_HOTKEY,
  DEFAULT_HOTKEY,
  type KestrelSettings
} from '../../../../shared/types'
import { ChevronRightIcon, MessageCircleIcon } from '../../components/dashboard-icons'
import { useToast } from '../../components/Toast'
import { Dialog, DialogContent, DialogTitle } from '../../components/ui/dialog'
import {
  acceleratorToDisplayKeys,
  detectShortcutPlatform,
  ipcErrorMessage,
  sortOnboardingTriggerKeys,
  validateShortcutKeys,
  type ShortcutMode
} from '../profile/shortcut-keys'
import {
  KeyboardShortcutEditor,
  type ShortcutChangeResult
} from './KeyboardShortcutEditor'

const SUPPORT_EMAIL = 'faizjamadar18@gmail.com'
const SUPPORT_SUBJECT = 'VoiceDesk Support Request'
const SUPPORT_GMAIL_URL = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(SUPPORT_EMAIL)}&su=${encodeURIComponent(SUPPORT_SUBJECT)}`

export function resolveModeHotkeys(
  settings: KestrelSettings | null | undefined,
  mode: ShortcutMode
): string[] {
  if (mode === 'agent') {
    const list = settings?.agentHotkeys?.filter((v) => v.trim().length > 0)
    if (list && list.length > 0) return list
    return [settings?.hotkey?.trim() ? settings.hotkey : DEFAULT_HOTKEY]
  }
  const list = settings?.dictationHotkeys?.filter((v) => v.trim().length > 0)
  if (list && list.length > 0) return list
  return [settings?.dictationHotkey?.trim() ? settings.dictationHotkey : DEFAULT_DICTATION_HOTKEY]
}

export async function saveModePrimaryShortcut(
  mode: ShortcutMode,
  newKeys: string[],
  currentSettings: KestrelSettings | null | undefined,
  onSettingsUpdated?: (settings: KestrelSettings) => void
): Promise<ShortcutChangeResult> {
  let latestSettings = currentSettings
  if (!latestSettings) {
    latestSettings = window.kestrel?.getSettingsSync?.() ?? undefined
    if (!latestSettings && window.kestrel?.getSettings) {
      latestSettings = await window.kestrel.getSettings().catch(() => undefined)
    }
  }

  const sameModeHotkeys = resolveModeHotkeys(latestSettings, mode)
  const otherModeHotkeys = resolveModeHotkeys(
    latestSettings,
    mode === 'agent' ? 'dictation' : 'agent'
  )
  const platform = detectShortcutPlatform()

  const validation = validateShortcutKeys(newKeys, {
    mode,
    sameModeHotkeys,
    otherModeHotkeys,
    handsFreeHotkey: latestSettings?.handsFreeHotkey,
    editingIndex: 0,
    platform
  })

  if (!validation.ok) {
    return { success: false, errorMessage: validation.error }
  }

  const updatedModeHotkeys = [validation.accelerator, ...sameModeHotkeys.slice(1)]
  const patch: Partial<KestrelSettings> =
    mode === 'agent'
      ? { hotkey: validation.accelerator, agentHotkeys: updatedModeHotkeys }
      : { dictationHotkey: validation.accelerator, dictationHotkeys: updatedModeHotkeys }

  if (!window.kestrel?.saveSettings) {
    return { success: true }
  }

  try {
    const result = await window.kestrel.saveSettings(patch)
    if (result?.settings) {
      onSettingsUpdated?.(result.settings)
    }
    return { success: true }
  } catch (saveError) {
    return { success: false, errorMessage: ipcErrorMessage(saveError) }
  }
}

export interface TroubleshootModalProps {
  isOpen: boolean
  onClose: () => void
  onSignOut?: () => Promise<void> | void
  mode?: ShortcutMode
  hideShortcutSection?: boolean
  onSkipStep?: () => void
  settings?: KestrelSettings | null
  onSettingsUpdated?: (settings: KestrelSettings) => void
}

export function TroubleshootModal({
  isOpen,
  onClose,
  onSignOut,
  mode = 'dictation',
  hideShortcutSection = false,
  onSkipStep,
  settings: propSettings,
  onSettingsUpdated
}: TroubleshootModalProps): JSX.Element {
  const { showToast } = useToast()
  const [localSettings, setLocalSettings] = useState<KestrelSettings | null>(
    () => propSettings ?? window.kestrel?.getSettingsSync?.() ?? null
  )
  const [isSigningOut, setIsSigningOut] = useState(false)
  const [copiedContact, setCopiedContact] = useState(false)
  const [showTopFade, setShowTopFade] = useState(false)
  const [showBottomFade, setShowBottomFade] = useState(false)

  const scrollRef = useRef<HTMLDivElement | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const settings = propSettings ?? localSettings

  useEffect(() => {
    if (propSettings !== undefined) {
      setLocalSettings(propSettings)
    }
  }, [propSettings])

  useEffect(() => {
    if (!isOpen) return
    let active = true

    const syncSettings = window.kestrel?.getSettingsSync?.()
    if (syncSettings && !propSettings) {
      setLocalSettings(syncSettings)
    } else if (!syncSettings && !propSettings && window.kestrel?.getSettings) {
      void window.kestrel
        .getSettings()
        .then((loaded) => {
          if (active) setLocalSettings(loaded)
        })
        .catch(() => {})
    }

    const unsubscribe = window.kestrel?.onSettingsChanged?.((updated) => {
      if (active) setLocalSettings(updated)
    })

    return () => {
      active = false
      unsubscribe?.()
    }
  }, [isOpen, propSettings])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
    }
  }, [])

  const updateScrollFades = useCallback((): void => {
    const scrollElement = scrollRef.current
    if (!scrollElement) return
    setShowTopFade(scrollElement.scrollTop > 4)
    setShowBottomFade(
      scrollElement.scrollTop + scrollElement.clientHeight < scrollElement.scrollHeight - 4
    )
  }, [])

  useEffect(() => {
    if (!isOpen) {
      setShowTopFade(false)
      setShowBottomFade(false)
      return
    }
    const frameId = requestAnimationFrame(updateScrollFades)
    return () => cancelAnimationFrame(frameId)
  }, [hideShortcutSection, isOpen, updateScrollFades])

  const shortcutKeys = useMemo(() => {
    const primaryAccelerator = resolveModeHotkeys(settings, mode)[0]
    return sortOnboardingTriggerKeys(acceleratorToDisplayKeys(primaryAccelerator))
  }, [mode, settings])

  const handleShortcutChange = useCallback(
    async (_shortcutId: string, newKeys: string[]): Promise<ShortcutChangeResult> => {
      return saveModePrimaryShortcut(mode, newKeys, settings, (updated) => {
        setLocalSettings(updated)
        onSettingsUpdated?.(updated)
      })
    },
    [mode, onSettingsUpdated, settings]
  )

  const handleSignOut = async (): Promise<void> => {
    if (isSigningOut) return
    setIsSigningOut(true)
    try {
      await onSignOut?.()
      onClose()
    } finally {
      setIsSigningOut(false)
    }
  }

  const handleTalkToUs = async (): Promise<void> => {
    try {
      if (window.kestrel?.copyToClipboard) {
        window.kestrel.copyToClipboard(SUPPORT_EMAIL)
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(SUPPORT_EMAIL)
      } else {
        throw new Error('Clipboard unavailable')
      }
      setCopiedContact(true)
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current)
      }
      copyTimerRef.current = setTimeout(() => {
        setCopiedContact(false)
        copyTimerRef.current = null
      }, 2000)
      showToast('Copied to clipboard', 'success', 2000)
    } catch {
      showToast('Failed to copy to clipboard', 'error', 3000)
    } finally {
      try {
        window.open(SUPPORT_GMAIL_URL)
      } catch {
        // ignore open errors
      }
    }
  }

  const handleSkipStep = (): void => {
    onClose()
    onSkipStep?.()
  }

  return (
    <Dialog
      open={isOpen}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="min-h-0 max-w-md gap-0 overflow-hidden rounded-[20px] border-0 p-0"
        isDarkMode={false}
        style={{
          backgroundColor: '#f3f3f3',
          maxHeight: '80vh'
        }}
      >
        <div className="flex max-h-[80vh] min-h-0 flex-col">
          <DialogTitle className="shrink-0 px-6 pb-6 pt-8 text-lg font-semibold tracking-tight text-gray-900">
            Troubleshoot
          </DialogTitle>

          <div className="relative min-h-0 flex-1">
            <div
              ref={scrollRef}
              onScroll={updateScrollFades}
              className="h-full min-h-0 space-y-3 overflow-y-auto px-6 pb-6"
            >
              {!hideShortcutSection && (
                <div
                  className="p-4 rounded-xl bg-white border border-gray-100 transition-all duration-200"
                  style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}
                >
                  <div className="flex flex-col gap-3">
                    <div>
                      <h4 className="text-sm font-medium text-gray-900">Trigger Key</h4>
                      <p className="text-xs text-gray-500 mt-0.5">
                        Do you see the trigger key light up when you press it?
                      </p>
                    </div>
                    <KeyboardShortcutEditor
                      shortcut={{
                        id: `troubleshoot-${mode}-trigger`,
                        keys: shortcutKeys
                      }}
                      onShortcutChange={handleShortcutChange}
                      keySize={60}
                      editButtonText="Change"
                      hideTitle
                      minHeight={84}
                      editButtonClassName=""
                      className="p-4 bg-gray-50 border border-gray-200 rounded-xl"
                      useSettingsStyle
                      isDarkMode={false}
                      sortDisplayKeys={sortOnboardingTriggerKeys}
                    />
                  </div>
                </div>
              )}

              <div
                className="p-4 rounded-xl bg-white border border-gray-100 transition-all duration-200"
                style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}
              >
                <h4 className="text-sm font-medium text-gray-900">Getting a service error?</h4>
                <p className="text-xs text-gray-500 mt-1 leading-5">
                  VPNs, corporate networks, or network filters can block VoiceDesk. Please turn off your VPN and try again. If that does not fix it, sign out and log back in.
                </p>
              </div>

              <button
                type="button"
                onClick={() => void handleTalkToUs()}
                className="w-full group"
              >
                <div
                  className="flex items-center justify-between p-4 rounded-xl bg-white hover:bg-gray-50/80 border border-gray-100 hover:border-gray-200 transition-all duration-200"
                  style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}
                >
                  <div className="flex items-center gap-3">
                    <div
                      className="liquid-glass-badge liquid-glass-badge--light"
                      style={{ width: '36px', height: '36px' }}
                    >
                      <span className="liquid-glass-badge__icon">
                        <MessageCircleIcon size={16} className="w-4 h-4 text-gray-600" />
                      </span>
                    </div>
                    <div className="text-left">
                      <h4 className="text-sm font-medium text-gray-900">Talk to us</h4>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {copiedContact
                          ? SUPPORT_EMAIL
                          : "Send us a message and we'll help you out"}
                      </p>
                    </div>
                  </div>
                  <ChevronRightIcon
                    size={16}
                    className="w-4 h-4 text-gray-300 group-hover:text-gray-500 transition-all duration-200"
                  />
                </div>
              </button>

              <UpdateButton placement="troubleshoot" />

              <div
                className="flex items-center justify-between gap-4 rounded-xl border border-gray-100 bg-white p-4 transition-all duration-200"
                style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}
              >
                <div className="text-left">
                  <h4 className="text-sm font-medium text-gray-900">Re-login</h4>
                  <p className="text-xs text-gray-500 mt-0.5">
                    If nothing else works, sign out and log back in.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  disabled={isSigningOut}
                  className="shrink-0 rounded-lg border border-black/[0.04] bg-clip-padding bg-gradient-to-b from-white to-black/[0.02] px-3 py-1.5 text-xs font-medium text-gray-700 transition-all duration-200 hover:border-black/[0.08] hover:text-gray-900 disabled:cursor-not-allowed disabled:opacity-50 focus:outline-none cursor-pointer"
                >
                  {isSigningOut ? 'Signing out...' : 'Sign out'}
                </button>
              </div>
            </div>

            {showTopFade && (
              <div
                className="pointer-events-none absolute left-0 right-0 top-0 h-5 backdrop-blur-[1px]"
                style={{
                  background:
                    'linear-gradient(to bottom, #f3f3f3 0%, #f3f3f3cc 30%, transparent 100%)'
                }}
              />
            )}
            {showBottomFade && (
              <div
                className="pointer-events-none absolute bottom-0 left-0 right-0 h-6 backdrop-blur-[1px]"
                style={{
                  background:
                    'linear-gradient(to top, #f3f3f3 0%, #f3f3f3cc 35%, transparent 100%)'
                }}
              />
            )}
          </div>

          {onSkipStep && (
            <div className="shrink-0 px-6 pb-6 pt-3">
              <button
                type="button"
                onClick={handleSkipStep}
                className="w-full rounded-xl border border-gray-200 bg-white px-4 py-3 text-sm font-medium text-gray-700 shadow-sm transition-all duration-200 hover:border-gray-300 hover:bg-gray-50 hover:text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-400/50"
              >
                Skip this step
              </button>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}
