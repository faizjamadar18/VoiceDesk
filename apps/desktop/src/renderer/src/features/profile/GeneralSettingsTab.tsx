import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, JSX } from 'react'
import { createPortal } from 'react-dom'
import {
  DEFAULT_DICTATION_HOTKEY,
  DEFAULT_HANDS_FREE_HOTKEY,
  DEFAULT_HOTKEY,
  DEFAULT_MIC_DEVICE_ID,
  DEFAULT_MIC_SELECTED_LABEL,
  type DesktopPlatform,
  type KestrelRuntimeState,
  type KestrelSettings
} from '../../../../shared/types'
import { Card } from './Card'
import { HandsFreeShortcutOptions } from './HandsFreeShortcutOptions'
import { KeyboardKey } from './KeyTile'
import { SingleShortcutModal } from './SingleShortcutModal'
import { ToggleSwitch } from './ToggleSwitch'
import { TriggerKeyModal } from './TriggerKeyModal'
import { useSideNotchHidden } from '../../hooks/useSideNotchHidden'
import {
  getAvailableMicrophones,
  microphoneToRender,
  type MicrophoneOption
} from './microphone'
import {
  type ShortcutMode,
  acceleratorToDisplayKeys,
  detectShortcutPlatform,
  ipcErrorMessage,
  validateHandsFreeKeys
} from './shortcut-keys'
import {
  AISparkleIcon,
  CheckIcon,
  CloseIcon,
  EyeOffIcon,
  HandIcon,
  LogInIcon,
  MicIcon,
  SideNotchIcon,
  TopNotchIcon,
  Volume2Icon
} from './icons'

function ChevronsUpDownIcon({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      className={className}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="m7 15 5 5 5-5" />
      <path d="m7 9 5-5 5 5" />
    </svg>
  )
}

function ShortcutKeyGroup({
  keys,
  isDarkMode
}: {
  keys: string[]
  isDarkMode: boolean
}): JSX.Element {
  return (
    <div className="flex items-center gap-2">
      {keys.map((key, index) => (
        <KeyboardKey
          key={`${key}-${index}`}
          keyboardKey={key}
          isDarkMode={isDarkMode}
          style={{ width: '35px', height: '35px' }}
        />
      ))}
    </div>
  )
}

/**
 * VoiceOS renders each row's alternate shortcut set separated by a small "or".
 * Rows with a single shortcut omit the separator; rows with multiple shortcuts
 * render "or" between each key group.
 */
function ShortcutOptions({
  shortcuts,
  isDarkMode
}: {
  shortcuts: string[][]
  isDarkMode: boolean
}): JSX.Element {
  return (
    <div className="flex items-center gap-2">
      {shortcuts.map((keys, shortcutIndex) => (
        <div key={shortcutIndex} className="flex items-center gap-2">
          {shortcutIndex > 0 && (
            <span
              className={`text-[10px] font-medium ${
                isDarkMode ? 'text-gray-500' : 'text-gray-400'
              }`}
            >
              or
            </span>
          )}
          <ShortcutKeyGroup keys={keys} isDarkMode={isDarkMode} />
        </div>
      ))}
    </div>
  )
}

function resolveHotkeyList(list: unknown, fallback: unknown): string[] | null {
  if (Array.isArray(list)) {
    const valid = list.filter(
      (value): value is string => typeof value === 'string' && value.trim().length > 0
    )
    if (valid.length > 0) return valid
  }
  if (typeof fallback === 'string' && fallback.trim().length > 0) {
    return [fallback]
  }
  return null
}

const MIC_MENU_SIDE_OFFSET = 8
const MIC_MENU_COLLISION_PADDING = 12
const MIC_MENU_MIN_WIDTH = 220
const MIC_MENU_MAX_HEIGHT = 320

function nodeContains(root: unknown, target: unknown): boolean {
  if (!root || !target) return false
  if (root === target) return true
  const maybeNode = root as { contains?: (other: unknown) => boolean; childNodes?: unknown[] }
  if (typeof maybeNode.contains === 'function') {
    try {
      return maybeNode.contains(target)
    } catch {
      // Fallback for minimal DOM mocks
    }
  }
  if (Array.isArray(maybeNode.childNodes)) {
    for (const child of maybeNode.childNodes) {
      if (nodeContains(child, target)) return true
    }
  }
  return false
}

