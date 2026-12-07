import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getFileIcon: vi.fn()
  }
}))

import {
  createInstalledAppsLoader,
  getInstalledApps,
  type DirEntryLike,
  type InstalledAppsDeps
} from './installed-apps'

function dirEntry(name: string, isDir: boolean): DirEntryLike {
  return {
    name,
    isDirectory: () => isDir
  }
}

describe('getInstalledApps (win32)', () => {
  it('scans Start Menu dirs, applies skipDirs/skipNamePatterns/skipExes/non-exe filtering, deduplicates case-insensitively, extracts icons, and sorts via localeCompare', async () => {
    const programDataMenu = 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs'
    const appDataMenu = 'C:\\Users\\alice\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs'

    const dirTree: Record<string, DirEntryLike[]> = {
      [programDataMenu]: [
        dirEntry('Administrative Tools', true),
        dirEntry('Windows PowerShell', true),
        dirEntry('Slack', true),
        dirEntry('Google Chrome.lnk', false),
        dirEntry('Uninstall Google Chrome.lnk', false),
        dirEntry('Command Prompt.lnk', false),
        dirEntry('Docs.lnk', false),
        dirEntry('Git Bash.lnk', false),
        dirEntry('EmptyIconApp.lnk', false),
        dirEntry('UwpStoreApp.lnk', false),
        dirEntry('readme.txt', false)
      ],
      [`${programDataMenu}\\Slack`]: [
        dirEntry('Slack.lnk', false),
        dirEntry('Uninstall Slack.lnk', false)
      ],
      [`${programDataMenu}\\Administrative Tools`]: [
        dirEntry('ShouldBeSkipped.lnk', false)
      ],
      [appDataMenu]: [
        dirEntry('slack.lnk', false), // duplicate (different case) -> skipped
        dirEntry('Cursor.lnk', false),
        dirEntry('NodeRunner.lnk', false),
        dirEntry("O'Reilly Reader.lnk", false)
      ]
    }

    const resolvedTargets: Record<string, string> = {
      [`${programDataMenu}\\Google Chrome.lnk`]: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      [`${programDataMenu}\\Docs.lnk`]: 'https://example.com/docs.url', // non-.exe -> excluded
      [`${programDataMenu}\\Git Bash.lnk`]: 'C:\\Program Files\\Git\\git-bash.exe', // already filtered by skipNamePatterns too
      [`${programDataMenu}\\EmptyIconApp.lnk`]: 'C:\\Apps\\Empty\\empty.exe',
      [`${programDataMenu}\\UwpStoreApp.lnk`]: '', // empty target allowed with empty icon
      [`${programDataMenu}\\Slack\\Slack.lnk`]: 'C:\\Users\\alice\\AppData\\Local\\slack\\slack.exe',
      [`${appDataMenu}\\slack.lnk`]: 'C:\\Other\\slack.exe',
      [`${appDataMenu}\\Cursor.lnk`]: 'C:\\Users\\alice\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
      [`${appDataMenu}\\NodeRunner.lnk`]: 'C:\\Program Files\\nodejs\\node.exe', // skipExes
      [`${appDataMenu}\\O'Reilly Reader.lnk`]: 'C:\\Apps\\OReilly\\reader.exe'
    }

    const existingPaths = new Set([
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Apps\\Empty\\empty.exe',
      'C:\\Users\\alice\\AppData\\Local\\slack\\slack.exe',
      'C:\\Users\\alice\\AppData\\Local\\Programs\\cursor\\Cursor.exe',
      'C:\\Apps\\OReilly\\reader.exe'
    ])

    const execFile = vi.fn(async (_file: string, args: readonly string[]) => {
      const script = args[args.indexOf('-Command') + 1] ?? ''
      const lines: string[] = []
      // Parse each CreateShortcut('...') + Write-Output "idx|$($s.TargetPath)"
      const entryRegex = /CreateShortcut\('((?:[^']|'')*)'\);\s*Write-Output\s+"(\d+)\|\$\(\$s\.TargetPath\)"/g
      let match: RegExpExecArray | null
      while ((match = entryRegex.exec(script)) !== null) {
        const lnkPath = match[1].replace(/''/g, "'")
        const idx = match[2]
        lines.push(`${idx}|${resolvedTargets[lnkPath] ?? ''}`)
      }
      return { stdout: lines.join('\r\n') }
    })

    const getFileIcon = vi.fn(async (exePath: string) => {
      if (exePath.endsWith('empty.exe')) {
        return { isEmpty: () => true, toDataURL: () => '' }
      }
      if (exePath.endsWith('reader.exe')) {
        throw new Error('icon read failed')
      }
      return {
        isEmpty: () => false,
        toDataURL: () => `data:image/png;base64,${exePath}`
      }
    })

    const deps: InstalledAppsDeps = {
      platform: 'win32',
      env: {
        ProgramData: 'C:\\ProgramData',
        APPDATA: 'C:\\Users\\alice\\AppData\\Roaming'
      },
      existsSync: (p) => existingPaths.has(p),
      readdirSync: (dir) => dirTree[dir] ?? [],
      execFile,
      getFileIcon
    }

    const apps = await getInstalledApps(deps)

    expect(execFile).toHaveBeenCalledTimes(1)
    expect(execFile.mock.calls[0]?.[0]).toBe('powershell.exe')
    expect(getFileIcon).toHaveBeenCalledWith(
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      { size: 'normal' }
    )

    const expected = [
      {
        name: 'Cursor',
        icon: 'data:image/png;base64,C:\\Users\\alice\\AppData\\Local\\Programs\\cursor\\Cursor.exe'
      },
      { name: 'EmptyIconApp', icon: '' },
      {
        name: 'Google Chrome',
        icon: 'data:image/png;base64,C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
      },
      { name: "O'Reilly Reader", icon: '' },
      {
        name: 'Slack',
        icon: 'data:image/png;base64,C:\\Users\\alice\\AppData\\Local\\slack\\slack.exe'
      },
      { name: 'UwpStoreApp', icon: '' }
    ].sort((a, b) => a.name.localeCompare(b.name))

    expect(apps).toEqual(expected)
  })

  it('returns [] cleanly if PowerShell or filesystem throws unexpectedly', async () => {
    const apps = await getInstalledApps({
      platform: 'win32',
      env: { ProgramData: 'C:\\ProgramData', APPDATA: 'C:\\AppData' },
      readdirSync: () => {
        throw new Error('disk failure')
      }
    })
    expect(apps).toEqual([])
  })

  it('chunks large Start Menu lists across multiple PowerShell calls and preserves indices', async () => {
    const programDataMenu = 'C:\\ProgramData\\Microsoft\\Windows\\Start Menu\\Programs'
    const entries: DirEntryLike[] = []
    for (let i = 0; i < 85; i += 1) {
      entries.push(dirEntry(`App${String(i).padStart(3, '0')}.lnk`, false))
    }

    const execFile = vi.fn(async (_file: string, args: readonly string[]) => {
      const script = args[args.indexOf('-Command') + 1] ?? ''
      const lines: string[] = []
      const entryRegex = /CreateShortcut\('((?:[^']|'')*)'\);\s*Write-Output\s+"(\d+)\|\$\(\$s\.TargetPath\)"/g
      let match: RegExpExecArray | null
      while ((match = entryRegex.exec(script)) !== null) {
        const idx = match[2]
        lines.push(`${idx}|C:\\Apps\\app${idx}.exe`)
      }
      return { stdout: lines.join('\n') }
    })

    const apps = await getInstalledApps({
      platform: 'win32',
      env: { ProgramData: 'C:\\ProgramData', APPDATA: 'C:\\AppData' },
      existsSync: () => false,
      readdirSync: (dir) => (dir === programDataMenu ? entries : []),
      execFile
    })

    expect(execFile).toHaveBeenCalledTimes(2)
    expect(apps).toHaveLength(85)
    expect(apps[0]).toEqual({ name: 'App000', icon: '' })
    expect(apps[84]).toEqual({ name: 'App084', icon: '' })
  })
})

