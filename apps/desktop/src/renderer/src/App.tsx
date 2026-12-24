import { Fragment, useEffect, useRef, useState } from 'react'
import type { JSX, MouseEvent } from 'react'
import voiceDeskLogo from '../../../../../docs/assets/brand/logo.svg'
import lensOverlay from './voiceos-notch/assets/lens.png'
import { AgentThinkingOrb } from './voiceos-notch/orb'
import {
  getAgentVoiceCustomIcon,
  getAgentVoiceOptionById
} from './voiceos-notch/voices'
import { HistoryPage } from './features/history/HistoryPage'
import {
  DEFAULT_DICTATION_HOTKEY,
  DEFAULT_HOTKEY,
  type HistoryRecord,
  type KestrelSettings
} from '../../shared/types'
import { DictationPage } from './features/dictation/DictationPage'
import { AgentPage } from './features/agent/AgentPage'
import { AppsPage } from './features/apps/AppsPage'
import { SpeechModelsPage } from './features/speech-models/SpeechModelsPage'
import { LanguageModelsPage } from './features/language-models/LanguageModelsPage'
import { ProfileDrawer } from './features/profile/ProfileDrawer'
import { SettingsModal } from './features/profile/SettingsModal'
import { HelpCenterModal } from './features/profile/HelpCenterModal'
import { ChevronUpIcon } from './features/profile/icons'
import { KeyboardKey } from './features/profile/KeyTile'
import { getAvailableMicrophones, verifyStoredMicrophone } from './features/profile/microphone'
import { acceleratorToDisplayKeys, resolvePrimaryShortcut } from './features/profile/shortcut-keys'
import type { SettingsTabId } from './features/profile/types'
import type { TabId } from './components/Sidebar'
import {
  AISparkleIcon,
  BlocksIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  HomeIcon,
  LanguageModelsIcon,
  MicIcon,
  SpeechModelsIcon
} from './components/dashboard-icons'
import { UpdateButton } from './components/UpdateButton'
import { ThemeProvider, useSystemTheme } from './context/ThemeContext'
import { DashboardToolbar, type DashboardView } from './components/DashboardToolbar'
import { ToolbarActions } from './components/ToolbarActions'
import { ToastProvider } from './components/Toast'
import { LoginPage } from './features/auth/LoginPage'
import { useAuth } from './features/auth/useAuth'
import { OnboardingFlow } from './features/onboarding/OnboardingFlow'
import { resolveOnboardingCompleted } from './features/onboarding/onboarding-gate'
import { InsightsBody, useInsightsData } from './components/insights/InsightsTab'

interface NavItem {
  id: TabId
  label: string
  icon: JSX.Element
}

const COLLAPSED_SIDEBAR_WIDTH = 85
const EXPANDED_SIDEBAR_WIDTH = 220
const NAV_PADDING = 16
const ICON_SIZE = 20
const BORDER_WIDTH = 1
const BUTTON_WIDTH_COLLAPSED = COLLAPSED_SIDEBAR_WIDTH - NAV_PADDING * 2
const BUTTON_CONTENT_WIDTH = BUTTON_WIDTH_COLLAPSED - BORDER_WIDTH * 2
const ICON_LEFT_OFFSET = (BUTTON_CONTENT_WIDTH - ICON_SIZE) / 2

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: <HomeIcon /> },
  { id: 'dictation', label: 'Dictation', icon: <MicIcon /> },
  { id: 'agent', label: 'Agent', icon: <AISparkleIcon /> },
  { id: 'apps', label: 'Apps', icon: <BlocksIcon /> },
  { id: 'speech-models', label: 'Speech models', icon: <SpeechModelsIcon /> },
  { id: 'language-models', label: 'Language models', icon: <LanguageModelsIcon /> }
]

function getGreeting(hour: number): string {
  if (hour < 5) return 'Good evening'
  if (hour < 12) return 'Good morning'
  if (hour < 18) return 'Good afternoon'
  return 'Good evening'
}

