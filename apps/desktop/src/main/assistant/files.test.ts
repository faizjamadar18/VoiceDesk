import { mkdtemp, mkdir, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FileOps,
  LocationNotFound,
  UnsafeLocation
} from './files'
import { RulePlanner } from './planner'
import { AssistantService } from './service'
import * as toolsModule from './tools'
import type { LlmClient } from './types'

describe('FileOps search & listFolder, WindowsSearchProvider, and local_files tools', () => {
  let tmpRoot = ''
  let home = ''
  let desktop = ''
  let documents = ''
  let downloads = ''

  beforeEach(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), 'kestrel-files-test-'))
    home = path.join(tmpRoot, 'home')
    desktop = path.join(home, 'Desktop')
    documents = path.join(home, 'Documents')
    downloads = path.join(home, 'Downloads')
    await mkdir(desktop, { recursive: true })
    await mkdir(documents, { recursive: true })
    await mkdir(downloads, { recursive: true })
  })

  afterEach(async () => {
    await rm(tmpRoot, { recursive: true, force: true })
  })

  function makeOps() {
    return new FileOps(home, {
      knownFolders: {
        desktop,
        documents,
        downloads,
        pictures: path.join(home, 'Pictures'),
        music: path.join(home, 'Music'),
        videos: path.join(home, 'Videos')
      },
      trash: async () => undefined
    })
  }

  it('FileOps.search returns matching folders as well as files with kind, extension, and sizeBytes', async () => {
    const projectDir = path.join(documents, 'Budget 2026')
    const nestedPdf = path.join(projectDir, 'budget-summary.pdf')
    const readmeNoExt = path.join(documents, 'budget')
    const ignoredNodeModules = path.join(documents, 'node_modules', 'budget-pkg')

    await mkdir(projectDir, { recursive: true })
    await mkdir(ignoredNodeModules, { recursive: true })
    await writeFile(nestedPdf, 'pdf-bytes')
    await writeFile(readmeNoExt, 'plain')
    await writeFile(path.join(ignoredNodeModules, 'budget.js'), 'ignored')

    const older = new Date('2026-01-01T10:00:00Z')
    const newer = new Date('2026-02-01T10:00:00Z')
    await utimes(projectDir, older, older)
    await utimes(nestedPdf, newer, newer)

    const ops = makeOps()
    const results = await ops.search('budget', [documents])

    expect(results).toHaveLength(3)
    const folderHit = results.find((entry) => entry.name === 'Budget 2026')
    const pdfHit = results.find((entry) => entry.name === 'budget-summary.pdf')
    const noExtHit = results.find((entry) => entry.name === 'budget')

    expect(folderHit).toMatchObject({
      name: 'Budget 2026',
      path: projectDir,
      kind: 'folder',
      extension: null,
      sizeBytes: null
    })
    expect(pdfHit).toMatchObject({
      name: 'budget-summary.pdf',
      path: nestedPdf,
      kind: 'file',
      extension: '.pdf',
      sizeBytes: 9
    })
    expect(noExtHit).toMatchObject({
      name: 'budget',
      path: readmeNoExt,
      kind: 'file',
      extension: null,
      sizeBytes: 5
    })
  })

  it('FileOps.listFolder resolves known aliases, ~/..., existing paths, and named subfolders while rejecting blocked and missing dirs', async () => {
    const voiceDesk = path.join(desktop, 'Voice Desk v2')
    const sub = path.join(voiceDesk, 'Alpha')
    const appData = path.join(home, 'AppData')
    await mkdir(sub, { recursive: true })
    await mkdir(appData, { recursive: true })
    await writeFile(path.join(voiceDesk, 'notes.md'), '# hello')
    await writeFile(path.join(documents, 'tax.pdf'), 'tax')
    await writeFile(path.join(home, 'root-note.txt'), 'home')

    const ops = makeOps() as FileOps & {
      listFolder: (
        target: string,
        options?: { includeHidden?: boolean; limit?: number; roots?: readonly string[] }
      ) => Promise<{
        path: string
        totalCount: number
        entries: Array<{
          name: string
          path: string
          kind: 'file' | 'folder'
          extension: string | null
          sizeBytes: number | null
          modified: string
        }>
      }>
    }

    const byKnown = await ops.listFolder('documents')
    expect(byKnown.path).toBe(documents)
    expect(byKnown.entries.map((e) => e.name)).toEqual(['tax.pdf'])

    const byHome = await ops.listFolder('home')
    expect(byHome.path).toBe(home)
    expect(byHome.entries.some((e) => e.name === 'root-note.txt')).toBe(true)

    const byTilde = await ops.listFolder('~/Desktop/Voice Desk v2')
    expect(byTilde.path).toBe(voiceDesk)

    const byName = await ops.listFolder('Voice Desk v2')
    expect(byName.path).toBe(voiceDesk)
    expect(byName.entries.map((e) => ({ name: e.name, kind: e.kind }))).toEqual([
      { name: 'Alpha', kind: 'folder' },
      { name: 'notes.md', kind: 'file' }
    ])

    const byRoot = await ops.listFolder('Alpha', { roots: [voiceDesk] })
    expect(byRoot.path).toBe(sub)

    await expect(ops.listFolder('~/AppData')).rejects.toBeInstanceOf(UnsafeLocation)
    await expect(ops.listFolder('AppData')).rejects.toBeInstanceOf(UnsafeLocation)
    await expect(ops.listFolder('Missing Folder 999')).rejects.toBeInstanceOf(LocationNotFound)
  })

  it('FileOps.listFolder filters dotfiles unless includeHidden, sorts folders first with natural numeric localeCompare, and preserves totalCount before slicing to limit', async () => {
    await mkdir(path.join(downloads, 'zeta'))
    await mkdir(path.join(downloads, 'Alpha'))
    await mkdir(path.join(downloads, '.hidden-dir'))
    await writeFile(path.join(downloads, '.env'), 'SECRET=1')
    await writeFile(path.join(downloads, 'file10.txt'), 'ten')
    await writeFile(path.join(downloads, 'file2.txt'), 'two')
    await writeFile(path.join(downloads, 'Beta.PDF'), 'pdf')

    const ops = makeOps() as FileOps & {
      listFolder: (
        target: string,
        options?: { includeHidden?: boolean; limit?: number; roots?: readonly string[] }
      ) => Promise<{
        path: string
        totalCount: number
        entries: Array<{
          name: string
          path: string
          kind: 'file' | 'folder'
          extension: string | null
          sizeBytes: number | null
          modified: string
        }>
      }>
    }

    const visible = await ops.listFolder(downloads)
    expect(visible.totalCount).toBe(5)
    expect(visible.entries.map((e) => e.name)).toEqual([
      'Alpha',
      'zeta',
      'Beta.PDF',
      'file2.txt',
      'file10.txt'
    ])
    expect(visible.entries[0]).toMatchObject({
      kind: 'folder',
      extension: null,
      sizeBytes: null
    })
    expect(visible.entries[2]).toMatchObject({
      kind: 'file',
      extension: '.pdf',
      sizeBytes: 3
    })

    const sliced = await ops.listFolder(downloads, { limit: 3 })
    expect(sliced.totalCount).toBe(5)
    expect(sliced.entries.map((e) => e.name)).toEqual(['Alpha', 'zeta', 'Beta.PDF'])

    const withHidden = await ops.listFolder(downloads, { includeHidden: true })
    expect(withHidden.totalCount).toBe(7)
    expect(withHidden.entries.map((e) => e.name)).toEqual([
      '.hidden-dir',
      'Alpha',
      'zeta',
      '.env',
      'Beta.PDF',
      'file2.txt',
      'file10.txt'
    ])
  })

  it('ListFolderTool, SearchFilesTool, DeleteFileTool, AssistantService, and RulePlanner support folders cleanly', async () => {
    const subDir = path.join(documents, 'Taxes 2025')
    const reportPdf = path.join(documents, 'Taxes 2025.pdf')
    await mkdir(subDir, { recursive: true })
    await writeFile(reportPdf, 'pdf')

    const ListFolderTool = (
      toolsModule as unknown as {
        ListFolderTool: new () => {
          spec: {
            name: string
            category: string
            risk: string
            requiresConfirmation: boolean
            actionLabel: string
          }
        }
      }
    ).ListFolderTool
    expect(ListFolderTool).toBeDefined()

    const listTool = new ListFolderTool()
    expect(listTool.spec).toMatchObject({
      name: 'list_folder',
      category: 'local_files',
      risk: 'read',
      requiresConfirmation: false,
      actionLabel: 'list_folder'
    })

    // DeleteFileTool ignores folder matches and resolves only the regular file
    const deleteTool = new toolsModule.DeleteFileTool()
    const ops = makeOps()
    const prep = await deleteTool.prepare(
      { query: 'Taxes 2025' },
      {
        executor: { openApp: vi.fn(), openUrl: vi.fn() },
        clock: () => new Date(),
        fileRoots: [documents],
        dryRun: false,
        fileOps: ops,
        fileSearch: {
          search: async () => [
            {
              name: 'Taxes 2025',
              path: subDir,
              kind: 'folder',
              extension: null,
              sizeBytes: null,
              modified: ''
            },
            {
              name: 'Taxes 2025.pdf',
              path: reportPdf,
              kind: 'file',
              extension: '.pdf',
              sizeBytes: 3,
              modified: ''
            }
          ]
        },
        weather: { fetch: vi.fn() }
      }
    )
    expect(prep.arguments).toEqual({ path: reportPdf })

    // AssistantService registers list_folder, skips extra LLM synthesis for list_folder & search_files,
    // and forwards folder + totalCount in ActionResponse.
    const choose = vi.fn<LlmClient['choose']>(async () => ({
      calls: [],
      content: 'Should not synthesize!'
    }))
    const service = new AssistantService({
      home,
      fileRoots: [documents],
      fileOps: ops,
      client: { choose },
      planner: {
        plan: async (transcript) =>
          transcript.includes('documents')
            ? {
                kind: 'tool',
                call: { name: 'list_folder', arguments: { folder: 'documents' } }
              }
            : transcript.includes('missing')
              ? {
                  kind: 'tool',
                  call: { name: 'list_folder', arguments: { folder: 'NoSuchFolder99' } }
                }
              : {
                  kind: 'tool',
                  call: { name: 'search_files', arguments: { query: 'Taxes 2025' } }
                }
      }
    })

    const listRes = await service.act('what is in my documents folder?')
    expect(listRes).toMatchObject({
      status: 'ok',
      action: 'list_folder',
      folder: documents,
      totalCount: 2,
      message: "I've displayed the 2 items in your Documents folder on screen."
    })
    expect(listRes.results).toHaveLength(2)
    expect(choose).not.toHaveBeenCalled()

    const searchRes = await service.act('what files match Taxes 2025?')
    expect(searchRes).toMatchObject({
      status: 'ok',
      action: 'search_files',
      folder: null,
      totalCount: 2
    })
    expect(searchRes.results).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ name: 'Taxes 2025', kind: 'folder', extension: null }),
        expect.objectContaining({ name: 'Taxes 2025.pdf', kind: 'file', extension: '.pdf' })
      ])
    )
    expect(choose).not.toHaveBeenCalled()

    const noClientService = new AssistantService({
      home,
      fileRoots: [documents],
      fileOps: ops,
      planner: {
        plan: async () => ({
          kind: 'tool',
          call: { name: 'list_folder', arguments: { folder: 'NoSuchFolder99' } }
        })
      }
    })
    const missingRes = await noClientService.act('list missing folder')
    expect(missingRes).toMatchObject({
      status: 'error',
      action: 'list_folder'
    })

    // RulePlanner fallback handles list/show/open folder while preserving open_app
    const rulePlanner = new RulePlanner()
    expect(await rulePlanner.plan('list my Documents folder')).toEqual({
      kind: 'tool',
      call: { name: 'list_folder', arguments: { folder: 'Documents' } }
    })
    expect(await rulePlanner.plan('show my Downloads folder')).toEqual({
      kind: 'tool',
      call: { name: 'list_folder', arguments: { folder: 'Downloads' } }
    })
    expect(await rulePlanner.plan('open my Desktop folder')).toEqual({
      kind: 'tool',
      call: { name: 'list_folder', arguments: { folder: 'Desktop' } }
    })
    expect(await rulePlanner.plan("what's in my Downloads folder?")).toEqual({
      kind: 'tool',
      call: { name: 'list_folder', arguments: { folder: 'Downloads' } }
    })
    expect(await rulePlanner.plan('open Chrome')).toEqual({
      kind: 'tool',
      call: { name: 'open_app', arguments: { app: 'chrome' } }
    })
  })
})
