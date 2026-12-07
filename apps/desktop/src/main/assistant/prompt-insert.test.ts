import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  FOLLOW_FIRST_SETTLE_MS,
  FOLLOW_REPEAT_COOLDOWN_MS,
  IMAGE_PASTE_SETTLE_MS,
  MAX_INSERT_TEXT_CHARS,
  PromptInsertService,
  STAGED_PROMPT_TTL_MS,
  insertGestureMarkers,
  isTerminalApplication,
  migrateGestureMarkers,
  type PromptInsertClipboard,
  type PromptInsertDeps,
  type TurnShot
} from './prompt-insert'

function makeShot(badge: number, overrides: Partial<TurnShot> = {}): TurnShot {
  return {
    badge,
    appName: 'VS Code',
    windowTitle: `file-${badge}.ts`,
    data: Buffer.from(`fake-jpeg-${badge}`),
    thumbDataUrl: `data:image/jpeg;base64,ZmFrZS0ke2JhZGdlfQ==`,
    voicedMsAtCapture: badge * 400,
    capturedAtMs: 1_000 + badge * 400,
    ...overrides
  }
}

function createHarness(initialNow = 10_000) {
  let nowMs = initialNow
  let clipboardText = ''
  const writtenImages: Buffer[] = []
  const pasteKeys: number[] = []
  const sleepCalls: number[] = []
  const mkdirCalls: Array<{ dir: string; recursive?: boolean }> = []
  const writtenFiles = new Map<string, Buffer>()
  let ownAppFocused = false
  let externalWindow: {
    appName?: string | null
    processName?: string | null
    windowClassName?: string | null
    bundleId?: string | null
    processId?: number | null
  } | null = {
    appName: 'Cursor',
    processId: 4242
  }

  const clipboard: PromptInsertClipboard = {
    readText: () => clipboardText,
    writeText: (text: string) => {
      clipboardText = text
    },
    writeImage: (data: Buffer) => {
      writtenImages.push(Buffer.from(data))
    }
  }

  const deps: PromptInsertDeps = {
    clipboard,
    pressPasteKey: vi.fn(async () => {
      pasteKeys.push(nowMs)
      return true
    }),
    writeFile: vi.fn(async (filePath: string, data: Buffer) => {
      writtenFiles.set(filePath, Buffer.from(data))
    }),
    mkdir: vi.fn(async (dirPath: string, options?: { recursive?: boolean }) => {
      mkdirCalls.push({ dir: dirPath, recursive: options?.recursive })
    }),
    userDataDir: () => path.join('/tmp', 'voicedesk-user-data'),
    getLastExternalWindow: () => externalWindow,
    isOwnAppFocused: () => ownAppFocused,
    now: () => nowMs,
    sleep: vi.fn(async (ms: number) => {
      sleepCalls.push(ms)
      nowMs += ms
    })
  }

  return {
    service: new PromptInsertService(deps),
    deps,
    writtenImages,
    pasteKeys,
    sleepCalls,
    mkdirCalls,
    writtenFiles,
    getClipboardText: () => clipboardText,
    setClipboardText: (text: string) => {
      clipboardText = text
    },
    getNow: () => nowMs,
    advanceTime: (ms: number) => {
      nowMs += ms
    },
    setOwnAppFocused: (focused: boolean) => {
      ownAppFocused = focused
    },
    setExternalWindow: (next: typeof externalWindow) => {
      externalWindow = next
    }
  }
}

