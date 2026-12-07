import { app } from 'electron'
import { execFile as execFileCb, type ExecFileOptions } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { posix, win32 } from 'node:path'
import { promisify } from 'node:util'
import type { InstalledAppInfo } from '../../shared/types'

const defaultExecFileAsync = promisify(execFileCb)

const WINDOWS_SKIP_DIRS = new Set([
  'administrative tools',
  'windows administrative tools',
  'windows tools',
  'windows powershell',
  'windows system',
  'accessibility',
  'startup',
  'system tools',
  'windows accessories',
  'windows ease of access',
  'visual studio tools',
  'performance tools',
  'windows kits',
  'windows software development kit'
])

const WINDOWS_SKIP_NAME_PATTERNS = [
  'uninstall',
  'native tools command prompt',
  'cross tools command prompt',
  'developer command prompt',
  'developer powershell',
  'command prompt',
  'recoverydrive',
  'recovery drive',
  'release notes',
  'recompile',
  'documentation',
  'sample desktop apps',
  'sample uwp apps',
  'tools for desktop apps',
  'tools for uwp apps',
  'debuggable package manager',
  'application verifier',
  'app cert kit',
  'telemetry log',
  'install additional tools',
  'odbc data source',
  'iscsi initiator',
  'component services',
  'disk cleanup',
  'event viewer',
  'memory diagnostics',
  'performance monitor',
  'print management',
  'resource monitor',
  'security configuration',
  'system configuration',
  'system information',
  'task scheduler',
  'registry editor',
  'computer management',
  'dfrgui',
  'services',
  'spreadsheet compare',
  'database compare',
  'office language preferences',
  'git bash',
  'git cmd',
  'git gui',
  'mecab',
  'commandline',
  'immersive control panel'
]

const WINDOWS_SKIP_EXES = new Set([
  'cmd.exe',
  'powershell.exe',
  'pwsh.exe',
  'mshta.exe',
  'wscript.exe',
  'cscript.exe',
  'bash.exe',
  'git-bash.exe',
  'mintty.exe',
  'python.exe',
  'python3.exe',
  'pythonw.exe',
  'node.exe',
  'conhost.exe'
])

const POWERSHELL_BATCH_MAX_SHORTCUTS = 80
const POWERSHELL_BATCH_MAX_CHARS = 12_000
const DEFAULT_CACHE_TTL_MS = 30_000

export interface DirEntryLike {
  name: string
  isDirectory(): boolean
}

export interface NativeIconLike {
  isEmpty(): boolean
  toDataURL(): string
}

export interface InstalledAppsDeps {
  platform?: NodeJS.Platform
  env?: NodeJS.ProcessEnv
  homedir?: () => string
  tmpdir?: () => string
  existsSync?: (targetPath: string) => boolean
  readdirSync?: (
    dir: string,
    options?: { withFileTypes: true }
  ) => Array<string | DirEntryLike>
  readFileSync?: (targetPath: string) => Buffer
  mkdirSync?: (dir: string, options?: { recursive?: boolean }) => void
  unlinkSync?: (targetPath: string) => void
  execFile?: (
    file: string,
    args: readonly string[],
    options: ExecFileOptions
  ) => Promise<{ stdout: string }>
  getFileIcon?: (
    targetPath: string,
    options: { size: 'normal' }
  ) => Promise<NativeIconLike>
}

interface ResolvedDeps {
  platform: NodeJS.Platform
  env: NodeJS.ProcessEnv
  homedir: () => string
  tmpdir: () => string
  existsSync: (targetPath: string) => boolean
  readdirSync: (
    dir: string,
    options?: { withFileTypes: true }
  ) => Array<string | DirEntryLike>
  readFileSync: (targetPath: string) => Buffer
  mkdirSync: (dir: string, options?: { recursive?: boolean }) => void
  unlinkSync: (targetPath: string) => void
  execFile: (
    file: string,
    args: readonly string[],
    options: ExecFileOptions
  ) => Promise<{ stdout: string }>
  getFileIcon: ((targetPath: string, options: { size: 'normal' }) => Promise<NativeIconLike>) | null
}

function resolveDeps(deps: InstalledAppsDeps = {}): ResolvedDeps {
  const defaultGetFileIcon =
    typeof app !== 'undefined' && typeof app.getFileIcon === 'function'
      ? (targetPath: string, options: { size: 'normal' }) => app.getFileIcon(targetPath, options)
      : null

  return {
    platform: deps.platform ?? process.platform,
    env: deps.env ?? process.env,
    homedir: deps.homedir ?? homedir,
    tmpdir: deps.tmpdir ?? tmpdir,
    existsSync: deps.existsSync ?? existsSync,
    readdirSync:
      deps.readdirSync ??
      ((dir, options) =>
        options?.withFileTypes
          ? (readdirSync(dir, { withFileTypes: true }) as DirEntryLike[])
          : readdirSync(dir)),
    readFileSync: deps.readFileSync ?? ((targetPath) => readFileSync(targetPath)),
    mkdirSync: deps.mkdirSync ?? ((dir, options) => mkdirSync(dir, options)),
    unlinkSync: deps.unlinkSync ?? unlinkSync,
    execFile:
      deps.execFile ??
      (async (file, args, options) => {
        const result = await defaultExecFileAsync(file, [...args], {
          ...options,
          encoding: 'utf8'
        })
        return { stdout: String(result.stdout ?? '') }
      }),
    getFileIcon: deps.getFileIcon ?? defaultGetFileIcon
  }
}

