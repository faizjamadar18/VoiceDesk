/**
 * Safe, local-only filesystem helpers for Kestrel's file tools.
 *
 * Nothing here reads file contents or uploads anything. Searches are bounded
 * (max depth, skipped heavy directories) so a single command can never walk the
 * whole disk.
 *
 * Writes follow the OS model: the user may name any folder they can reach, and
 * only system locations are refused. Destructive actions are never performed
 * here without the caller having confirmed them first, and deletion always goes
 * to the Windows Recycle Bin -- never a permanent unlink.
 */

import type { Stats } from 'node:fs'
import { execFile } from 'node:child_process'
import { mkdir, open, readdir, stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const MAX_DEPTH = 4
export const DEFAULT_LIMIT = 20
export const DEFAULT_LIST_LIMIT = 100
export const MAX_LIST_LIMIT = 500

// Directories that are large, hidden, or system-owned. Never descended into.
export const SKIP_DIR_NAMES: ReadonlySet<string> = new Set([
  'appdata',
  'node_modules',
  '$recycle.bin',
  'windows',
  'program files',
  'program files (x86)',
  '__pycache__',
  'venv',
  'dist',
  'build'
])

// Spoken folder names mapped to the user's real shell folders.
export const KNOWN_FOLDER_ALIASES: Record<string, string> = {
  home: 'home',
  desktop: 'desktop',
  documents: 'documents',
  document: 'documents',
  docs: 'documents',
  downloads: 'downloads',
  download: 'downloads',
  pictures: 'pictures',
  photos: 'pictures',
  music: 'music',
  videos: 'videos',
  video: 'videos',
  movies: 'videos'
}

// Any path component matching one of these is refused for writes. The OS itself
// blocks most of these without admin, but Kestrel refuses first and honestly.
export const BLOCKED_DIR_NAMES: readonly string[] = [
  'windows',
  'program files',
  'program files (x86)',
  'programdata',
  'appdata',
  'local settings',
  '$recycle.bin',
  'system volume information',
  'perflogs',
  'recovery'
]

const BLOCKED_SET: ReadonlySet<string> = new Set(BLOCKED_DIR_NAMES)

const SHELL_FOLDER_DEFAULTS: Record<string, string> = {
  desktop: 'Desktop',
  documents: 'Documents',
  downloads: 'Downloads',
  pictures: 'Pictures',
  music: 'Music',
  videos: 'Videos'
}

// Registry value names for the real user shell folders (Windows only).
const SHELL_FOLDER_REGISTRY: Record<string, string> = {
  desktop: 'Desktop',
  documents: 'Personal',
  downloads: '{374DE290-123F-4565-9164-39C4925E467B}',
  pictures: 'My Pictures',
  music: 'My Music',
  videos: 'My Video'
}

const USER_SHELL_FOLDERS_KEY =
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders'

export class UnsafeLocation extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'UnsafeLocation'
  }
}

export class LocationNotFound extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'LocationNotFound'
  }
}

export class TargetExists extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'TargetExists'
  }
}

export class FileNotFoundError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FileNotFoundError'
  }
}

export class InvalidNameError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InvalidNameError'
  }
}

export type KnownFolders = Record<string, string>

export type FileSearchResult = {
  name: string
  path: string
  kind: 'file' | 'folder'
  extension: string | null
  sizeBytes: number | null
  modified: string
}

export interface ListFolderOptions {
  includeHidden?: boolean
  limit?: number
  roots?: readonly string[]
}

export interface ListFolderResult {
  path: string
  totalCount: number
  entries: FileSearchResult[]
}

export async function defaultKnownFolders(home?: string): Promise<KnownFolders> {
  const base = home ?? os.homedir()
  const folders: KnownFolders = {}
  for (const [name, fallback] of Object.entries(SHELL_FOLDER_DEFAULTS)) {
    folders[name] = path.join(base, fallback)
  }
  if (process.platform === 'win32') {
    Object.assign(folders, await windowsShellFolders())
  }
  return folders
}