function computeMicMenuPosition(
  triggerEl: HTMLElement | null,
  menuEl: HTMLElement | null,
  optionCount: number
): CSSProperties {
  const fallbackRect = {
    left: 0,
    right: MIC_MENU_MIN_WIDTH,
    top: 0,
    bottom: 32,
    width: MIC_MENU_MIN_WIDTH,
    height: 32
  }
  const rect =
    typeof triggerEl?.getBoundingClientRect === 'function'
      ? triggerEl.getBoundingClientRect()
      : fallbackRect
  const viewportWidth =
    typeof window !== 'undefined' && typeof window.innerWidth === 'number' && window.innerWidth > 0
      ? window.innerWidth
      : 1024
  const viewportHeight =
    typeof window !== 'undefined' && typeof window.innerHeight === 'number' && window.innerHeight > 0
      ? window.innerHeight
      : 768

  const spaceBelow = Math.max(
    0,
    viewportHeight - rect.bottom - MIC_MENU_SIDE_OFFSET - MIC_MENU_COLLISION_PADDING
  )
  const spaceAbove = Math.max(
    0,
    rect.top - MIC_MENU_SIDE_OFFSET - MIC_MENU_COLLISION_PADDING
  )
  const measuredHeight =
    typeof menuEl?.scrollHeight === 'number' && menuEl.scrollHeight > 0
      ? menuEl.scrollHeight
      : typeof menuEl?.getBoundingClientRect === 'function'
        ? menuEl.getBoundingClientRect().height
        : 0
  const estimatedHeight = Math.min(
    MIC_MENU_MAX_HEIGHT,
    measuredHeight > 0 ? measuredHeight : Math.max(1, optionCount) * 44 + 16
  )
  const flipAbove = spaceBelow < estimatedHeight && spaceAbove > spaceBelow
  const availableHeight = Math.max(0, flipAbove ? spaceAbove : spaceBelow)
  const maxRight = Math.max(
    MIC_MENU_COLLISION_PADDING,
    viewportWidth - MIC_MENU_MIN_WIDTH - MIC_MENU_COLLISION_PADDING
  )
  const right = Math.min(
    maxRight,
    Math.max(MIC_MENU_COLLISION_PADDING, viewportWidth - rect.right)
  )

  if (flipAbove) {
    return {
      position: 'fixed',
      right,
      bottom: Math.max(
        MIC_MENU_COLLISION_PADDING,
        viewportHeight - rect.top + MIC_MENU_SIDE_OFFSET
      ),
      maxHeight: `min(320px, ${availableHeight}px)`
    }
  }

  return {
    position: 'fixed',
    right,
    top: Math.max(MIC_MENU_COLLISION_PADDING, rect.bottom + MIC_MENU_SIDE_OFFSET),
    maxHeight: `min(320px, ${availableHeight}px)`
  }
}

