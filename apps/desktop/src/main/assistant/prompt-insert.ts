import { mkdir as fsMkdir, writeFile as fsWriteFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

export const MAX_INSERT_TEXT_CHARS = 50_000
export const IMAGE_PASTE_SETTLE_MS = 180
export const STAGED_PROMPT_TTL_MS = 30 * 60_000
export const FOLLOW_FIRST_SETTLE_MS = 180
export const FOLLOW_REPEAT_COOLDOWN_MS = 1_200
const MIN_VOICED_TOTAL_MS = 500

export interface TurnShot {
  badge: number
  appName?: string | null
  windowTitle?: string | null
  data: Buffer
  thumbDataUrl: string
  voicedMsAtCapture?: number | null
  capturedAtMs: number
}

export interface PromptInsertClipboard {
  readText: () => string
  writeText: (text: string) => void
  writeImage: (data: Buffer) => void
}

export interface ExternalWindowInfo {
  appName?: string | null
  processName?: string | null
  windowClassName?: string | null
  bundleId?: string | null
  processId?: number | null
}

export interface PromptInsertDeps {
  clipboard?: PromptInsertClipboard
  pressPasteKey?: () => Promise<boolean>
  writeFile?: (filePath: string, data: Buffer) => Promise<void> | void
  mkdir?: (dirPath: string, options?: { recursive?: boolean }) => Promise<void> | void
  userDataDir?: () => string
  getLastExternalWindow?: () => ExternalWindowInfo | null
  isOwnAppFocused?: () => boolean
  isSecureInputActive?: () => boolean
  now?: () => number
  sleep?: (ms: number) => Promise<void>
}

export interface StagedDraft {
  draftId: string
  text: string
  stagedAtMs: number
}

export interface StageScreenInsertResult extends StagedDraft {
  ok: true
  message: string
}

export interface StagedPrompt {
  promptId: string
  prompt: string
  shots: TurnShot[]
  availableShots: TurnShot[]
  explicitScreenshotSelection: boolean
  stagedAtMs: number
}

export interface StageCreatePromptResult {
  ok: true
  promptId: string
  prompt: string
  shots: TurnShot[]
  availableBadges: number[]
  stagedAtMs: number
  message: string
}

export interface PasteFollowOutcome {
  promptId: string
  ok: boolean
  message: string
}

export interface GestureMark {
  badge: number
  voicedMsAtCapture: number | null
  capturedAtMs: number
}

export interface GestureSpeechWindow {
  startedAtMs: number
  endedAtMs: number
  totalVoicedMs: number
}

export type TranscriptMarkerPart =
  | { type: 'text'; text: string }
  | { type: 'shot'; text: string; badge: number }

const TERMINAL_APPS: ReadonlySet<string> = new Set([
  // macOS terminals
  'terminal',
  'iterm2',
  'iterm',
  'alacritty',
  'kitty',
  'hyper',
  'warp',
  'wezterm',
  'tabby',
  'rio',
  'console',
  'xterm',
  // Windows terminals
  'windows terminal',
  'command prompt',
  'powershell',
  'windows powershell',
  'git bash',
  'msys2',
  'cygwin',
  'ubuntu',
  'debian',
  'kali',
  // Windows executable names returned by active-window-listener
  'windowsterminal',
  'windowsterminalpreview',
  'cmd',
  'pwsh',
  'git-bash',
  'mintty',
  'conhost',
  'openconsole',
  'wsl',
  'conemu',
  'cmder',
  'wezterm-gui',
  // Terminal-only text editors
  'neovim',
  'vim',
  'emacs',
  // Linux terminals
  'gnome-terminal',
  'konsole',
  'xfce4-terminal',
  'mate-terminal',
  'lxterminal',
  'terminator',
  'tilix',
  'guake',
  'yakuake'
])

const TERMINAL_WINDOW_CLASSES: ReadonlySet<string> = new Set([
  'consolewindowclass',
  'cascadia_hosting_window_class',
  'virtualconsoleclass',
  'mintty'
])

const TERMINAL_BUNDLE_IDS: ReadonlySet<string> = new Set([
  'com.apple.terminal',
  'com.googlecode.iterm2',
  'dev.warp.warp-stable',
  'org.alacritty',
  'com.github.wez.wezterm'
])

const TRANSCRIPT_MARKER_RE = /\[\s*(?:img|Screenshot)\s+(\d{1,3})\s*\]/gi

function sanitizeDraft(text: string): string {
  return text.replace(/[\r\n\s]+$/u, '')
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 1))
}

