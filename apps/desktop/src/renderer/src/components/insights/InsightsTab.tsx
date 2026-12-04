import { useEffect, useState } from 'react'
import type { CSSProperties, JSX } from 'react'
import { motion } from 'framer-motion'
import { useSystemTheme } from '../../context/ThemeContext'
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

export function useInsightsData(): { data: InsightsData; isLoading: boolean } {
  const [data, setData] = useState<InsightsData | null>(null)
  const [isLoading, setIsLoading] = useState(true)

  useEffect(() => {
    let cancelled = false

    void (async () => {
      const fetchInsights = window.kestrel?.getInsights
      if (typeof fetchInsights !== 'function') {
        if (!cancelled) {
          setData(EMPTY_INSIGHTS_DATA)
          setIsLoading(false)
        }
        return
      }

      try {
        const payload = await fetchInsights()
        if (!cancelled) setData(toInsightsData(payload))
      } catch (error) {
        console.error('Failed to load insights:', error)
        if (!cancelled) setData(EMPTY_INSIGHTS_DATA)
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [])

  return {
    data: data ?? EMPTY_INSIGHTS_DATA,
    isLoading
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

  const neutralTextClass = `text-[13px] leading-relaxed transition-colors duration-200 ${
    isDarkMode ? 'text-gray-500' : 'text-gray-400'
  }`

  const sectionAnimation = (index: number) => ({
    initial: { opacity: 0, y: 14 },
    animate: { opacity: 1, y: 0 },
    transition: {
      duration: 0.45,
      delay: index * 0.07,
      ease: [0.22, 1, 0.36, 1] as [number, number, number, number]
    }
  })

  return (
    <div className={`insights-page @container w-full min-w-0 transition-colors duration-200 ${className}`}>
      {/* Header */}
      <div className="relative z-[80] mb-6 flex items-center justify-between gap-4">
        <h1
          className="text-xl font-bold"
          style={{
            color: isDarkMode ? 'rgba(255, 255, 255, 0.95)' : '#000000',
            letterSpacing: '-0.02em'
          }}
        >
          Insights
        </h1>

        <DashboardButton
          type="button"
          variant="secondary"
          isDarkMode={isDarkMode}
          onClick={() => setIsVoiceTypeModalOpen(true)}
          className="relative z-[80] !rounded-full !px-3.5 !py-1.5 active:scale-[0.98] [&::before]:!rounded-full [&::after]:!rounded-full cursor-pointer select-none"
          style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}
        >
          <span className="inline-flex items-center gap-1.5 font-semibold tracking-[-0.01em]">
            <ShareIcon className="w-3.5 h-3.5 -mt-px" />
            <span>Voice Type</span>
          </span>
        </DashboardButton>
      </div>

      {isLoading ? (
        <div className="space-y-4">
          <p className={neutralTextClass}>Loading insights…</p>
        </div>
      ) : displayedData.totalSessions === 0 ? (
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
            <VoiceTypeCard data={displayedData} isDarkMode={isDarkMode} />
            <WordsDictatedCard data={displayedData} isDarkMode={isDarkMode} />
            <AgentPromptsCard data={displayedData} isDarkMode={isDarkMode} />
          </motion.div>

          {/* Row 2: Middle 2 Cards (App Usage & Streak) */}
          <motion.div {...sectionAnimation(1)} className="grid gap-4 grid-cols-1 @[600px]:grid-cols-2 lg:grid-cols-2 items-stretch">
            <AppUsageCard data={displayedData} isDarkMode={isDarkMode} />
            <StreakCard data={displayedData} isDarkMode={isDarkMode} />
          </motion.div>

          {/* Row 3: Bottom Full-Width Card (Peak Hours) */}
          <motion.div {...sectionAnimation(2)}>
            <PeakHoursCard data={displayedData} isDarkMode={isDarkMode} />
          </motion.div>
        </div>
      )}

      {/* Voice Type Share Modal */}
      <VoiceTypeModal
        isOpen={isVoiceTypeModalOpen}
        onClose={() => setIsVoiceTypeModalOpen(false)}
        data={displayedData}
        isDarkMode={isDarkMode}
      />
    </div>
  )
}