function readInitialSettingsSync(): Partial<KestrelSettings> | null {
  try {
    return typeof window !== 'undefined' ? (window.kestrel?.getSettingsSync?.() ?? null) : null
  } catch {
    return null
  }
}

function extractProfileFirstName(settings: Partial<KestrelSettings> | null | undefined): string {
  return typeof settings?.agentMemory?.firstName === 'string'
    ? settings.agentMemory.firstName.trim()
    : ''
}

function trackShine(event: MouseEvent<HTMLElement>): void {
  const target = event.currentTarget
  const rect = target.getBoundingClientRect()
  target.style.setProperty('--mouse-x', `${((event.clientX - rect.left) / rect.width) * 100}%`)
  target.style.setProperty('--mouse-y', `${((event.clientY - rect.top) / rect.height) * 100}%`)
}

interface SidebarNavItemProps {
  icon: JSX.Element
  label: string
  isActive: boolean
  isCollapsed: boolean
  onClick: () => void
}

function SidebarNavItem({
  icon,
  label,
  isActive,
  isCollapsed,
  onClick
}: SidebarNavItemProps): JSX.Element {
  const { isDarkMode } = useSystemTheme()

  const liquidGlassClasses = isActive
    ? `liquid-glass-sidebar-tab liquid-glass-sidebar-tab--no-shimmer liquid-glass-sidebar-tab--cursor-shine ${
        isDarkMode
          ? 'liquid-glass-sidebar-tab--dark liquid-glass-sidebar-tab--cursor-shine--dark'
          : 'liquid-glass-sidebar-tab--light liquid-glass-sidebar-tab--cursor-shine--light'
      }`
    : ''

  return (
    <button
      type="button"
      onClick={onClick}
      onMouseMove={trackShine}
      aria-label={label}
      aria-current={isActive ? 'page' : undefined}
      className={`nav-item group relative flex items-center select-none overflow-hidden ${liquidGlassClasses}`}
      style={{
        width: '100%',
        height: '44px',
        paddingLeft: `${ICON_LEFT_OFFSET}px`,
        paddingRight: isCollapsed ? `${ICON_LEFT_OFFSET}px` : '16px',
        gap: '12px',
        backgroundColor: 'transparent',
        border: '1px solid transparent',
        borderRadius: '12px',
        outline: 'none',
        color: isDarkMode
          ? isActive
            ? 'rgba(255, 255, 255, 0.98)'
            : 'rgba(255, 255, 255, 0.5)'
          : isActive
            ? 'rgba(0, 0, 0, 0.9)'
            : 'rgba(0, 0, 0, 0.5)',
        fontWeight: 500,
        transition: 'padding 300ms cubic-bezier(0.25, 0.1, 0.25, 1.0), color 200ms ease'
      }}
    >
      <div
        className={`flex items-center justify-center flex-shrink-0 ${isActive ? 'relative z-10' : ''}`}
        style={{ width: `${ICON_SIZE}px`, height: `${ICON_SIZE}px` }}
        aria-hidden="true"
      >
        {icon}
      </div>
      <div
        className={`whitespace-nowrap ${isActive ? 'relative z-10' : ''}`}
        style={{
          opacity: isCollapsed ? 0 : 1,
          transition: 'opacity 200ms ease-out'
        }}
      >
        <span className="text-sm">{label}</span>
      </div>
    </button>
  )
}

