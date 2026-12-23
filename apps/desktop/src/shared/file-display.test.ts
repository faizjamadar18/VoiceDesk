import { describe, expect, it } from 'vitest'
import * as fileDisplay from './file-display'

describe('file-display helpers', () => {
  it('middleTruncate leaves short names untouched and truncates long names with ceil((max-1)*0.6) head + ellipsis + tail', () => {
    const middleTruncate = (
      fileDisplay as unknown as {
        middleTruncate: (name: string, maxLength?: number) => string
      }
    ).middleTruncate

    expect(typeof middleTruncate).toBe('function')
    expect(middleTruncate('short-report.pdf')).toBe('short-report.pdf')
    expect(middleTruncate('exactly-24-characters.md')).toBe('exactly-24-characters.md')

    // 25 chars -> default maxLength=24: head = ceil(23 * 0.6) = 14, tail = 9
    const longName = '2025-Q4-Quarterly-Summary-Report.pdf'
    const truncated = middleTruncate(longName)
    expect(truncated).toHaveLength(24)
    expect(truncated).toBe(`${longName.slice(0, 14)}…${longName.slice(-9)}`)

    // Custom maxLength=12: head = ceil(11 * 0.6) = 7, tail = 4
    const custom = middleTruncate('abcdefghijklmnop', 12)
    expect(custom).toHaveLength(12)
    expect(custom).toBe('abcdefg…mnop')
  })

  it('formatFileModified returns em-dash on blank/invalid, time for today, Yesterday for 1 day ago, MMM D for same year, and MMM D, YYYY for prior year', () => {
    const formatFileModified = fileDisplay.formatFileModified as (
      iso: string,
      now?: Date
    ) => string

    const now = new Date(2026, 5, 15, 14, 30, 0) // June 15, 2026 2:30 PM local

    expect(formatFileModified('', now)).toBe('—')
    expect(formatFileModified('   ', now)).toBe('—')
    expect(formatFileModified('not-a-date', now)).toBe('—')

    const sameDay = new Date(2026, 5, 15, 9, 5, 0)
    expect(formatFileModified(sameDay.toISOString(), now)).toBe(
      sameDay.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
    )

    const yesterday = new Date(2026, 5, 14, 23, 50, 0)
    expect(formatFileModified(yesterday.toISOString(), now)).toBe('Yesterday')

    const earlierSameYear = new Date(2026, 2, 4, 12, 0, 0)
    expect(formatFileModified(earlierSameYear.toISOString(), now)).toBe(
      earlierSameYear.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
    )

    const priorYear = new Date(2025, 10, 18, 12, 0, 0)
    expect(formatFileModified(priorYear.toISOString(), now)).toBe(
      priorYear.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        year: 'numeric'
      })
    )
  })

  it('formatFileSize returns em-dash for folders or null and human sizes for files', () => {
    const formatFileSize = fileDisplay.formatFileSize as (
      sizeBytes: number | null,
      kind?: 'file' | 'folder'
    ) => string

    expect(formatFileSize(null)).toBe('—')
    expect(formatFileSize(-1)).toBe('—')
    expect(formatFileSize(Number.NaN)).toBe('—')
    expect(formatFileSize(0, 'folder')).toBe('—')
    expect(formatFileSize(4096, 'folder')).toBe('—')
    expect(formatFileSize(null, 'folder')).toBe('—')

    expect(formatFileSize(512, 'file')).toBe('512 B')
    expect(formatFileSize(2048, 'file')).toBe('2 KB')
    expect(formatFileSize(5 * 1024 * 1024)).toBe('5 MB')
  })
})
