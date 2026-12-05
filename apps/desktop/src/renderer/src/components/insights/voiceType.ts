import { MILESTONE_LEVELS } from './insightsData'
import type { InsightsData, MilestoneLevel, VoiceTypeCardModel } from './types'

export interface MilestoneProgress {
  level: MilestoneLevel | null
  index: number
  nextLevel: MilestoneLevel | null
  toNextWords: number | null
}

export const UNRANKED_VOICE_TYPE = 'Getting started'

/** Highest milestone the word total reaches, or null before the first one. */
export function levelForWords(totalWords: number): MilestoneLevel | null {
  for (let index = MILESTONE_LEVELS.length - 1; index >= 0; index--) {
    if (totalWords >= MILESTONE_LEVELS[index].minWords) {
      return MILESTONE_LEVELS[index]
    }
  }
  return null
}

export function milestoneProgress(totalWords: number): MilestoneProgress {
  const level = levelForWords(totalWords)
  const index = level ? MILESTONE_LEVELS.indexOf(level) : -1
  const nextLevel = MILESTONE_LEVELS[index + 1] ?? null
  const toNextWords = nextLevel ? Math.max(1, nextLevel.minWords - totalWords) : null
  return { level, index, nextLevel, toNextWords }
}

export function voiceTypeLevel(data: InsightsData): MilestoneProgress {
  return milestoneProgress(data.totalWords)
}

function compactDecimal(value: number): string {
  const rounded = Math.round(value * 10) / 10
  return Number.isInteger(rounded) ? `${rounded}` : rounded.toFixed(1)
}

export function formatWordCount(words: number): string {
  if (words >= 1_000_000) return `${compactDecimal(words / 1_000_000)}M`
  if (words >= 1_000) return `${compactDecimal(words / 1_000)}k`
  return words.toLocaleString()
}

/** Average sessions per active day, derived from the day map. */
export function dailyAverageSessions(data: InsightsData): number {
  let sessions = 0
  let activeDays = 0
  data.dayMap.forEach((day) => {
    if (day.sessions > 0) {
      sessions += day.sessions
      activeDays += 1
    }
  })
  return activeDays > 0 ? Math.round(sessions / activeDays) : 0
}

export function voiceTypeName(totalWords: number): string {
  const level = levelForWords(totalWords)
  return level ? `Level ${level.level}` : UNRANKED_VOICE_TYPE
}

function formatDuration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  const hours = Math.floor(minutes / 60)
  const mins = minutes % 60
  return hours > 0 ? `${hours}h ${mins}m` : `${mins}m`
}

export function buildVoiceTypeModel(data: InsightsData): VoiceTypeCardModel {
  return {
    brand: 'VoiceDesk',
    kicker: 'YOUR MILESTONE',
    typeName: voiceTypeName(data.totalWords),
    stats: [
      { label: 'Words dictated', value: data.totalWords.toLocaleString() },
      { label: 'Time saved', value: formatDuration(data.timeSavedSeconds) },
      { label: 'Agent tasks', value: data.agent.prompts.toLocaleString() }
    ]
  }
}