function runRegQuery(key: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'reg.exe',
      ['query', key],
      {
        windowsHide: true,
        timeout: 5000,
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024
      },
      (error, stdout) => {
        if (error) {
          resolve(null)
          return
        }
        resolve(stdout ?? '')
      }
    )
  })
}

function expandVars(value: string): string {
  return value.replace(/%([^%]+)%/g, (match, name: string) => {
    const found = process.env[name]
    return found === undefined ? match : found
  })
}

async function windowsShellFolders(): Promise<KnownFolders> {
  const output = await runRegQuery(USER_SHELL_FOLDERS_KEY)
  if (output === null) {
    return {}
  }

  const values: Record<string, string> = {}
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(/^\s*(.+?)\s+(REG_[A-Z0-9_]+)\s+(.*)$/)
    if (!match) {
      continue
    }
    const valueName = match[1].trim()
    const raw = match[3].trim()
    if (raw) {
      values[valueName] = raw
    }
  }

  const folders: KnownFolders = {}
  for (const [name, valueName] of Object.entries(SHELL_FOLDER_REGISTRY)) {
    const raw = values[valueName]
    if (raw !== undefined && raw.trim()) {
      folders[name] = path.resolve(expandVars(raw))
    }
  }
  return folders
}

function systemRoots(): string[] {
  const roots: string[] = []
  for (const variable of [
    'WINDIR',
    'PROGRAMFILES',
    'PROGRAMFILES(X86)',
    'PROGRAMDATA',
    'LOCALAPPDATA',
    'APPDATA'
  ]) {
    const value = process.env[variable]
    if (!value) {
      continue
    }
    roots.push(path.resolve(value))
  }
  return roots
}

function pathKey(value: string): string {
  return process.platform === 'win32' ? value.toLowerCase() : value
}

function isInside(inner: string, outer: string): boolean {
  const innerKey = pathKey(inner)
  const outerKey = pathKey(outer)
  return (
    innerKey === outerKey || innerKey.startsWith(`${outerKey}${path.sep}`)
  )
}

function relativeParts(from: string, to: string): string[] | null {
  const relative = path.relative(from, to)
  if (relative === '') {
    return []
  }
  if (
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    return null
  }
  return relative.split(path.sep).filter(Boolean)
}

function isBlocked(home: string, target: string): boolean {
  const resolved = path.resolve(target)
  const relative = relativeParts(home, resolved)
  if (relative !== null) {
    return relative.some((part) => BLOCKED_SET.has(part.toLowerCase()))
  }

  for (const root of systemRoots()) {
    if (isInside(resolved, root)) {
      return true
    }
  }
  return resolved
    .split(path.sep)
    .filter(Boolean)
    .some((part) => BLOCKED_SET.has(part.toLowerCase()))
}

async function isDirectory(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isDirectory()
  } catch {
    return false
  }
}

async function isFile(target: string): Promise<boolean> {
  try {
    return (await stat(target)).isFile()
  } catch {
    return false
  }
}

async function exists(target: string): Promise<boolean> {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

function expandUser(raw: string, home: string): string {
  if (raw === '~') {
    return home
  }
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return path.join(home, raw.slice(2))
  }
  return raw
}

function hasFileSuffix(name: string): boolean {
  const base = path.basename(name)
  const index = base.lastIndexOf('.')
  return index > 0 && index < base.length - 1
}

function isoUtc(date: Date): string {
  return date.toISOString().replace(/Z$/, '+00:00')
}

type Trash = (target: string) => void | Promise<void>

async function defaultTrash(target: string): Promise<void> {
  const { shell } = await import('electron')
  await shell.trashItem(target)
}

export interface FileOpsOptions {
  knownFolders?: KnownFolders
  trash?: Trash
}

export class FileOps {
  private readonly home: string
  private readonly providedKnown: KnownFolders | null
  private readonly trashImpl: Trash
  private knownPromise: Promise<KnownFolders> | null = null

  constructor(home?: string, options: FileOpsOptions = {}) {
    this.home = path.resolve(home ?? os.homedir())
    this.providedKnown = options.knownFolders ?? null
    this.trashImpl = options.trash ?? defaultTrash
  }