function isSkippedWindowsShortcutName(name: string): boolean {
  const lower = name.toLowerCase()
  return WINDOWS_SKIP_NAME_PATTERNS.some((pattern) => lower.includes(pattern))
}

async function resolveWindowsShortcutTargets(
  lnkFiles: readonly string[],
  execFileFn: ResolvedDeps['execFile']
): Promise<Map<number, string>> {
  const resolvedTargets = new Map<number, string>()
  if (lnkFiles.length === 0) return resolvedTargets

  // Chunk into bounded PowerShell batches so large Start Menus never hit CreateProcess length limits.
  const batches: string[] = []
  let currentStatements: string[] = []
  let currentLength = 0

  for (let i = 0; i < lnkFiles.length; i += 1) {
    const escaped = lnkFiles[i].replace(/'/g, "''")
    const statement = `$s = $null; $s = (New-Object -ComObject WScript.Shell).CreateShortcut('${escaped}'); Write-Output "${i}|$($s.TargetPath)"`
    if (
      currentStatements.length > 0 &&
      (currentStatements.length >= POWERSHELL_BATCH_MAX_SHORTCUTS ||
        currentLength + statement.length + 2 > POWERSHELL_BATCH_MAX_CHARS)
    ) {
      batches.push(currentStatements.join('; '))
      currentStatements = []
      currentLength = 0
    }
    currentStatements.push(statement)
    currentLength += statement.length + 2
  }
  if (currentStatements.length > 0) {
    batches.push(currentStatements.join('; '))
  }

  for (const psScript of batches) {
    try {
      const { stdout } = await execFileFn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { timeout: 15_000, windowsHide: true, maxBuffer: 10 * 1024 * 1024 }
      )
      for (const line of stdout.split('\n')) {
        const trimmed = line.trim()
        const pipeIdx = trimmed.indexOf('|')
        if (pipeIdx === -1) continue
        const idx = Number.parseInt(trimmed.substring(0, pipeIdx), 10)
        const target = trimmed.substring(pipeIdx + 1)
        if (!Number.isNaN(idx) && target) {
          resolvedTargets.set(idx, target)
        }
      }
    } catch {
      // Ignore PowerShell batch errors and continue with any resolved targets
    }
  }

  return resolvedTargets
}

async function getInstalledAppsWindows(deps: ResolvedDeps): Promise<InstalledAppInfo[]> {
  const startMenuDirs = [
    win32.join(
      deps.env.ProgramData || 'C:\\ProgramData',
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs'
    ),
    win32.join(
      deps.env.APPDATA || win32.join(deps.homedir(), 'AppData', 'Roaming'),
      'Microsoft',
      'Windows',
      'Start Menu',
      'Programs'
    )
  ]

  const lnkFiles: string[] = []
  const scanDir = (dir: string): void => {
    try {
      const entries = deps.readdirSync(dir, { withFileTypes: true })
      for (const entry of entries) {
        if (typeof entry === 'string') continue
        const fullPath = win32.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (!WINDOWS_SKIP_DIRS.has(entry.name.toLowerCase())) {
            scanDir(fullPath)
          }
        } else if (
          entry.name.toLowerCase().endsWith('.lnk') &&
          !isSkippedWindowsShortcutName(entry.name)
        ) {
          lnkFiles.push(fullPath)
        }
      }
    } catch {
      // Ignore missing or unreadable Start Menu directories
    }
  }

  for (const dir of startMenuDirs) {
    scanDir(dir)
  }

  const resolvedTargets = await resolveWindowsShortcutTargets(lnkFiles, deps.execFile)

  const seen = new Set<string>()
  const appEntries: Array<{ name: string; exePath: string }> = []
  for (let i = 0; i < lnkFiles.length; i += 1) {
    const name = win32.basename(lnkFiles[i], '.lnk')
    const lowerName = name.toLowerCase()
    if (seen.has(lowerName)) continue
    seen.add(lowerName)

    const target = resolvedTargets.get(i) || ''
    if (target && !target.toLowerCase().endsWith('.exe')) continue

    const targetBase = win32.basename(target).toLowerCase()
    if (WINDOWS_SKIP_EXES.has(targetBase)) continue

    appEntries.push({ name, exePath: target })
  }

  const apps = await Promise.all(
    appEntries.map(async ({ name, exePath }): Promise<InstalledAppInfo> => {
      let icon = ''
      if (exePath && deps.getFileIcon && deps.existsSync(exePath)) {
        try {
          const nativeIcon = await deps.getFileIcon(exePath, { size: 'normal' })
          if (!nativeIcon.isEmpty()) {
            icon = nativeIcon.toDataURL()
          }
        } catch {
          // Ignore icon extraction errors for individual apps
        }
      }
      return { name, icon }
    })
  )

  apps.sort((a, b) => a.name.localeCompare(b.name))
  return apps
}

