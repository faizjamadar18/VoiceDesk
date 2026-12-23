import { useEffect, useMemo, useState } from 'react'
import type { CSSProperties, JSX } from 'react'
import { motion } from 'framer-motion'
import type { InstalledAppInfo } from '../../../../shared/types'
import { useSystemTheme } from '../../context/ThemeContext'
import { mergeAppIcons, toSafeIconMap } from '../../features/dictation/usePinAppSources'
import { DashboardButton } from '../ui/DashboardButton'
import { AgentPromptsCard } from './AgentPromptsCard'
import { AppUsageCard } from './AppUsageCard'
import { EMPTY_INSIGHTS_DATA, toInsightsData } from './insightsData'
import { PeakHoursCard } from './PeakHoursCard'
import { StreakCard } from './StreakCard'
import type { InsightsData } from './types'
import { VoiceTypeCard } from './VoiceTypeCard'
import { VoiceTypeModal } from './VoiceTypeModal'
import { WordsDictatedCard } from './WordsDictatedCard'

export interface InsightsTabProps {
  className?: string
}

export interface VoiceTypeButtonProps {
  onClick: () => void
  isDarkMode: boolean
  className?: string
}

export interface InsightsBodyProps {
  data: InsightsData
  isLoading: boolean
  isDarkMode: boolean
  appIcons?: Record<string, string>
  className?: string
}

function ShareIcon({ className }: { className?: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.1"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" />
      <polyline points="16 6 12 2 8 6" />
      <line x1="12" y1="2" x2="12" y2="15" />
    </svg>
  )
}

export function useInsightsData(): {
  data: InsightsData
  isLoading: boolean
  appIcons: Record<string, string>
} {
  const [data, setData] = useState<InsightsData | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [dbIcons, setDbIcons] = useState<Record<string, string>>(
    () => Object.create(null) as Record<string, string>
  )
  const [installedApps, setInstalledApps] = useState<InstalledAppInfo[]>([])

  useEffect(() => {
    let disposed = false
    let latestRequestId = 0
    let latestIconsRequestId = 0
    let reloadQueued = false

    const loadInsights = async (): Promise<void> => {
      if (disposed) return
      const requestId = ++latestRequestId
      const fetchInsights = typeof window !== 'undefined' ? window.kestrel?.getInsights : undefined
      if (typeof fetchInsights !== 'function') {
        if (!disposed && requestId === latestRequestId) {
          setData((prev) => prev ?? EMPTY_INSIGHTS_DATA)
          setIsLoading(false)
        }
        return
      }

      try {
        const payload = await fetchInsights()
        if (!disposed && requestId === latestRequestId) {
          setData(payload ? toInsightsData(payload) : EMPTY_INSIGHTS_DATA)
        }
      } catch (error) {
        console.error('Failed to load insights:', error)
        if (!disposed && requestId === latestRequestId) {
          setData((prev) => prev ?? EMPTY_INSIGHTS_DATA)
        }
      } finally {
        if (!disposed && requestId === latestRequestId) {
          setIsLoading(false)
        }
      }
    }

    const loadAppIcons = async (): Promise<void> => {
      if (disposed) return
      const requestId = ++latestIconsRequestId
      const fetchAppIcons = typeof window !== 'undefined' ? window.kestrel?.getAppIcons : undefined
      if (typeof fetchAppIcons !== 'function') {
        return
      }

      try {
        const icons = await fetchAppIcons()
        if (!disposed && requestId === latestIconsRequestId) {
          setDbIcons(toSafeIconMap(icons))
        }
      } catch (error) {
        console.error('Failed to load app icons:', error)
      }
    }

    const loadInstalledApps = async (): Promise<void> => {
      if (disposed) return
      const fetchInstalledApps =
        typeof window !== 'undefined' ? window.kestrel?.getInstalledApps : undefined
      if (typeof fetchInstalledApps !== 'function') {
        return
      }

      try {
        const apps = await fetchInstalledApps()
        if (!disposed && Array.isArray(apps)) {
          setInstalledApps(apps)
        }
      } catch (error) {
        console.error('Failed to load installed apps:', error)
      }
    }

    const scheduleReload = (): void => {
      if (disposed || reloadQueued) return
      reloadQueued = true
      // Coalesce synchronous broadcasts (e.g. history:changed + insights:changed)
      // into a single reload while preserving latest-request order.
      queueMicrotask(() => {
        reloadQueued = false
        if (!disposed) {
          void loadInsights()
          void loadAppIcons()
        }
      })
    }

    const handleAuthStateChanged = (): void => {
      if (disposed) return
      latestIconsRequestId += 1
      setDbIcons(Object.create(null) as Record<string, string>)
      scheduleReload()
    }

    void loadInsights()
    void loadAppIcons()
    void loadInstalledApps()

    const kestrel = typeof window !== 'undefined' ? window.kestrel : undefined
    const unsubscribeInsights = kestrel?.onInsightsChanged?.(scheduleReload)
    const unsubscribeHistory = kestrel?.onHistoryChanged?.(scheduleReload)
    const unsubscribeAuth = kestrel?.onAuthStateChanged?.(handleAuthStateChanged)

    return () => {
      disposed = true
      unsubscribeInsights?.()
      unsubscribeHistory?.()
      unsubscribeAuth?.()
    }
  }, [])

  const appIcons = useMemo(
    () => mergeAppIcons(dbIcons, installedApps),
    [dbIcons, installedApps]
  )

  return {
    data: data ?? EMPTY_INSIGHTS_DATA,
    isLoading,
    appIcons
  }
}

