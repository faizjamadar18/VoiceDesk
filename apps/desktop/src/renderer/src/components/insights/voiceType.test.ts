import { describe, expect, it } from 'vitest'
import {
  UNRANKED_VOICE_TYPE,
  formatWordCount,
  milestoneProgress,
  voiceTypeName
} from './voiceType'

describe('milestoneProgress', () => {
  it('starts at the first milestone for a new user', () => {
    const progress = milestoneProgress(0)

    expect(progress.level).toBeNull()
    expect(progress.index).toBe(-1)
    expect(progress.nextLevel?.level).toBe(1)
    expect(progress.toNextWords).toBe(1000)
  })

  it('requires the full word target before counting a level', () => {
    expect(milestoneProgress(999).level).toBeNull()
    expect(milestoneProgress(1000).level?.level).toBe(1)
  })

  it('reports the highest level passed and the words left for the next one', () => {
    const progress = milestoneProgress(12_400)

    expect(progress.level?.level).toBe(4)
    expect(progress.index).toBe(3)
    expect(progress.nextLevel?.level).toBe(5)
    expect(progress.toNextWords).toBe(12_600)
  })

  it('has no next level once the final milestone is reached', () => {
    const progress = milestoneProgress(1_000_000)

    expect(progress.level?.level).toBe(12)
    expect(progress.nextLevel).toBeNull()
    expect(progress.toNextWords).toBeNull()
  })
})

describe('formatWordCount', () => {
  it('formats milestone counts compactly', () => {
    expect(formatWordCount(1000)).toBe('1k')
    expect(formatWordCount(2500)).toBe('2.5k')
    expect(formatWordCount(12_600)).toBe('12.6k')
    expect(formatWordCount(1_000_000)).toBe('1M')
  })
})

describe('voiceTypeName', () => {
  it('names the current level, or a neutral label before the first one', () => {
    expect(voiceTypeName(0)).toBe(UNRANKED_VOICE_TYPE)
    expect(voiceTypeName(12_400)).toBe('Level 4')
  })
})
