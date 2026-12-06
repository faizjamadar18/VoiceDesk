import { useEffect, useMemo, useState } from 'react'
import type { JSX } from 'react'
import {
  DEFAULT_DICTATION_HOTKEY,
  DEFAULT_HANDS_FREE_HOTKEY,
  DEFAULT_HOTKEY,
  type KestrelRuntimeState,
  type KestrelSettings
} from '../../../../shared/types'
import { Card } from './Card'
import { HandsFreeShortcutOptions } from './HandsFreeShortcutOptions'
import { KeyboardKey } from './KeyTile'
import { SingleShortcutModal } from './SingleShortcutModal'
import { ToggleSwitch } from './ToggleSwitch'
import { TriggerKeyModal } from './TriggerKeyModal'
import {
  type ShortcutMode,
  acceleratorToDisplayKeys,
  detectShortcutPlatform,
  ipcErrorMessage,
  validateHandsFreeKeys
} from './shortcut-keys'
import {
  AISparkleIcon,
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

export function GeneralSettingsTab({
  isDarkMode = true
}: {
  isDarkMode?: boolean
}): JSX.Element {
  const platform = useMemo(() => detectShortcutPlatform(), [])

  // Shortcut states
  const [dictationDoubleTapEnabled, setDictationDoubleTapEnabled] = useState(true)
  const [agentDoubleTapEnabled, setAgentDoubleTapEnabled] = useState(true)
  const [agentHotkeys, setAgentHotkeys] = useState<string[]>([DEFAULT_HOTKEY])
  const [dictationHotkeys, setDictationHotkeys] = useState<string[]>([DEFAULT_DICTATION_HOTKEY])
  const [handsFreeHotkey, setHandsFreeHotkey] = useState<string>(DEFAULT_HANDS_FREE_HOTKEY)
  const [handsFreeHotkeyError, setHandsFreeHotkeyError] = useState<string | null>(null)
  const [triggerKeyModalMode, setTriggerKeyModalMode] = useState<ShortcutMode | null>(null)
  const [singleShortcutModal, setSingleShortcutModal] = useState<'hands-free' | null>(null)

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
  }

  const applyRuntimeState = (next: Partial<KestrelRuntimeState> | null | undefined): void => {
    if (!next) return
    if ('handsFreeHotkeyError' in next) {
      setHandsFreeHotkeyError(next.handsFreeHotkeyError ?? null)
    }
  }

  // Reflect the shortcuts and registration state the main process actually holds.
  useEffect(() => {
    let active = true
    const apply = (next: Partial<KestrelSettings> | null | undefined): void => {
      if (active) applySettings(next)
    }
    const applyState = (next: Partial<KestrelRuntimeState> | null | undefined): void => {
      if (active) applyRuntimeState(next)
    }
    void Promise.resolve(window.kestrel?.getSettings?.())
      .then(apply)
      .catch(() => undefined)
    void Promise.resolve(window.kestrel?.getState?.())
      .then(applyState)
      .catch(() => undefined)
    const unsubscribeSettings = window.kestrel?.onSettingsChanged?.(apply)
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

  const handleDoubleTapToggle = async (
    key: 'dictationDoubleTapEnabled' | 'agentDoubleTapEnabled',
    enabled: boolean
  ): Promise<void> => {
    const previous = key === 'dictationDoubleTapEnabled' ? dictationDoubleTapEnabled : agentDoubleTapEnabled
    const setter =
      key === 'dictationDoubleTapEnabled' ? setDictationDoubleTapEnabled : setAgentDoubleTapEnabled
    setter(enabled)
    const save = window.kestrel?.saveSettings
    if (!save) return
    try {
      const result = await save({ [key]: enabled })
      applySettings(result.settings)
      applyRuntimeState(result.state)
    } catch {
      setter(previous)
    }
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

  // General options
  const [launchAtLogin, setLaunchAtLogin] = useState(true)
  const [startInBackground, setStartInBackground] = useState(false)
  const [closeToTray, setCloseToTray] = useState(true)

  // Visibility options
  const [dictationPill, setDictationPill] = useState(false)
  const [hideSideNotch, setHideSideNotch] = useState(false)
  const [hideTopNotch, setHideTopNotch] = useState(false)

  // Audio options
  const [selectedMic, setSelectedMic] = useState('Auto select')
  const [micDropdownOpen, setMicDropdownOpen] = useState(false)
  const [interactionSounds, setInteractionSounds] = useState(true)
  const [muteWhenDictating, setMuteWhenDictating] = useState(true)

  const microphoneOptions = ['Auto select', 'Default - Microphone Array']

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
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <MicIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Dictation Mode</h3>
                <p className="voiceos-row-desc">Hold to dictate</p>
              </div>
            </div>
            <div className="voiceos-setting-controls">
              <div className="settings-keys-group">
                <KeyTile label="Ctrl" sublabel="control" />
                <KeyTile label="⇧" sublabel="shift" />
              </div>
              <button type="button" className="voiceos-change-btn">
                Change
              </button>
            </div>
          </div>
        </Card>

        {/* Card 3: Hands-Free Dictation */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="voiceos-setting-row items-start">
            <div className="voiceos-setting-copy flex items-start gap-2">
              <HandIcon size={20} className="text-gray-300 mt-0.5" />
              <div>
                <h3 className="voiceos-row-title">Hands-Free Dictation</h3>
                <p className="voiceos-row-desc">
                  Use either option to start and stop without holding a key
                </p>
              </div>
            </div>
            <div className="voiceos-hands-free-container">
              {/* Option 1: Double tap */}
              <div className="voiceos-option-tile">
                <div className="voiceos-option-info">
                  <span className="voiceos-option-title">Double tap</span>
                  <span className="voiceos-option-subtitle">Uses your Dictation shortcut</span>
                </div>
                <div className="flex items-center gap-3">
                  <div className="settings-keys-group">
                    <KeyTile label="Ctrl" sublabel="control" />
                    <KeyTile label="⇧" sublabel="shift" />
                  </div>
                  <AppleSwitch
                    checked={dictationDoubleTap}
                    onToggle={() => setDictationDoubleTap((prev) => !prev)}
                    label="Hands-Free Dictation: Double tap"
                  />
                </div>
              </div>

              {/* Option 2: Press once */}
              <div className="voiceos-option-tile">
                <div className="voiceos-option-info">
                  <span className="voiceos-option-title">Press once</span>
                </div>
                <div className="flex items-center gap-2">
                  <div className="settings-keys-group">
                    <KeyTile label="Ctrl" sublabel="control" />
                    <KeyTile label="⇧" sublabel="shift" />
                    <KeyTile label="space" sublabel="space" />
                  </div>
                  <button type="button" className="voiceos-change-btn">
                    Change
                  </button>
                </div>
              </div>
            </div>
          </div>
        </Card>

        {/* Card 4: Hands-Free Agent */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="voiceos-setting-row items-start">
            <div className="voiceos-setting-copy flex items-start gap-2">
              <HandIcon size={20} className="text-gray-300 mt-0.5" />
              <div>
                <h3 className="voiceos-row-title">Hands-Free Agent</h3>
                <p className="voiceos-row-desc">
                  Double-tap your Agent shortcut to speak without holding a key
                </p>
              </div>
            </div>
            <div className="voiceos-hands-free-container">
              <div className="voiceos-option-tile">
                <div className="voiceos-option-info">
                  <span className="voiceos-option-title">Double tap</span>
                  <span className="voiceos-option-subtitle">Uses your Agent shortcut</span>
                </div>
                <div className="flex items-center gap-3">
                  <div className="settings-keys-group">
                    <KeyTile label="Alt" sublabel="alt" />
                    <KeyTile label="Ctrl" sublabel="control" />
                  </div>
                  <AppleSwitch
                    checked={agentDoubleTap}
                    onToggle={() => setAgentDoubleTap((prev) => !prev)}
                    label="Hands-Free Agent: Double tap"
                  />
                </div>
              </div>
            </div>
          </div>
        </Card>

        {/* Card 5: Paste Last Transcript */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <ClipboardPasteIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Paste Last Transcript</h3>
                <p className="voiceos-row-desc">Press to paste your most recent dictation</p>
              </div>
            </div>
            <div className="voiceos-setting-controls">
              <div className="settings-keys-group">
                <KeyTile label="Ctrl" sublabel="control" />
                <KeyTile label="⇧" sublabel="shift" />
                <KeyTile label="V" sublabel="v" />
              </div>
              <button type="button" className="voiceos-change-btn">
                Change
              </button>
            </div>
          </div>
        </Card>

        {/* Card 6: Open sidebar */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <SideNotchIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Open sidebar</h3>
                <p className="voiceos-row-desc">
                  Hold the modifier keys and tap the shortcut to open. Use ↑/↓ or tap again to switch tasks; release to select.
                </p>
              </div>
            </div>
            <div className="voiceos-setting-controls">
              <div className="settings-keys-group">
                <KeyTile label="Ctrl" sublabel="control" />
                <KeyTile label="Space" sublabel="space" />
              </div>
              <button type="button" className="voiceos-change-btn">
                Change
              </button>
            </div>
          </div>
        </Card>
      </div>

      {/* 2. General Section */}
      <div className="voiceos-settings-section">
        <h3 className="voiceos-section-header">General</h3>

        {/* Languages */}
        <Card isDarkMode={isDarkMode} className="p-5">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <GlobeIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Languages</h3>
                <p className="voiceos-row-desc">
                  Select the languages for dictation. VoiceDesk will automatically detect.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="voiceos-language-badge">
                <span>English (US)</span>
                <span className="voiceos-primary-pill">Primary</span>
              </div>
            </div>
          </div>
        </Card>

        {/* Launch at Login with Windows nested background option */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div>
            <div className="voiceos-setting-row">
              <div className="voiceos-setting-copy flex items-center gap-2">
                <LogInIcon size={20} className="text-gray-300" />
                <div>
                  <h3 className="voiceos-row-title">Launch at Login</h3>
                  <p className="voiceos-row-desc">Open VoiceDesk automatically when your computer starts.</p>
                </div>
              </div>
              <AppleSwitch
                checked={launchAtLogin}
                onToggle={() => setLaunchAtLogin((prev) => !prev)}
                label="Launch at Login"
              />
            </div>

            {/* Nested Windows startInBackground */}
            <div className={`voiceos-nested-subrow ${launchAtLogin ? '' : 'opacity-50'}`}>
              <div className="voiceos-setting-copy">
                <h4 className="voiceos-row-title">Start in background</h4>
                <p className="voiceos-row-desc">
                  Keep the window hidden at startup. Open VoiceDesk from the system tray.
                </p>
              </div>
              <AppleSwitch
                checked={startInBackground}
                disabled={!launchAtLogin}
                onToggle={() => setStartInBackground((prev) => !prev)}
                label="Start in background"
              />
            </div>
          </div>
        </Card>

        {/* Close to tray */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <CloseIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Close to tray</h3>
                <p className="voiceos-row-desc">
                  Minimize to system tray instead of quitting when you close the window.
                </p>
              </div>
            </div>
            <AppleSwitch
              checked={closeToTray}
              onToggle={() => setCloseToTray((prev) => !prev)}
              label="Close to tray"
            />
          </div>
        </Card>

        {/* Context Awareness */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <SparklesIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Context Awareness</h3>
                <p className="voiceos-row-desc">
                  Use limited text content from the app to spell names correctly
                </p>
              </div>
            </div>
            <AppleSwitch
              checked={contextAwareness}
              onToggle={() => setContextAwareness((prev) => !prev)}
              label="Context Awareness"
            />
          </div>
        </Card>
      </div>

      {/* 3. Visibility Section */}
      <div className="voiceos-settings-section">
        <h3 className="voiceos-section-header">Visibility</h3>

        {/* Hide dictation pill */}
        <Card isDarkMode={isDarkMode} className="p-5">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <EyeOffIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Hide dictation pill</h3>
                <p className="voiceos-row-desc">
                  Only show the pill while you&apos;re dictating, not all the time.
                </p>
              </div>
            </div>
            <AppleSwitch
              checked={dictationPill}
              onToggle={() => setDictationPill((prev) => !prev)}
              label="Hide dictation pill"
            />
          </div>
        </Card>

        {/* Hide side notch when minimized */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <SideNotchIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Hide side notch when minimized</h3>
                <p className="voiceos-row-desc">
                  Hide the side notch and let clicks pass through. Turn this off to restore it.
                </p>
              </div>
            </div>
            <AppleSwitch
              checked={hideSideNotch}
              onToggle={() => setHideSideNotch((prev) => !prev)}
              label="Hide side notch when minimized"
            />
          </div>
        </Card>

        {/* Hide top notch */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <MinusIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Hide top notch</h3>
                <p className="voiceos-row-desc">
                  No notch, hover effect, or haptic at the top of the screen. Click where it sits to open it.
                </p>
              </div>
            </div>
            <AppleSwitch
              checked={hideTopNotch}
              onToggle={() => setHideTopNotch((prev) => !prev)}
              label="Hide top notch"
            />
          </div>
        </Card>
      </div>

      {/* 4. Audio & Speech Section */}
      <div className="voiceos-settings-section">
        <h3 className="voiceos-section-header">Audio & Speech</h3>

        {/* Select default microphone */}
        <Card isDarkMode={isDarkMode} className="p-5">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <MicIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Select default microphone</h3>
                <p className="voiceos-row-desc">Select the microphone VoiceDesk will use by default.</p>
              </div>
            </div>
            <div className="voiceos-select-wrapper">
              <select
                value={selectedMic}
                onChange={(e) => setSelectedMic(e.target.value)}
                className="voiceos-select"
              >
                <option value="Auto select">Auto select</option>
                <option value="Default - Microphone Array">Default - Microphone Array</option>
              </select>
            </div>
          </div>
        </Card>

        {/* Interaction sounds */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <Volume2Icon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Interaction sounds</h3>
                <p className="voiceos-row-desc">
                  Play a sound when VoiceDesk starts and stops recording.
                </p>
              </div>
            </div>
            <AppleSwitch
              checked={interactionSounds}
              onToggle={() => setInteractionSounds((prev) => !prev)}
              label="Interaction sounds"
            />
          </div>
        </Card>

        {/* Lower media volume while talking */}
        <Card isDarkMode={isDarkMode} className="p-5 mt-4">
          <div className="voiceos-setting-row">
            <div className="voiceos-setting-copy flex items-center gap-2">
              <VolumeXIcon size={20} className="text-gray-300" />
              <div>
                <h3 className="voiceos-row-title">Lower media volume while talking</h3>
                <p className="voiceos-row-desc">
                  Quiets music and other media while you talk, then restores it when you finish.
                </p>
              </div>
            </div>
            <AppleSwitch
              checked={muteWhenDictating}
              onToggle={() => setMuteWhenDictating((prev) => !prev)}
              label="Lower media volume while talking"
            />
          </div>
        </Card>
      </div>
    </div>
  )
}