  private known(): Promise<KnownFolders> {
    if (this.providedKnown !== null) {
      return Promise.resolve(this.providedKnown)
    }
    if (this.knownPromise === null) {
      this.knownPromise = defaultKnownFolders(this.home)
    }
    return this.knownPromise
  }

  private async knownDir(name: string): Promise<string> {
    if (name === 'home') {
      return this.home
    }
    const known = await this.known()
    const folder = known[name] ?? path.join(this.home, SHELL_FOLDER_DEFAULTS[name])
    return path.isAbsolute(folder)
      ? path.resolve(folder)
      : path.join(this.home, folder)
  }

  private async requireDir(target: string): Promise<string> {
    if (isBlocked(this.home, target)) {
      throw new UnsafeLocation(`VoiceDesk won't write inside ${target}.`)
    }
    if (!(await isDirectory(target))) {
      throw new LocationNotFound(`I couldn't find the folder "${target}".`)
    }
    return target
  }

  private async child(base: string, name: string): Promise<string> {
    const cleaned = name
      .trim()
      .replace(/^["']+/, '')
      .replace(/["']+$/, '')
    if (!cleaned) {
      throw new InvalidNameError('A name is required.')
    }
    if (
      cleaned === '.' ||
      cleaned === '..' ||
      cleaned.includes('/') ||
      cleaned.includes('\\') ||
      path.basename(cleaned) !== cleaned
    ) {
      throw new UnsafeLocation(
        `"${name}" is not a plain name. Tell me the folder separately.`
      )
    }
    const target = path.resolve(base, cleaned)
    if (path.dirname(target) !== base) {
      throw new UnsafeLocation("VoiceDesk won't write outside the chosen folder.")
    }
    if (isBlocked(this.home, target)) {
      throw new UnsafeLocation(`VoiceDesk won't write inside ${target}.`)
    }
    return target
  }

  async search(
    query: string,
    roots: Iterable<string>,
    limit: number = DEFAULT_LIMIT
  ): Promise<FileSearchResult[]> {
    const tokens = query
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
    if (tokens.length === 0) {
      return []
    }

    const matches: FileSearchResult[] = []
    for (const root of roots) {
      if (!(await isDirectory(root))) {
        continue
      }
      await this.walk(root, tokens, matches, 0)
    }

    matches.sort((left, right) => {
      if (left.modified < right.modified) {
        return 1
      }
      if (left.modified > right.modified) {
        return -1
      }
      return 0
    })
    return matches.slice(0, limit)
  }

  private async walk(
    root: string,
    tokens: readonly string[],
    matches: FileSearchResult[],
    depth: number
  ): Promise<void> {
    let entries
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch {
      return
    }

    const childDirs: string[] = []
    for (const entry of entries) {
      const target = path.join(root, entry.name)
      const isSymlink = entry.isSymbolicLink()
      let isDir = entry.isDirectory()
      let isRegular = entry.isFile()
      let details: Awaited<ReturnType<typeof stat>> | null = null

      if (isSymlink) {
        try {
          details = await stat(target)
          isDir = details.isDirectory()
          isRegular = details.isFile()
        } catch {
          continue
        }
      }

      if (isDir) {
        if (!usableDirectory(entry.name) || isBlocked(this.home, target)) {
          continue
        }
        childDirs.push(target)
      } else if (!isRegular) {
        continue
      }

      if (!tokens.every((token) => entry.name.toLowerCase().includes(token))) {
        continue
      }
      if (details === null) {
        try {
          details = await stat(target)
        } catch {
          continue
        }
      }
      matches.push(buildFileSearchResult(entry.name, target, details))
    }

    if (depth >= MAX_DEPTH) {
      return
    }
    for (const childDir of childDirs) {
      await this.walk(childDir, tokens, matches, depth + 1)
    }
  }

  async listFolder(
    target: string,
    options: ListFolderOptions = {}
  ): Promise<ListFolderResult> {
    const folder = await this.resolveFolderTarget(target, options.roots)
    const includeHidden = options.includeHidden === true
    const effectiveLimit = clampListLimit(options.limit)

    let dirents
    try {
      dirents = await readdir(folder, { withFileTypes: true })
    } catch (error) {
      if (isAccessError(error)) {
        throw new UnsafeLocation(`VoiceDesk cannot access ${folder}.`)
      }
      throw new LocationNotFound(`I couldn't find the folder "${target}".`)
    }

    const visible = includeHidden
      ? dirents
      : dirents.filter((entry) => !entry.name.startsWith('.'))

    const inspected = await mapWithConcurrency(visible, 16, async (entry) => {
      const entryPath = path.join(folder, entry.name)
      try {
        const details = await stat(entryPath)
        if (!details.isFile() && !details.isDirectory()) {
          return null
        }
        return buildFileSearchResult(entry.name, entryPath, details)
      } catch {
        return null
      }
    })

    const valid = inspected.filter(
      (entry): entry is FileSearchResult => entry !== null
    )
    valid.sort(compareFolderEntries)
    const totalCount = valid.length
    return {
      path: folder,
      totalCount,
      entries: valid.slice(0, effectiveLimit)
    }
  }

  private async resolveFolderTarget(
    target: string,
    roots?: readonly string[]
  ): Promise<string> {
    const raw = (target ?? '')
      .trim()
      .replace(/^["']+/, '')
      .replace(/["']+$/, '')
      .trim()
    if (!raw) {
      throw new LocationNotFound('A folder name or path is required.')
    }

    if (raw === '~' || raw.startsWith('~/') || raw.startsWith('~\\')) {
      const expanded = expandVars(expandUser(raw, this.home))
      const resolved = path.resolve(this.home, expanded)
      if (isBlocked(this.home, resolved)) {
        throw new UnsafeLocation(`VoiceDesk won't access ${resolved}.`)
      }
      if (await isDirectory(resolved)) {
        return resolved
      }
      const restParts = raw
        .slice(2)
        .split(/[/\\]+/)
        .filter(Boolean)
      if (restParts.length > 0) {
        const alias = KNOWN_FOLDER_ALIASES[restParts[0].toLowerCase()]
        if (alias !== undefined) {
          const redirected = path.resolve(
            await this.knownDir(alias),
            ...restParts.slice(1)
          )
          return this.requireReadableDir(redirected)
        }
      }
      throw new LocationNotFound(`I couldn't find the folder "${target}".`)
    }

    const envExpanded = expandVars(raw)
    if (path.isAbsolute(envExpanded) || envExpanded !== raw) {
      return this.requireReadableDir(path.resolve(this.home, envExpanded))
    }

    if (raw.includes('/') || raw.includes('\\')) {
      const parts = raw.split(/[/\\]+/).filter(Boolean)
      if (parts.length > 0) {
        const head = stripLeadingArticles(parts[0]).toLowerCase()
        const alias = KNOWN_FOLDER_ALIASES[head]
        if (alias !== undefined) {
          const base = await this.knownDir(alias)
          return this.requireReadableDir(path.resolve(base, ...parts.slice(1)))
        }
      }
      return this.requireReadableDir(path.resolve(this.home, raw))
    }

    const stripped = stripFolderAffixes(raw)
    for (const candidate of [raw.toLowerCase(), stripped.toLowerCase()]) {
      const known = KNOWN_FOLDER_ALIASES[candidate]
      if (known !== undefined) {
        return this.requireReadableDir(await this.knownDir(known))
      }
    }

    for (const candidate of [raw, stripped]) {
      if (!candidate) continue
      const direct = path.resolve(this.home, candidate)
      if (isBlocked(this.home, direct)) {
        throw new UnsafeLocation(`VoiceDesk won't access ${direct}.`)
      }
    }

    for (const candidate of [raw, stripped]) {
      if (!candidate) continue
      const direct = path.resolve(this.home, candidate)
      if (await isDirectory(direct)) {
        return direct
      }
    }

    const searchBases = await this.folderSearchBases(roots)
    const found = await this.findFolderByName(searchBases, raw, stripped)
    if (found !== null) {
      return found
    }

    throw new LocationNotFound(`I couldn't find the folder "${target}".`)
  }

  private async requireReadableDir(target: string): Promise<string> {
    if (isBlocked(this.home, target)) {
      throw new UnsafeLocation(`VoiceDesk won't access ${target}.`)
    }
    if (!(await isDirectory(target))) {
      throw new LocationNotFound(`I couldn't find the folder "${target}".`)
    }
    return target
  }

  private async folderSearchBases(
    roots?: readonly string[]
  ): Promise<string[]> {
    const candidates: string[] = []
    const seen = new Set<string>()
    const addBase = async (dir: string | undefined): Promise<void> => {
      if (!dir) return
      const resolved = path.resolve(dir)
      const key = pathKey(resolved)
      if (seen.has(key) || isBlocked(this.home, resolved)) return
      if (!(await isDirectory(resolved))) return
      seen.add(key)
      candidates.push(resolved)
    }

    if (roots) {
      for (const root of roots) {
        await addBase(root)
      }
    }
    for (const alias of [
      'desktop',
      'documents',
      'downloads',
      'pictures',
      'music',
      'videos',
      'home'
    ]) {
      await addBase(await this.knownDir(alias))
    }
    return candidates
  }

  private async findFolderByName(
    bases: readonly string[],
    raw: string,
    stripped: string
  ): Promise<string | null> {
    const exactNeedles = new Set(
      [raw, stripped]
        .map((value) => value.trim().toLowerCase())
        .filter(Boolean)
    )
    const tokens = (stripped || raw)
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)

    let queue = bases.map((dir) => ({ dir, depth: 0 }))
    let tokenMatch: string | null = null

    while (queue.length > 0) {
      const nextQueue: Array<{ dir: string; depth: number }> = []
      for (const { dir, depth } of queue) {
        if (depth >= MAX_DEPTH) continue
        let entries
        try {
          entries = await readdir(dir, { withFileTypes: true })
        } catch {
          continue
        }
        for (const entry of entries) {
          if (!usableDirectory(entry.name)) continue
          const childPath = path.join(dir, entry.name)
          if (isBlocked(this.home, childPath)) continue
          let isDir = entry.isDirectory()
          if (!isDir && entry.isSymbolicLink()) {
            isDir = await isDirectory(childPath)
          }
          if (!isDir) continue

          const lowered = entry.name.toLowerCase()
          if (exactNeedles.has(lowered)) {
            return childPath
          }
          if (
            tokenMatch === null &&
            tokens.length > 0 &&
            tokens.every((token) => lowered.includes(token))
          ) {
            tokenMatch = childPath
          }
          if (depth + 1 < MAX_DEPTH) {
            nextQueue.push({ dir: childPath, depth: depth + 1 })
          }
        }
      }
      queue = nextQueue
    }

    return tokenMatch
  }

  async resolveLocation(location?: string | null): Promise<string> {
    if (location === null || location === undefined || !location.trim()) {
      return this.requireDir(await this.knownDir('desktop'))
    }

    const raw = location
      .trim()
      .replace(/^["']+/, '')
      .replace(/["']+$/, '')
    let collapsed = raw.toLowerCase()
    for (const article of ['the ', 'my ', 'our ']) {
      if (collapsed.startsWith(article)) {
        collapsed = collapsed.slice(article.length)
        break
      }
    }

    const known = KNOWN_FOLDER_ALIASES[collapsed.trim()]
    if (known !== undefined) {
      return this.requireDir(await this.knownDir(known))
    }

    const candidate = expandVars(expandUser(raw, this.home))
    const resolved = path.resolve(this.home, candidate)
    return this.requireDir(resolved)
  }

  async createFolder(name: string, location?: string | null): Promise<string> {
    const base = await this.resolveLocation(location)
    const target = await this.child(base, name)
    if (await exists(target)) {
      throw new TargetExists(
        `"${path.basename(target)}" already exists in ${base}.`
      )
    }
    await mkdir(target)
    return target
  }

  async createFile(name: string, location?: string | null): Promise<string> {
    const base = await this.resolveLocation(location)
    let cleaned = name
      .trim()
      .replace(/^["']+/, '')
      .replace(/["']+$/, '')
    if (cleaned && !hasFileSuffix(cleaned)) {
      cleaned = `${cleaned}.txt`
    }
    const target = await this.child(base, cleaned)
    if (await exists(target)) {
      throw new TargetExists(
        `"${path.basename(target)}" already exists in ${base}.`
      )
    }
    const handle = await open(target, 'wx')
    await handle.close()
    return target
  }

  async resolveDeleteTarget(target: string): Promise<string> {
    if (!path.isAbsolute(target)) {
      throw new UnsafeLocation('Refusing to touch a relative path.')
    }
    const resolved = path.resolve(target)
    if (isBlocked(this.home, resolved)) {
      throw new UnsafeLocation("VoiceDesk won't touch files inside system folders.")
    }
    if (!(await isFile(resolved))) {
      throw new FileNotFoundError(`"${path.basename(resolved)}" is no longer there.`)
    }
    return resolved
  }

  async deleteFile(target: string): Promise<string> {
    const resolved = await this.resolveDeleteTarget(target)
    await this.trashImpl(resolved)
    return resolved
  }

  async removeCreated(target: string): Promise<void> {
    const resolved = path.resolve(target)
    if (isBlocked(this.home, resolved)) {
      throw new UnsafeLocation(`VoiceDesk won't write inside ${resolved}.`)
    }
    if (await exists(resolved)) {
      await this.trashImpl(resolved)
    }
  }
}

function usableDirectory(name: string): boolean {
  return !name.startsWith('.') && !SKIP_DIR_NAMES.has(name.toLowerCase())
}

function buildFileSearchResult(
  name: string,
  target: string,
  details: Stats
): FileSearchResult {
  const isDir = details.isDirectory()
  return {
    name,
    path: target,
    kind: isDir ? 'folder' : 'file',
    extension: isDir ? null : path.extname(name).toLowerCase() || null,
    sizeBytes: isDir ? null : details.size,
    modified: isoUtc(details.mtime)
  }
}

function compareFolderEntries(
  left: FileSearchResult,
  right: FileSearchResult
): number {
  if (left.kind !== right.kind) {
    return left.kind === 'folder' ? -1 : 1
  }
  return left.name.localeCompare(right.name, undefined, {
    numeric: true,
    sensitivity: 'base'
  })
}

function clampListLimit(limit: number | undefined): number {
  if (typeof limit !== 'number' || !Number.isFinite(limit)) {
    return DEFAULT_LIST_LIMIT
  }
  return Math.max(1, Math.min(Math.floor(limit), MAX_LIST_LIMIT))
}

function stripLeadingArticles(value: string): string {
  const lower = value.toLowerCase()
  for (const article of ['the ', 'my ', 'our ']) {
    if (lower.startsWith(article)) {
      return value.slice(article.length).trim()
    }
  }
  return value.trim()
}

function stripFolderAffixes(value: string): string {
  let stripped = stripLeadingArticles(value)
  stripped = stripped.replace(/\s+(?:folder|directory)$/i, '').trim()
  return stripped
}

function isAccessError(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code
  return code === 'EACCES' || code === 'EPERM'
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let nextIndex = 0
  const workerCount = Math.min(Math.max(1, concurrency), items.length)
  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const current = nextIndex++
        results[current] = await fn(items[current])
      }
    })
  )
  return results
}

export class DirectFileSearch {
  private readonly fileOps: FileOps
  private readonly roots: readonly string[]

  constructor(fileOps: FileOps, roots: Iterable<string>) {
    this.fileOps = fileOps
    this.roots = [...roots]
  }

  search(query: string, limit: number = DEFAULT_LIMIT): Promise<FileSearchResult[]> {
    return this.fileOps.search(query, this.roots, limit)
  }
}