describe('PromptInsertService staging', () => {
  it('stages a trimmed draft reply and clears it on demand', () => {
    const h = createHarness(5_000)

    const staged = h.service.stageScreenInsert({ text: '  Sounds good, see you at 3.\n\n  ' })
    expect(staged.draftId).toMatch(/^staged-1-/)
    expect(staged.text).toBe('  Sounds good, see you at 3.')
    expect(h.service.getStagedDraft()).toEqual({
      draftId: staged.draftId,
      text: '  Sounds good, see you at 3.',
      stagedAtMs: 5_000
    })

    h.service.clearStagedDraft()
    expect(h.service.getStagedDraft()).toBeNull()
  })

  it('rejects empty or oversized draft replies and prompts', () => {
    const h = createHarness()

    expect(() => h.service.stageScreenInsert({ text: '   \r\n ' })).toThrow(/text is required/i)
    expect(() =>
      h.service.stageScreenInsert({ text: 'a'.repeat(MAX_INSERT_TEXT_CHARS + 1) })
    ).toThrow(/too long/i)

    expect(() => h.service.stageCreatePrompt({ prompt: '   ' })).toThrow(/prompt is required/i)
    expect(() =>
      h.service.stageCreatePrompt({ prompt: 'a'.repeat(MAX_INSERT_TEXT_CHARS + 1) })
    ).toThrow(/too long/i)
  })

  it('defaults to all turn shots on a fresh turn and preserves selection on wording-only revisions within TTL', () => {
    const h = createHarness(20_000)
    const shot1 = makeShot(1)
    const shot2 = makeShot(2)
    h.service.setPromptTurnShots([shot1, shot2])

    const initial = h.service.stageCreatePrompt({
      prompt: 'Fix the layout in [img 1] and [Screenshot 2]'
    })
    expect(initial.promptId).toMatch(/^prompt-1-/)
    expect(initial.shots.map((s) => s.badge)).toEqual([1, 2])
    expect(initial.availableBadges).toEqual([1, 2])
    expect(h.service.hasFreshStagedPrompt()).toBe(true)

    // User restricts to only [1]
    const narrowed = h.service.stageCreatePrompt({
      prompt: 'Fix the button in [img 1]',
      screenshot_badges: [1]
    })
    expect(narrowed.shots.map((s) => s.badge)).toEqual([1])
    expect(narrowed.availableBadges).toEqual([1, 2])

    // Next turn: no new turnShots, wording-only revision omits screenshot_badges
    h.service.setPromptTurnShots([])
    const revised = h.service.stageCreatePrompt({
      prompt: 'Please fix the button in [img 1] carefully'
    })
    expect(revised.shots.map((s) => s.badge)).toEqual([1])
    expect(revised.availableBadges).toEqual([1, 2])

    // Referencing unattached [img 2] during wording-only revision rejects
    expect(() =>
      h.service.stageCreatePrompt({
        prompt: 'Compare [img 1] with [img 2]'
      })
    ).toThrow(/not attached/i)

    // Re-attaching [2] works because availableShots persisted within TTL
    const reattached = h.service.stageCreatePrompt({
      prompt: 'Compare [img 1] with [img 2]',
      screenshot_badges: [1, 2]
    })
    expect(reattached.shots.map((s) => s.badge)).toEqual([1, 2])

    // Expires after STAGED_PROMPT_TTL_MS
    h.advanceTime(STAGED_PROMPT_TTL_MS + 1)
    expect(h.service.hasFreshStagedPrompt()).toBe(false)
    expect(h.service.getStagedPrompt()).toBeNull()
  })

  it('validates screenshot_badges and [img N] / [Screenshot N] references strictly', () => {
    const h = createHarness()
    h.service.setPromptTurnShots([makeShot(1), makeShot(2)])

    expect(() =>
      h.service.stageCreatePrompt({
        prompt: 'Hello',
        screenshot_badges: [0]
      })
    ).toThrow(/positive integer/i)

    expect(() =>
      h.service.stageCreatePrompt({
        prompt: 'Hello',
        screenshot_badges: [1.5]
      })
    ).toThrow(/positive integer/i)

    expect(() =>
      h.service.stageCreatePrompt({
        prompt: 'Hello',
        screenshot_badges: [9]
      })
    ).toThrow(/Screenshot 9 is not available/i)

    expect(() =>
      h.service.stageCreatePrompt({
        prompt: 'Look at [img 2]',
        screenshot_badges: [1]
      })
    ).toThrow(/excludes it/i)

    expect(() =>
      h.service.stageCreatePrompt({
        prompt: 'Look at [Screenshot 2]',
        screenshot_badges: []
      })
    ).toThrow(/excludes it/i)

    expect(() =>
      h.service.stageCreatePrompt({
        prompt: 'Look at [img 3]'
      })
    ).toThrow(/not attached/i)
  })
})