function gestureMarkerText(badge: number): string {
  return `[img ${badge}]`
}

/** Split a transcript into plain text segments and `[img N]` / `[Screenshot N]` references. */
export function splitTranscriptMarkers(text: string): TranscriptMarkerPart[] {
  const parts: TranscriptMarkerPart[] = []
  let cursor = 0
  TRANSCRIPT_MARKER_RE.lastIndex = 0
  for (const match of text.matchAll(TRANSCRIPT_MARKER_RE)) {
    const index = match.index ?? 0
    if (index > cursor) {
      parts.push({ type: 'text', text: text.slice(cursor, index) })
    }
    parts.push({ type: 'shot', text: match[0], badge: Number(match[1]) })
    cursor = index + match[0].length
  }
  if (cursor < text.length) {
    parts.push({ type: 'text', text: text.slice(cursor) })
  }
  if (parts.length === 0) {
    parts.push({ type: 'text', text })
  }
  return parts
}

function markFraction(mark: GestureMark, speech: GestureSpeechWindow): number {
  if (mark.voicedMsAtCapture !== null && speech.totalVoicedMs >= MIN_VOICED_TOTAL_MS) {
    return clamp01(mark.voicedMsAtCapture / speech.totalVoicedMs)
  }
  const span = speech.endedAtMs - speech.startedAtMs
  if (span <= 0) return 1
  return clamp01((mark.capturedAtMs - speech.startedAtMs) / span)
}

function insertMarkersAtWordFractions(
  text: string,
  marks: ReadonlyArray<{ badge: number; frac: number }>
): string {
  if (marks.length === 0) return text
  const wordMatches = [...text.matchAll(/\S+/g)]
  const wordCount = wordMatches.length
  const boundaryOffset = (k: number): number => {
    if (k <= 0) return 0
    if (k >= wordCount) return text.length
    const prev = wordMatches[k - 1]
    return (prev.index ?? 0) + prev[0].length
  }

  let lastBoundary = 0
  const insertions: Array<{ offset: number; marker: string }> = []
  for (const mark of marks) {
    const boundary = Math.max(lastBoundary, Math.round(clamp01(mark.frac) * wordCount))
    lastBoundary = boundary
    insertions.push({
      offset: boundaryOffset(boundary),
      marker: gestureMarkerText(mark.badge)
    })
  }

  let out = ''
  let cursor = 0
  for (const { offset, marker } of insertions) {
    out += text.slice(cursor, offset)
    cursor = offset
    const needsLeadingSpace = out.length > 0 && !/\s$/.test(out)
    const nextChar = text[cursor]
    const needsTrailingSpace = nextChar !== undefined && !/\s/.test(nextChar) ? ' ' : ''
    out += `${needsLeadingSpace ? ' ' : ''}${marker}${needsTrailingSpace}`
  }
  out += text.slice(cursor)
  return out
}

/** Insert `[img N]` markers inline by voiced speech timing or wall-clock span fallback. */
export function insertGestureMarkers(
  text: string,
  marks: readonly GestureMark[],
  speech: GestureSpeechWindow
): string {
  if (marks.length === 0) return text
  const sorted = [...marks].sort((a, b) => a.badge - b.badge)
  return insertMarkersAtWordFractions(
    text,
    sorted.map((mark) => ({
      badge: mark.badge,
      frac: markFraction(mark, speech)
    }))
  )
}

