import type { JSX } from 'react'
import { AlertTriangleIcon } from './icons'

export const SCREEN_PERMISSION_NEEDED_MESSAGE =
  'Screen Recording permission is required. Grant it in System Settings, then restart VoiceDesk.'

export interface ScreenPermissionNoticeProps {
  isDarkMode: boolean
  layout?: 'section' | 'modal'
  onOpenSystemSettings?: () => void
}

/**
 * Shared macOS Screen Recording warning banner + Open System Settings pill
 * used by both ActionsSection and ActionDetailModal.
 */
export function ScreenPermissionNotice({
  isDarkMode,
  layout = 'section',
  onOpenSystemSettings
}: ScreenPermissionNoticeProps): JSX.Element {
  const handleOpenSettings = (): void => {
    if (onOpenSystemSettings) {
      onOpenSystemSettings()
      return
    }
    void window.kestrel?.openScreenRecordingSettings?.()
  }

  const secondaryColor = isDarkMode ? '#98989d' : '#6e6e73'
  const pillClasses = isDarkMode
    ? 'bg-[rgba(120,120,128,0.28)] hover:bg-[rgba(120,120,128,0.38)] text-[#0a84ff]'
    : 'bg-[rgba(120,120,128,0.12)] hover:bg-[rgba(120,120,128,0.2)] text-[#007aff]'

  return (
    <div
      className={
        layout === 'modal'
          ? 'mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 sm:mt-auto'
          : 'mt-3 flex items-center justify-between gap-3'
      }
    >
      <div className="flex min-w-0 items-start gap-2">
        <AlertTriangleIcon
          size={14}
          className="mt-0.5 shrink-0"
          style={{ color: '#ff9f0a' }}
        />
        <p
          className={
            layout === 'modal'
              ? 'max-w-md text-[11px] leading-relaxed'
              : 'text-[11px] leading-relaxed'
          }
          style={{ color: secondaryColor }}
        >
          {SCREEN_PERMISSION_NEEDED_MESSAGE}
        </p>
      </div>
      <span className="shrink-0 whitespace-nowrap">
        <button
          type="button"
          onClick={handleOpenSettings}
          className={`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition-[background-color,transform] active:scale-[0.98] ${pillClasses}`}
        >
          Open System Settings
        </button>
      </span>
    </div>
  )
}