export function VoiceTypeButton({
  onClick,
  isDarkMode,
  className = ''
}: VoiceTypeButtonProps): JSX.Element {
  return (
    <DashboardButton
      type="button"
      variant="secondary"
      isDarkMode={isDarkMode}
      onClick={onClick}
      className={`relative z-[80] shrink-0 !rounded-full !px-3.5 !py-1.5 active:scale-[0.98] [&::before]:!rounded-full [&::after]:!rounded-full cursor-pointer select-none ${className}`.trim()}
      style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
    >
      <span className="inline-flex items-center gap-1.5 font-semibold tracking-[-0.01em]">
        <ShareIcon className="w-3.5 h-3.5 -mt-px" />
        <span>Voice Type</span>
      </span>
    </DashboardButton>
  )
}

const sectionAnimation = (index: number) => ({
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0 },
  transition: {
    duration: 0.45,
    delay: index * 0.07,
    ease: [0.22, 1, 0.36, 1] as [number, number, number, number]
  }
})

export function InsightsBody({
  data,
  isLoading,
  isDarkMode,
  appIcons,
  className = ''
}: InsightsBodyProps): JSX.Element {
  const neutralTextClass = `text-[13px] leading-relaxed transition-colors duration-200 ${
    isDarkMode ? 'text-gray-500' : 'text-gray-400'
  }`

  return (
    <div className={`insights-page @container w-full min-w-0 transition-colors duration-200 ${className}`}>
      {isLoading ? (
        <div className="space-y-4">
          <p className={neutralTextClass}>Loading insights…</p>
        </div>
      ) : data.totalSessions === 0 ? (
        <div className="space-y-4">
          <p className={neutralTextClass}>
            Nothing yet. Your insights will appear here once you start dictating.
          </p>
        </div>
      ) : (
        /* Bento Grid */
        <div className="space-y-4">
          {/* Row 1: Top 3 Hero Cards */}
          <motion.div {...sectionAnimation(0)} className="grid gap-4 grid-cols-1 @[700px]:grid-cols-3 lg:grid-cols-3">
            <VoiceTypeCard data={data} isDarkMode={isDarkMode} />
            <WordsDictatedCard data={data} isDarkMode={isDarkMode} />
            <AgentPromptsCard data={data} isDarkMode={isDarkMode} />
          </motion.div>

          {/* Row 2: Middle 2 Cards (App Usage & Streak) */}
          <motion.div {...sectionAnimation(1)} className="grid gap-4 grid-cols-1 @[600px]:grid-cols-2 lg:grid-cols-2 items-stretch">
            <AppUsageCard data={data} appIcons={appIcons} isDarkMode={isDarkMode} />
            <StreakCard data={data} isDarkMode={isDarkMode} />
          </motion.div>

          {/* Row 3: Bottom Full-Width Card (Peak Hours) */}
          <motion.div {...sectionAnimation(2)}>
            <PeakHoursCard data={data} isDarkMode={isDarkMode} />
          </motion.div>
        </div>
      )}
    </div>
  )
}

export function InsightsTab({ className = '' }: InsightsTabProps): JSX.Element {
  const { isDarkMode } = useSystemTheme()
  const [isVoiceTypeModalOpen, setIsVoiceTypeModalOpen] = useState(false)
  const { data, isLoading, appIcons } = useInsightsData()

  return (
    <div className={`w-full min-w-0 ${className}`}>
      <div className="relative z-[80] mb-6 flex items-center justify-end gap-4">
        <VoiceTypeButton isDarkMode={isDarkMode} onClick={() => setIsVoiceTypeModalOpen(true)} />
      </div>

      <InsightsBody
        data={data}
        isLoading={isLoading}
        appIcons={appIcons}
        isDarkMode={isDarkMode}
      />

      <VoiceTypeModal
        isOpen={isVoiceTypeModalOpen}
        onClose={() => setIsVoiceTypeModalOpen(false)}
        data={data}
        isDarkMode={isDarkMode}
      />
    </div>
  )
}
