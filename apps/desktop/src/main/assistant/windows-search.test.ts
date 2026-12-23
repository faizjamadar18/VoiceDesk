import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

const statMock = vi.hoisted(() => vi.fn())

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    stat: statMock
  }
})

import { WindowsSearchProvider, type SearchRow } from './windows-search'

describe('WindowsSearchProvider', () => {
  it('returns both regular files and directories while excluding system paths and missing entries', async () => {
    const folderPath = 'C:\\Users\\alice\\Documents\\Tax Returns'
    const filePath = 'C:\\Users\\alice\\Documents\\Tax-2025.PDF'
    const missingPath = 'C:\\Users\\alice\\Documents\\MissingFolder'
    const excludedAppData = 'C:\\Users\\alice\\AppData\\Local\\Tax\\cache.txt'

    statMock.mockImplementation(async (target: string) => {
      if (target === folderPath) {
        return {
          isFile: () => false,
          isDirectory: () => true,
          size: 0,
          mtime: new Date('2026-02-01T10:00:00Z')
        }
      }
      if (target === filePath) {
        return {
          isFile: () => true,
          isDirectory: () => false,
          size: 9,
          mtime: new Date('2026-02-02T10:00:00Z')
        }
      }
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    })

    const rows: SearchRow[] = [
      {
        name: 'cache.txt',
        path: excludedAppData,
        size: 12,
        modified: '2026-02-04T10:00:00Z'
      },
      {
        name: 'Tax Returns',
        path: folderPath,
        size: 0,
        modified: '2026-02-01T10:00:00Z'
      },
      {
        name: 'Tax-2025.PDF',
        path: filePath,
        size: 9,
        modified: '2026-02-02T10:00:00Z'
      },
      {
        name: 'Tax Returns',
        path: path.normalize(folderPath),
        size: 0,
        modified: '2026-02-01T10:00:00Z'
      },
      {
        name: 'MissingFolder',
        path: missingPath,
        size: 0,
        modified: '2026-02-03T10:00:00Z'
      }
    ]

    const provider = new WindowsSearchProvider({ fetch: async () => rows })
    const results = await provider.search('tax')

    expect(results).toHaveLength(2)
    expect(results[0]).toMatchObject({
      name: 'Tax Returns',
      path: folderPath,
      kind: 'folder',
      extension: null,
      sizeBytes: null
    })
    expect(results[1]).toMatchObject({
      name: 'Tax-2025.PDF',
      path: filePath,
      kind: 'file',
      extension: '.pdf',
      sizeBytes: 9
    })
  })
})
