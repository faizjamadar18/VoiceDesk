import { useEffect, useRef } from 'react'
import type { JSX } from 'react'
import { useSystemTheme } from '../../context/ThemeContext'
import lensOverlay from '../../voiceos-notch/assets/lens.png'
import { HelpCircleIcon, SettingsGearIcon } from './icons'

export interface ProfileDrawerProps {
  isOpen: boolean
  onClose: () => void
  onOpenSettings: () => void
  onOpenHelpCenter: () => void
  userName?: string
  isCollapsed?: boolean
  placement?: 'above' | 'below'
}

export function ProfileDrawer({
  isOpen,
  onClose,
  onOpenSettings,
  onOpenHelpCenter,
  userName = 'Faiz',
  isCollapsed = false,
  placement = 'above'
}: ProfileDrawerProps): JSX.Element | null {
  const popoverRef = useRef<HTMLDivElement>(null)
  const { isDarkMode } = useSystemTheme()

  useEffect(() => {
    if (!isOpen) return

    function handlePointerDown(e: MouseEvent) {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        onClose()
      }
    }

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose()
      }
    }

    document.addEventListener('mousedown', handlePointerDown)
    document.addEventListener('keydown', handleKeyDown)

    return () => {
      document.removeEventListener('mousedown', handlePointerDown)
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  return (
    <div
      ref={popoverRef}
      role="menu"
      aria-label="Account options"
      className="absolute bottom-full left-0 right-0 mb-2 z-[9999]"
      style={{
        // Collapsed sidebar is too narrow for a usable menu; let the popup
        // outgrow the trigger to the right in that case only.
        minWidth: isCollapsed ? '192px' : undefined,
        opacity: 1,
        transform: 'translateY(0) scale(1)',
        pointerEvents: 'auto',
        // Match the dashboard cards rather than the darker content canvas so
        // this reads as an elevated menu in both themes.
        background: isDarkMode
          ? 'var(--dark-dashboard-card-background)'
          : 'linear-gradient(165deg, rgb(252, 252, 252), rgb(248, 248, 248))',
        border: isDarkMode
          ? '1px solid rgba(255, 255, 255, 0.08)'
          : '1px solid rgba(255, 255, 255, 0.8)',
        boxShadow: isDarkMode ? '0 4px 20px rgba(0, 0, 0, 0.5)' : '0 4px 20px rgba(0, 0, 0, 0.15)',
        borderRadius: '12px',
        padding: '4px',
        transition: 'opacity 150ms ease-out, transform 150ms ease-out'
      }}
    >
      <div className="flex items-center gap-2.5 px-3 py-2">
        <span
          className="profile-drawer-avatar flex-shrink-0"
          aria-hidden="true"
          style={{ width: '24px', height: '24px' }}
        >
          <span className="profile-drawer-avatar-text">
            {(userName || 'User').charAt(0).toUpperCase()}
          </span>
          <img src={lensOverlay} alt="" className="profile-drawer-avatar-lens" />
        </span>
        <p
          className="text-sm font-medium truncate"
          style={{ color: isDarkMode ? 'rgba(255, 255, 255, 0.7)' : 'rgba(0, 0, 0, 0.6)' }}
        >
          {userName}
        </p>
      </div>

      <div
        className="mx-2 mb-1"
        style={{
          height: '1px',
          backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.08)' : 'rgba(0, 0, 0, 0.08)'
        }}
      />

      <div className="space-y-1">
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose()
            onOpenSettings()
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium transition-colors duration-150"
          style={{
            backgroundColor: 'transparent',
            color: isDarkMode ? 'rgba(255, 255, 255, 0.7)' : 'rgba(0, 0, 0, 0.6)',
            borderRadius: '8px'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = isDarkMode
              ? 'rgba(255, 255, 255, 0.08)'
              : 'rgba(0, 0, 0, 0.06)'
            e.currentTarget.style.color = isDarkMode
              ? 'rgba(255, 255, 255, 0.95)'
              : 'rgba(0, 0, 0, 0.9)'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent'
            e.currentTarget.style.color = isDarkMode
              ? 'rgba(255, 255, 255, 0.7)'
              : 'rgba(0, 0, 0, 0.6)'
          }}
        >
          <SettingsGearIcon className="w-4 h-4" />
          Settings
        </button>

        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose()
            onOpenHelpCenter()
          }}
          className="w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium transition-colors duration-150"
          style={{
            backgroundColor: 'transparent',
            color: isDarkMode ? 'rgba(255, 255, 255, 0.7)' : 'rgba(0, 0, 0, 0.6)',
            borderRadius: '8px'
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.backgroundColor = isDarkMode
              ? 'rgba(255, 255, 255, 0.08)'
              : 'rgba(0, 0, 0, 0.06)'
            e.currentTarget.style.color = isDarkMode
              ? 'rgba(255, 255, 255, 0.95)'
              : 'rgba(0, 0, 0, 0.9)'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.backgroundColor = 'transparent'
            e.currentTarget.style.color = isDarkMode
              ? 'rgba(255, 255, 255, 0.7)'
              : 'rgba(0, 0, 0, 0.6)'
          }}
        >
          <HelpCircleIcon className="w-4 h-4" />
          Help Center
        </button>
      </div>
    </div>
  )
}
