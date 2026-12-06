import { useEffect, useState } from 'react'
import type { JSX } from 'react'
import { useSystemTheme } from '../../context/ThemeContext'
import { AccountSettingsTab } from './AccountSettingsTab'
import { AppearanceSettingsTab } from './AppearanceSettingsTab'
import { GeneralSettingsTab } from './GeneralSettingsTab'
// Subscription tab is temporarily disabled. The full implementation lives in
// ./SubscriptionSettingsTab.tsx — re-enable this import when subscriptions ship.
// import { SubscriptionSettingsTab } from './SubscriptionSettingsTab'
import {
  CloseIcon,
  // CreditCardIcon, // used by the (temporarily disabled) Subscription tab
  SettingsGearIcon,
  SunMoonIcon,
  UserRoundIcon
} from './icons'
import type { ProfileIconProps } from './icons'
import type { SettingsTabId } from './types'

export interface SettingsModalProps {
  isOpen: boolean
  onClose: () => void
  defaultTab?: SettingsTabId
  userEmail?: string
  userName?: string
  onSignOut?: () => void
}

export function SettingsModal({
  isOpen,
  onClose,
  defaultTab = 'general',
  userEmail,
  userName,
  onSignOut
}: SettingsModalProps): JSX.Element | null {
  const { isDarkMode } = useSystemTheme()
  const [activeTab, setActiveTab] = useState<SettingsTabId>(defaultTab)

  useEffect(() => {
    if (isOpen) {
      setActiveTab(defaultTab)
    }
  }, [isOpen, defaultTab])

  useEffect(() => {
    if (!isOpen) return

    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    return () => {
      document.removeEventListener('keydown', handleKeyDown)
    }
  }, [isOpen, onClose])

  if (!isOpen) return null

  const tabs: Array<{
    id: SettingsTabId
    label: string
    icon: (props: ProfileIconProps) => JSX.Element
  }> = [
    { id: 'general', label: 'General', icon: SettingsGearIcon },
    { id: 'appearance', label: 'Appearance', icon: SunMoonIcon },
    // TODO(subscription): Wire this tab up when we build the subscription feature.
    // The full implementation is ready in ./SubscriptionSettingsTab.tsx — re-enable
    // this entry (and the corresponding render block below) to bring it back.
    // { id: 'subscription', label: 'Subscription', icon: CreditCardIcon },
    { id: 'account', label: 'Account', icon: UserRoundIcon }
  ]

  return (
    <div
      className="fixed inset-0 z-[100]"
      style={{
        backgroundColor: isDarkMode ? 'rgba(0, 0, 0, 0.75)' : 'rgba(0, 0, 0, 0.5)'
      }}
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className={`fixed top-[50%] left-[50%] z-[110] w-full max-w-[calc(100%-2rem)] translate-x-[-50%] translate-y-[-50%] rounded-2xl border shadow-lg duration-200 sm:max-w-lg focus:outline-none ${
          isDarkMode
            ? 'bg-[var(--dark-modal-background)] border-[var(--dark-modal-border)] text-gray-100 shadow-[var(--dark-modal-shadow)]'
            : 'bg-white border-gray-200 text-gray-900'
        } p-0 gap-0 overflow-hidden flex`}
        style={{
          width: '1050px',
          height: '600px',
          maxWidth: '90vw',
          maxHeight: '85vh',
          backgroundColor: isDarkMode ? 'var(--dark-modal-background)' : '#f5f5f5',
          border: isDarkMode
            ? '1px solid var(--dark-modal-border)'
            : '1px solid rgba(0, 0, 0, 0.06)',
          display: 'flex'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex w-full h-full">
          {/* Left Navigation Rail */}
          <div
            className="flex flex-col py-6 px-3"
            style={{
              width: '200px',
              // Keep both sides of the modal on one graphite surface. The
              // divider and active tab provide hierarchy without making the
              // navigation rail look like a separate, darker theme.
              backgroundColor: isDarkMode ? 'var(--dark-modal-background)' : 'rgba(0, 0, 0, 0.02)',
              borderRight: isDarkMode
                ? '1px solid var(--dark-modal-divider)'
                : '1px solid rgba(0, 0, 0, 0.06)'
            }}
          >
            <h2
              className={`text-lg font-semibold px-3 mb-4 ${
                isDarkMode ? 'text-gray-100' : 'text-gray-900'
              }`}
            >
              Settings
            </h2>
            <nav className="flex flex-col gap-1" role="tablist" aria-label="Settings">
              {tabs.map((tab) => {
                const Icon = tab.icon
                const isActive = activeTab === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTab(tab.id)}
                    className={`flex items-center gap-3 px-3 py-2.5 rounded-lg transition-all duration-200 ${
                      isActive ? 'backdrop-blur-sm' : ''
                    }`}
                    style={
                      isActive
                        ? isDarkMode
                          ? {
                              background: 'var(--dark-segment-track)',
                              border: '1px solid var(--dark-border-subtle)',
                              boxShadow: 'inset 0 1px 0 var(--dark-surface-highlight)',
                              color: 'rgba(255, 255, 255, 0.95)'
                            }
                          : {
                              background:
                                'linear-gradient(-75deg, rgba(230, 245, 255, 0.08), rgba(255, 255, 255, 0.2), rgba(230, 245, 255, 0.08))',
                              boxShadow:
                                'inset 0 2px 2px 0 rgba(0, 0, 0, 0.05), inset 0 -2px 2px 0 rgba(255, 255, 255, 0.5), 0 4px 2px -2px rgba(30, 30, 30, 0.15), inset 0 0 1.6px 4px rgba(210, 235, 255, 0.2)',
                              border: '1px solid transparent',
                              color: 'rgba(0, 0, 0, 0.9)'
                            }
                        : {
                            backgroundColor: 'transparent',
                            border: '1px solid transparent',
                            color: isDarkMode ? 'rgba(255, 255, 255, 0.6)' : 'rgba(0, 0, 0, 0.5)'
                          }
                    }
                    onMouseEnter={(e) => {
                      if (!isActive) {
                        e.currentTarget.style.backgroundColor = isDarkMode
                          ? 'rgba(255, 255, 255, 0.04)'
                          : 'rgba(0, 0, 0, 0.04)'
                        e.currentTarget.style.color = isDarkMode
                          ? 'rgba(255, 255, 255, 0.8)'
                          : 'rgba(0, 0, 0, 0.7)'
                      }
                    }}
                    onMouseLeave={(e) => {
                      if (!isActive) {
                        e.currentTarget.style.backgroundColor = 'transparent'
                        e.currentTarget.style.boxShadow = 'none'
                        e.currentTarget.style.color = isDarkMode
                          ? 'rgba(255, 255, 255, 0.6)'
                          : 'rgba(0, 0, 0, 0.5)'
                      }
                    }}
                  >
                    <Icon
                      className="w-4 h-4 flex-shrink-0"
                      strokeWidth={isActive ? 2.5 : 2}
                      aria-hidden="true"
                    />
                    <span className="text-sm" style={{ fontWeight: isActive ? 500 : 400 }}>
                      {tab.label}
                    </span>
                  </button>
                )
              })}
            </nav>
          </div>

          {/* Right Content Area */}
          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
            <div
              className="flex items-center justify-between px-6 flex-shrink-0"
              style={{ height: '52px' }}
            >
              <h2
                className={`text-base font-semibold ${
                  isDarkMode ? 'text-gray-100' : 'text-gray-900'
                }`}
              >
                {tabs.find((t) => t.id === activeTab)?.label}
              </h2>
            </div>
            <div
              className="flex-1 px-6 pb-6 pt-5 scrollbar-transparent-track"
              style={{
                overflowY: 'auto',
                overflowX: 'hidden',
                WebkitMaskImage: 'linear-gradient(to bottom, transparent 0, #000 20px)',
                maskImage: 'linear-gradient(to bottom, transparent 0, #000 20px)'
              }}
            >
              {activeTab === 'general' && <GeneralSettingsTab isDarkMode={isDarkMode} />}
              {activeTab === 'appearance' && <AppearanceSettingsTab isDarkMode={isDarkMode} />}
              {/* TODO(subscription): See ./SubscriptionSettingsTab.tsx — re-enable when subscriptions ship. */}
              {/* {activeTab === 'subscription' && <SubscriptionSettingsTab isDarkMode={isDarkMode} />} */}
              {activeTab === 'account' && (
                <AccountSettingsTab
                  isDarkMode={isDarkMode}
                  onClose={onClose}
                  userEmail={userEmail}
                  userName={userName}
                  onSignOut={onSignOut}
                />
              )}
            </div>
          </div>
        </div>

        {/* Close button (DialogContent) */}
        <button
          type="button"
          onClick={onClose}
          className={`absolute top-4 right-4 rounded-sm opacity-70 transition-opacity hover:opacity-100 focus:outline-none disabled:pointer-events-none [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 ${
            isDarkMode ? 'text-gray-400 hover:text-gray-100' : 'text-gray-600 hover:text-gray-900'
          }`}
        >
          <CloseIcon size={16} />
          <span className="sr-only">Close</span>
        </button>
      </div>
    </div>
  )
}