describe('isTerminalApplication', () => {
  it('recognizes Windows, macOS, and Linux terminal apps, window classes, and bundle IDs', () => {
    const terminals = [
      ['Windows Terminal', undefined, undefined],
      ['Command Prompt', undefined, undefined],
      ['PowerShell', undefined, undefined],
      ['Windows PowerShell', undefined, undefined],
      ['Git Bash', undefined, undefined],
      ['MSYS2', undefined, undefined],
      ['Cygwin', undefined, undefined],
      ['Ubuntu', undefined, undefined],
      ['Debian', undefined, undefined],
      ['Kali', undefined, undefined],
      ['windowsterminal', undefined, undefined],
      ['windowsterminalpreview', undefined, undefined],
      ['cmd', undefined, undefined],
      ['cmd.exe', undefined, undefined],
      ['pwsh', undefined, undefined],
      ['git-bash', undefined, undefined],
      ['mintty', undefined, undefined],
      ['conhost', undefined, undefined],
      ['openconsole', undefined, undefined],
      ['wsl', undefined, undefined],
      ['conemu', undefined, undefined],
      ['cmder', undefined, undefined],
      ['wezterm-gui', undefined, undefined],
      ['neovim', undefined, undefined],
      ['vim', undefined, undefined],
      ['emacs', undefined, undefined],
      ['iTerm2', undefined, undefined],
      ['Alacritty', undefined, undefined],
      ['gnome-terminal', undefined, undefined],
      ['CustomHost', 'ConsoleWindowClass', undefined],
      ['CustomHost', 'CASCADIA_HOSTING_WINDOW_CLASS', undefined],
      ['CustomHost', 'VirtualConsoleClass', undefined],
      ['CustomHost', 'mintty', undefined],
      ['CustomHost', undefined, 'com.apple.Terminal'],
      ['CustomHost', undefined, 'com.googlecode.iterm2'],
      ['CustomHost', undefined, 'dev.warp.warp-stable'],
      ['CustomHost', undefined, 'org.alacritty'],
      ['CustomHost', undefined, 'com.github.wez.wezterm']
    ] as const

    for (const [appName, windowClass, bundleId] of terminals) {
      expect(isTerminalApplication(appName, windowClass, bundleId)).toBe(true)
    }

    expect(isTerminalApplication('Cursor', 'Chrome_WidgetWin_1', 'com.todesktop.cursor')).toBe(
      false
    )
    expect(isTerminalApplication('Google Chrome')).toBe(false)
    expect(isTerminalApplication(undefined, undefined, undefined)).toBe(false)
  })
})

