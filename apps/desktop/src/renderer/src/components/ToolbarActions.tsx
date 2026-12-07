import { useState } from 'react'
import type { JSX } from 'react'
import { WindowControls } from './WindowControls'
import { ProfileDrawer } from '../features/profile/ProfileDrawer'
import { useSystemTheme } from '../context/ThemeContext'

export interface ToolbarActionsProps {
  onOpenSettings: () => void
  onOpenHelpCenter: () => void
  userName?: string
}

function SunIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.42 1.42M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.42-1.42" />
    </svg>
  )
}

function MoonIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
    </svg>
  )
}

function AccountIcon(): JSX.Element {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21a8 8 0 0 1 16 0" />
    </svg>
  )
}

/**
 * Theme, account and window controls. Shared by the dashboard toolbar and the
 * global top-right controls on every other tab.
 */
export function ToolbarActions({
  onOpenSettings,
  onOpenHelpCenter,
  userName
}: ToolbarActionsProps): JSX.Element {
  const { isDarkMode, setTheme } = useSystemTheme()
  const [isProfileOpen, setIsProfileOpen] = useState(false)

  return (
    <>
      <button
        type="button"
        className="toolbar-btn toolbar-theme-btn"
        onClick={() => setTheme(isDarkMode ? 'light' : 'dark')}
        aria-label={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
        title={isDarkMode ? 'Switch to light mode' : 'Switch to dark mode'}
      >
        {isDarkMode ? <SunIcon /> : <MoonIcon />}
      </button>

      <div className="dashboard-toolbar-account">
        <button
          type="button"
          className="toolbar-btn toolbar-account-btn"
          onClick={() => setIsProfileOpen((open) => !open)}
          onMouseDown={(event) => event.stopPropagation()}
          aria-label="Account options"
          title="Account options"
          aria-expanded={isProfileOpen}
        >
          <AccountIcon />
        </button>
        <ProfileDrawer
          isOpen={isProfileOpen}
          onClose={() => setIsProfileOpen(false)}
          onOpenSettings={() => {
            setIsProfileOpen(false)
            onOpenSettings()
          }}
          onOpenHelpCenter={() => {
            setIsProfileOpen(false)
            onOpenHelpCenter()
          }}
          userName={userName}
          placement="below"
        />
      </div>

      <WindowControls />
    </>
  )
}
