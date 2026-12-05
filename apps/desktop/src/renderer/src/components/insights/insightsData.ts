import type { InsightsPayload } from '../../../../shared/types'
import type { InsightsData, MilestoneLevel } from './types'

export const MILESTONE_LEVELS: MilestoneLevel[] = [
  { level: 1, minWords: 1_000 },
  { level: 2, minWords: 2_500 },
  { level: 3, minWords: 5_000 },
  { level: 4, minWords: 10_000 },
  { level: 5, minWords: 25_000 },
  { level: 6, minWords: 50_000 },
  { level: 7, minWords: 100_000 },
  { level: 8, minWords: 150_000 },
  { level: 9, minWords: 250_000 },
  { level: 10, minWords: 500_000 },
  { level: 11, minWords: 750_000 },
  { level: 12, minWords: 1_000_000 }
]

export function toDayKey(date: Date): string {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export const EMPTY_INSIGHTS_DATA: InsightsData = {
  totalSessions: 0,
  totalWords: 0,
  timeSavedSeconds: 0,
  weekSessions: 0,
  weekWords: 0,
  weekTimeSavedSeconds: 0,
  avgWPM: null,
  typingMultiple: null,
  dayMap: new Map(),
  hourCounts: Array.from({ length: 24 }, () => 0),
  topApps: [],
  appsUsed: 0,
  agent: {
    prompts: 0,
    sessions: 0,
    timeSavedSeconds: 0,
    weekTimeSavedSeconds: 0,
    conversations: 0
  },
  streak: {
    current: 0,
    longest: 0,
    activeToday: false
  }
}

export function toInsightsData(payload: InsightsPayload): InsightsData {
  return {
    ...payload,
    dayMap: new Map(Object.entries(payload.dayMap)),
    hourCounts: Array.from({ length: 24 }, (_, hour) => payload.hourCounts[hour] ?? 0)
  }
}