export function GeneralSettingsTab({
  isDarkMode = true
}: {
  isDarkMode?: boolean
}): JSX.Element {
  const platform = useMemo(() => detectShortcutPlatform(), [])
  const [runtimePlatform, setRuntimePlatform] = useState<DesktopPlatform>(() =>
    detectShortcutPlatform()
  )

  // Shortcut states
  const [dictationDoubleTapEnabled, setDictationDoubleTapEnabled] = useState(true)
  const [agentDoubleTapEnabled, setAgentDoubleTapEnabled] = useState(true)
  const [agentHotkeys, setAgentHotkeys] = useState<string[]>([DEFAULT_HOTKEY])
  const [dictationHotkeys, setDictationHotkeys] = useState<string[]>([DEFAULT_DICTATION_HOTKEY])
  const [handsFreeHotkey, setHandsFreeHotkey] = useState<string>(DEFAULT_HANDS_FREE_HOTKEY)
  const [handsFreeHotkeyError, setHandsFreeHotkeyError] = useState<string | null>(null)
  const [triggerKeyModalMode, setTriggerKeyModalMode] = useState<ShortcutMode | null>(null)
  const [singleShortcutModal, setSingleShortcutModal] = useState<'hands-free' | null>(null)

  // General options
  const [launchAtLogin, setLaunchAtLogin] = useState(true)
  const [startInBackground, setStartInBackground] = useState(false)
  const [closeToTray, setCloseToTray] = useState(true)

  const applySettings = (next: Partial<KestrelSettings> | null | undefined): void => {
    if (!next) return
    const nextAgent = resolveHotkeyList(next.agentHotkeys, next.hotkey)
    if (nextAgent) {
      setAgentHotkeys(nextAgent)
    }
    const nextDictation = resolveHotkeyList(next.dictationHotkeys, next.dictationHotkey)
    if (nextDictation) {
      setDictationHotkeys(nextDictation)
    }
    if (typeof next.handsFreeHotkey === 'string' && next.handsFreeHotkey.trim().length > 0) {
      setHandsFreeHotkey(next.handsFreeHotkey)
    }
    if (typeof next.dictationDoubleTapEnabled === 'boolean') {
      setDictationDoubleTapEnabled(next.dictationDoubleTapEnabled)
    }
    if (typeof next.agentDoubleTapEnabled === 'boolean') {
      setAgentDoubleTapEnabled(next.agentDoubleTapEnabled)
    }
    if (typeof next.launchAtLogin === 'boolean') {
      setLaunchAtLogin(next.launchAtLogin)
    }
    if (typeof next.startInBackground === 'boolean') {
      setStartInBackground(next.startInBackground)
    }
    if (typeof next.closeToTray === 'boolean') {
      setCloseToTray(next.closeToTray)
    }
    if (typeof next.toggleSounds === 'boolean') {
      setInteractionSounds(next.toggleSounds)
    }
    if (typeof next.muteWhenDictating === 'boolean') {
      setMuteWhenDictating(next.muteWhenDictating)
    }
    if (typeof next.showBarAlways === 'boolean') {
      setShowBarAlways(next.showBarAlways)
    }
    if (typeof next.hideSideNotchWhenMinimized === 'boolean') {
      setHideSideNotchWhenMinimized(next.hideSideNotchWhenMinimized)
    }
    if (
      typeof next.sideNotchHiddenUntil === 'number' &&
      Number.isFinite(next.sideNotchHiddenUntil)
    ) {
      setSideNotchHiddenUntil(next.sideNotchHiddenUntil)
    }
    if (typeof next.hideTopNotch === 'boolean') {
      setHideTopNotch(next.hideTopNotch)
    }
    if (typeof next.micDeviceId === 'string' && next.micDeviceId.trim().length > 0) {
      setMicDeviceId(next.micDeviceId.trim())
    }
    if (typeof next.micSelected === 'string' && next.micSelected.trim().length > 0) {
      setMicSelected(next.micSelected.trim())
    }
    if (
      typeof next.preferredMicDeviceId === 'string' &&
      next.preferredMicDeviceId.trim().length > 0
    ) {
      setPreferredMicDeviceId(next.preferredMicDeviceId.trim())
    }
    if (
      typeof next.preferredMicSelected === 'string' &&
      next.preferredMicSelected.trim().length > 0
    ) {
      setPreferredMicSelected(next.preferredMicSelected.trim())
    }
    if (typeof next.micExplicitlySet === 'boolean') {
      setMicExplicitlySet(next.micExplicitlySet)
    }
  }

  const applyRuntimeState = (next: Partial<KestrelRuntimeState> | null | undefined): void => {
    if (!next) return
    if ('handsFreeHotkeyError' in next) {
      setHandsFreeHotkeyError(next.handsFreeHotkeyError ?? null)
    }
    if (typeof next.platform === 'string') {
      setRuntimePlatform(next.platform)
    }
  }

  // Reflect the shortcuts and registration state the main process actually holds.
  useEffect(() => {
    let active = true
    // Live broadcasts are newer than the mount-time hydration reply, so a late
    // getSettings() result must not undo a setting the user just changed.
    let liveSettingsRevision = 0
    const apply = (next: Partial<KestrelSettings> | null | undefined): void => {
      if (active) applySettings(next)
    }
    const applyState = (next: Partial<KestrelRuntimeState> | null | undefined): void => {
      if (active) applyRuntimeState(next)
    }
    const unsubscribeSettings = window.kestrel?.onSettingsChanged?.((next) => {
      liveSettingsRevision += 1
      apply(next)
    })
    const hydrationRevision = liveSettingsRevision
    void Promise.resolve(window.kestrel?.getSettings?.())
      .then((next) => {
        if (liveSettingsRevision !== hydrationRevision) return
        apply(next)
      })
      .catch(() => undefined)
    void Promise.resolve(window.kestrel?.getState?.())
      .then(applyState)
      .catch(() => undefined)
    const unsubscribeState = window.kestrel?.onState?.(applyState)
    return () => {
      active = false
      unsubscribeSettings?.()
      unsubscribeState?.()
    }
  }, [])

  const saveShortcut = async (patch: Partial<KestrelSettings>): Promise<void> => {
    const save = window.kestrel?.saveSettings
    if (!save) throw new Error('Settings are not available.')
    const result = await save(patch)
    applySettings(result.settings)
    applyRuntimeState(result.state)
  }

  const persistSettingsPatch = async (
    patch: Partial<KestrelSettings>,
    rollback: () => void
  ): Promise<void> => {
    const save = window.kestrel?.saveSettings
    if (!save) return
    try {
      const result = await save(patch)
      applySettings(result?.settings)
      applyRuntimeState(result?.state)
    } catch {
      rollback()
    }
  }

  type BooleanGeneralSettingKey =
    | 'dictationDoubleTapEnabled'
    | 'agentDoubleTapEnabled'
    | 'launchAtLogin'
    | 'startInBackground'
    | 'closeToTray'
    | 'toggleSounds'
    | 'muteWhenDictating'
    | 'hideTopNotch'

  const handleBooleanSettingToggle = async (
    key: BooleanGeneralSettingKey,
    enabled: boolean
  ): Promise<void> => {
    const stateMap: Record<
      BooleanGeneralSettingKey,
      { previous: boolean; setter: (value: boolean) => void }
    > = {
      dictationDoubleTapEnabled: {
        previous: dictationDoubleTapEnabled,
        setter: setDictationDoubleTapEnabled
      },
      agentDoubleTapEnabled: {
        previous: agentDoubleTapEnabled,
        setter: setAgentDoubleTapEnabled
      },
      launchAtLogin: {
        previous: launchAtLogin,
        setter: setLaunchAtLogin
      },
      startInBackground: {
        previous: startInBackground,
        setter: setStartInBackground
      },
      closeToTray: {
        previous: closeToTray,
        setter: setCloseToTray
      },
      toggleSounds: {
        previous: interactionSounds,
        setter: setInteractionSounds
      },
      muteWhenDictating: {
        previous: muteWhenDictating,
        setter: setMuteWhenDictating
      },
      hideTopNotch: {
        previous: hideTopNotch,
        setter: setHideTopNotch
      }
    }
    const { previous, setter } = stateMap[key]
    setter(enabled)
    await persistSettingsPatch({ [key]: enabled }, () => setter(previous))
  }

  const handleHideDictationPillToggle = async (hide: boolean): Promise<void> => {
    const previousShowBarAlways = showBarAlways
    const nextShowBarAlways = !hide
    setShowBarAlways(nextShowBarAlways)
    await persistSettingsPatch({ showBarAlways: nextShowBarAlways }, () =>
      setShowBarAlways(previousShowBarAlways)
    )
  }

  const handleHideSideNotchToggle = async (enabled: boolean): Promise<void> => {
    const previousPermanent = hideSideNotchWhenMinimized
    const previousUntil = sideNotchHiddenUntil
    setHideSideNotchWhenMinimized(enabled)
    setSideNotchHiddenUntil(0)
    await persistSettingsPatch(
      {
        hideSideNotchWhenMinimized: enabled,
        sideNotchHiddenUntil: 0
      },
      () => {
        setHideSideNotchWhenMinimized(previousPermanent)
        setSideNotchHiddenUntil(previousUntil)
      }
    )
  }

  const handleSaveHandsFreeKeys = async (
    keys: string[]
  ): Promise<{ success: boolean; errorMessage?: string }> => {
    const validation = validateHandsFreeKeys(keys, {
      agentHotkeys,
      dictationHotkeys,
      platform
    })
    if (!validation.ok) {
      return { success: false, errorMessage: validation.error }
    }
    try {
      await saveShortcut({ handsFreeHotkey: validation.accelerator })
      return { success: true }
    } catch (saveError) {
      return { success: false, errorMessage: ipcErrorMessage(saveError) }
    }
  }

  // Visibility options
  const [showBarAlways, setShowBarAlways] = useState(false)
  const [hideSideNotchWhenMinimized, setHideSideNotchWhenMinimized] = useState(false)
  const [sideNotchHiddenUntil, setSideNotchHiddenUntil] = useState(0)
  const [hideTopNotch, setHideTopNotch] = useState(false)
  const isSideNotchHidden = useSideNotchHidden(hideSideNotchWhenMinimized, sideNotchHiddenUntil)

  // Audio options
  const [micDeviceId, setMicDeviceId] = useState(DEFAULT_MIC_DEVICE_ID)
  const [micSelected, setMicSelected] = useState(DEFAULT_MIC_SELECTED_LABEL)
  const [preferredMicDeviceId, setPreferredMicDeviceId] = useState(DEFAULT_MIC_DEVICE_ID)
  const [preferredMicSelected, setPreferredMicSelected] = useState(DEFAULT_MIC_SELECTED_LABEL)
  const [micExplicitlySet, setMicExplicitlySet] = useState(false)
  const [availableMicrophones, setAvailableMicrophones] = useState<MicrophoneOption[]>([])
  const [micDropdownOpen, setMicDropdownOpen] = useState(false)
  const [micMenuPosition, setMicMenuPosition] = useState<CSSProperties>({})
  const [interactionSounds, setInteractionSounds] = useState(true)
  const [muteWhenDictating, setMuteWhenDictating] = useState(true)

  const micTriggerRef = useRef<HTMLButtonElement | null>(null)
  const micMenuRef = useRef<HTMLDivElement | null>(null)
  const micRefreshSeqRef = useRef(0)

  const refreshMicrophones = useCallback(async () => {
    const seq = ++micRefreshSeqRef.current
    try {
      const mics = await getAvailableMicrophones()
      if (micRefreshSeqRef.current === seq) {
        setAvailableMicrophones(mics)
      }
    } catch {
      // Ignore enumeration failures cleanly
    }
  }, [])

  useEffect(() => {
    if (micDropdownOpen) {
      void refreshMicrophones()
    }
  }, [micDropdownOpen, refreshMicrophones])

  useEffect(() => {
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    const handleReload = (): void => {
      void refreshMicrophones()
    }
    mediaDevices?.addEventListener?.('devicechange', handleReload)
    const offForceReload = window.kestrel?.onForceAudioDeviceReload?.(handleReload)

    return () => {
      micRefreshSeqRef.current += 1
      mediaDevices?.removeEventListener?.('devicechange', handleReload)
      offForceReload?.()
    }
  }, [refreshMicrophones])

  useLayoutEffect(() => {
    if (!micDropdownOpen) return

    const updatePosition = (): void => {
      setMicMenuPosition(
        computeMicMenuPosition(
          micTriggerRef.current,
          micMenuRef.current,
          availableMicrophones.length + 1
        )
      )
    }

    updatePosition()

    const handleScroll = (event: Event): void => {
      if (nodeContains(micMenuRef.current, event.target)) return
      updatePosition()
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      event.stopImmediatePropagation?.()
      setMicDropdownOpen(false)
      micTriggerRef.current?.focus?.()
    }
    const handleMouseDown = (event: MouseEvent): void => {
      const target = event.target
      if (nodeContains(micMenuRef.current, target) || nodeContains(micTriggerRef.current, target)) {
        return
      }
      setMicDropdownOpen(false)
    }

    window.addEventListener('resize', updatePosition)
    window.addEventListener('scroll', handleScroll, true)
    window.addEventListener('keydown', handleKeyDown, true)
    document.addEventListener('mousedown', handleMouseDown)

    return () => {
      window.removeEventListener('resize', updatePosition)
      window.removeEventListener('scroll', handleScroll, true)
      window.removeEventListener('keydown', handleKeyDown, true)
      document.removeEventListener('mousedown', handleMouseDown)
    }
  }, [micDropdownOpen, availableMicrophones.length])

  const handleSelectMicrophone = async (
    nextDeviceId: string,
    nextLabel: string
  ): Promise<void> => {
    const previous = {
      micDeviceId,
      micSelected,
      preferredMicDeviceId,
      preferredMicSelected,
      micExplicitlySet
    }
    setMicDeviceId(nextDeviceId)
    setMicSelected(nextLabel)
    setPreferredMicDeviceId(nextDeviceId)
    setPreferredMicSelected(nextLabel)
    setMicExplicitlySet(true)
    setMicDropdownOpen(false)

    const save = window.kestrel?.saveSettings
    if (!save) return
    try {
      const result = await save({
        micDeviceId: nextDeviceId,
        micSelected: nextLabel,
        preferredMicDeviceId: nextDeviceId,
        preferredMicSelected: nextLabel,
        micExplicitlySet: true
      })
      applySettings(result?.settings)
      applyRuntimeState(result?.state)
    } catch {
      setMicDeviceId(previous.micDeviceId)
      setMicSelected(previous.micSelected)
      setPreferredMicDeviceId(previous.preferredMicDeviceId)
      setPreferredMicSelected(previous.preferredMicSelected)
      setMicExplicitlySet(previous.micExplicitlySet)
    }
  }

  const selectedMicrophoneDisplay = useMemo(() => {
    if (micDeviceId === DEFAULT_MIC_DEVICE_ID) {
      return DEFAULT_MIC_SELECTED_LABEL
    }
    const matched = availableMicrophones.find((mic) => mic.deviceId === micDeviceId)
    if (matched) {
      return microphoneToRender(matched).title
    }
    return micSelected || DEFAULT_MIC_SELECTED_LABEL
  }, [micDeviceId, micSelected, availableMicrophones])

  const autoSelectOption = useMemo(
    () => ({
      deviceId: DEFAULT_MIC_DEVICE_ID,
      rendered: microphoneToRender({
        deviceId: DEFAULT_MIC_DEVICE_ID,
        label: DEFAULT_MIC_SELECTED_LABEL
      })
    }),
    []
  )

  const microphoneMenuItems = useMemo(
    () => [
      autoSelectOption,
      ...availableMicrophones.map((mic) => ({
        deviceId: mic.deviceId,
        rendered: microphoneToRender(mic)
      }))
    ],
    [autoSelectOption, availableMicrophones]
  )

  const iconColor = isDarkMode ? 'text-gray-300' : 'text-gray-600'
  const titleColor = isDarkMode ? 'text-gray-100' : 'text-gray-900'
  const descColor = isDarkMode ? 'text-gray-400' : 'text-gray-500'
  const sectionTitleColor = isDarkMode ? 'text-gray-100' : 'text-gray-900'

  const changeButtonClasses = `px-3 py-1.5 rounded-lg flex items-center gap-2 text-xs font-medium transition-all duration-200 focus:outline-none ${
    isDarkMode
      ? 'text-gray-200 border border-white/[0.04] bg-clip-padding bg-gradient-to-b from-white/[0.08] to-white/[0.01] hover:text-white hover:border-white/[0.08]'
      : 'text-gray-700 border border-black/[0.04] bg-clip-padding bg-gradient-to-b from-white to-black/[0.02] hover:text-gray-900 hover:border-black/[0.08]'
  }`

  return (
    <div className="space-y-6">
      {/* 1. Shortcuts Section */}
      <div className="mb-8">
        <h3
          className={`text-xl font-bold mb-4 ${sectionTitleColor}`}
          style={{ letterSpacing: '-0.01em' }}
        >
          Shortcuts
        </h3>

        {/* Card 1: Agent Mode */}
        <Card isDarkMode={isDarkMode} className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AISparkleIcon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Agent Mode</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Ask AI to do things in Slack, Gmail, and more
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <ShortcutOptions
                shortcuts={agentHotkeys.map(acceleratorToDisplayKeys)}
                isDarkMode={isDarkMode}
              />
              <button
                type="button"
                onClick={() => setTriggerKeyModalMode('agent')}
                aria-label="Change: Agent Mode"
                className={changeButtonClasses}
              >
                Change
              </button>
            </div>
          </div>
        </Card>

        {/* Card 2: Dictation Mode */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MicIcon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Dictation Mode</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>Hold to dictate</p>
              </div>
            </div>
            <div className="flex items-center gap-2.5">
              <ShortcutOptions
                shortcuts={dictationHotkeys.map(acceleratorToDisplayKeys)}
                isDarkMode={isDarkMode}
              />
              <button
                type="button"
                onClick={() => setTriggerKeyModalMode('dictation')}
                aria-label="Change: Dictation Mode"
                className={changeButtonClasses}
              >
                Change
              </button>
            </div>
          </div>
        </Card>

        {/* Card 3: Hands-Free Dictation */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="flex items-start justify-between gap-6">
            <div className="flex items-start gap-2">
              <HandIcon size={20} className={`mt-0.5 w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Hands-Free Dictation</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Use either option to start and stop without holding a key
                </p>
              </div>
            </div>
            <HandsFreeShortcutOptions
              shortcuts={dictationHotkeys.map(acceleratorToDisplayKeys)}
              handsFreeKeys={acceleratorToDisplayKeys(handsFreeHotkey)}
              doubleTapLabel="Double tap"
              usesShortcutLabel="Uses your Dictation shortcut"
              doubleTapEnabled={dictationDoubleTapEnabled}
              doubleTapToggleLabel="Hands-Free Dictation: Double tap"
              onDoubleTapChange={(enabled) => {
                void handleBooleanSettingToggle('dictationDoubleTapEnabled', enabled)
              }}
              pressOnceLabel="Press once"
              changeLabel="Change"
              isDarkMode={isDarkMode}
              onChangeHandsFree={() => setSingleShortcutModal('hands-free')}
            />
          </div>
        </Card>

        {/* Card 4: Hands-Free Agent */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="flex items-start justify-between gap-6">
            <div className="flex items-start gap-2">
              <HandIcon size={20} className={`mt-0.5 w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Hands-Free Agent</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Double-tap your Agent shortcut to speak without holding a key
                </p>
              </div>
            </div>
            <HandsFreeShortcutOptions
              shortcuts={agentHotkeys.map(acceleratorToDisplayKeys)}
              doubleTapLabel="Double tap"
              usesShortcutLabel="Uses your Agent shortcut"
              doubleTapEnabled={agentDoubleTapEnabled}
              doubleTapToggleLabel="Hands-Free Agent: Double tap"
              onDoubleTapChange={(enabled) => {
                void handleBooleanSettingToggle('agentDoubleTapEnabled', enabled)
              }}
              pressOnceLabel="Press once"
              changeLabel="Change"
              isDarkMode={isDarkMode}
            />
          </div>
        </Card>

        {/* Card 5: Open sidebar */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="flex items-center justify-between gap-6">
            <div className="flex items-center gap-2">
              <SideNotchIcon size={20} className={`w-5 h-5 mr-1 shrink-0 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Open sidebar</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Hold the modifier keys and tap the shortcut to open. Use ↑/↓ or tap again to
                  switch tasks; release to select.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <ShortcutOptions shortcuts={[['control', 'space']]} isDarkMode={isDarkMode} />
              <button
                type="button"
                aria-label="Change: Open sidebar"
                className={changeButtonClasses}
              >
                Change
              </button>
            </div>
          </div>
        </Card>
      </div>

      {/* 2. General Section */}
      <div className="mb-8">
        <h3
          className={`text-xl font-bold mb-4 ${sectionTitleColor}`}
          style={{ letterSpacing: '-0.01em' }}
        >
          General
        </h3>

        {/* Launch at Login with nested background option */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <LogInIcon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Launch at Login</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Open VoiceDesk automatically when your computer starts.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={launchAtLogin}
              onCheckedChange={(enabled) => {
                void handleBooleanSettingToggle('launchAtLogin', enabled)
              }}
              isDarkMode={isDarkMode}
              aria-label="Launch at Login"
            />
          </div>

          {runtimePlatform === 'win32' && (
            <div
              className={`ml-8 mt-4 border-t pt-4 ${
                isDarkMode ? 'border-white/10' : 'border-black/5'
              }`}
            >
              <div
                className={`flex items-center justify-between gap-4 ${
                  launchAtLogin ? '' : 'opacity-50'
                }`}
              >
                <div className="min-w-0">
                  <h3 className={`text-sm font-medium ${titleColor}`}>Start in background</h3>
                  <p className={`text-xs mt-0.5 ${descColor}`}>
                    Keep the window hidden at startup. Open VoiceDesk from the system tray.
                  </p>
                </div>
                <ToggleSwitch
                  checked={startInBackground}
                  onCheckedChange={(enabled) => {
                    void handleBooleanSettingToggle('startInBackground', enabled)
                  }}
                  disabled={!launchAtLogin}
                  isDarkMode={isDarkMode}
                  aria-label="Start in background"
                />
              </div>
            </div>
          )}
        </Card>

        {/* Close to tray */}
        {runtimePlatform === 'win32' && (
          <Card isDarkMode={isDarkMode} className="p-5 mt-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CloseIcon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
                <div>
                  <h3 className={`text-sm font-medium ${titleColor}`}>Close to tray</h3>
                  <p className={`text-xs mt-0.5 ${descColor}`}>
                    Minimize to system tray instead of quitting when you close the window.
                  </p>
                </div>
              </div>
              <ToggleSwitch
                checked={closeToTray}
                onCheckedChange={(enabled) => {
                  void handleBooleanSettingToggle('closeToTray', enabled)
                }}
                isDarkMode={isDarkMode}
                aria-label="Close to tray"
              />
            </div>
          </Card>
        )}
      </div>

      {/* 3. Visibility Section */}
      <div className="mb-8">
        <h3
          className={`text-xl font-bold mb-4 ${sectionTitleColor}`}
          style={{ letterSpacing: '-0.01em' }}
        >
          Visibility
        </h3>

        {/* Hide dictation pill */}
        <Card isDarkMode={isDarkMode} className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <EyeOffIcon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Hide dictation pill</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Only show the pill while you&apos;re dictating, not all the time.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={!showBarAlways}
              onCheckedChange={(checked) => void handleHideDictationPillToggle(checked)}
              isDarkMode={isDarkMode}
              aria-label="Hide dictation pill"
            />
          </div>
        </Card>

        {/* Hide side notch when minimized */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <SideNotchIcon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>
                  Hide side notch when minimized
                </h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Hide the side notch and let clicks pass through. Turn this off to restore it.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={isSideNotchHidden}
              onCheckedChange={(checked) => void handleHideSideNotchToggle(checked)}
              isDarkMode={isDarkMode}
              aria-label="Hide side notch when minimized"
            />
          </div>
        </Card>

        {/* Hide top notch */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TopNotchIcon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Hide top notch</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  No notch, hover effect, or haptic at the top of the screen. Click where it sits
                  to open it.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={true}
              disabled={true}
              onCheckedChange={(checked) => void handleBooleanSettingToggle('hideTopNotch', checked)}
              isDarkMode={isDarkMode}
              aria-label="Hide top notch"
            />
          </div>
        </Card>
      </div>

      {/* 4. Audio & Speech Section */}
      <div className="mb-8">
        <h3
          className={`text-xl font-bold mb-4 ${sectionTitleColor}`}
          style={{ letterSpacing: '-0.01em' }}
        >
          Audio &amp; Speech
        </h3>

        {/* Select default microphone */}
        <Card isDarkMode={isDarkMode} className="p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <MicIcon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Select default microphone</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Select the microphone VoiceDesk will use by default.
                </p>
              </div>
            </div>
            <div className="relative">
              <button
                ref={micTriggerRef}
                type="button"
                onClick={() => setMicDropdownOpen((prev) => !prev)}
                aria-haspopup="menu"
                aria-expanded={micDropdownOpen}
                className={`px-4 py-1.5 rounded-lg flex items-center gap-2 text-xs font-medium transition-all duration-200 focus:outline-none ${
                  isDarkMode
                    ? 'text-gray-200 border border-white/[0.04] bg-clip-padding bg-gradient-to-b from-white/[0.08] to-white/[0.01] hover:text-white hover:border-white/[0.08]'
                    : 'text-gray-700 border border-black/[0.04] bg-clip-padding bg-gradient-to-b from-white to-black/[0.02] hover:text-gray-900 hover:border-black/[0.08]'
                }`}
              >
                <span className="truncate">{selectedMicrophoneDisplay}</span>
                <ChevronsUpDownIcon
                  className={`h-3.5 w-3.5 flex-shrink-0 ${
                    isDarkMode ? 'text-gray-400' : 'text-gray-600'
                  }`}
                />
              </button>
              {micDropdownOpen &&
                (() => {
                  const menuContent = (
                    <>
                      <button
                        type="button"
                        aria-label="Close microphone menu"
                        className="fixed inset-0 z-[140] cursor-default bg-transparent"
                        onMouseDown={(event) => event.stopPropagation()}
                        onClick={(event) => {
                          event.stopPropagation()
                          setMicDropdownOpen(false)
                        }}
                      />
                      <div
                        ref={micMenuRef}
                        role="menu"
                        aria-label="Select default microphone"
                        onMouseDown={(event) => event.stopPropagation()}
                        onClick={(event) => event.stopPropagation()}
                        className={`fixed z-[150] min-w-[220px] overflow-y-auto overflow-x-hidden overscroll-contain rounded-2xl border backdrop-blur-xl p-2 shadow-2xl shadow-black/10 ${
                          isDarkMode
                            ? 'border-[var(--dark-modal-border)] bg-[var(--dark-modal-elevated)] text-gray-100'
                            : 'border-gray-200/80 bg-white/95 text-gray-900'
                        }`}
                        style={{
                          ...micMenuPosition,
                          backgroundColor: isDarkMode
                            ? 'var(--dark-modal-elevated)'
                            : 'rgba(255, 255, 255, 0.95)',
                          borderColor: isDarkMode
                            ? 'var(--dark-modal-border)'
                            : 'rgba(229, 231, 235, 0.8)'
                        }}
                      >
                        {microphoneMenuItems.map((item) => {
                          const isSelected = micDeviceId === item.deviceId
                          return (
                            <button
                              key={item.deviceId}
                              type="button"
                              role="menuitemradio"
                              value={item.deviceId}
                              aria-checked={isSelected}
                              title={item.rendered.description}
                              onClick={() => {
                                void handleSelectMicrophone(item.deviceId, item.rendered.title)
                              }}
                              className={`flex w-full cursor-pointer select-none items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium transition-all duration-150 ${
                                isSelected
                                  ? isDarkMode
                                    ? 'bg-white/10 text-gray-100'
                                    : 'bg-gray-100 text-gray-900'
                                  : isDarkMode
                                    ? 'text-gray-300 hover:bg-white/10'
                                    : 'text-gray-600 hover:bg-gray-100'
                              }`}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span className="truncate">{item.rendered.title}</span>
                                {item.rendered.badge && (
                                  <span
                                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                                      item.rendered.badge === 'Best Audio'
                                        ? isDarkMode
                                          ? 'bg-emerald-500/15 text-emerald-300'
                                          : 'bg-emerald-500/10 text-emerald-700'
                                        : isDarkMode
                                          ? 'bg-amber-500/15 text-amber-300'
                                          : 'bg-amber-500/10 text-amber-700'
                                    }`}
                                  >
                                    {item.rendered.badge}
                                  </span>
                                )}
                              </span>
                              {isSelected && (
                                <CheckIcon
                                  size={14}
                                  className={`h-3.5 w-3.5 shrink-0 ${
                                    isDarkMode ? 'text-gray-100' : 'text-gray-900'
                                  }`}
                                />
                              )}
                            </button>
                          )
                        })}
                      </div>
                    </>
                  )
                  return typeof document !== 'undefined' && document.body
                    ? createPortal(menuContent, document.body)
                    : menuContent
                })()}
            </div>
          </div>
        </Card>

        {/* Interaction sounds */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Volume2Icon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>Interaction sounds</h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Play a sound when VoiceDesk starts and stops recording.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={interactionSounds}
              onCheckedChange={(enabled) => {
                void handleBooleanSettingToggle('toggleSounds', enabled)
              }}
              isDarkMode={isDarkMode}
              aria-label="Interaction sounds"
            />
          </div>
        </Card>

        {/* Lower media volume while talking */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Volume2Icon size={20} className={`w-5 h-5 mr-1 ${iconColor}`} />
              <div>
                <h3 className={`text-sm font-medium ${titleColor}`}>
                  Lower media volume while talking
                </h3>
                <p className={`text-xs mt-0.5 ${descColor}`}>
                  Quiets music and other media while you talk, then restores it when you finish.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={muteWhenDictating}
              onCheckedChange={(enabled) => {
                void handleBooleanSettingToggle('muteWhenDictating', enabled)
              }}
              isDarkMode={isDarkMode}
              aria-label="Lower media volume while talking"
            />
          </div>
        </Card>
      </div>

      <TriggerKeyModal
        open={triggerKeyModalMode !== null}
        onOpenChange={(open) => {
          if (!open) setTriggerKeyModalMode(null)
        }}
        mode={triggerKeyModalMode ?? 'dictation'}
        title={triggerKeyModalMode === 'agent' ? 'Agent Mode' : 'Dictation Mode'}
        description={
          triggerKeyModalMode === 'agent'
            ? 'Ask AI to do things in Slack, Gmail, and more'
            : 'Hold to dictate'
        }
        shortcuts={triggerKeyModalMode === 'agent' ? agentHotkeys : dictationHotkeys}
        otherModeShortcuts={triggerKeyModalMode === 'agent' ? dictationHotkeys : agentHotkeys}
        handsFreeHotkey={handsFreeHotkey}
        onSaveShortcuts={(nextShortcuts) =>
          saveShortcut(
            triggerKeyModalMode === 'agent'
              ? { agentHotkeys: nextShortcuts }
              : { dictationHotkeys: nextShortcuts }
          )
        }
        isDarkMode={isDarkMode}
      />

      <SingleShortcutModal
        open={singleShortcutModal === 'hands-free'}
        onOpenChange={(open) => {
          if (!open) setSingleShortcutModal(null)
        }}
        editorId="hands-free"
        title="Hands-Free Dictation"
        description="Use either option to start and stop without holding a key"
        currentKeys={acceleratorToDisplayKeys(handsFreeHotkey)}
        registrationError={handsFreeHotkeyError}
        onSave={handleSaveHandsFreeKeys}
        isDarkMode={isDarkMode}
      />
    </div>
  )
}
