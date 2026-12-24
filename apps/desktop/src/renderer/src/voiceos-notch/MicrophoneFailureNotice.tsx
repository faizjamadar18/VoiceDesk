import { useEffect, useId, useRef, useState, type JSX, type ReactNode } from 'react'
import {
  getNotchMicFailureTitle,
  type MicNoticeReason
} from '../../../shared/mic-notice'
import {
  getAvailableMicrophones,
  microphoneToRender,
  type MicrophoneOption
} from '../features/profile/microphone'
import { detectShortcutPlatform } from '../features/profile/shortcut-keys'

function MicIcon(): JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="kestrel-mic-notice-icon"
      aria-hidden="true"
    >
      <path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" x2="12" y1="19" y2="22" />
    </svg>
  )
}

function ChevronDownIcon({ rotated }: { rotated: boolean }): JSX.Element {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="kestrel-mic-notice-icon"
      style={{ transform: rotated ? 'rotate(180deg)' : undefined }}
      aria-hidden="true"
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  )
}

function Settings2Icon(): JSX.Element {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="kestrel-mic-notice-icon"
      aria-hidden="true"
    >
      <path d="M20 7h-9" />
      <path d="M14 17H5" />
      <circle cx="17" cy="17" r="3" />
      <circle cx="7" cy="7" r="3" />
    </svg>
  )
}

export interface NotchMicrophonePickerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onRequestKeyboardFocus: () => void
  micDeviceId: string
  onSelectMic: (deviceId: string, title: string) => void
  triggerLabel: string
  trailingContent: ReactNode
}

export function NotchMicrophonePicker({
  open,
  onOpenChange,
  onRequestKeyboardFocus,
  micDeviceId,
  onSelectMic,
  triggerLabel,
  trailingContent
}: NotchMicrophonePickerProps): JSX.Element {
  const [microphones, setMicrophones] = useState<MicrophoneOption[]>([])
  const [loading, setLoading] = useState(false)
  const listId = useId()
  const triggerRef = useRef<HTMLButtonElement | null>(null)

  const closePicker = (): void => {
    onOpenChange(false)
    triggerRef.current?.focus?.()
  }

  useEffect(() => {
    if (!open) return
    let active = true
    const refresh = async (): Promise<void> => {
      setLoading(true)
      const devices = await getAvailableMicrophones()
      if (active) {
        setMicrophones(devices)
        setLoading(false)
      }
    }
    void refresh()
    const unsubscribe = window.kestrel?.onForceAudioDeviceReload?.(() => {
      void refresh()
    })
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    const handleDeviceChange = (): void => {
      void refresh()
    }
    mediaDevices?.addEventListener?.('devicechange', handleDeviceChange)
    return () => {
      active = false
      unsubscribe?.()
      mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange)
    }
  }, [open])

  const selectedLabel = microphoneToRender({
    deviceId: micDeviceId || 'default',
    label: micDeviceId || 'default'
  }).title
  const options: MicrophoneOption[] = [{ deviceId: 'default', label: 'default' }, ...microphones]

  return (
    <div
      data-agent-notch-skip-focus=""
      onPointerDown={onRequestKeyboardFocus}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.stopPropagation()
          closePicker()
        }
      }}
      className="kestrel-mic-picker"
    >
      <div className="kestrel-mic-notice-grid">
        <button
          ref={triggerRef}
          type="button"
          aria-label={`${triggerLabel}: ${selectedLabel}`}
          aria-expanded={open}
          aria-controls={listId}
          title={`Select microphone: ${selectedLabel}`}
          onClick={() => onOpenChange(!open)}
          className="kestrel-mic-notice-btn"
        >
          <MicIcon />
          <span className="kestrel-mic-notice-label">{triggerLabel}</span>
          <ChevronDownIcon rotated={open} />
        </button>
        {trailingContent}
      </div>
      {open && (
        <fieldset
          id={listId}
          aria-busy={loading}
          className="kestrel-mic-picker-list"
          style={{
            minWidth: 0,
            maxHeight: 180,
            overflowY: 'auto',
            overscrollBehavior: 'contain'
          }}
        >
          <legend className="kestrel-sr-only">Select microphone</legend>
          {options.map((mic) => {
            const title = microphoneToRender(mic).title
            const selected = (micDeviceId || 'default') === mic.deviceId
            return (
              <label
                key={mic.deviceId}
                className={`kestrel-mic-picker-option${selected ? ' is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name={listId}
                  value={mic.deviceId}
                  checked={selected}
                  onChange={() => {
                    onSelectMic(mic.deviceId, title)
                    closePicker()
                  }}
                  style={{ accentColor: '#ffffff' }}
                />
                <span className="kestrel-mic-picker-option-title">{title}</span>
              </label>
            )
          })}
          {loading && (
            <div role="status" className="kestrel-mic-picker-loading">
              Loading…
            </div>
          )}
        </fieldset>
      )}
    </div>
  )
}

export interface MicrophoneFailureNoticeProps {
  reason: MicNoticeReason
  micDeviceId: string
  onSelectMic: (deviceId: string, title: string) => void
  onOpenSettings: () => void
  microphonePickerOpen: boolean
  onMicrophonePickerOpenChange: (open: boolean) => void
  onRequestKeyboardFocus: () => void
}

export function MicrophoneFailureNotice({
  reason,
  micDeviceId,
  onSelectMic,
  onOpenSettings,
  microphonePickerOpen,
  onMicrophonePickerOpenChange,
  onRequestKeyboardFocus
}: MicrophoneFailureNoticeProps): JSX.Element {
  const platform = detectShortcutPlatform()
  const audioSettingsLabel =
    platform === 'darwin'
      ? 'Mac audio settings'
      : platform === 'win32'
        ? 'Windows audio settings'
        : 'Sound Settings'
  const permissionBlocked = reason === 'permission-denied'
  const title = getNotchMicFailureTitle(reason)

  const settingsButton = (
    <button
      type="button"
      title={permissionBlocked ? 'Allow' : audioSettingsLabel}
      onClick={(event) => {
        event.stopPropagation()
        onMicrophonePickerOpenChange(false)
        onOpenSettings()
      }}
      className="kestrel-mic-notice-btn"
    >
      <Settings2Icon />
      <span className="kestrel-mic-notice-label">
        {permissionBlocked ? 'Allow' : audioSettingsLabel}
      </span>
    </button>
  )

  return (
    <section
      aria-label={title}
      data-agent-notch-skip-focus=""
      onPointerDown={onRequestKeyboardFocus}
      className="kestrel-mic-notice"
    >
      <div role="status" aria-live="polite" title={title} className="kestrel-mic-notice-title">
        {title}
      </div>
      {permissionBlocked ? (
        settingsButton
      ) : (
        <NotchMicrophonePicker
          open={microphonePickerOpen}
          onOpenChange={onMicrophonePickerOpenChange}
          onRequestKeyboardFocus={onRequestKeyboardFocus}
          micDeviceId={micDeviceId}
          onSelectMic={onSelectMic}
          triggerLabel="Change mic"
          trailingContent={settingsButton}
        />
      )}
    </section>
  )
}