/** Preserve marker positions when transcript polishing drops `[img N]` / `[Screenshot N]` tags. */
export function migrateGestureMarkers(previous: string, next: string): string {
  if (!previous || /\[\s*(?:img|Screenshot)\s+\d{1,3}\s*\]/i.test(next)) {
    return next
  }
  const parts = splitTranscriptMarkers(previous)
  let totalWords = 0
  const markers: Array<{ badge: number; words: number }> = []
  for (const part of parts) {
    if (part.type === 'text') {
      totalWords += (part.text.match(/\S+/g) ?? []).length
    } else {
      markers.push({ badge: part.badge, words: totalWords })
    }
  }
  if (markers.length === 0) return next
  return insertMarkersAtWordFractions(
    next,
    markers.map(({ badge, words }) => ({
      badge,
      frac: totalWords === 0 ? 1 : words / totalWords
    }))
  )
}

/** Return true when the active target is a terminal window or terminal-only editor. */
export function isTerminalApplication(
  appName?: string | null,
  windowClassName?: string | null,
  bundleId?: string | null
): boolean {
  const lowerAppName = appName?.toLowerCase().trim() ?? ''
  if (lowerAppName) {
    const stem = lowerAppName.replace(/\.exe$/i, '')
    if (TERMINAL_APPS.has(lowerAppName) || TERMINAL_APPS.has(stem)) {
      return true
    }
  }
  const lowerWindowClassName = windowClassName?.toLowerCase().trim()
  if (lowerWindowClassName && TERMINAL_WINDOW_CLASSES.has(lowerWindowClassName)) {
    return true
  }
  const lowerBundleId = bundleId?.toLowerCase().trim()
  if (lowerBundleId && TERMINAL_BUNDLE_IDS.has(lowerBundleId)) {
    return true
  }
  return false
}

function createDefaultClipboard(): PromptInsertClipboard {
  let memoryText = ''
  return {
    readText: () => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as {
          clipboard?: { readText?: () => string }
        }
        if (typeof electron?.clipboard?.readText === 'function') {
          return electron.clipboard.readText()
        }
      } catch {
        // Fall back to in-memory clipboard outside Electron.
      }
      return memoryText
    },
    writeText: (text: string) => {
      memoryText = text
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as {
          clipboard?: { writeText?: (value: string) => void }
        }
        electron?.clipboard?.writeText?.(text)
      } catch {
        // Ignore outside Electron.
      }
    },
    writeImage: (data: Buffer) => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const electron = require('electron') as {
          clipboard?: { writeImage?: (img: unknown) => void }
          nativeImage?: {
            createFromBuffer?: (buf: Buffer) => { isEmpty?: () => boolean }
          }
        }
        const img = electron?.nativeImage?.createFromBuffer?.(data)
        if (img && !img.isEmpty?.()) {
          electron?.clipboard?.writeImage?.(img)
        }
      } catch {
        // Ignore outside Electron.
      }
    }
  }
}

function defaultUserDataDir(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as {
      app?: { getPath?: (name: string) => string }
    }
    const resolved = electron?.app?.getPath?.('userData')
    if (typeof resolved === 'string' && resolved.trim()) {
      return resolved
    }
  } catch {
    // Fall back outside Electron.
  }
  return path.join(os.tmpdir(), 'voicedesk-user-data')
}

export class PromptInsertService {
  private readonly clipboard: PromptInsertClipboard
  private readonly pressPasteKey: () => Promise<boolean>
  private readonly writeFileImpl: (filePath: string, data: Buffer) => Promise<void> | void
  private readonly mkdirImpl: (
    dirPath: string,
    options?: { recursive?: boolean }
  ) => Promise<void> | void
  private readonly userDataDir: () => string
  private readonly getLastExternalWindow: () => ExternalWindowInfo | null
  private readonly isOwnAppFocused: () => boolean
  private readonly isSecureInputActive: () => boolean
  private readonly now: () => number
  private readonly sleep: (ms: number) => Promise<void>