async function getInstalledAppsMac(deps: ResolvedDeps): Promise<InstalledAppInfo[]> {
  const appDirs = ['/Applications']
  const homeApps = posix.join(deps.homedir(), 'Applications')
  if (deps.existsSync(homeApps)) {
    appDirs.push(homeApps)
  }

  const appPaths = new Map<string, string>()
  for (const dir of appDirs) {
    try {
      const entries = deps.readdirSync(dir)
      for (const entry of entries) {
        const entryName = typeof entry === 'string' ? entry : entry.name
        if (entryName.endsWith('.app')) {
          const name = entryName.replace(/\.app$/, '')
          if (!appPaths.has(name)) {
            appPaths.set(name, posix.join(dir, entryName))
          }
        }
      }
    } catch {
      // Ignore inaccessible Applications directories
    }
  }

  const iconTmpDir = posix.join(deps.tmpdir(), 'kestrel-app-icons')
  let canUseIconTmpDir = true
  if (!deps.existsSync(iconTmpDir)) {
    try {
      deps.mkdirSync(iconTmpDir, { recursive: true })
    } catch {
      canUseIconTmpDir = false
    }
  }

  const getAppIcon = async (appPath: string): Promise<string> => {
    if (!canUseIconTmpDir) return ''
    try {
      const plistPath = posix.join(appPath, 'Contents', 'Info.plist')
      if (!deps.existsSync(plistPath)) return ''

      let iconFileName = ''
      try {
        const { stdout } = await deps.execFile(
          'defaults',
          ['read', plistPath, 'CFBundleIconFile'],
          { timeout: 2_000 }
        )
        iconFileName = stdout.trim()
      } catch {
        return ''
      }

      if (!iconFileName) return ''
      if (!iconFileName.endsWith('.icns')) {
        iconFileName += '.icns'
      }

      const icnsPath = posix.join(appPath, 'Contents', 'Resources', iconFileName)
      if (!deps.existsSync(icnsPath)) return ''

      const safeName = posix.basename(appPath, '.app').replace(/[^a-zA-Z0-9_-]/g, '_')
      const pngPath = posix.join(iconTmpDir, `${safeName}.png`)

      try {
        await deps.execFile(
          'sips',
          ['-s', 'format', 'png', '-z', '64', '64', icnsPath, '--out', pngPath],
          { timeout: 5_000 }
        )
      } catch {
        return ''
      }

      if (!deps.existsSync(pngPath)) return ''
      const pngData = deps.readFileSync(pngPath)
      try {
        deps.unlinkSync(pngPath)
      } catch {
        // Ignore temp file cleanup failures
      }
      return `data:image/png;base64,${pngData.toString('base64')}`
    } catch {
      return ''
    }
  }

  const apps = await Promise.all(
    Array.from(appPaths.entries()).map(async ([name, appPath]): Promise<InstalledAppInfo> => {
      const icon = await getAppIcon(appPath)
      return { name, icon }
    })
  )

  apps.sort((a, b) => a.name.localeCompare(b.name))
  return apps
}

/**
 * Scan installed desktop applications on macOS (`/Applications`) and Windows
 * (Start Menu `.lnk` shortcuts) with base64 PNG icons. Never throws.
 */
export async function getInstalledApps(deps?: InstalledAppsDeps): Promise<InstalledAppInfo[]> {
  try {
    const resolved = resolveDeps(deps)
    if (resolved.platform === 'darwin') {
      return await getInstalledAppsMac(resolved)
    }
    if (resolved.platform === 'win32') {
      return await getInstalledAppsWindows(resolved)
    }
    return []
  } catch (error) {
    console.error('[installed-apps] failed to scan installed apps:', error)
    return []
  }
}

export interface InstalledAppsLoaderOptions {
  ttlMs?: number
  now?: () => number
}

/**
 * Coalesces concurrent installed-app scans and caches non-empty results for `ttlMs`.
 */
export function createInstalledAppsLoader(
  load: () => Promise<InstalledAppInfo[]> = () => getInstalledApps(),
  options: InstalledAppsLoaderOptions = {}
): () => Promise<InstalledAppInfo[]> {
  const ttlMs = options.ttlMs ?? DEFAULT_CACHE_TTL_MS
  const now = options.now ?? (() => Date.now())

  let cachedApps: InstalledAppInfo[] | null = null
  let cachedAt = 0
  let inFlight: Promise<InstalledAppInfo[]> | null = null

  return async () => {
    const currentTime = now()
    if (cachedApps !== null && currentTime - cachedAt < ttlMs) {
      return cachedApps
    }
    if (inFlight) {
      return inFlight
    }

    inFlight = load()
      .then((apps) => {
        if (apps.length > 0) {
          cachedApps = apps
          cachedAt = now()
        }
        return apps
      })
      .catch(() => [])
      .finally(() => {
        inFlight = null
      })

    return inFlight
  }
}