export function DashboardApp(): JSX.Element {
  const { user, signOut } = useAuth()
  const [initialSettings] = useState<Partial<KestrelSettings> | null>(readInitialSettingsSync)
  const [profileFirstName, setProfileFirstName] = useState<string>(() =>
    extractProfileFirstName(initialSettings)
  )
  const fallbackUserName = user?.name || user?.email?.split('@')[0] || 'Faiz'
  const userName = profileFirstName || fallbackUserName
  const userEmail = user?.email || 'faiz@voicedesk.app'
  const { isDarkMode } = useSystemTheme()
  const greeting = getGreeting(new Date().getHours())
  const [activeTab, setActiveTab] = useState<TabId>('dashboard')
  const [dashboardView, setDashboardView] = useState<DashboardView>('overview')
  const dashboardScrollRef = useRef<HTMLDivElement>(null)
  const [agentVoiceId, setAgentVoiceId] = useState<string>(
    () => getAgentVoiceOptionById(initialSettings?.agentVoiceId).id
  )
  const [dictationShortcut, setDictationShortcut] = useState<string>(() =>
    resolvePrimaryShortcut(initialSettings, 'dictation')
  )
  const [agentShortcut, setAgentShortcut] = useState<string>(() =>
    resolvePrimaryShortcut(initialSettings, 'agent')
  )
  const [historyRecords, setHistoryRecords] = useState<HistoryRecord[]>([])
  const {
    data: insightsData,
    isLoading: isInsightsLoading,
    appIcons: insightsAppIcons
  } = useInsightsData()

  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('voiceos_sidebar_collapsed') === 'true'
    } catch {
      return false
    }
  })

  useEffect(() => {
    try {
      localStorage.setItem('voiceos_sidebar_collapsed', String(isSidebarCollapsed))
    } catch {
      // ignore
    }
  }, [isSidebarCollapsed])

  const [showCollapseArrow, setShowCollapseArrow] = useState(false)
  const dropdownHoverTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (dropdownHoverTimeoutRef.current) {
        clearTimeout(dropdownHoverTimeoutRef.current)
      }
    }
  }, [])

  useEffect(() => {
    if (typeof window.kestrel?.listHistory === 'function') {
      void window.kestrel.listHistory().then(setHistoryRecords)
    }
  }, [])

  useEffect(() => {
    if (
      activeTab === 'dashboard' &&
      dashboardView === 'history' &&
      typeof window.kestrel?.listHistory === 'function'
    ) {
      void window.kestrel.listHistory().then(setHistoryRecords)
    }
  }, [activeTab, dashboardView])

  useEffect(() => {
    dashboardScrollRef.current?.scrollTo({ top: 0 })
  }, [dashboardView])

  useEffect(
    () =>
      window.kestrel?.onHistoryChanged?.(() => {
        if (typeof window.kestrel?.listHistory === 'function') {
          void window.kestrel.listHistory().then(setHistoryRecords)
        }
      }),
    []
  )

  const handleDeleteHistoryRecord = (id: string): void => {
    if (typeof window.kestrel?.deleteHistory === 'function') {
      void window.kestrel.deleteHistory(id).then(setHistoryRecords)
    }
  }

  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false)
  const [isSettingsOpen, setIsSettingsOpen] = useState(false)
  const [settingsDefaultTab, setSettingsDefaultTab] = useState<SettingsTabId>('general')
  const [isHelpCenterOpen, setIsHelpCenterOpen] = useState(false)

  useEffect(
    () =>
      window.kestrel?.onNavigateTab?.((tab) => {
        setActiveTab(tab)
        setIsProfileMenuOpen(false)
        setIsSettingsOpen(false)
        setIsHelpCenterOpen(false)
      }),
    []
  )

  useEffect(() => {
    let disposed = false
    // Live broadcasts are newer than the mount-time hydration reply, so a late
    // getSettings() result must not overwrite a setting that arrived while in flight.
    let liveSettingsRevision = 0
    const applySettings = (
      loaded: Partial<KestrelSettings> | null | undefined
    ): void => {
      if (!loaded || disposed) return
      if ('agentVoiceId' in loaded) {
        setAgentVoiceId(getAgentVoiceOptionById(loaded.agentVoiceId).id)
      }
      if (loaded.agentMemory !== undefined) {
        setProfileFirstName(extractProfileFirstName(loaded))
      }
      if ('dictationHotkeys' in loaded || 'dictationHotkey' in loaded) {
        setDictationShortcut(resolvePrimaryShortcut(loaded, 'dictation'))
      }
      if ('agentHotkeys' in loaded || 'hotkey' in loaded) {
        setAgentShortcut(resolvePrimaryShortcut(loaded, 'agent'))
      }
    }

    const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined
    const unsubscribe = kestrel?.onSettingsChanged?.((next) => {
      liveSettingsRevision += 1
      applySettings(next)
    })
    const hydrationRevision = liveSettingsRevision
    if (typeof kestrel?.getSettings === 'function') {
      void Promise.resolve(kestrel.getSettings())
        .then((loaded) => {
          if (liveSettingsRevision !== hydrationRevision) return
          applySettings(loaded)
        })
        .catch(() => undefined)
    }

    return () => {
      disposed = true
      unsubscribe?.()
    }
  }, [])

  useEffect(() => {
    let disposed = false
    let inFlight: Promise<void> | null = null
    let rerunRequested = false

    const runVerification = async (): Promise<void> => {
      const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined
      const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
      if (
        typeof kestrel?.getSettings !== 'function' ||
        typeof kestrel?.saveSettings !== 'function' ||
        typeof mediaDevices?.enumerateDevices !== 'function'
      ) {
        return
      }
      try {
        const [settings, devices] = await Promise.all([
          kestrel.getSettings(),
          getAvailableMicrophones({ probePermission: false })
        ])
        if (disposed || !settings) return
        await verifyStoredMicrophone(settings, devices, (patch) => kestrel.saveSettings(patch))
      } catch {
        // Ignore transient IPC or enumeration errors during hotplug reconciliation
      }
    }

    const reconcileMicrophone = (): Promise<void> => {
      if (inFlight) {
        rerunRequested = true
        return inFlight
      }
      inFlight = (async () => {
        do {
          rerunRequested = false
          await runVerification()
        } while (!disposed && rerunRequested)
      })().finally(() => {
        inFlight = null
      })
      return inFlight
    }

    void reconcileMicrophone()

    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined
    const handleDeviceChange = (): void => {
      window.kestrel?.notifyAudioDevicesChanged?.()
      void reconcileMicrophone()
    }
    mediaDevices?.addEventListener?.('devicechange', handleDeviceChange)

    const offForceReload = window.kestrel?.onForceAudioDeviceReload?.(() => {
      void reconcileMicrophone()
    })

    return () => {
      disposed = true
      mediaDevices?.removeEventListener?.('devicechange', handleDeviceChange)
      offForceReload?.()
    }
  }, [])

  const selectedAgentVoice = getAgentVoiceOptionById(agentVoiceId)
  const selectedAgentVoiceCustomIcon = getAgentVoiceCustomIcon(selectedAgentVoice.id)
  const parsedDictationKeys = acceleratorToDisplayKeys(dictationShortcut)
  const dictationDisplayKeys =
    parsedDictationKeys.length > 0
      ? parsedDictationKeys
      : acceleratorToDisplayKeys(DEFAULT_DICTATION_HOTKEY)
  const parsedAgentKeys = acceleratorToDisplayKeys(agentShortcut)
  const agentDisplayKeys =
    parsedAgentKeys.length > 0
      ? parsedAgentKeys
      : acceleratorToDisplayKeys(DEFAULT_HOTKEY)

  return (
    <div
      className="dashboard-root"
      style={{ backgroundColor: 'transparent', overflow: 'hidden' }}
    >
      {activeTab !== 'dashboard' && (
        <>
          <div
            className="top-drag-strip transition-all duration-300 ease-[cubic-bezier(0.25,0.1,0.25,1.0)]"
            style={{
              left: isSidebarCollapsed ? `${COLLAPSED_SIDEBAR_WIDTH}px` : `${EXPANDED_SIDEBAR_WIDTH}px`
            }}
            aria-hidden="true"
          />
          <div className="global-toolbar-actions">
            <ToolbarActions
              onOpenSettings={() => {
                setSettingsDefaultTab('general')
                setIsSettingsOpen(true)
              }}
              onOpenHelpCenter={() => setIsHelpCenterOpen(true)}
              userName={userName}
            />
          </div>
        </>
      )}

      <aside
        className={`sidebar flex flex-col flex-shrink-0 relative z-[60] sidebar-vibrancy ${
          isDarkMode ? 'sidebar-vibrancy-dark' : 'sidebar-vibrancy-light'
        }`}
        style={{
          width: isSidebarCollapsed ? `${COLLAPSED_SIDEBAR_WIDTH}px` : `${EXPANDED_SIDEBAR_WIDTH}px`,
          height: '100%'
        }}
      >
        <div
          className="sidebar-logo px-4 pt-10 pb-4 flex items-center justify-start relative"
          onMouseEnter={() => setShowCollapseArrow(true)}
          onMouseLeave={() => setShowCollapseArrow(false)}
          style={
            {
              WebkitAppRegion: 'drag',
              minHeight: '90px'
            } as React.CSSProperties
          }
        >
          <div
            className={`sidebar-brand-row z-20 cursor-pointer${isSidebarCollapsed ? ' is-collapsed' : ''}`}
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
            onClick={() => setIsSidebarCollapsed((prev) => !prev)}
          >
            <div className="sidebar-brand-icon">
              <img
                src={voiceDeskLogo}
                alt="VoiceDesk Logo"
                className="sidebar-brand-icon-img"
              />
            </div>
            <span
              className="sidebar-brand-text"
              aria-hidden={isSidebarCollapsed}
            >
              VoiceDesk
            </span>
          </div>
        </div>

        {/* Collapse toggle arrow */}
        <div
          className="absolute top-0 -right-5 w-6 h-full z-50 transition-all duration-200 flex items-center justify-start pointer-events-none"
          onMouseEnter={() => setShowCollapseArrow(true)}
          onMouseLeave={() => setShowCollapseArrow(false)}
        >
          <div
            className={`w-1 h-full transition-all duration-200 ${showCollapseArrow ? 'w-1.5' : ''}`}
            style={{
              background: 'rgba(255, 255, 255, 0.0)'
            }}
          />
          <button
            type="button"
            aria-label={isSidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className={`absolute left-1/2 -translate-x-1/2 transition-opacity duration-200 cursor-pointer pointer-events-auto pr-5 ${
              showCollapseArrow ? 'opacity-100' : 'opacity-0 pointer-events-none'
            }`}
            style={{
              top: '54px',
              marginLeft: '-9px'
            }}
            onClick={(e) => {
              e.stopPropagation()
              setIsSidebarCollapsed((prev) => !prev)
            }}
          >
            {isSidebarCollapsed ? (
              <ChevronRightIcon
                className="w-5 h-5"
                style={{
                  color: isDarkMode ? 'rgba(255, 255, 255, 0.7)' : 'rgba(0, 0, 0, 0.5)'
                }}
                size={20}
              />
            ) : (
              <ChevronLeftIcon
                className="w-5 h-5"
                style={{
                  color: isDarkMode ? 'rgba(255, 255, 255, 0.7)' : 'rgba(0, 0, 0, 0.5)'
                }}
                size={20}
              />
            )}
          </button>
        </div>

        <nav
          className="sidebar-nav flex-1 px-4 space-y-1 overflow-y-auto scrollbar-hide pt-1"
          aria-label="Primary"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          {NAV_ITEMS.map(({ id, label, icon }) => (
            <SidebarNavItem
              key={id}
              icon={icon}
              label={label}
              isActive={activeTab === id}
              isCollapsed={isSidebarCollapsed}
              onClick={() => setActiveTab(id)}
            />
          ))}
        </nav>

        {!isSidebarCollapsed && <UpdateButton placement="sidebar" isDarkMode={isDarkMode} />}

        <div
          className={`sidebar-account-container relative ${isSidebarCollapsed ? 'mx-4' : 'mx-3'} mb-3`}
          onMouseEnter={() => {
            if (isSidebarCollapsed) {
              if (dropdownHoverTimeoutRef.current) {
                clearTimeout(dropdownHoverTimeoutRef.current)
                dropdownHoverTimeoutRef.current = null
              }
              setIsProfileMenuOpen(true)
            }
          }}
          onMouseLeave={() => {
            if (isSidebarCollapsed) {
              dropdownHoverTimeoutRef.current = setTimeout(() => {
                setIsProfileMenuOpen(false)
              }, 150)
            }
          }}
        >
          <ProfileDrawer
            isOpen={isProfileMenuOpen}
            onClose={() => setIsProfileMenuOpen(false)}
            onOpenSettings={() => {
              setSettingsDefaultTab('general')
              setIsSettingsOpen(true)
            }}
            onOpenHelpCenter={() => {
              setIsHelpCenterOpen(true)
            }}
            userName={userName}
            isCollapsed={isSidebarCollapsed}
          />
          <button
            type="button"
            className="sidebar-account w-full flex items-center"
            onClick={() => !isSidebarCollapsed && setIsProfileMenuOpen((prev) => !prev)}
            aria-expanded={isProfileMenuOpen}
            style={{
              height: '40px',
              paddingLeft: isSidebarCollapsed ? '14px' : '10px',
              paddingRight: isSidebarCollapsed ? '14px' : '10px',
              gap: '10px',
              backgroundColor: isProfileMenuOpen
                ? isDarkMode
                  ? 'rgba(255, 255, 255, 0.08)'
                  : 'rgba(0, 0, 0, 0.06)'
                : 'transparent',
              borderRadius: '10px',
              transition: 'padding 300ms cubic-bezier(0.25, 0.1, 0.25, 1.0), background-color 150ms ease'
            }}
          >
            <span className="profile-drawer-avatar flex-shrink-0" aria-hidden="true">
              <span className="profile-drawer-avatar-text">{(userName || 'User').charAt(0).toUpperCase()}</span>
              <img src={lensOverlay} alt="" className="profile-drawer-avatar-lens" />
            </span>
            <div
              className="flex-1 flex items-center justify-between min-w-0"
              style={{
                opacity: isSidebarCollapsed ? 0 : 1,
                transition: 'opacity 200ms ease-out'
              }}
            >
              <span
                className="account-name text-sm font-medium truncate text-left"
                style={{
                  color: isDarkMode
                    ? isProfileMenuOpen
                      ? 'rgba(255, 255, 255, 0.95)'
                      : 'rgba(255, 255, 255, 0.7)'
                    : isProfileMenuOpen
                      ? 'rgba(0, 0, 0, 0.9)'
                      : 'rgba(0, 0, 0, 0.6)'
                }}
              >
                {userName}
              </span>
              {isProfileMenuOpen ? (
                <ChevronUpIcon
                  className="account-chevron w-3.5 h-3.5 flex-shrink-0"
                  style={{
                    color: isDarkMode ? 'rgba(255, 255, 255, 0.8)' : 'rgba(0, 0, 0, 0.7)'
                  }}
                />
              ) : (
                <ChevronDownIcon
                  className="account-chevron w-3.5 h-3.5 flex-shrink-0"
                  style={{
                    color: isDarkMode ? 'rgba(255, 255, 255, 0.5)' : 'rgba(0, 0, 0, 0.4)'
                  }}
                />
              )}
            </div>
          </button>
        </div>
      </aside>

      <main
        className="dashboard-main-pane"
        style={{
          backgroundColor: 'var(--vowen-page)'
        }}
      >
        <div
          className="dashboard-content-frame"
          style={{
            backgroundColor: 'var(--vowen-panel)',
            border: 'none',
            boxShadow: '0 0 0 1px var(--vowen-line)'
          }}
        >
          {activeTab === 'dashboard' && (
            <DashboardToolbar
              view={dashboardView}
              onViewChange={setDashboardView}
              onOpenSpeechModels={() => setActiveTab('speech-models')}
              onOpenLanguageModels={() => setActiveTab('language-models')}
              onOpenSettings={() => {
                setSettingsDefaultTab('general')
                setIsSettingsOpen(true)
              }}
              onOpenHelpCenter={() => setIsHelpCenterOpen(true)}
              userName={userName}
            />
          )}
          <div className="dashboard-scroll-area" ref={dashboardScrollRef}>
            <div
              className="dashboard-bottom-fade transition-all duration-300 ease-[cubic-bezier(0.25,0.1,0.25,1.0)]"
              style={{
                left: isSidebarCollapsed
                  ? `calc(${COLLAPSED_SIDEBAR_WIDTH}px + 8px)`
                  : `calc(${EXPANDED_SIDEBAR_WIDTH}px + 8px)`
              }}
            />

            <div className="dashboard-content-centering">
              <div className="dashboard-content @container w-full min-w-0">
                {activeTab === 'dashboard' && dashboardView === 'overview' && (
                  <div className="dashboard-home-view @container w-full min-w-0">
                    <div className="dashboard-home-header relative z-[80] flex flex-wrap items-center justify-between gap-4 mb-6">
                      <div className="greeting flex min-w-0 flex-1 items-center gap-4">
                        <div className="orb" role="img" aria-label="Incredible orb">
                          <AgentThinkingOrb
                            size={30}
                            cloudTone={selectedAgentVoice.cloudTone}
                            customIcon={selectedAgentVoiceCustomIcon}
                          />
                        </div>
                        <h1 className="min-w-0 break-words text-[1.7rem] @max-[480px]:text-[1.4rem] font-semibold">
                          {greeting}, {userName}
                        </h1>
                      </div>
                    </div>

                    <div className="quick-start-grid mb-6 grid gap-4 grid-cols-1 @[600px]:grid-cols-2">
                      <section
                        className="card quick-card"
                        style={{
                          background: 'var(--vowen-card)',
                          border: 'none',
                          boxShadow: isDarkMode
                            ? '0 0 0 1px var(--vowen-line), 0 1px 2px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.03)'
                            : '0 0 0 1px var(--vowen-line), 0 1px 2px rgba(0, 0, 0, 0.04)'
                        }}
                      >
                        <h4 className={`quick-title ${isDarkMode ? 'text-gray-100' : 'text-gray-900'}`}>
                          <MicIcon
                            className={`quick-title-icon ${isDarkMode ? 'text-gray-300' : 'text-gray-600'}`}
                            width={20}
                            height={20}
                          />
                          Dictation Mode
                        </h4>
                        <div className={`quick-meta ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                          <span>Hold</span>
                          <span className="key-group">
                            {dictationDisplayKeys.map((key, idx) => (
                              <Fragment key={`${key}-${idx}`}>
                                <KeyboardKey
                                  keyboardKey={key}
                                  variant="inline"
                                  isDarkMode={isDarkMode}
                                  className="px-2 py-1"
                                />
                                {idx < dictationDisplayKeys.length - 1 && (
                                  <span className="key-plus">+</span>
                                )}
                              </Fragment>
                            ))}
                          </span>
                          <span>in any text field</span>
                        </div>
                      </section>

                      <section
                        className="card quick-card"
                        style={{
                          background: 'var(--vowen-card)',
                          border: 'none',
                          boxShadow: isDarkMode
                            ? '0 0 0 1px var(--vowen-line), 0 1px 2px rgba(0, 0, 0, 0.35), inset 0 1px 0 rgba(255, 255, 255, 0.03)'
                            : '0 0 0 1px var(--vowen-line), 0 1px 2px rgba(0, 0, 0, 0.04)'
                        }}
                      >
                        <h4 className={`quick-title ${isDarkMode ? 'text-gray-100' : 'text-gray-900'}`}>
                          <AISparkleIcon
                            className={`quick-title-icon ${isDarkMode ? 'text-gray-300' : 'text-gray-600'}`}
                            width={20}
                            height={20}
                          />
                          Agent Mode
                        </h4>
                        <div className={`quick-meta ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}>
                          <span>Hold</span>
                          <span className="key-group">
                            {agentDisplayKeys.map((key, idx) => (
                              <KeyboardKey
                                key={`${key}-${idx}`}
                                keyboardKey={key}
                                variant="inline"
                                isDarkMode={isDarkMode}
                                showDirectionalArrow={false}
                                className="px-2 py-1"
                              />
                            ))}
                          </span>
                          <span>to ask</span>
                        </div>
                      </section>
                    </div>

                    <InsightsBody
                      data={insightsData}
                      isLoading={isInsightsLoading}
                      appIcons={insightsAppIcons}
                      isDarkMode={isDarkMode}
                    />
                  </div>
                )}

                {activeTab === 'dashboard' && dashboardView === 'history' && (
                  <div className="dashboard-history-view @container w-full min-w-0">
                    <HistoryPage
                      records={historyRecords}
                      onDeleteRecord={handleDeleteHistoryRecord}
                    />
                  </div>
                )}

                {activeTab === 'dictation' && (
                  <DictationPage userName={userName} userEmail={userEmail} />
                )}

                {activeTab === 'agent' && <AgentPage />}

                {activeTab === 'apps' && <AppsPage />}

                {activeTab === 'speech-models' && <SpeechModelsPage />}

                {activeTab === 'language-models' && <LanguageModelsPage />}
              </div>
            </div>
          </div>
        </div>
      </main>

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        defaultTab={settingsDefaultTab}
        userEmail={userEmail}
        userName={userName}
        onSignOut={signOut}
        onClose={() => setIsSettingsOpen(false)}
      />

      {/* Help Center Modal */}
      <HelpCenterModal
        isOpen={isHelpCenterOpen}
        onClose={() => setIsHelpCenterOpen(false)}
      />
    </div>
  )
}