  private stagedDraft: StagedDraft | null = null
  private stagedDraftCounter = 0

  private turnShots: TurnShot[] = []
  private stagedPrompt: StagedPrompt | null = null
  private stagedPromptCounter = 0

  private armedFollow: { promptId: string; text: string } | null = null
  private followInFlight = false
  private lastFollowDoneAtMs = Number.NEGATIVE_INFINITY

  constructor(deps: PromptInsertDeps = {}) {
    this.clipboard = deps.clipboard ?? createDefaultClipboard()
    this.pressPasteKey = deps.pressPasteKey ?? (async () => false)
    this.writeFileImpl =
      deps.writeFile ?? (async (filePath, data) => fsWriteFile(filePath, data))
    this.mkdirImpl =
      deps.mkdir ??
      (async (dirPath, options) => {
        await fsMkdir(dirPath, options)
      })
    this.userDataDir = deps.userDataDir ?? defaultUserDataDir
    this.getLastExternalWindow = deps.getLastExternalWindow ?? (() => null)
    this.isOwnAppFocused = deps.isOwnAppFocused ?? (() => false)
    this.isSecureInputActive = deps.isSecureInputActive ?? (() => false)
    this.now = deps.now ?? (() => Date.now())
    this.sleep =
      deps.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  stageScreenInsert(args: { text: string }): StageScreenInsertResult {
    const draft = sanitizeDraft(args.text ?? '')
    if (!draft.trim()) {
      throw new Error('text is required — provide the complete reply text to stage.')
    }
    if (draft.length > MAX_INSERT_TEXT_CHARS) {
      throw new Error(
        `Text is too long (${draft.length} chars). Keep replies under ${MAX_INSERT_TEXT_CHARS} characters.`
      )
    }
    const stagedAtMs = this.now()
    const draftId = `staged-${++this.stagedDraftCounter}-${stagedAtMs}`
    this.stagedDraft = { draftId, text: draft, stagedAtMs }
    return {
      ok: true,
      draftId,
      text: draft,
      stagedAtMs,
      message:
        'DRAFT STAGED for review — shown as an editable card in the VoiceDesk panel and copied to the clipboard. Nothing was pasted anywhere and nothing was sent. Stop now without assistant text, a spoken wrap-up, or paste instructions.'
    }
  }

  getStagedDraft(): StagedDraft | null {
    return this.stagedDraft ? { ...this.stagedDraft } : null
  }

  clearStagedDraft(): void {
    this.stagedDraft = null
  }

  setPromptTurnShots(shots: readonly TurnShot[]): void {
    this.turnShots = [...shots]
  }

  clearPromptTurnShots(): void {
    this.turnShots = []
  }

  clearStagedPrompt(): void {
    this.stagedPrompt = null
    this.disarmPromptFollow()
  }

  isStagedPromptFresh(promptId: string): boolean {
    if (!this.stagedPrompt || this.stagedPrompt.promptId !== promptId) {
      return false
    }
    if (this.now() - this.stagedPrompt.stagedAtMs > STAGED_PROMPT_TTL_MS) {
      this.stagedPrompt = null
      this.disarmPromptFollow()
      return false
    }
    return true
  }

  hasFreshStagedPrompt(): boolean {
    const id = this.stagedPrompt?.promptId ?? null
    return id !== null && this.isStagedPromptFresh(id)
  }

  getStagedPrompt(): StagedPrompt | null {
    if (!this.hasFreshStagedPrompt() || !this.stagedPrompt) {
      return null
    }
    return {
      ...this.stagedPrompt,
      shots: [...this.stagedPrompt.shots],
      availableShots: [...this.stagedPrompt.availableShots]
    }
  }

  stageCreatePrompt(args: {
    prompt: string
    screenshot_badges?: unknown
  }): StageCreatePromptResult {
    const prompt = sanitizeDraft(args.prompt ?? '')
    if (!prompt.trim()) {
      throw new Error('prompt is required — provide the complete, final prompt text.')
    }
    if (prompt.length > MAX_INSERT_TEXT_CHARS) {
      throw new Error(
        `Prompt is too long (${prompt.length} chars). Keep it under ${MAX_INSERT_TEXT_CHARS} characters.`
      )
    }

    const availableShots =
      this.turnShots.length > 0
        ? this.turnShots.slice()
        : this.hasFreshStagedPrompt() && this.stagedPrompt
          ? this.stagedPrompt.availableShots.slice()
          : []

    const shots = this.selectedShotsFor(prompt, args.screenshot_badges, availableShots)
    const explicitScreenshotSelection =
      args.screenshot_badges !== undefined ||
      (this.turnShots.length === 0 &&
        this.stagedPrompt?.explicitScreenshotSelection === true)

    const stagedAtMs = this.now()
    const promptId = `prompt-${++this.stagedPromptCounter}-${stagedAtMs}`
    this.stagedPrompt = {
      promptId,
      prompt,
      shots,
      availableShots,
      explicitScreenshotSelection,
      stagedAtMs
    }
    this.disarmPromptFollow()

    const shotNote =
      shots.length > 0
        ? ` with ${shots.length} numbered screenshot${shots.length === 1 ? '' : 's'} attached`
        : ''
    return {
      ok: true,
      promptId,
      prompt,
      shots: [...shots],
      availableBadges: availableShots.map((shot) => shot.badge),
      stagedAtMs,
      message: `PROMPT STAGED${shotNote} — shown in the VoiceDesk panel and copied to the clipboard. Nothing was pasted anywhere. Stop now without assistant text, a spoken wrap-up, or paste instructions.`
    }
  }

  armPromptFollow(promptId: string, text: string): boolean {
    if (!text.trim() || !this.isStagedPromptFresh(promptId)) {
      this.disarmPromptFollow()
      return false
    }
    if ((this.stagedPrompt?.shots.length ?? 0) === 0) {
      this.disarmPromptFollow()
      return false
    }
    this.armedFollow = { promptId, text }
    return true
  }

  disarmPromptFollow(): void {
    this.armedFollow = null
  }

  async writeShotsToDisk(
    promptId: string,
    shots: readonly TurnShot[]
  ): Promise<Array<{ badge: number; file: string }>> {
    const dir = path.join(this.userDataDir(), 'prompt-shots')
    await this.mkdirImpl(dir, { recursive: true })
    const files: Array<{ badge: number; file: string }> = []
    for (const shot of shots) {
      const file = path.join(dir, `${promptId}-screenshot-${shot.badge}.jpg`)
      await this.writeFileImpl(file, Buffer.from(shot.data))
      files.push({ badge: shot.badge, file })
    }
    return files
  }

  async followObservedPasteChord(
    observedAtMs?: number
  ): Promise<PasteFollowOutcome | null> {
    if (this.followInFlight || !this.armedFollow) return null
    if (this.now() - this.lastFollowDoneAtMs < FOLLOW_REPEAT_COOLDOWN_MS) return null

    const follow = this.armedFollow
    if (!this.isStagedPromptFresh(follow.promptId) || !this.stagedPrompt) {
      this.disarmPromptFollow()
      return null
    }
    if (this.isOwnAppFocused() || this.isSecureInputActive()) {
      return null
    }

    let clipText = ''
    try {
      clipText = this.clipboard.readText()
    } catch {
      return null
    }
    if (clipText !== follow.text) {
      return null
    }

    const front = this.getLastExternalWindow()
    if (!front) return null

    this.followInFlight = true
    try {
      const staged = this.stagedPrompt
      const shots = staged.shots
      const terminal = this.isTerminalTarget(front)

      const pressedAt = observedAtMs ?? this.now()
      const remainingSettle = Math.max(
        0,
        Math.min(
          FOLLOW_FIRST_SETTLE_MS,
          FOLLOW_FIRST_SETTLE_MS - (this.now() - pressedAt)
        )
      )
      if (remainingSettle > 0) {
        await this.sleep(remainingSettle)
      }

      const nowFront = this.getLastExternalWindow()
      if (
        !nowFront ||
        (front.processId != null
          ? nowFront.processId !== front.processId
          : nowFront.appName !== front.appName)
      ) {
        return null
      }

      let ok = false
      let message = ''
      if (terminal) {
        const files = await this.writeShotsToDisk(staged.promptId, shots)
        const lines = files.map((f) => `[img ${f.badge}]: ${f.file}`)
        const block = `\n\nScreenshots:\n${lines.join('\n')}`
        this.clipboard.writeText(block)
        ok = await this.pressPasteKey()
        message = ok
          ? `Appended ${files.length} screenshot path${files.length === 1 ? '' : 's'} after your paste.`
          : "Couldn't append the screenshot paths — copy again and re-paste."
        await this.sleep(IMAGE_PASTE_SETTLE_MS)
      } else {
        let pastedImages = 0
        for (const shot of shots) {
          let pasted = false
          try {
            this.clipboard.writeImage(Buffer.from(shot.data))
            pasted = await this.pressPasteKey()
          } catch {
            pasted = false
          }
          if (pasted) {
            pastedImages += 1
          }
          await this.sleep(IMAGE_PASTE_SETTLE_MS)
        }
        ok = pastedImages > 0
        message = ok
          ? `Added ${pastedImages} screenshot${pastedImages === 1 ? '' : 's'} after your paste into ${front.appName ?? 'the app'}.`
          : "Couldn't add the screenshots — copy again and re-paste."
      }

      try {
        this.clipboard.writeText(follow.text)
      } catch {
        // Best-effort clipboard restore.
      }

      return {
        promptId: follow.promptId,
        ok,
        message
      }
    } finally {
      this.lastFollowDoneAtMs = this.now()
      this.followInFlight = false
    }
  }

  private isTerminalTarget(front: ExternalWindowInfo): boolean {
    if (
      isTerminalApplication(
        front.appName ?? '',
        front.windowClassName,
        front.bundleId
      )
    ) {
      return true
    }
    if (front.processName) {
      return isTerminalApplication(
        front.processName,
        front.windowClassName,
        front.bundleId
      )
    }
    return false
  }

  private selectedShotsFor(
    prompt: string,
    screenshotBadges: unknown,
    available: readonly TurnShot[]
  ): TurnShot[] {
    const referenced = new Set(
      splitTranscriptMarkers(prompt).flatMap((part) =>
        part.type === 'shot' ? [part.badge] : []
      )
    )

    if (screenshotBadges !== undefined) {
      if (
        !Array.isArray(screenshotBadges) ||
        screenshotBadges.some(
          (badge) => typeof badge !== 'number' || !Number.isSafeInteger(badge) || badge < 1
        )
      ) {
        throw new Error(
          'screenshot_badges must be an array of positive integer badges; use [] for no screenshots.'
        )
      }
      const selected = new Set(screenshotBadges as number[])
      const availableBadges = new Set(available.map((shot) => shot.badge))
      for (const badge of selected) {
        if (!availableBadges.has(badge)) {
          throw new Error(
            `Screenshot ${badge} is not available. Available badges: ${[...availableBadges].join(', ') || 'none'}.`
          )
        }
      }
      for (const badge of referenced) {
        if (!selected.has(badge)) {
          throw new Error(
            `The prompt references [img ${badge}] but screenshot_badges excludes it. Include the needed screenshot or remove its reference.`
          )
        }
      }
      return available.filter((shot) => selected.has(shot.badge))
    }

    const implicit =
      this.turnShots.length > 0 ? available : (this.stagedPrompt?.shots ?? [])
    const attached = new Set(implicit.map((shot) => shot.badge))
    const missing = [...referenced].find((badge) => !attached.has(badge))
    if (missing !== undefined) {
      throw new Error(
        `The prompt references [img ${missing}], which is not attached. Select it with screenshot_badges or remove its reference.`
      )
    }
    return implicit.slice()
  }
}