describe('PromptInsertService paste-follow', () => {
  it('refuses to arm when stale or without screenshots, and gates followObservedPasteChord properly', async () => {
    const h = createHarness(50_000)

    expect(h.service.armPromptFollow('missing-id', 'hello')).toBe(false)

    // No shots staged -> cannot arm
    const noShots = h.service.stageCreatePrompt({ prompt: 'Plain prompt' })
    expect(h.service.armPromptFollow(noShots.promptId, noShots.prompt)).toBe(false)

    // With shots -> arms
    h.service.setPromptTurnShots([makeShot(1), makeShot(2)])
    const staged = h.service.stageCreatePrompt({ prompt: 'Fix [img 1] and [img 2]' })
    expect(h.service.armPromptFollow(staged.promptId, '   ')).toBe(false)
    expect(h.service.armPromptFollow(staged.promptId, staged.prompt)).toBe(true)

    // Clipboard mismatch -> null
    h.setClipboardText('something else')
    expect(await h.service.followObservedPasteChord(h.getNow())).toBeNull()

    // Own app focused -> null
    h.setClipboardText(staged.prompt)
    h.setOwnAppFocused(true)
    expect(await h.service.followObservedPasteChord(h.getNow())).toBeNull()
    h.setOwnAppFocused(false)

    // No external window -> null
    h.setExternalWindow(null)
    expect(await h.service.followObservedPasteChord(h.getNow())).toBeNull()
  })

  it('pastes shot images into GUI apps 180ms apart, restores clipboard text, and enforces 1200ms cooldown', async () => {
    const h = createHarness(100_000)
    const shot1 = makeShot(1)
    const shot2 = makeShot(2)
    h.service.setPromptTurnShots([shot1, shot2])
    const staged = h.service.stageCreatePrompt({ prompt: 'Fix [img 1] and [img 2]' })
    expect(h.service.armPromptFollow(staged.promptId, staged.prompt)).toBe(true)

    h.setClipboardText(staged.prompt)
    h.setExternalWindow({ appName: 'Claude', processId: 777 })

    const outcome = await h.service.followObservedPasteChord(100_000)
    expect(outcome).toEqual({
      promptId: staged.promptId,
      ok: true,
      message: 'Added 2 screenshots after your paste into Claude.'
    })
    expect(h.sleepCalls).toEqual([
      FOLLOW_FIRST_SETTLE_MS,
      IMAGE_PASTE_SETTLE_MS,
      IMAGE_PASTE_SETTLE_MS
    ])
    expect(h.writtenImages).toEqual([shot1.data, shot2.data])
    expect(h.deps.pressPasteKey).toHaveBeenCalledTimes(2)
    expect(h.getClipboardText()).toBe(staged.prompt)

    // Immediate repeat within 1200ms cooldown is ignored
    expect(await h.service.followObservedPasteChord(h.getNow())).toBeNull()

    // After 1200ms cooldown, re-paste still works (still armed)
    h.advanceTime(FOLLOW_REPEAT_COOLDOWN_MS)
    const repeatOutcome = await h.service.followObservedPasteChord(h.getNow())
    expect(repeatOutcome?.ok).toBe(true)
    expect(h.deps.pressPasteKey).toHaveBeenCalledTimes(4)
  })

  it('writes screenshot files and pastes path block for terminal applications, restoring clipboard text', async () => {
    const h = createHarness(200_000)
    const shot1 = makeShot(1)
    const shot2 = makeShot(2)
    h.service.setPromptTurnShots([shot1, shot2])
    const staged = h.service.stageCreatePrompt({ prompt: 'Debug [img 1] and [img 2]' })
    h.service.armPromptFollow(staged.promptId, staged.prompt)

    h.setClipboardText(staged.prompt)
    h.setExternalWindow({
      appName: 'Windows Terminal',
      windowClassName: 'CASCADIA_HOSTING_WINDOW_CLASS',
      processId: 9001
    })

    let pastedClipboardBlock = ''
    ;(h.deps.pressPasteKey as ReturnType<typeof vi.fn>).mockImplementation(async () => {
      pastedClipboardBlock = h.getClipboardText()
      return true
    })

    const outcome = await h.service.followObservedPasteChord(200_000)
    const expectedDir = path.join('/tmp', 'voicedesk-user-data', 'prompt-shots')
    const expectedFile1 = path.join(expectedDir, `${staged.promptId}-screenshot-1.jpg`)
    const expectedFile2 = path.join(expectedDir, `${staged.promptId}-screenshot-2.jpg`)

    expect(outcome).toEqual({
      promptId: staged.promptId,
      ok: true,
      message: 'Appended 2 screenshot paths after your paste.'
    })
    expect(h.mkdirCalls).toEqual([{ dir: expectedDir, recursive: true }])
    expect(h.writtenFiles.get(expectedFile1)).toEqual(shot1.data)
    expect(h.writtenFiles.get(expectedFile2)).toEqual(shot2.data)
    expect(pastedClipboardBlock).toBe(
      `\n\nScreenshots:\n[img 1]: ${expectedFile1}\n[img 2]: ${expectedFile2}`
    )
    expect(h.getClipboardText()).toBe(staged.prompt)
    expect(h.writtenImages).toHaveLength(0)
  })

  it('cancels paste follow cleanly if the external window changes during settle', async () => {
    const h = createHarness(300_000)
    h.service.setPromptTurnShots([makeShot(1)])
    const staged = h.service.stageCreatePrompt({ prompt: 'Check [img 1]' })
    h.service.armPromptFollow(staged.promptId, staged.prompt)
    h.setClipboardText(staged.prompt)
    h.setExternalWindow({ appName: 'Cursor', processId: 111 })

    ;(h.deps.sleep as ReturnType<typeof vi.fn>).mockImplementationOnce(async () => {
      h.advanceTime(FOLLOW_FIRST_SETTLE_MS)
      h.setExternalWindow({ appName: 'Slack', processId: 222 })
    })

    const outcome = await h.service.followObservedPasteChord(300_000)
    expect(outcome).toBeNull()
    expect(h.deps.pressPasteKey).not.toHaveBeenCalled()
  })
})

describe('gesture marker helpers', () => {
  it('insertGestureMarkers places [img N] markers by voiced time or wall-clock fallback', () => {
    const voiced = insertGestureMarkers(
      'Change this button to blue please',
      [
        { badge: 2, voicedMsAtCapture: 800, capturedAtMs: 1800 },
        { badge: 1, voicedMsAtCapture: 333, capturedAtMs: 1200 }
      ],
      { startedAtMs: 1000, endedAtMs: 2200, totalVoicedMs: 1000 }
    )
    expect(voiced).toBe('Change this [img 1] button to blue [img 2] please')

    // When totalVoicedMs < 500, uses wall-clock span
    const wallClock = insertGestureMarkers(
      'Move this card here',
      [{ badge: 1, voicedMsAtCapture: 100, capturedAtMs: 1500 }],
      { startedAtMs: 1000, endedAtMs: 2000, totalVoicedMs: 200 }
    )
    expect(wallClock).toBe('Move this [img 1] card here')
  })

  it('migrateGestureMarkers transfers marker positions when polishing drops them and preserves existing markers', () => {
    const migrated = migrateGestureMarkers(
      'um change this [img 1] button to [Screenshot 2] blue',
      'Change this button to blue'
    )
    expect(migrated).toContain('[img 1]')
    expect(migrated).toContain('[img 2]')

    const alreadyMarked = migrateGestureMarkers(
      'change this [img 1] button',
      'Change this [img 1] button.'
    )
    expect(alreadyMarked).toBe('Change this [img 1] button.')
  })
})