export function AuthenticatedRouter(): JSX.Element {
  const { isAuthenticated, isLoading, user } = useAuth()
  const userId = user?.id ?? null
  // Completing onboarding flips this for the current user only, so switching
  // accounts still starts that account at screen 1.
  const [completedUserId, setCompletedUserId] = useState<string | null>(null)
  let isOnboardingCompleted = false
  if (userId !== null) {
    if (completedUserId === userId) {
      isOnboardingCompleted = true
    } else {
      try {
        isOnboardingCompleted = resolveOnboardingCompleted(localStorage, userId)
      } catch {
        isOnboardingCompleted = false
      }
    }
  }

  useEffect(() => {
    if (userId === null || !isOnboardingCompleted) return
    const getSettings = window.kestrel?.getSettings
    if (!getSettings) return

    let active = true
    try {
      void Promise.resolve(getSettings())
        .then((settings) => {
          if (!active || settings?.onboardingCompleted === true) return undefined
          return window.kestrel?.saveSettings?.({ onboardingCompleted: true })
        })
        .catch(() => undefined)
    } catch {
      // Ignore missing or failing IPC bridge cleanly
    }

    return () => {
      active = false
    }
  }, [userId, isOnboardingCompleted])

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-screen w-screen bg-[#0e0e10] text-white">
        <div className="w-8 h-8 border-2 border-white/20 border-t-white rounded-full animate-spin" />
      </div>
    )
  }

  if (!isAuthenticated) {
    return <LoginPage />
  }

  if (!isOnboardingCompleted) {
    return <OnboardingFlow onComplete={() => setCompletedUserId(userId)} />
  }

  return <DashboardApp />
}

export default function App(): JSX.Element {
  return (
    <ThemeProvider>
      <ToastProvider>
        <AuthenticatedRouter />
      </ToastProvider>
    </ThemeProvider>
  )
}
