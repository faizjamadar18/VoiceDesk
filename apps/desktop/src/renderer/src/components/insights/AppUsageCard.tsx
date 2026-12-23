import { useState } from 'react'
import type { JSX } from 'react'
import { motion } from 'framer-motion'
import { Card } from '../../features/profile/Card'
import { resolveAppIcon } from '../../features/dictation/usePinAppSources'
import voiceosAppIcon from '../../assets/voiceos-app-icon.png'
import { displayAppName } from '../../../../shared/app-name'
import type { InsightsData } from './types'

export interface AppUsageCardProps {
  data: InsightsData
  appIcons?: Record<string, string>
  isDarkMode?: boolean
}

const OWN_APP_NAMES = new Set(['voicedesk', 'voiceos', 'voice os', 'kestrel'])

function isOwnAppName(rawName: string): boolean {
  const trimmed = rawName.trim().toLowerCase()
  return trimmed === '' || OWN_APP_NAMES.has(trimmed)
}

function AppIcon({
  rawName,
  displayName,
  icon,
  isDarkMode
}: {
  rawName: string
  displayName: string
  icon?: string
  isDarkMode: boolean
}): JSX.Element {
  const [failedSrc, setFailedSrc] = useState<string | null>(null)
  const candidateSrc = icon || (isOwnAppName(rawName) ? voiceosAppIcon : undefined)

  if (candidateSrc && failedSrc !== candidateSrc) {
    return (
      <img
        src={candidateSrc}
        alt=""
        className="w-5 h-5 rounded-[5px] flex-shrink-0"
        style={{ objectFit: 'contain' }}
        onError={() => setFailedSrc(candidateSrc)}
      />
    )
  }

  return (
    <div
      className={`w-5 h-5 rounded-[5px] flex-shrink-0 flex items-center justify-center text-[10px] font-semibold ${
        isDarkMode ? 'bg-white/10 text-gray-300' : 'bg-black/5 text-gray-500'
      }`}
    >
      {displayName.charAt(0).toUpperCase()}
    </div>
  )
}

export function AppUsageCard({
  data,
  appIcons,
  isDarkMode = true
}: AppUsageCardProps): JSX.Element {
  const barColor = (index: number): string => {
    const alpha = Math.max(0.32, 1 - index * 0.16)
    return isDarkMode ? `rgba(10, 132, 255, ${alpha})` : `rgba(0, 122, 255, ${alpha})`
  }

  return (
    <Card isDarkMode={isDarkMode} className="p-5 h-full">
      <div className="flex items-baseline justify-between gap-3 mb-4">
        <h3
          className={`text-[17px] font-semibold ${isDarkMode ? 'text-gray-50' : 'text-gray-900'}`}
          style={{ letterSpacing: '-0.02em' }}
        >
          App usage
        </h3>
        <span
          className={`text-[10px] font-semibold uppercase flex-shrink-0 ${isDarkMode ? 'text-gray-500' : 'text-gray-400'}`}
          style={{ letterSpacing: '0.06em' }}
        >
          APPS USED | {data.appsUsed}
        </span>
      </div>

      <div className="space-y-2.5">
        {data.topApps.map((app, index) => {
          const appName = displayAppName(app.appName)
          const percent = Math.round(app.share * 100)
          const color = barColor(index)
          const isLabelInside = percent >= 25

          return (
            <div key={app.appName} className="flex items-center gap-2.5">
              <AppIcon
                rawName={app.appName}
                displayName={appName}
                icon={resolveAppIcon(appIcons, app.appName)}
                isDarkMode={isDarkMode}
              />

              <div className="flex-1 min-w-0 relative h-[22px]">
                <div
                  className="absolute inset-0 rounded-md overflow-hidden"
                  style={{
                    backgroundColor: isDarkMode ? 'rgba(255, 255, 255, 0.05)' : 'rgba(0, 0, 0, 0.04)'
                  }}
                >
                  <motion.div
                    className="h-full rounded-md flex items-center justify-end overflow-hidden box-border px-2"
                    style={{ backgroundColor: color }}
                    initial={{ width: 0 }}
                    animate={{ width: `${percent}%` }}
                    transition={{
                      duration: 0.6,
                      delay: index * 0.08,
                      ease: [0.22, 1, 0.36, 1]
                    }}
                  >
                    {isLabelInside && (
                      <span className="text-[11px] font-semibold tabular-nums text-white whitespace-nowrap">
                        {percent}%
                      </span>
                    )}
                  </motion.div>
                </div>

                {!isLabelInside && (
                  <span
                    className={`absolute z-10 top-1/2 -translate-y-1/2 text-[11px] font-semibold tabular-nums whitespace-nowrap ${
                      isDarkMode ? 'text-gray-400' : 'text-gray-500'
                    }`}
                    style={{ left: `calc(${percent}% + 8px)` }}
                  >
                    {percent}%
                  </span>
                )}
              </div>

              <span
                className={`text-[11px] w-[124px] flex-shrink-0 truncate ${
                  isDarkMode ? 'text-gray-400' : 'text-gray-500'
                }`}
                title={appName}
              >
                <span
                  className={`font-semibold tabular-nums ${isDarkMode ? 'text-gray-200' : 'text-gray-700'}`}
                >
                  {app.sessions.toLocaleString()}
                </span>{' '}
                {appName}
              </span>
            </div>
          )
        })}
      </div>
    </Card>
  )
}