describe('getInstalledApps (darwin)', () => {
  it('scans /Applications and ~/Applications, extracts PNG data URL icons via defaults/sips, and sorts alphabetically', async () => {
    const dirs: Record<string, string[]> = {
      '/Applications': ['Slack.app', 'Notes.txt', 'BrokenIcon.app'],
      '/Users/alice/Applications': ['Slack.app', 'Cursor.app']
    }

    const existing = new Set([
      '/Users/alice/Applications',
      '/Applications/Slack.app/Contents/Info.plist',
      '/Applications/Slack.app/Contents/Resources/AppIcon.icns',
      '/Applications/BrokenIcon.app/Contents/Info.plist',
      '/Users/alice/Applications/Cursor.app/Contents/Info.plist',
      '/Users/alice/Applications/Cursor.app/Contents/Resources/Cursor.icns',
      '/tmp/kestrel-app-icons',
      '/tmp/kestrel-app-icons/Slack.png',
      '/tmp/kestrel-app-icons/Cursor.png'
    ])

    const unlinkSync = vi.fn()
    const execFile = vi.fn(async (cmd: string, args: readonly string[]) => {
      if (cmd === 'defaults') {
        const plist = args[1]
        if (plist.includes('Slack.app')) return { stdout: 'AppIcon\n' }
        if (plist.includes('Cursor.app')) return { stdout: 'Cursor.icns\n' }
        throw new Error('missing key')
      }
      if (cmd === 'sips') {
        return { stdout: '' }
      }
      throw new Error(`unexpected cmd ${cmd}`)
    })

    const apps = await getInstalledApps({
      platform: 'darwin',
      homedir: () => '/Users/alice',
      tmpdir: () => '/tmp',
      existsSync: (p) => existing.has(p),
      readdirSync: (dir) => dirs[dir] ?? [],
      readFileSync: (p) => Buffer.from(`png:${p}`),
      mkdirSync: vi.fn(),
      unlinkSync,
      execFile
    })

    expect(apps).toEqual([
      { name: 'BrokenIcon', icon: '' },
      {
        name: 'Cursor',
        icon: `data:image/png;base64,${Buffer.from('png:/tmp/kestrel-app-icons/Cursor.png').toString('base64')}`
      },
      {
        name: 'Slack',
        icon: `data:image/png;base64,${Buffer.from('png:/tmp/kestrel-app-icons/Slack.png').toString('base64')}`
      }
    ].sort((a, b) => a.name.localeCompare(b.name)))
    expect(unlinkSync).toHaveBeenCalledTimes(2)
  })
})

describe('getInstalledApps (other platforms and loader cache)', () => {
  it('returns [] on unsupported platforms', async () => {
    expect(await getInstalledApps({ platform: 'linux' })).toEqual([])
  })

  it('coalesces concurrent calls and caches non-empty results within TTL', async () => {
    let calls = 0
    let nowMs = 1_000
    const loader = createInstalledAppsLoader(
      async () => {
        calls += 1
        return calls === 1 ? [] : [{ name: 'Slack', icon: '' }]
      },
      { ttlMs: 30_000, now: () => nowMs }
    )

    // Empty result is not cached
    expect(await loader()).toEqual([])
    expect(calls).toBe(1)

    const [a, b] = await Promise.all([loader(), loader()])
    const c = await loader()

    expect(calls).toBe(2)
    expect(a).toEqual([{ name: 'Slack', icon: '' }])
    expect(b).toEqual([{ name: 'Slack', icon: '' }])
    expect(c).toEqual([{ name: 'Slack', icon: '' }])

    // Expires after TTL
    nowMs = 35_000
    await loader()
    expect(calls).toBe(3)
  })
})
